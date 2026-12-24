import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { MailService } from '../../src/mail/mail.service';
import {
  PAYMENT_GATEWAY,
  PaymentGateway,
} from '../../src/payments/payment-gateway';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SmsService } from '../../src/sms/sms.service';
import { FakeMailService, noThrottleStorage } from './doubles';
import { assertTestDatabase, assertTestDbUrl } from './test-db';

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  mail: FakeMailService;
  // A fresh cookie jar per call — one per simulated browser.
  agent(): ReturnType<typeof request.agent>;
  close(): Promise<void>;
}

// The real AppModule behind the real HTTP pipeline (configureApp), with two
// substitutions: mail is captured, and — unless `throttle: true` — the rate
// limiter does not count.
// `sms` replaces the SMS gateway (no message ever leaves a test): without it the
// real SmsService runs unconfigured, logging instead of sending.
// `gateway` replaces the payment gateway: without it EPS is unconfigured.
// The app is LISTENING when this returns (on `port`, or a free one). supertest,
// given a server that is not listening, makes the first request listen(0) and
// close() it when that request ends: in a burst (`Promise.all` of requests) the
// close resets the connections still waiting to be accepted, and on Linux the
// others fail with `read ECONNRESET` (patient-access.int-spec.ts's burst of 12
// failed CI run 48175876707 so; reproduced on node:22, about half the bursts).
// A server already listening is used as it is and never closed by supertest.
export async function createTestApp(
  opts: {
    throttle?: boolean;
    sms?: Partial<SmsService>;
    gateway?: PaymentGateway;
    port?: number;
  } = {},
): Promise<TestApp> {
  assertTestDbUrl(process.env.DATABASE_URL);

  const mail = new FakeMailService();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mail);
  if (opts.sms) {
    builder = builder.overrideProvider(SmsService).useValue(opts.sms);
  }
  if (opts.gateway) {
    builder = builder.overrideProvider(PAYMENT_GATEWAY).useValue(opts.gateway);
  }
  if (!opts.throttle) {
    builder = builder
      .overrideProvider(ThrottlerStorage)
      .useValue(noThrottleStorage);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    logger: ['error'],
  });
  configureApp(app, app.get(ConfigService));
  await app.init();

  const prisma = app.get(PrismaService);
  await assertTestDatabase(prisma);
  await app.listen(opts.port ?? 0);

  return {
    app,
    prisma,
    mail,
    agent: () => request.agent(app.getHttpServer()),
    close: () => app.close(),
  };
}

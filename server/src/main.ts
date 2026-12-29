import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { logFatalErrors } from './errors/process-errors';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  configureApp(app, config);

  const port = config.get<number>('PORT') ?? 4000;
  await app.listen(port);
  // After the start: what stops a START (a missing secret, a taken port) is not a
  // patient's, and must be read in full.
  logFatalErrors();
}
bootstrap();

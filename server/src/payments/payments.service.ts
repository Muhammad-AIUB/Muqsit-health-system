import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Payment, Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ROW_LOCK_TX } from '../prisma/row-lock';
import { SMS_PER_TAKA } from '../sms/segments';
import { SmsWalletService } from '../sms/sms-wallet.service';
import type { Workstation } from '../workstations/workstations.service';
import { CheckoutDto } from './dto/payments.dto';
import {
  GatewaySession,
  GatewayVerdict,
  PAYMENT_GATEWAY,
  PaymentGateway,
  PaymentGatewayError,
} from './payment-gateway';
import {
  endsOnKey,
  extendEnd,
  GRACE_DAYS,
  subscriptionState,
} from './subscription';

export const PAYMENT_NOT_CONFIGURED =
  'Online payment is not set up yet. Please try again later.';

const DOCTOR = {
  id: true,
  name: true,
  displayName: true,
  email: true,
  mobile: true,
} as const;

/** Digits only, 25 of them, as the gateway wants: the time, then a random part. */
const newMerchantTxnId = () =>
  `${Date.now()}${String(randomInt(1e12)).padStart(12, '0')}`;

// ⚕️ Online payment: the monthly subscription and SMS. Rules that are money
// safety, not style (docs/rules/sms-and-payment.md):
// - The amount is decided HERE, never by the client.
// - "Paid" is believed only from the gateway's own answer, server to server, and
//   only when the amount it names is the row's. Nothing in a return URL is.
// - A payment is applied EXACTLY ONCE: `settle` locks the Payment row, and what
//   it buys and its `paid` mark are written in that one transaction.
// - Money is never lost to an early answer: a row that is not `paid`, failed and
//   cancelled ones included, is asked about again and applied if it was paid.
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: SmsWalletService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  private url(name: 'PUBLIC_URL' | 'CLIENT_URL'): string {
    const url = (this.config.get<string>(name) ?? '').trim();
    return /^https?:\/\/[^\s/]/.test(url) ? url.replace(/\/+$/, '') : '';
  }

  // Without our own two addresses the doctor would pay and not come back.
  private ready(): boolean {
    return (
      this.gateway.configured() &&
      !!this.url('PUBLIC_URL') &&
      !!this.url('CLIENT_URL')
    );
  }

  private requireReady(): void {
    if (this.ready()) return;
    throw new ServiceUnavailableException({
      statusCode: 503,
      error: 'Service Unavailable',
      code: 'PAYMENT_NOT_CONFIGURED',
      message: PAYMENT_NOT_CONFIGURED,
    });
  }

  /** Where the doctor's browser goes after the gateway. */
  clientReturnUrl(paymentId: string | null): string {
    const base =
      this.url('CLIENT_URL') ||
      (this.config.get<string>('CORS_ORIGIN') ?? '').split(',')[0].trim() ||
      'http://localhost:3000';
    return `${base}/settings/payment?payment=${encodeURIComponent(paymentId ?? 'unknown')}`;
  }

  async summary(doctorId: string, ws: Workstation, now = new Date()) {
    const doctor = await this.prisma.user.findUniqueOrThrow({
      where: { id: doctorId },
      select: { freeAccess: true, monthlyFee: true, subscriptionEndsAt: true },
    });
    return {
      gatewayConfigured: this.ready(),
      isOwner: ws.role === 'owner',
      freeAccess: doctor.freeAccess,
      monthlyFee: doctor.monthlyFee,
      subscription: subscriptionState(doctor, now),
      smsBalance: await this.wallet.balance(doctorId),
      smsPerTaka: SMS_PER_TAKA,
      graceDays: GRACE_DAYS,
    };
  }

  async checkout(doctorId: string, userId: string, dto: CheckoutDto) {
    // Before anything is written: no gateway, no Payment row.
    this.requireReady();
    const doctor = await this.prisma.user.findUniqueOrThrow({
      where: { id: doctorId },
      select: { ...DOCTOR, freeAccess: true, monthlyFee: true },
    });
    const refuse = (code: string, message: string) =>
      new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code,
        message,
      });

    let what: {
      amount: number;
      months?: number;
      monthlyFee?: number;
      sms?: number;
    };
    let productName: string;
    if (dto.kind === 'renew') {
      if (doctor.freeAccess)
        throw refuse(
          'FREE_ACCOUNT',
          'This account is free. There is no subscription to pay.',
        );
      if (!doctor.monthlyFee)
        throw refuse(
          'NO_FEE_SET',
          'Your monthly fee has not been set yet. Please contact the admin.',
        );
      what = {
        months: dto.months,
        monthlyFee: doctor.monthlyFee,
        amount: doctor.monthlyFee * dto.months,
      };
      productName = `Monthly subscription — ${dto.months} month${dto.months === 1 ? '' : 's'}`;
    } else {
      what = { amount: dto.amount, sms: dto.amount * SMS_PER_TAKA };
      productName = `${what.sms} SMS`;
    }
    // The gateway requires a phone number; one is never made up.
    if (!doctor.mobile)
      throw refuse(
        'NO_MOBILE',
        'Add your mobile number in Settings → Profile before paying.',
      );

    const payment = await this.prisma.payment.create({
      data: {
        ...what,
        doctorId,
        kind: dto.kind,
        gateway: 'eps',
        merchantTxnId: newMerchantTxnId(),
        createdById: userId,
      },
    });
    const back = (outcome: string) =>
      `${this.url('PUBLIC_URL')}/api/payments/return/${outcome}/${payment.id}`;
    let session: GatewaySession;
    try {
      session = await this.gateway.init({
        merchantTxnId: payment.merchantTxnId,
        amount: payment.amount,
        productName,
        customer: {
          name: doctor.displayName?.trim() || doctor.name,
          email: doctor.email,
          phone: doctor.mobile,
        },
        successUrl: back('success'),
        failUrl: back('fail'),
        cancelUrl: back('cancel'),
      });
    } catch (e) {
      const known = e instanceof PaymentGatewayError;
      const message = known
        ? e.message
        : 'The payment gateway did not answer as expected. Please try again.';
      this.log.error(
        `[payment] ${payment.id} not opened: ${known ? (e.detail ?? e.message) : String(e)}`,
      );
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'failed', failReason: message },
      });
      throw new HttpException(
        {
          statusCode: 502,
          error: 'Bad Gateway',
          code: 'PAYMENT_GATEWAY',
          message,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (session.gatewayTxnId)
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { gatewayTxnId: session.gatewayTxnId },
      });
    return { id: payment.id, redirectUrl: session.redirectUrl };
  }

  /** The doctor's own payment, asked about again unless it is already paid. */
  async get(doctorId: string, id: string) {
    const row = await this.prisma.payment.findFirst({
      where: { id, doctorId },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Payment not found');
    const p = await this.settle(id);
    return {
      id: p.id,
      kind: p.kind,
      months: p.months,
      sms: p.sms,
      amount: p.amount,
      status: p.status,
      failReason: p.failReason,
      paidAt: p.paidAt,
      // The end day this payment reached (a paid renewal), else null.
      endsOn: endsOnKey(p.endsAtAfter),
    };
  }

  /**
   * The browser came back from the gateway. Which address it came to is a hint
   * and no more: it can close a row the gateway does not call paid, and can
   * never make one paid. Answers where to send the browser; never throws.
   */
  async comeBack(outcome: string, id: string): Promise<string> {
    try {
      const closed =
        outcome === 'fail'
          ? 'failed'
          : outcome === 'cancel'
            ? 'cancelled'
            : undefined;
      return this.clientReturnUrl((await this.settle(id, closed)).id);
    } catch (e) {
      if (e instanceof NotFoundException) return this.clientReturnUrl(null);
      // The row is as it was; the payment screen asks again.
      this.log.error(`[payment] return of ${id}: ${String(e)}`);
      return this.clientReturnUrl(id);
    }
  }

  async adminList(status?: string) {
    const rows = await this.prisma.payment.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return this.withDoctors(rows);
  }

  async recheck(id: string) {
    if (!this.gateway.configured()) this.requireReady();
    const [row] = await this.withDoctors([await this.settle(id)]);
    return row;
  }

  private async withDoctors(rows: Payment[]) {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.doctorId))] } },
      select: DOCTOR,
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, doctor: byId.get(r.doctorId) ?? null }));
  }

  private async ask(row: Payment): Promise<GatewayVerdict> {
    if (!this.gateway.configured()) return { state: 'pending' };
    try {
      return await this.gateway.verify(row.merchantTxnId);
    } catch (e) {
      this.log.error(`[payment] ${row.id} not verified: ${String(e)}`);
      return { state: 'pending' };
    }
  }

  // The one place a payment becomes paid. The gateway is asked BEFORE the
  // transaction (no lock is held across its answer); the row is then locked and
  // read again, so of any number of these at once only the first applies it.
  private async settle(
    id: string,
    closedBy?: 'failed' | 'cancelled',
  ): Promise<Payment> {
    const row = await this.prisma.payment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Payment not found');
    if (row.status === 'paid') return row;
    const verdict = await this.ask(row);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${id} FOR UPDATE`;
      const p = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (p.status === 'paid') return p;

      const data: Prisma.PaymentUpdateInput = {};
      if (verdict.raw !== undefined)
        data.gatewayRaw = verdict.raw as Prisma.InputJsonValue;
      if (verdict.gatewayTxnId) data.gatewayTxnId = verdict.gatewayTxnId;

      if (verdict.state === 'paid' && verdict.amount === p.amount) {
        const now = new Date();
        Object.assign(data, await this.apply(tx, p, now), {
          status: 'paid',
          paidAt: now,
          failReason: null,
        });
      } else if (verdict.state === 'paid') {
        // Money may have moved, but not the sum that was asked: for a person.
        data.status = 'failed';
        const reported =
          verdict.amount === undefined
            ? 'an amount that could not be read'
            : `${verdict.amount} taka`;
        data.failReason = `The payment gateway reports ${reported}, where ${p.amount} taka was asked. Nothing was added. Please contact the admin.`;
        this.log.error(`[payment] ${p.id}: ${data.failReason}`);
      } else {
        const closed = verdict.state === 'pending' ? closedBy : verdict.state;
        if (closed && p.status === 'pending') {
          data.status = closed;
          data.failReason =
            closed === 'cancelled'
              ? 'The payment was cancelled.'
              : 'The payment did not go through.';
        }
      }
      return tx.payment.update({ where: { id }, data });
    }, ROW_LOCK_TX);
  }

  /** Gives what was paid for. Runs inside `settle`'s transaction only. */
  private async apply(
    tx: Prisma.TransactionClient,
    p: Payment,
    now: Date,
  ): Promise<Prisma.PaymentUpdateInput> {
    if (p.kind === 'sms') {
      await this.wallet.apply(tx, p.doctorId, p.sms, {
        reason: 'topup',
        ref: p.id,
        note: `Bought online: ${p.sms} SMS for ${p.amount} taka`,
        createdById: p.createdById,
      });
      return {};
    }
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${p.doctorId} FOR UPDATE`;
    const { subscriptionEndsAt: before } = await tx.user.findUniqueOrThrow({
      where: { id: p.doctorId },
      select: { subscriptionEndsAt: true },
    });
    const after = extendEnd(before, p.months, now);
    await tx.user.update({
      where: { id: p.doctorId },
      data: { subscriptionEndsAt: after },
    });
    return { endsAtBefore: before, endsAtAfter: after };
  }
}

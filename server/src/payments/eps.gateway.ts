import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import {
  GatewayInit,
  GatewaySession,
  GatewayVerdict,
  PaymentGateway,
  PaymentGatewayError,
} from './payment-gateway';

// EPS (Easy Payment System, eps.com.bd).
//
// ⚠️ NO PAYMENT HAS EVER BEEN COMPLETED THROUGH THIS CODE. On 23/12/2026 it was
// run against EPS's SANDBOX for the first time: GetToken, InitializeEPS (a
// payment page opened at sandboxpg.eps.com.bd) and
// CheckMerchantTransactionStatus all answered as written here, and the payment
// nobody had paid read `Status: "Cancel"`, `StoreAmount: "0"` — `pending` to us,
// as the rule says. A `Success` answer has still not been seen. It was written from
// EPS's published samples (github.com/EPS-PG) and third-party integrations, and
// then read against EPS's own guide for this merchant ("EPS Merchant API
// Integration Guide" V5 live, V4 sandbox; 23/12/2026): the three routes, the
// hash (the guide's sample x-hash is pinned in the spec), every mandatory field
// of InitializeEPS, `transactionTypeId` 1 = Web, and the status answer's fields
// all agree. The guide is silent on a token's life, on what an unfinished
// payment reads as, and on IPN. Before go-live: one sandbox payment PAID to the
// end, and one small real one. Rules: docs/rules/sms-and-payment.md.
//
// - Money is believed only from `CheckMerchantTransactionStatus`; the browser's
//   return is unsigned and proves nothing.
// - An UNFINISHED payment also reads "Cancel" there, and a 404 can come seconds
//   after a real payment: everything but a clean Success is `pending` here.

const ENV = [
  'EPS_BASE_URL',
  'EPS_USERNAME',
  'EPS_PASSWORD',
  'EPS_HASH_KEY',
  'EPS_MERCHANT_ID',
  'EPS_STORE_ID',
] as const;

const TIMEOUT_MS = 15_000;
const UNREACHABLE =
  'The payment gateway could not be reached. Nothing was taken. Please try again.';
// The status route answers a bad or expired token with one of these.
const TOKEN_REFUSED = [301, 302, 303, 307, 308, 401, 403];

interface Answer {
  status: number;
  ok: boolean;
  /** The parsed body, or null when it is not a JSON object. */
  body: Record<string, unknown> | null;
  text: string;
}

/** base64(HMAC-SHA512(value)), keyed with the hash key as plain text. */
export function epsHash(hashKey: string, value: string): string {
  return createHmac('sha512', Buffer.from(hashKey, 'utf8'))
    .update(value, 'utf8')
    .digest('base64');
}

/** A field as trimmed text whatever its casing (EPS mixes them), '' when absent or null. */
function field(body: Record<string, unknown> | null, name: string): string {
  const key = Object.keys(body ?? {}).find(
    (k) => k.trim().toLowerCase() === name.toLowerCase(),
  );
  const value = key === undefined ? null : body[key];
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

/** "102.00" → 102; undefined when it is not a plain amount in taka and poisha. */
function taka(text: string): number | undefined {
  const m = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(text);
  if (!m) return undefined;
  const poisha = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return poisha / 100;
}

@Injectable()
export class EpsGateway implements PaymentGateway {
  private readonly log = new Logger(EpsGateway.name);

  constructor(private readonly config: ConfigService) {}

  private env(name: (typeof ENV)[number]): string {
    return (this.config.get<string>(name) ?? '').trim();
  }

  configured(): boolean {
    if (ENV.some((name) => !this.env(name))) return false;
    // The password travels in the body: never over plain http.
    return this.env('EPS_BASE_URL').startsWith('https://');
  }

  private async call(
    path: string,
    hashed: string,
    options: { token?: string; body?: unknown },
  ): Promise<Answer> {
    const res = await fetch(
      `${this.env('EPS_BASE_URL').replace(/\/+$/, '')}${path}`,
      {
        method: options.body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hash': epsHash(this.env('EPS_HASH_KEY'), hashed),
          ...(options.token
            ? { Authorization: `Bearer ${options.token}` }
            : {}),
        },
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON (an empty 302, an HTML error page): `body` stays null.
    }
    return {
      status: res.status,
      ok: res.ok,
      body:
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>)
          : null,
      text,
    };
  }

  // A fresh token for each operation: the sources disagree on how long one lasts.
  private async token(): Promise<string> {
    const userName = this.env('EPS_USERNAME');
    const res = await this.call('/v1/Auth/GetToken', userName, {
      body: { userName, password: this.env('EPS_PASSWORD') },
    });
    const token = field(res.body, 'token');
    if (!res.ok || !token)
      throw new PaymentGatewayError(
        UNREACHABLE,
        `GetToken answered ${res.status}: ${field(res.body, 'errorMessage') || 'no token'}`,
      );
    return token;
  }

  async init(input: GatewayInit): Promise<GatewaySession> {
    let res: Answer;
    try {
      const token = await this.token();
      res = await this.call(
        '/v1/EPSEngine/InitializeEPS',
        input.merchantTxnId,
        {
          token,
          body: {
            merchantId: this.env('EPS_MERCHANT_ID'),
            storeId: this.env('EPS_STORE_ID'),
            CustomerOrderId: input.merchantTxnId,
            merchantTransactionId: input.merchantTxnId,
            transactionTypeId: 1,
            totalAmount: Number(input.amount.toFixed(2)),
            successUrl: input.successUrl,
            failUrl: input.failUrl,
            cancelUrl: input.cancelUrl,
            customerName: input.customer.name,
            customerEmail: input.customer.email,
            // EPS wants every field; the account holds no billing address.
            customerAddress: 'Dhaka',
            customerCity: 'Dhaka',
            customerState: 'Dhaka',
            customerPostcode: '1000',
            customerCountry: 'BD',
            customerPhone: input.customer.phone,
            productName: input.productName,
            productProfile: 'general',
            productCategory: 'Service',
          },
        },
      );
    } catch (e) {
      if (e instanceof PaymentGatewayError) throw e;
      throw new PaymentGatewayError(
        UNREACHABLE,
        e instanceof Error ? e.message : String(e),
      );
    }
    const redirectUrl = field(res.body, 'RedirectURL');
    // Only https is ever handed to the doctor's browser.
    if (!res.ok || !/^https:\/\/[^\s/]+/i.test(redirectUrl)) {
      const said = field(res.body, 'ErrorMessage');
      // Shown to the doctor only when it is a sentence, not a dump of something.
      const reason = /^[\w\s.,:;'()/-]{1,160}$/.test(said) ? said : '';
      throw new PaymentGatewayError(
        reason
          ? `The payment gateway did not accept this payment: ${reason}`
          : 'The payment gateway did not open a payment page. Nothing was taken. Please try again.',
        `InitializeEPS answered ${res.status}, ErrorCode ${field(res.body, 'ErrorCode') || '-'}: ${said.slice(0, 500) || 'no https RedirectURL'}`,
      );
    }
    return {
      redirectUrl,
      gatewayTxnId: field(res.body, 'TransactionId') || null,
    };
  }

  async verify(merchantTxnId: string): Promise<GatewayVerdict> {
    let res: Answer;
    try {
      const ask = async () =>
        this.call(
          `/v1/EPSEngine/CheckMerchantTransactionStatus?merchantTransactionId=${encodeURIComponent(merchantTxnId)}`,
          merchantTxnId,
          { token: await this.token() },
        );
      res = await ask();
      if (TOKEN_REFUSED.includes(res.status)) res = await ask();
    } catch (e) {
      const why =
        e instanceof PaymentGatewayError ? e.detail : (e as Error)?.message;
      this.log.warn(`[eps] status of ${merchantTxnId} not read: ${why}`);
      return { state: 'pending' };
    }
    const raw = res.body ?? { httpStatus: res.status };
    const success =
      res.ok && field(res.body, 'Status').toLowerCase() === 'success';
    if (!success) return { state: 'pending', raw };
    if (field(res.body, 'MerchantTransactionId') !== merchantTxnId) {
      this.log.error(
        `[eps] asked for ${merchantTxnId}, answered about another transaction`,
      );
      return { state: 'pending', raw };
    }
    return {
      state: 'paid',
      // What the payer paid — never StoreAmount, which is net of EPS's fee.
      amount: taka(field(res.body, 'TotalAmount')),
      gatewayTxnId: field(res.body, 'EPSTransactionId') || null,
      raw,
    };
  }
}

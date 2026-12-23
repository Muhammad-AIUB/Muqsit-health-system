import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { EpsGateway, epsHash } from './eps.gateway';
import { PaymentGatewayError } from './payment-gateway';

// A faked `fetch`: no real EPS call has ever been made. The shapes are the ones
// EPS's guide (V5 live, V4 sandbox) and its samples show; every value is made up
// except the guide's sample hash.

const ENV = {
  EPS_BASE_URL: 'https://eps.test.invalid/',
  EPS_USERNAME: 'merchant@test.invalid',
  EPS_PASSWORD: 'made-up-password',
  EPS_HASH_KEY: 'TWFkZVVwS2V5',
  EPS_MERCHANT_ID: 'merchant-1',
  EPS_STORE_ID: 'store-1',
};
const TXN = '1766500000000123456789012';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
  redirect: string;
}
type Reply = { status?: number; json?: unknown; text?: string } | Error;

const gateway = (env: Record<string, string> = ENV) =>
  new EpsGateway({ get: (k: string) => env[k] } as unknown as ConfigService);

const hmac = (value: string) =>
  createHmac('sha512', ENV.EPS_HASH_KEY).update(value).digest('base64');

const INIT = {
  merchantTxnId: TXN,
  amount: 1500,
  productName: 'Monthly subscription — 3 months',
  customer: {
    name: 'Test Doctor',
    email: 'doctor@test.invalid',
    phone: '01700000001',
  },
  successUrl: 'https://api.test.invalid/s',
  failUrl: 'https://api.test.invalid/f',
  cancelUrl: 'https://api.test.invalid/c',
};
const PAID = {
  MerchantTransactionId: TXN,
  Status: 'Success',
  TotalAmount: '1500.00',
  StoreAmount: '1470.00',
  EpsTransactionId: 'EPS-1',
  PaymentReferance: null,
};

describe('EpsGateway', () => {
  let calls: Call[];
  // The token route works unless a test says otherwise; `answers` are the
  // replies of the other routes, in order.
  let token: Reply;
  let answers: Reply[];

  beforeEach(() => {
    calls = [];
    token = { json: { token: 'tok', errorMessage: null, errorCode: null } };
    answers = [];
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      calls.push({
        url: String(url),
        method: init.method,
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(init.body as string) : null,
        redirect: init.redirect,
      });
      const isToken = String(url).endsWith('/GetToken');
      const reply = isToken ? token : answers.shift();
      if (reply instanceof Error) throw reply;
      const status = reply.status ?? 200;
      const text =
        reply.text ??
        (reply.json === undefined ? '' : JSON.stringify(reply.json));
      return {
        status,
        ok: status >= 200 && status < 300,
        text: async () => text,
      } as Response;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('is configured only with all six credentials, over https', () => {
    expect(gateway().configured()).toBe(true);
    expect(gateway({}).configured()).toBe(false);
    for (const k of Object.keys(ENV))
      expect(gateway({ ...ENV, [k]: ' ' }).configured()).toBe(false);
    expect(
      gateway({ ...ENV, EPS_BASE_URL: 'http://eps.test.invalid' }).configured(),
    ).toBe(false);
  });

  // RFC 4231, test case 2 (HMAC-SHA-512): a vector not made by this code.
  it('hashes with the key as plain text: a published vector', () => {
    expect(epsHash('Jefe', 'what do ya want for nothing?')).toBe(
      Buffer.from(
        '164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea250554' +
          '9758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737',
        'hex',
      ).toString('base64'),
    );
  });

  // EPS's own guide ("EPS Merchant API Integration Guide" V5, GetToken): its
  // sample hash key, the user name inside its sample token, and the x-hash it
  // prints. Matches with the key as plain text and not base64-decoded (checked
  // 23/12/2026). These are the guide's published sample values, not ours.
  it("hashes as EPS's guide does: the guide's own sample", () => {
    expect(
      epsHash(
        'SFNLQHJlY2lwZXdhbGEjYTc3Zi1mOTQ5NWZhY2M2ZTZuZXQ=',
        'dt_merchant@eps.com.bd',
      ),
    ).toBe(
      'BKXUD5z0NQgPDQMcZuPL2dSUwo5oSdvBpzz2xbkxikB7KfYV0kZIF8sW6udvSqOTZNUJ5VHnMTSJP3oxDABpJQ==',
    );
  });

  describe('init', () => {
    it('gets a token, then opens the payment, each with its own hash', async () => {
      answers = [
        {
          json: {
            TransactionId: 'guid-1',
            RedirectURL: 'https://pay.eps.test.invalid/x',
            ErrorCode: 0,
          },
        },
      ];
      expect(await gateway().init(INIT)).toEqual({
        redirectUrl: 'https://pay.eps.test.invalid/x',
        gatewayTxnId: 'guid-1',
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({
        url: 'https://eps.test.invalid/v1/Auth/GetToken',
        method: 'POST',
        body: { userName: ENV.EPS_USERNAME, password: ENV.EPS_PASSWORD },
      });
      expect(calls[0].headers['x-hash']).toBe(hmac(ENV.EPS_USERNAME));
      expect(calls[1].url).toBe(
        'https://eps.test.invalid/v1/EPSEngine/InitializeEPS',
      );
      expect(calls[1].headers).toMatchObject({
        'x-hash': hmac(TXN),
        Authorization: 'Bearer tok',
      });
      expect(calls[1].body).toEqual({
        merchantId: 'merchant-1',
        storeId: 'store-1',
        CustomerOrderId: TXN,
        merchantTransactionId: TXN,
        transactionTypeId: 1,
        totalAmount: 1500,
        successUrl: INIT.successUrl,
        failUrl: INIT.failUrl,
        cancelUrl: INIT.cancelUrl,
        customerName: 'Test Doctor',
        customerEmail: 'doctor@test.invalid',
        customerAddress: 'Dhaka',
        customerCity: 'Dhaka',
        customerState: 'Dhaka',
        customerPostcode: '1000',
        customerCountry: 'BD',
        customerPhone: '01700000001',
        productName: INIT.productName,
        productProfile: 'general',
        productCategory: 'Service',
      });
    });

    it.each([
      ['http', 'http://pay.eps.test.invalid/x'],
      ['a script', 'javascript:alert(1)'],
      ['nothing', null],
    ])(
      'hands out no address that is not https (%s)',
      async (_l, RedirectURL) => {
        answers = [{ json: { RedirectURL } }];
        await expect(gateway().init(INIT)).rejects.toBeInstanceOf(
          PaymentGatewayError,
        );
      },
    );

    it("says the gateway's own reason when it refuses", async () => {
      answers = [
        {
          json: {
            RedirectURL: '',
            ErrorMessage: 'Amount too small',
            ErrorCode: 7,
          },
        },
      ];
      await expect(gateway().init(INIT)).rejects.toThrow(/Amount too small/);
    });

    it('a reason that is not plain words goes to the log only', async () => {
      answers = [
        { json: { ErrorMessage: '{"trace":"<b>at Pay.Init()</b>"}' } },
      ];
      const e = await gateway()
        .init(INIT)
        .catch((x) => x);
      expect(e.message).toMatch(/did not open a payment page/);
      expect(e.detail).toMatch(/trace/);
    });

    it('a refused sign-in is told to the log, not to the doctor', async () => {
      token = { status: 400, json: { errorMessage: 'Invalid hash' } };
      const e = await gateway()
        .init(INIT)
        .catch((x) => x);
      expect(e).toBeInstanceOf(PaymentGatewayError);
      expect(e.message).toMatch(/could not be reached/);
      expect(e.detail).toMatch(/Invalid hash/);
      expect(calls).toHaveLength(1);
    });

    it('an error body under HTTP 200 is a refused sign-in too', async () => {
      token = { json: { token: null, errorMessage: 'Locked' } };
      await expect(gateway().init(INIT)).rejects.toThrow(
        /could not be reached/,
      );
    });

    it('a lost connection is a gateway error', async () => {
      answers = [new Error('socket hang up')];
      await expect(gateway().init(INIT)).rejects.toThrow(
        /could not be reached/,
      );
    });
  });

  describe('verify', () => {
    it('asks by GET, hashing the id, and never follows a redirect', async () => {
      answers = [{ json: PAID }];
      await gateway().verify(TXN);
      expect(calls[1]).toMatchObject({
        url: `https://eps.test.invalid/v1/EPSEngine/CheckMerchantTransactionStatus?merchantTransactionId=${TXN}`,
        method: 'GET',
        body: null,
        redirect: 'manual',
      });
      expect(calls[1].headers).toMatchObject({
        'x-hash': hmac(TXN),
        Authorization: 'Bearer tok',
      });
    });

    it('Success is paid, with what the PAYER paid and the raw answer', async () => {
      answers = [{ json: PAID }];
      expect(await gateway().verify(TXN)).toEqual({
        state: 'paid',
        amount: 1500,
        gatewayTxnId: 'EPS-1',
        raw: PAID,
      });
    });

    it('stray spaces and other casing are read through', async () => {
      answers = [
        {
          json: {
            'merchantTransactionId ': ` ${TXN} `,
            status: ' SUCCESS ',
            totalAmount: ' 1500.00 ',
            EPSTransactionId: ' EPS-2 ',
          },
        },
      ];
      expect(await gateway().verify(TXN)).toMatchObject({
        state: 'paid',
        amount: 1500,
        gatewayTxnId: 'EPS-2',
      });
    });

    it.each([
      ['102.50', 102.5],
      ['102', 102],
      ['102.5', 102.5],
      ['0.29', 0.29],
      [102, 102],
      ['1,500.00', undefined],
      ['', undefined],
      [null, undefined],
      ['-5', undefined],
    ])('the amount %p is read as %p', async (TotalAmount, amount) => {
      answers = [{ json: { ...PAID, TotalAmount } }];
      const v = await gateway().verify(TXN);
      expect([v.state, v.amount]).toEqual(['paid', amount]);
    });

    it("Success about another transaction is not this one's", async () => {
      for (const MerchantTransactionId of ['999', null]) {
        answers = [{ json: { ...PAID, MerchantTransactionId } }];
        expect((await gateway().verify(TXN)).state).toBe('pending');
      }
    });

    it.each([
      ['Cancel', { json: { ...PAID, Status: 'Cancel' } }],
      ['Failed', { json: { ...PAID, Status: 'Failed' } }],
      ['no status', { json: {} }],
      ['404', { status: 404, json: PAID }],
      ['an HTML error page', { status: 500, text: '<html>' }],
    ])('⚕️ %s is not conclusive: pending', async (_l, reply) => {
      answers = [reply as Reply];
      expect((await gateway().verify(TXN)).state).toBe('pending');
    });

    it.each([[302], [401], [403]])(
      '%i: a new token, once, then the answer',
      async (status) => {
        answers = [{ status, text: '' }, { json: PAID }];
        expect((await gateway().verify(TXN)).state).toBe('paid');
        expect(calls.filter((c) => c.url.endsWith('GetToken'))).toHaveLength(2);
        answers = [
          { status, text: '' },
          { status, text: '' },
        ];
        expect((await gateway().verify(TXN)).state).toBe('pending');
        expect(calls).toHaveLength(8);
      },
    );

    it('a timeout, or no token, is pending — never failed', async () => {
      answers = [
        Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
      ];
      expect(await gateway().verify(TXN)).toEqual({ state: 'pending' });
      token = { status: 400, json: {} };
      expect(await gateway().verify(TXN)).toEqual({ state: 'pending' });
    });
  });
});

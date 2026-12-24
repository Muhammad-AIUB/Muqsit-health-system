import type { User } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';
import { dhakaDayKey } from '../src/opd/dhaka-day';
import {
  GatewayInit,
  GatewayVerdict,
  PaymentGatewayError,
} from '../src/payments/payment-gateway';
import {
  addMonths,
  endOfDhakaDay,
  endsOnKey,
} from '../src/payments/subscription';
import { createTestApp, TestApp } from './support/app';
import { loginAs, makeAssistantLink, makeDoctor } from './support/fixtures';
import { makeAdmin, WS } from './support/fixtures-clinical';
import { resetDb } from './support/test-db';

// Online payment and the subscription, through real HTTP and the real database.
// The gateway is a fake: nothing here has met the real EPS. Every name is made up.

type Agent = Awaited<ReturnType<typeof loginAs>>;
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromNow = (offset: number) =>
  dhakaDayKey(new Date(Date.now() + offset * DAY_MS));
const endsIn = (offset: number) => endOfDhakaDay(dayFromNow(offset));

// What the gateway "knows": a transaction it was told about, and its verdict.
const opened = new Map<string, GatewayInit>();
const verdicts = new Map<string, GatewayVerdict | Error>();
let refuseInit: Error | null = null;
let asked = 0;
const fakeGateway = {
  configured: () => true,
  async init(input: GatewayInit) {
    if (refuseInit) throw refuseInit;
    opened.set(input.merchantTxnId, input);
    return {
      redirectUrl: `https://gateway.test.invalid/${input.merchantTxnId}`,
      gatewayTxnId: 'guid',
    };
  },
  // Takes a moment, so calls made together are all answered before any is applied.
  async verify(id: string): Promise<GatewayVerdict> {
    asked += 1;
    await new Promise((r) => setTimeout(r, 100));
    const v = verdicts.get(id) ?? {
      state: 'pending' as const,
      raw: { Status: 'Cancel' },
    };
    if (v instanceof Error) throw v;
    return v;
  },
};

describe('online payment', () => {
  let t: TestApp;
  let adm: Agent;
  beforeAll(async () => {
    t = await createTestApp({ gateway: fakeGateway });
    await resetDb(t.prisma);
    adm = await loginAs(t, await makeAdmin(t.prisma));
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    refuseInit = null;
    asked = 0;
  });

  const setup = async (over: Partial<User> = {}) => {
    const doctor = await makeDoctor(t.prisma, { monthlyFee: 500, ...over });
    return { doctor, browser: await loginAs(t, doctor) };
  };
  const checkout = (b: Agent, body: object) =>
    b.post('/api/payments/checkout').send(body);
  const start = async (b: Agent, body: object) => {
    const res = await checkout(b, body);
    expect(res.status).toBe(201);
    return t.prisma.payment.findUniqueOrThrow({ where: { id: res.body.id } });
  };
  const pay = (merchantTxnId: string, amount: number) =>
    verdicts.set(merchantTxnId, {
      state: 'paid',
      amount,
      gatewayTxnId: 'EPS-1',
      raw: { Status: 'Success' },
    });
  const back = (outcome: string, id: string) =>
    t.agent().get(`/api/payments/return/${outcome}/${id}`);
  const row = (id: string) =>
    t.prisma.payment.findUniqueOrThrow({ where: { id } });
  const user = (d: User) =>
    t.prisma.user.findUniqueOrThrow({ where: { id: d.id } });
  const balance = async (d: User) =>
    (await t.prisma.smsWallet.findUnique({ where: { doctorId: d.id } }))
      ?.balance ?? 0;
  const ledger = (d: User) =>
    t.prisma.smsLedger.findMany({ where: { doctorId: d.id } });

  describe('summary', () => {
    it('answers what Settings → Payment shows', async () => {
      const { doctor, browser } = await setup({
        subscriptionEndsAt: endsIn(-2),
      });
      await t.prisma.smsWallet.create({
        data: { doctorId: doctor.id, balance: 120 },
      });
      expect((await browser.get('/api/payments/summary')).body).toEqual({
        gatewayConfigured: true,
        isOwner: true,
        freeAccess: false,
        monthlyFee: 500,
        subscription: {
          state: 'grace',
          endsOn: dayFromNow(-2),
          daysPast: 2,
          graceDaysLeft: 4,
        },
        smsBalance: 120,
        smsPerTaka: 2,
        graceDays: 5,
      });
    });
  });

  describe('checkout', () => {
    it("the server works out a renewal's amount, whatever the client sends with it", async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, {
        kind: 'renew',
        months: 3,
        amount: 1,
        monthlyFee: 1,
      });
      expect(p).toMatchObject({
        doctorId: doctor.id,
        kind: 'renew',
        months: 3,
        monthlyFee: 500,
        amount: 1500,
        sms: null,
        status: 'pending',
        gateway: 'eps',
        createdById: doctor.id,
      });
      expect(p.merchantTxnId).toMatch(/^\d{10,30}$/);
      expect(opened.get(p.merchantTxnId)).toEqual({
        merchantTxnId: p.merchantTxnId,
        amount: 1500,
        productName: 'Monthly subscription — 3 months',
        customer: {
          name: doctor.name,
          email: doctor.email,
          phone: doctor.mobile,
        },
        successUrl: `http://localhost:4100/api/payments/return/success/${p.id}`,
        failUrl: `http://localhost:4100/api/payments/return/fail/${p.id}`,
        cancelUrl: `http://localhost:4100/api/payments/return/cancel/${p.id}`,
      });
    });

    it('SMS: twice the amount', async () => {
      const { browser } = await setup();
      expect(await start(browser, { kind: 'sms', amount: 100 })).toMatchObject({
        kind: 'sms',
        amount: 100,
        sms: 200,
        months: null,
      });
    });

    it.each([
      [{}],
      [{ kind: 'renew' }],
      [{ kind: 'renew', months: 0 }],
      [{ kind: 'renew', months: 13 }],
      [{ kind: 'renew', months: 1.5 }],
      [{ kind: 'renew', months: '3' }],
      [{ kind: 'sms' }],
      [{ kind: 'sms', amount: 0 }],
      [{ kind: 'sms', amount: 10.5 }],
      [{ kind: 'sms', amount: 1_000_001 }],
      [{ kind: 'sms', months: 2 }],
      [{ kind: 'gift', amount: 5 }],
    ])('%j is refused, and no payment is made', async (body) => {
      const { doctor, browser } = await setup();
      expect((await checkout(browser, body)).status).toBe(400);
      expect(
        await t.prisma.payment.count({ where: { doctorId: doctor.id } }),
      ).toBe(0);
    });

    it('no fee set, a Free account, no mobile number: refused by name; a Free account can still buy SMS', async () => {
      const renew = { kind: 'renew', months: 1 };
      const noFee = await setup({ monthlyFee: null });
      expect((await checkout(noFee.browser, renew)).body).toMatchObject({
        statusCode: 400,
        code: 'NO_FEE_SET',
      });
      const free = await setup({ freeAccess: true });
      expect((await checkout(free.browser, renew)).body).toMatchObject({
        statusCode: 400,
        code: 'FREE_ACCOUNT',
      });
      expect(
        (await checkout(free.browser, { kind: 'sms', amount: 5 })).status,
      ).toBe(201);
      const noPhone = await setup({ mobile: null });
      expect((await checkout(noPhone.browser, renew)).body).toMatchObject({
        statusCode: 400,
        code: 'NO_MOBILE',
      });
    });

    it('the gateway refuses: 502 with its words, and the row is failed', async () => {
      const { doctor, browser } = await setup();
      refuseInit = new PaymentGatewayError(
        'The gateway said no.',
        'for the log only',
      );
      const res = await checkout(browser, { kind: 'sms', amount: 1 });
      expect(res.status).toBe(502);
      expect(res.body).toMatchObject({
        code: 'PAYMENT_GATEWAY',
        message: 'The gateway said no.',
      });
      const [p] = await t.prisma.payment.findMany({
        where: { doctorId: doctor.id },
      });
      expect([p.status, p.failReason]).toEqual([
        'failed',
        'The gateway said no.',
      ]);
    });

    it("an assistant sees the summary and can neither pay nor read a payment; another doctor's payment is 404", async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 5 });
      const assistant = await makeDoctor(t.prisma);
      await makeAssistantLink(t.prisma, doctor.id, assistant.id);
      const asst = await loginAs(t, assistant);
      const ws = { [WS]: doctor.id };
      expect(
        (await asst.get('/api/payments/summary').set(ws)).body,
      ).toMatchObject({ isOwner: false, monthlyFee: 500 });
      expect(
        (
          await asst
            .post('/api/payments/checkout')
            .set(ws)
            .send({ kind: 'sms', amount: 5 })
        ).status,
      ).toBe(403);
      expect((await asst.get(`/api/payments/${p.id}`).set(ws)).status).toBe(
        403,
      );
      expect((await asst.get(`/api/payments/${p.id}`)).status).toBe(404);
    });
  });

  describe('applying it', () => {
    it('a paid renewal moves the end day on, from the end day still to come', async () => {
      const end = dayFromNow(10);
      const { doctor, browser } = await setup({
        subscriptionEndsAt: endOfDhakaDay(end),
      });
      const p = await start(browser, { kind: 'renew', months: 2 });
      pay(p.merchantTxnId, 1000);
      const res = await back('success', p.id);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(
        `http://localhost:3100/settings/payment?payment=${p.id}`,
      );
      expect(endsOnKey((await user(doctor)).subscriptionEndsAt)).toBe(
        addMonths(end, 2),
      );
      const after = await row(p.id);
      expect(after).toMatchObject({
        status: 'paid',
        gatewayTxnId: 'EPS-1',
        gatewayRaw: { Status: 'Success' },
        failReason: null,
      });
      expect([
        endsOnKey(after.endsAtBefore),
        endsOnKey(after.endsAtAfter),
      ]).toEqual([end, addMonths(end, 2)]);
      expect((await browser.get(`/api/payments/${p.id}`)).body).toEqual({
        id: p.id,
        kind: 'renew',
        months: 2,
        sms: null,
        amount: 1000,
        status: 'paid',
        failReason: null,
        paidAt: after.paidAt.toISOString(),
        endsOn: addMonths(end, 2),
      });
    });

    it('a lost return is recovered by asking for the payment', async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 100 });
      pay(p.merchantTxnId, 100);
      expect((await browser.get(`/api/payments/${p.id}`)).body).toMatchObject({
        status: 'paid',
        sms: 200,
        endsOn: null,
      });
      expect(await balance(doctor)).toBe(200);
      expect(await ledger(doctor)).toMatchObject([
        { delta: 200, reason: 'topup', ref: p.id },
      ]);
    });

    it('⚕️ asked about eight times at once, it is applied ONCE — SMS and renewal', async () => {
      const { doctor, browser } = await setup();
      const sms = await start(browser, { kind: 'sms', amount: 100 });
      const renew = await start(browser, { kind: 'renew', months: 1 });
      pay(sms.merchantTxnId, 100);
      pay(renew.merchantTxnId, 500);
      for (const p of [sms, renew]) {
        asked = 0;
        const all = await Promise.all([
          ...[1, 2, 3].map(() => browser.get(`/api/payments/${p.id}`)),
          ...[1, 2, 3].map(() => back('success', p.id)),
          ...[1, 2].map(() => adm.post(`/api/admin/payments/${p.id}/recheck`)),
        ]);
        expect(all.map((r) => r.status)).toEqual([
          200, 200, 200, 302, 302, 302, 200, 200,
        ]);
        // The race really was one: more than one of them was told "paid".
        expect(asked).toBeGreaterThan(1);
      }
      expect(await balance(doctor)).toBe(200);
      expect(await ledger(doctor)).toHaveLength(1);
      expect(endsOnKey((await user(doctor)).subscriptionEndsAt)).toBe(
        addMonths(dayFromNow(0), 1),
      );
    });

    it('two different payments at once both count', async () => {
      const { doctor, browser } = await setup({
        subscriptionEndsAt: endsIn(3),
      });
      const a = await start(browser, { kind: 'renew', months: 1 });
      const b = await start(browser, { kind: 'renew', months: 1 });
      pay(a.merchantTxnId, 500);
      pay(b.merchantTxnId, 500);
      await Promise.all([back('success', a.id), back('success', b.id)]);
      expect(endsOnKey((await user(doctor)).subscriptionEndsAt)).toBe(
        addMonths(addMonths(dayFromNow(3), 1), 1),
      );
    });

    it('waits more than 5 s for the row and still lands', async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 10 });
      pay(p.merchantTxnId, 10);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let locked!: () => void;
      const isLocked = new Promise<void>((r) => (locked = r));
      const holder = t.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Payment" WHERE "id" = ${p.id} FOR UPDATE`;
          locked();
          await held;
        },
        { timeout: 30_000 },
      );
      await isLocked;
      const res = browser.get(`/api/payments/${p.id}`).then((r) => r);
      await new Promise((r) => setTimeout(r, 6_000));
      release();
      await holder;
      expect((await res).body.status).toBe('paid');
      expect(await balance(doctor)).toBe(20);
    });

    it('⚕️ the address alone proves nothing: "success" with no word from the gateway gives nothing', async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 100 });
      const res = await t
        .agent()
        .get(
          `/api/payments/return/success/${p.id}?Status=Success&TotalAmount=100.00&MerchantTransactionId=${p.merchantTxnId}`,
        );
      expect(res.status).toBe(302);
      expect((await row(p.id)).status).toBe('pending');
      expect(await balance(doctor)).toBe(0);
    });

    it.each([[99], [100.5], [undefined]])(
      '⚕️ paid, but %p taka instead of 100: nothing is added, and it says why',
      async (amount) => {
        const { doctor, browser } = await setup();
        const p = await start(browser, { kind: 'sms', amount: 100 });
        pay(p.merchantTxnId, amount as number);
        const res = await browser.get(`/api/payments/${p.id}`);
        expect(res.body).toMatchObject({ status: 'failed', paidAt: null });
        expect(res.body.failReason).toMatch(/where 100 taka was asked/);
        expect((await row(p.id)).gatewayRaw).toEqual({ Status: 'Success' });
        expect(await balance(doctor)).toBe(0);
      },
    );

    it('⚕️ closed too early, paid after all: cancelled and failed rows are asked about again, and applied once', async () => {
      const { doctor, browser } = await setup();
      const a = await start(browser, { kind: 'sms', amount: 10 });
      const b = await start(browser, { kind: 'sms', amount: 20 });
      await back('cancel', a.id);
      await back('fail', b.id);
      expect(await row(a.id)).toMatchObject({
        status: 'cancelled',
        failReason: 'The payment was cancelled.',
      });
      expect(await row(b.id)).toMatchObject({
        status: 'failed',
        failReason: 'The payment did not go through.',
      });
      pay(a.merchantTxnId, 10);
      pay(b.merchantTxnId, 20);
      expect((await browser.get(`/api/payments/${a.id}`)).body).toMatchObject({
        status: 'paid',
        failReason: null,
      });
      // The admin screen puts this answer in the place of the list's row.
      const re = await adm.post(`/api/admin/payments/${b.id}/recheck`);
      expect(re.status).toBe(200);
      const listed = (await adm.get('/api/admin/payments')).body.find(
        (r: { id: string }) => r.id === b.id,
      );
      expect(re.body).toEqual(listed);
      expect(re.body).toMatchObject({
        id: b.id,
        status: 'paid',
        doctor: {
          id: doctor.id,
          name: doctor.name,
          displayName: null,
          email: doctor.email,
          mobile: doctor.mobile,
        },
      });
      await back('cancel', a.id);
      expect((await row(a.id)).status).toBe('paid');
      expect(await balance(doctor)).toBe(60);
    });

    it('coming back through "cancel" to a payment that WAS paid applies it', async () => {
      const { doctor, browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 10 });
      pay(p.merchantTxnId, 10);
      await back('cancel', p.id);
      expect((await row(p.id)).status).toBe('paid');
      expect(await balance(doctor)).toBe(20);
    });

    it('the gateway breaking leaves it waiting', async () => {
      const { browser } = await setup();
      const p = await start(browser, { kind: 'sms', amount: 10 });
      verdicts.set(p.merchantTxnId, new Error('boom'));
      expect((await browser.get(`/api/payments/${p.id}`)).body.status).toBe(
        'pending',
      );
      expect((await back('success', p.id)).headers.location).toContain(
        `payment=${p.id}`,
      );
    });

    it('an unknown payment goes back to the app as unknown', async () => {
      const res = await back('success', 'no-such-payment');
      expect([res.status, res.headers.location]).toEqual([
        302,
        'http://localhost:3100/settings/payment?payment=unknown',
      ]);
    });
  });

  describe('admin', () => {
    it('lists the payments with their doctor, newest first, by status; a doctor is refused', async () => {
      const { doctor, browser } = await setup();
      const a = await start(browser, { kind: 'sms', amount: 10 });
      const b = await start(browser, { kind: 'renew', months: 1 });
      pay(a.merchantTxnId, 10);
      await back('success', a.id);
      const mine = (body: Array<{ id: string; doctorId: string }>) =>
        body.filter((r) => r.doctorId === doctor.id).map((r) => r.id);
      const all = await adm.get('/api/admin/payments');
      expect(mine(all.body)).toEqual([b.id, a.id]);
      expect(all.body[0].doctor).toEqual({
        id: doctor.id,
        name: doctor.name,
        displayName: null,
        email: doctor.email,
        mobile: doctor.mobile,
      });
      expect(
        mine((await adm.get('/api/admin/payments?status=paid')).body),
      ).toEqual([a.id]);
      expect((await browser.get('/api/admin/payments')).status).toBe(403);
      expect(
        (await browser.post(`/api/admin/payments/${b.id}/recheck`)).status,
      ).toBe(403);
      expect(
        (await adm.post('/api/admin/payments/no-such/recheck')).status,
      ).toBe(404);
    });
  });

  describe('an account turned off', () => {
    const OFF = {
      statusCode: 402,
      code: 'SUBSCRIPTION_OFF',
      message:
        'This account is turned off because the subscription has ended. Renew it in Settings → Payment.',
    };

    it.each<[string, Partial<User>]>([
      [
        '⚕️ no end day recorded (every account of before)',
        { subscriptionEndsAt: null },
      ],
      [
        '⚕️ no end day and no fee',
        { subscriptionEndsAt: null, monthlyFee: null },
      ],
      [
        '⚕️ Free, its end day long past',
        { freeAccess: true, subscriptionEndsAt: endsIn(-400) },
      ],
      ['active', { subscriptionEndsAt: endsIn(20) }],
      ['the end day itself', { subscriptionEndsAt: endsIn(0) }],
      ['the fifth day after', { subscriptionEndsAt: endsIn(-5) }],
    ])('works: %s', async (_l, over) => {
      const { browser } = await setup(over);
      expect((await browser.get('/api/patients')).status).toBe(200);
    });

    it('the sixth day after: refused, but for what is needed to see it and pay', async () => {
      const { doctor, browser } = await setup({
        subscriptionEndsAt: endsIn(-6),
      });
      const refused = await browser.get('/api/patients');
      expect(refused.status).toBe(402);
      expect(refused.body).toEqual(OFF);
      expect(
        (await browser.post('/api/patients').send({ name: 'Made-up' })).status,
      ).toBe(402);
      expect((await browser.get('/api/sms/ledger')).status).toBe(402);
      for (const url of [
        '/api/payments/summary',
        '/api/sms/wallet',
        '/api/workstations',
        '/api/auth/me',
        '/api/users/me',
      ])
        expect([url, (await browser.get(url)).status]).toEqual([url, 200]);
      expect(
        (await browser.get('/api/payments/summary')).body.subscription.state,
      ).toBe('off');

      const p = await start(browser, { kind: 'renew', months: 1 });
      pay(p.merchantTxnId, 500);
      expect((await browser.get(`/api/payments/${p.id}`)).body.status).toBe(
        'paid',
      );
      expect((await browser.get('/api/patients')).status).toBe(200);
      expect(endsOnKey((await user(doctor)).subscriptionEndsAt)).toBe(
        addMonths(dayFromNow(0), 1),
      );
    });

    it("an assistant is judged by the practice's subscription, not their own", async () => {
      const off = await setup({ subscriptionEndsAt: endsIn(-6) });
      const on = await setup();
      const assistant = await makeDoctor(t.prisma, {
        subscriptionEndsAt: endsIn(-6),
      });
      await makeAssistantLink(t.prisma, off.doctor.id, assistant.id);
      await makeAssistantLink(t.prisma, on.doctor.id, assistant.id);
      const asst = await loginAs(t, assistant);
      const list = (ws?: string) =>
        asst.get('/api/patients').set(ws ? { [WS]: ws } : {});
      expect((await list(on.doctor.id)).status).toBe(200);
      expect((await list(off.doctor.id)).body).toEqual(OFF);
      expect((await list()).status).toBe(402);
      expect(
        (await asst.get('/api/payments/summary').set({ [WS]: off.doctor.id }))
          .body,
      ).toMatchObject({
        isOwner: false,
        subscription: { state: 'off' },
      });
      // A practice they are not in is still 403, off or not.
      const stranger = await setup({ subscriptionEndsAt: endsIn(-6) });
      expect((await list(stranger.doctor.id)).status).toBe(403);
    });

    it('an admin is never refused, and the admin moving the end day turns the account on', async () => {
      const admin = await makeAdmin(t.prisma);
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { subscriptionEndsAt: endsIn(-60) },
      });
      expect(
        (await (await loginAs(t, admin)).get('/api/patients')).status,
      ).toBe(200);
      const { doctor, browser } = await setup({
        subscriptionEndsAt: endsIn(-6),
      });
      expect((await browser.get('/api/patients')).status).toBe(402);
      await adm
        .patch(`/api/admin/users/${doctor.id}/settings`)
        .send({ subscriptionEndsOn: dayFromNow(1) });
      expect((await browser.get('/api/patients')).status).toBe(200);
    });

    it('the sign-in data keeps its shape', async () => {
      const { browser } = await setup({ subscriptionEndsAt: endsIn(5) });
      expect(
        Object.keys((await browser.get('/api/auth/me')).body).sort(),
      ).toEqual([
        'accountTier',
        'displayName',
        'email',
        'freeAccess',
        'id',
        'name',
        'role',
      ]);
    });
  });

  // The statement is taken from the file itself: what is tested is what is run.
  describe('manual-online-payment.sql: the old balances doubled', () => {
    const file = readFileSync(
      join(__dirname, '..', 'prisma', 'manual-online-payment.sql'),
      'utf8',
    );
    const statement =
      /-- begin:double-balances\r?\n([\s\S]+?)-- end:double-balances/.exec(
        file,
      )[1];
    const run = () => t.prisma.$executeRawUnsafe(statement);
    beforeEach(() =>
      t.prisma.$executeRawUnsafe(`COMMENT ON TABLE "Payment" IS NULL`),
    );

    it('once, with a ledger line; a second run, and SMS bought since, change nothing', async () => {
      const old = (await setup()).doctor;
      const empty = (await setup()).doctor;
      await t.prisma.smsWallet.createMany({
        data: [
          { doctorId: old.id, balance: 37 },
          { doctorId: empty.id, balance: 0 },
        ],
      });
      await t.prisma.smsLedger.create({
        data: { doctorId: old.id, delta: 37, reason: 'topup' },
      });

      await run();
      expect([await balance(old), await balance(empty)]).toEqual([74, 0]);
      const lines = await ledger(old);
      expect(lines.reduce((n, l) => n + l.delta, 0)).toBe(74);
      expect(lines.find((l) => l.reason === 'adjust')).toMatchObject({
        delta: 37,
        ref: 'rate-2026-12-23',
        note: 'Balance doubled: 1 SMS is now 0.50 taka',
      });
      expect(await ledger(empty)).toEqual([]);

      await t.prisma.smsWallet.update({
        where: { doctorId: empty.id },
        data: { balance: 200 },
      });
      await run();
      expect([await balance(old), await balance(empty)]).toEqual([74, 200]);
    });

    it('two runs at the same moment double once', async () => {
      const { doctor } = await setup();
      await t.prisma.smsWallet.create({
        data: { doctorId: doctor.id, balance: 5 },
      });
      await Promise.all([run(), run()]);
      expect(await balance(doctor)).toBe(10);
    });
  });
});

describe('online payment with no gateway set up', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
  });
  afterAll(async () => {
    await t.close();
  });

  it('503, no payment made; the summary says so; an admin cannot re-check', async () => {
    const doctor = await makeDoctor(t.prisma, { monthlyFee: 500 });
    const b = await loginAs(t, doctor);
    expect((await b.get('/api/payments/summary')).body.gatewayConfigured).toBe(
      false,
    );
    for (const body of [
      { kind: 'renew', months: 1 },
      { kind: 'sms', amount: 5 },
    ]) {
      const res = await b.post('/api/payments/checkout').send(body);
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({
        code: 'PAYMENT_NOT_CONFIGURED',
        message: 'Online payment is not set up yet. Please try again later.',
      });
    }
    expect(await t.prisma.payment.count()).toBe(0);
    const p = await t.prisma.payment.create({
      data: {
        doctorId: doctor.id,
        kind: 'sms',
        sms: 2,
        amount: 1,
        gateway: 'eps',
        merchantTxnId: '1234567890',
        createdById: doctor.id,
      },
    });
    const adm = await loginAs(t, await makeAdmin(t.prisma));
    expect((await adm.post(`/api/admin/payments/${p.id}/recheck`)).status).toBe(
      503,
    );
    expect((await b.get(`/api/payments/${p.id}`)).body.status).toBe('pending');
  });
});

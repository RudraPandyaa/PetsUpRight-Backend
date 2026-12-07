import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { Order, Payment, RequestContext } from '@vendure/core';
import { IciciTransaction } from '../src/plugins/icici-payment/entities/icici-transaction.entity';
import { IciciPaymentController } from '../src/plugins/icici-payment/icici-payment.controller';
import { secureHash } from '../src/plugins/icici-payment/icici-payment.crypto';
import { IciciPaymentService } from '../src/plugins/icici-payment/icici-payment.service';
import { IciciFields, IciciOptions } from '../src/plugins/icici-payment/icici-payment.types';

const options: IciciOptions = {
    enabled: true, environment: 'production', merchantId: 'mock-merchant', aggregatorId: '',
    secretKey: 'mock-key', saleUrl: '', commandUrl: '',
    callbackUrl: 'https://backend.example/payments/callback', returnUrl: 'https://store.example/payment/status',
    confirmedNotFoundCodes: ['P0039'],
};
const scope = { environment: options.environment, merchantId: options.merchantId, aggregatorId: '' };
const ctx = { channel: { token: 'channel' } } as RequestContext;

function signed(fields: IciciFields) {
    return { ...fields, secureHash: secureHash(fields, options.secretKey) };
}

function hosted(request: IciciFields) {
    return {
        merchantId: options.merchantId, merchantTxnNo: request.merchantTxnNo, responseCode: 'R1000',
        redirectURI: 'https://pgpay.icicibank.com/pg/api/v2/authRedirect', tranCtx: 'mock-context',
        showOTPCapturePage: 'N',
    };
}

function setup(existing: Partial<IciciTransaction>[] = [], state = 'ArrangingPayment', config = options,
    createdAt = () => new Date()) {
    const order = {
        id: 7, code: 'mock-order', totalWithTax: 12300, currencyCode: 'INR', state,
        customer: { emailAddress: 'mock@example.test', phoneNumber: '9000000000' }, shippingLines: [{}],
    } as Order;
    const rows = existing.map((row, index) => Object.assign(new IciciTransaction(), {
        id: index + 1, reference: String(index + 1).padStart(20, '0'), orderId: order.id, orderCode: order.code,
        amount: order.totalWithTax, channelToken: ctx.channel.token, createdAt: new Date(0),
        status: 'PENDING', paymentUrl: null, vendurePaymentId: null, manualReview: false, ...scope, ...row,
    }));
    const matches = (row: IciciTransaction, criteria: Record<string, any>) => Object.entries(criteria)
        .every(([key, value]) => {
            const actual = row[key as keyof IciciTransaction];
            if (value?.type === 'in') return value.value.includes(actual);
            if (value?.type === 'isNull') return actual === null;
            if (value?.type === 'raw') {
                assert.match(value.getSql('createdAt'), /createdAt <= LOCALTIMESTAMP - INTERVAL '30 minutes'/);
                return actual instanceof Date && actual.getTime() <= Date.now() - 30 * 60_000;
            }
            return actual === value;
        });
    const repo = {
        find: async ({ where }: { where: Record<string, unknown>[] }) =>
            rows.filter(row => where.some(criteria => matches(row, criteria))),
        findOne: async ({ where }: { where: Record<string, unknown> }) =>
            rows.findLast(row => matches(row, where)) ?? null,
        findOneBy: async (where: Record<string, unknown>) => rows.find(row => matches(row, where)) ?? null,
        existsBy: async (where: Record<string, unknown>) => rows.some(row => matches(row, where)),
        findOneByOrFail: async ({ id }: { id: number }) => {
            const row = rows.find(candidate => candidate.id === id);
            assert.ok(row);
            return row;
        },
        create: (row: Partial<IciciTransaction>) => row,
        save: async (row: Partial<IciciTransaction>) => {
            const created = Object.assign(new IciciTransaction(), {
                id: rows.length + 1, createdAt: createdAt(), paymentUrl: null, vendurePaymentId: null, manualReview: false, ...row,
            });
            rows.push(created);
            return created;
        },
        update: async (criteria: number | Record<string, unknown>, patch: Partial<IciciTransaction>) => {
            rows.filter(row => matches(row, typeof criteria === 'number' ? { id: criteria } : criteria))
                .forEach(row => Object.assign(row, patch));
        },
    };
    let settled: { id: number; amount: number } | null = null;
    let settlements = 0;
    let lock = Promise.resolve();
    const getRepository = (_ctx: unknown, entity: unknown) => entity === Order ? { findOne: async () => order }
        : entity === Payment ? { findOneBy: async () => settled, findOneByOrFail: async () => settled } : repo;
    const connection = {
        getRepository, rawConnection: { options: { type: 'postgres' }, getRepository: () => repo },
        withTransaction: (_ctx: unknown, perform: (tx: RequestContext) => Promise<unknown>) => {
            const next = lock.then(() => perform(ctx));
            lock = next.then(() => {}, () => {});
            return next;
        },
    };
    const methods = {
        getActivePaymentMethods: async () => [{ code: 'icici-payment', handler: { code: 'icici-payment' } }],
        getEligiblePaymentMethods: async () => [{ code: 'icici-payment', isEligible: true }],
        getMethodAndOperations: async () => ({ handler: { code: 'icici-payment' } }),
    };
    const orders = { addPaymentToOrder: async () => {
        settlements++;
        settled = { id: 99, amount: order.totalWithTax };
        return {};
    } };
    const service = new IciciPaymentService(connection as never, { create: async () => ctx } as never,
        orders as never, methods as never, config);
    return { service, order, rows, settlementCount: () => settlements };
}

test('opens hosted checkout on a signed production Sale response', async t => {
    const { service, order, rows } = setup();
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
        assert.equal(url.href, 'https://pgpay.icicibank.com/pg/api/v2/initiateSale');
        return Response.json(signed(hosted(JSON.parse(String(init.body)))));
    });
    const payment = await service.initiate(ctx, order);
    assert.equal(payment.status, 'INITIATED');
    assert.equal(new URL(payment.paymentUrl!).searchParams.get('tranCtx'), 'mock-context');
    assert.equal(rows[0].environment, 'production');
});

test('signs the current IST timestamp and omits an optional name that violates the Sale format', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T13:11:14Z') });
    const { service, order } = setup([], 'ArrangingPayment', options, () => new Date('2026-12-07T07:41:14Z'));
    Object.assign(order.customer!, { firstName: 'Example', lastName: "O'Name" });
    const request = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) =>
        Response.json(signed(hosted(JSON.parse(String(init.body))))));
    assert.equal((await service.initiate(ctx, order)).status, 'INITIATED');
    const body = JSON.parse(String(request.mock.calls[0].arguments[1].body));
    assert.equal(body.txnDate, '20261207184114');
    assert.equal('customerName' in body, false);
    assert.equal(body.secureHash, secureHash(body, options.secretKey));
});

test('preserves the UAT Sale endpoint and hosted redirect', async t => {
    const { service, order, rows } = setup([], 'ArrangingPayment', { ...options, environment: 'uat' });
    const base = 'https://pgpayuat.icicibank.com/tsp/pg/api/v2/';
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
        assert.equal(url.href, base + 'initiateSale');
        return Response.json(signed({ ...hosted(JSON.parse(String(init.body))), redirectURI: base + 'authRedirect' }));
    });
    assert.equal((await service.initiate(ctx, order)).status, 'INITIATED');
    assert.equal(rows[0].environment, 'uat');
});

for (const scenario of ['rejection', 'unsigned rejection', 'invalid signature', 'missing URL', 'timeout']) {
    test(`keeps ${scenario} pending without exposing a hosted URL`, async t => {
        const { service, order } = setup();
        t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
            const response = hosted(JSON.parse(String(init.body)));
            if (scenario === 'timeout') throw new DOMException('mock timeout', 'TimeoutError');
            if (scenario === 'invalid signature') return Response.json({ ...response, secureHash: '0'.repeat(64) });
            if (scenario === 'rejection') return Response.json(signed({ ...response, responseCode: 'P1006' }));
            if (scenario === 'unsigned rejection') return Response.json({ responseCode: 'P1006' });
            return Response.json(signed({ ...response, redirectURI: '' }));
        });
        const payment = await service.initiate(ctx, order);
        assert.equal(payment.status, 'PENDING');
        assert.equal(payment.paymentUrl, null);
        assert.equal(payment.initiationIncomplete, true);
    });
}

test('signed P0030 awaiting user action blocks another Sale for the same order', async t => {
    const { service, order, rows } = setup([{}]);
    const fetch = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        return Response.json(signed({
            merchantId: options.merchantId, merchantTxnNo: request.originalTxnNo, responseCode: 'P0030',
        }));
    });
    assert.equal((await service.initiate(ctx, order)).status, 'PENDING');
    assert.equal(rows.length, 1);
    assert.equal(fetch.mock.callCount(), 1);
    const request = JSON.parse(String(fetch.mock.calls[0].arguments[1].body));
    assert.equal(request.transactionType, 'STATUS');
});

test('uses a fresh reference only after an aged attempt is explicitly confirmed absent', async t => {
    const { service, order, rows } = setup([{}]);
    const previous = rows[0].reference;
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        if (request.transactionType === 'SALE') return Response.json(signed(hosted(request)));
        assert.equal(url.searchParams.get('reqType'), 'JSON');
        assert.equal(request.originalTxnNo, previous);
        assert.equal(request.secureHash, secureHash(request, options.secretKey));
        return Response.json(signed({
            merchantId: options.merchantId, merchantTxnNo: request.merchantTxnNo, originalTxnNo: previous, responseCode: 'P0039',
        }));
    });
    const payment = await service.initiate(ctx, order);
    assert.equal(rows[0].status, 'EXPIRED');
    assert.notEqual(payment.merchantTransactionId, previous);
    assert.equal(payment.status, 'INITIATED');
});

test('an unbound not-found response does not permit another Sale', async t => {
    const { service, order, rows } = setup([{}]);
    t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        assert.equal(request.transactionType, 'STATUS');
        return Response.json(signed({ merchantId: options.merchantId, responseCode: 'P0039' }));
    });
    assert.equal((await service.initiate(ctx, order)).status, 'PENDING');
    assert.equal(rows.length, 1);
});

test('concurrent checkout calls reserve a single Sale', async t => {
    const { service, order, rows } = setup();
    const fetch = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        if (request.transactionType === 'SALE') return Response.json(signed(hosted(request)));
        return Response.json(signed({
            merchantId: options.merchantId, merchantTxnNo: request.originalTxnNo, responseCode: 'P0030',
        }));
    });
    const payments = await Promise.all([service.initiate(ctx, order), service.initiate(ctx, order)]);
    assert.equal(rows.length, 1);
    const sales = fetch.mock.calls.filter(call => JSON.parse(String(call.arguments[1].body)).transactionType === 'SALE');
    assert.equal(sales.length, 1);
    assert.equal(payments[0].merchantTransactionId, payments[1].merchantTransactionId);
});

test('isolates legacy rows, UAT rows and rows for another merchant', async t => {
    const { service, order, rows } = setup([{ environment: null }, { environment: 'uat' }, { merchantId: 'another' }]);
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected gateway request'); });
    await service.reconcilePayments();
    await assert.rejects(service.initiate(ctx, order), /requires review/);
    for (const row of rows) {
        assert.equal(await service.find(ctx, row.reference), null);
        await assert.rejects(service.notify(signed({ merchantId: options.merchantId, merchantTxnNo: row.reference })),
            /not found/);
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test('flags a successful cancelled order once for manual review', async t => {
    const { service, rows, settlementCount } = setup([{ status: 'SUCCESS', gatewayId: 'gw1' }], 'Cancelled');
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected gateway request'); });
    await service.reconcilePayments();
    await service.reconcilePayments();
    assert.equal(rows[0].manualReview, true);
    assert.equal(rows[0].status, 'SUCCESS');
    assert.equal(settlementCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
});

test('callback and webhook replays share a single settlement', async t => {
    const { service, rows, settlementCount } = setup([{}]);
    const controller = new IciciPaymentController(service);
    t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        assert.equal(request.transactionType, 'STATUS');
        return Response.json(signed({
            merchantId: options.merchantId, merchantTxnNo: request.merchantTxnNo, originalTxnNo: request.originalTxnNo,
            responseCode: '000', txnResponseCode: '000', txnStatus: 'SUC', amount: '123.00', txnID: 'gw1',
        }));
    });
    const payload = signed({ merchantId: options.merchantId, merchantTxnNo: rows[0].reference });
    const [callback] = await Promise.all([controller.callback(payload), controller.webhook(payload)]);
    await controller.webhook(payload);
    assert.equal(new URL(callback.url).searchParams.get('merchantTransactionId'), rows[0].reference);
    assert.equal(settlementCount(), 1);
    assert.equal(rows[0].vendurePaymentId, '99');
});

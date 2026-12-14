import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EntityHydrator, RequestContext, TransactionalConnection } from '@vendure/core';
import { shiprocketFulfillmentHandler } from '../src/plugins/delivery-pincode/shiprocket-fulfillment.handler';
import { ShiprocketService } from '../src/plugins/delivery-pincode/services/shiprocket.service';

function fixture(
    awbs: Array<string | null>,
    assignment: () => Promise<unknown> = async () => ({}),
) {
    const calls: string[] = [];
    const stored = { shipmentId: null as number | null, shiprocketOrderId: null as number | null };
    let committed = false;
    const service = {
        createAdhocOrder: async () => {
            calls.push('create');
            return { shipment_id: 42, order_id: 12 };
        },
        getShipmentDetails: async (id: number) => {
            assert.equal(id, 42);
            assert.ok(committed, 'Shipment must be saved before checking the AWB');
            calls.push('details');
            return { id, order_id: 12, awb: awbs.shift() ?? null, courier: 'Recovered courier' };
        },
        getCourierOptions: async () => [{ courierId: 5, courierName: 'Selected courier' }],
        assignAwb: async (id: number, courierId: number) => {
            assert.equal(id, 42);
            assert.equal(courierId, 5);
            calls.push('assign');
            return assignment();
        },
        requestPickup: async (id: number) => {
            assert.equal(id, 42);
            calls.push('pickup');
            return { status: 'PICKUP_REQUESTED' };
        },
    };
    const query = {
        insert: () => query, values: () => query, orIgnore: () => query, execute: async () => undefined,
    };
    const repo = {
        createQueryBuilder: () => query,
        findOneOrFail: async () => ({ ...stored }),
        update: async (_: string, ids: object) => Object.assign(stored, ids),
    };
    const manager = { getRepository: () => repo };
    const connection = { rawConnection: {
        transaction: async (run: (m: typeof manager) => Promise<unknown>) => {
            const result = await run(manager);
            committed = true;
            return result;
        },
    } };
    const services = new Map<unknown, unknown>([
        [ShiprocketService, service],
        [EntityHydrator, { hydrate: async () => undefined }],
        [TransactionalConnection, connection],
    ]);
    const order = {
        code: 'ORDER1', createdAt: new Date(),
        shippingAddress: {
            phoneNumber: '9876543210', fullName: 'Test Customer', streetLine1: 'Test Street',
            city: 'Test City', postalCode: '380001', province: 'Gujarat', country: 'India',
        },
        customer: { emailAddress: 'test@example.com' },
        lines: [{ quantity: 1, unitPriceWithTax: 100, productVariant: { name: 'Product', sku: 'SKU' } }],
    };
    return {
        calls, stored,
        fulfill: () => shiprocketFulfillmentHandler.createFulfillment(
            RequestContext.empty(), [order as never], [], [],
        ),
        async init() {
            await shiprocketFulfillmentHandler.init({ get: (type: unknown) => services.get(type) } as never);
        },
    };
}

async function withPickupLocation(callback: () => Promise<void>) {
    const original = process.env.SHIPROCKET_PICKUP_LOCATION;
    process.env.SHIPROCKET_PICKUP_LOCATION = 'Test';
    try {
        await callback();
    } finally {
        if (original == null) delete process.env.SHIPROCKET_PICKUP_LOCATION;
        else process.env.SHIPROCKET_PICKUP_LOCATION = original;
    }
}

test('uses the existing shipment AWB before attempting assignment', async () => withPickupLocation(async () => {
    const flow = fixture(['00123']);
    await flow.init();
    const result = await flow.fulfill();
    assert.equal(result.trackingCode, '00123');
    assert.deepEqual(flow.calls, ['create', 'details', 'pickup']);
}));

test('uses the original assignment response when an AWB is present', async () => withPickupLocation(async () => {
    const flow = fixture([null], async () => ({
        awb_assign_status: 1, response: { data: { awb_code: '00124' } },
    }));
    await flow.init();
    assert.equal((await flow.fulfill()).trackingCode, '00124');
    assert.deepEqual(flow.calls, ['create', 'details', 'assign', 'pickup']);
}));

test('recovers the shipment AWB after a missing response or a request error', async () => withPickupLocation(async () => {
    for (const assign of [async () => ({}), async () => { throw new Error('Mock network failure'); }]) {
        const flow = fixture([null, '00125'], assign);
        await flow.init();
        assert.equal((await flow.fulfill()).trackingCode, '00125');
        assert.deepEqual(flow.calls, ['create', 'details', 'assign', 'details', 'pickup']);
    }
}));

test('preserves the shipment when no AWB is assigned and reuses it on retry', async () => withPickupLocation(async () => {
    const flow = fixture([null, null, '00126']);
    await flow.init();
    await assert.rejects(async () => flow.fulfill(), /Retry will reuse shipment 42/);
    assert.equal(flow.stored.shipmentId, 42);
    assert.equal((await flow.fulfill()).trackingCode, '00126');
    assert.deepEqual(flow.calls, ['create', 'details', 'assign', 'details', 'details', 'pickup']);
}));

test('requests the documented shipment details endpoint and accepts an already queued pickup', async t => {
    const service = new ShiprocketService();
    t.mock.method(service as any, 'getToken', async () => 'mock-token');
    const requested: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
        requested.push(options.method + ' ' + new URL(url).pathname);
        return options.method === 'GET'
            ? Response.json({ data: { id: 42, order_id: 12, awb: '00123', courier: 'Test courier' } })
            : Response.json({ message: 'Already in Pickup Queue.' }, { status: 400 });
    });
    assert.equal((await service.getShipmentDetails(42)).awb, '00123');
    assert.deepEqual(await service.requestPickup(42), { status: 'PICKUP_QUEUED' });
    assert.deepEqual(requested, ['GET /v1/external/shipments/42', 'POST /v1/external/courier/generate/pickup']);
});

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AdjustmentType, EntityHydrator, Order, OrderLine, RequestContext, ShippingMethod } from '@vendure/core';
import { ShiprocketService } from '../src/plugins/delivery-pincode/services/shiprocket.service';
import { manualDeliveryCalculator, shiprocketCalculator } from '../src/shipping/shipping-operations';

const ctx = RequestContext.empty();
const method = new ShippingMethod();
const manualFee = { name: 'fee', value: '10000' };
const minimum = (value: number) => ({ name: 'minimumOrderValueForFreeDelivery', value: String(value) });

function orderWithLine(netPrice: number, orderDiscount = 0) {
    return new Order({
        shippingAddress: { postalCode: '380001' },
        subTotalWithTax: 90_000,
        shippingWithTax: 10_000,
        lines: [new OrderLine({
            listPrice: netPrice,
            listPriceIncludesTax: false,
            quantity: 1,
            orderPlacedQuantity: 1,
            taxLines: [{ description: 'GST', taxRate: 25 }],
            adjustments: [{
                adjustmentSource: 'test-promotion', description: 'Order discount',
                type: AdjustmentType.DISTRIBUTED_ORDER_PROMOTION, amount: -orderDiscount,
            }],
        })],
    });
}

test('both calculators expose an editable currency threshold with a 50000 paise default', () => {
    for (const calculator of [manualDeliveryCalculator, shiprocketCalculator]) {
        const arg = calculator.args.minimumOrderValueForFreeDelivery;
        assert.equal(arg.type, 'int');
        assert.equal(arg.ui?.component, 'currency-form-input');
        assert.equal(arg.label?.[0]?.value, 'Minimum order value for free delivery');
        assert.equal(arg.defaultValue, 50_000);
    }
});

test('existing Manual Delivery configuration uses the default and excludes shipping from the threshold', async () => {
    const discounted = orderWithLine(42_000, 2_001);
    assert.equal(discounted.lines[0].proratedLinePriceWithTax, 49_999);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, discounted, [manualFee], method))?.price, 10_000);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, orderWithLine(42_000, 2_000), [manualFee], method))?.price, 0);
});

test('Manual Delivery uses the saved threshold and fee in minor units', async () => {
    const order = orderWithLine(40_000);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, order, [manualFee, minimum(50_001)], method))?.price, 10_000);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, order, [manualFee, minimum(49_999)], method))?.price, 0);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, order, [manualFee, minimum(0)], method))?.price, 0);
});

test('Shiprocket charges the quoted rate below the threshold and preserves courier metadata at zero shipping', async () => {
    const quote = { courierId: 9, courierName: 'Mock courier', rate: 85.42, estimatedDelivery: 'Tomorrow' };
    const pincodeChecks: string[] = [];
    let courierAvailable = true;
    const dependencies = new Map<unknown, unknown>([
        [EntityHydrator, { hydrate: async () => undefined }],
        [ShiprocketService, {
            getCourierOptions: async ({ deliveryPincode, weightKg, cod }: {
                deliveryPincode: string; weightKg: number; cod: boolean;
            }) => {
                pincodeChecks.push(deliveryPincode);
                assert.ok(weightKg > 0);
                assert.equal(cod, false);
                return courierAvailable ? [quote] : [];
            },
        }],
    ]);
    await shiprocketCalculator.init({ get: (type: unknown) => dependencies.get(type) } as never);

    const paid = await shiprocketCalculator.calculate(ctx, orderWithLine(39_999), [], method);
    const free = await shiprocketCalculator.calculate(ctx, orderWithLine(40_000), [], method);
    const overridden = await shiprocketCalculator.calculate(ctx, orderWithLine(40_000), [minimum(50_001)], method);
    assert.equal(paid?.price, 8_542);
    assert.equal(free?.price, 0);
    assert.equal(overridden?.price, 8_542);
    assert.deepEqual(free?.metadata, {
        deliveryType: 'shiprocket', courierId: 9, courierName: 'Mock courier', estimatedDelivery: 'Tomorrow',
    });
    courierAvailable = false;
    await assert.rejects(async () => shiprocketCalculator.calculate(ctx, orderWithLine(50_000), [], method), /No Shiprocket courier/);
    assert.deepEqual(pincodeChecks, ['380001', '380001', '380001', '380001']);
});

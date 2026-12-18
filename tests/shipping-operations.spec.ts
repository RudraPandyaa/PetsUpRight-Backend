import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CurrencyCode, EntityHydrator, Order, OrderLine, RequestContext, ShippingMethod } from '@vendure/core';
import { CartRewardsService } from '../src/plugins/cart-rewards/cart-rewards.service';
import { defaultRewards } from '../src/plugins/cart-rewards/cart-rewards.types';
import { DeliverablePincodeService } from '../src/plugins/delivery-pincode/services/deliverable-pincode.service';
import { ShiprocketService } from '../src/plugins/delivery-pincode/services/shiprocket.service';
import {
    manualDeliveryCalculator, manualDeliveryChecker, shiprocketCalculator, shiprocketChecker,
} from '../src/shipping/shipping-operations';

const ctx = RequestContext.empty();
const method = new ShippingMethod();
const manualFee = { name: 'fee', value: '10000' };

function orderWithSubtotal(listPrice: number, postalCode = '380001') {
    return new Order({
        currencyCode: CurrencyCode.INR,
        shippingAddress: { postalCode },
        shippingWithTax: 10000,
        lines: [new OrderLine({
            listPrice, listPriceIncludesTax: true, quantity: 1,
            orderPlacedQuantity: 1, taxLines: [], adjustments: [],
            productVariant: { name: 'Fixture', customFields: { shippingWeightGrams: 1000 } } as never,
        })],
    });
}

test('shipping calculators use centralized eligibility and preserve rate and serviceability', async () => {
    const settings = structuredClone(defaultRewards);
    const rewardService = new CartRewardsService(null as never, null as never, null as never);
    rewardService.get = async () => ({ settings, promotionId: null });
    const courier = { courierId: 9, courierName: 'Mock courier', rate: 85.42, estimatedDelivery: 'Tomorrow' };
    let quoted = 0;
    let courierAvailable = true;
    const dependencies = new Map<unknown, unknown>([
        [CartRewardsService, rewardService],
        [DeliverablePincodeService, {
            isValidIndianPincode: async (pin: string) => pin !== 'invalid',
            isManualDeliveryPincode: async (_ctx: RequestContext, pin: string) => pin === '380001',
        }],
        [EntityHydrator, { hydrate: async () => undefined }],
        [ShiprocketService, { getCourierOptions: async () => {
            quoted++;
            return courierAvailable ? [courier] : [];
        } }],
    ]);
    const injector = { get: (type: unknown) => dependencies.get(type) } as never;
    await manualDeliveryChecker.init(injector);
    await shiprocketChecker.init(injector);
    await manualDeliveryCalculator.init(injector);
    await shiprocketCalculator.init(injector);
    assert.ok(!('minimumOrderValueForFreeDelivery' in manualDeliveryCalculator.args));
    assert.ok(!('minimumOrderValueForFreeDelivery' in shiprocketCalculator.args));
    for (const [subtotal, fee] of [[49900, 10000], [50000, 0], [50100, 0], [170000, 0]]) {
        const order = orderWithSubtotal(subtotal);
        // Persisted legacy values are ignored.
        const args = [manualFee, { name: 'minimumOrderValueForFreeDelivery', value: '1' }];
        assert.equal((await manualDeliveryCalculator.calculate(ctx, order, args, method))?.price, fee);
        const delivery = await shiprocketCalculator.calculate(ctx, order, [], method);
        assert.equal(delivery?.price, fee ? 8542 : 0);
        assert.deepEqual(delivery?.metadata, {
            deliveryType: 'shiprocket', courierId: 9, courierRate: 85.42, courierName: 'Mock courier', estimatedDelivery: 'Tomorrow',
        });
    }
    settings.freeDelivery.minimum = 99900;
    assert.equal((await manualDeliveryCalculator.calculate(ctx, orderWithSubtotal(50000), [manualFee], method))?.price, 10000);
    // Free delivery off: each delivery type charges its own Cart Rewards fee, at any cart value.
    settings.freeDelivery.enabled = false;
    settings.deliveryFees = { manual: 4000, partner: 9900 };
    const high = orderWithSubtotal(170000);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, high, [{ name: 'fee', value: '7000' }], method))?.price, 4000);
    assert.equal((await shiprocketCalculator.calculate(ctx, high, [], method))?.price, 9900);
    assert.equal((await manualDeliveryCalculator.calculate(ctx, orderWithSubtotal(100), [manualFee], method))?.price, 4000);
    settings.deliveryFees = { manual: 0, partner: 0 };
    assert.equal((await shiprocketCalculator.calculate(ctx, high, [], method))?.price, 0);

    assert.equal(await manualDeliveryChecker.check(ctx, orderWithSubtotal(170000, 'invalid'), [], method), false);
    assert.equal(await shiprocketChecker.check(ctx, orderWithSubtotal(170000, 'invalid'), [], method), false);
    assert.equal(quoted, 6);
    courierAvailable = false;
    assert.equal(await shiprocketChecker.check(ctx, orderWithSubtotal(170000, '400001'), [], method), false);
    await assert.rejects(async () => shiprocketCalculator.calculate(ctx, high, [], method), /No Shiprocket courier/);
});

import {
    EntityHydrator,
    Injector,
    LanguageCode,
    Order,
    RequestContext,
    ShippingCalculator,
    ShippingEligibilityChecker,
} from '@vendure/core';

import { DeliverablePincodeService } from '../plugins/delivery-pincode/services/deliverable-pincode.service';
import { ShiprocketService } from '../plugins/delivery-pincode/services/shiprocket.service';

import { CartRewardsService } from '../plugins/cart-rewards/cart-rewards.service';
import { MissingShippingWeightError, orderLinesShippingGrams } from './shipping-weight';

let cartRewards: CartRewardsService;
let pincodeService: DeliverablePincodeService;
let shiprocketService: ShiprocketService;
let entityHydrator: EntityHydrator;

async function getWeightKg(
    ctx: RequestContext,
    order: Order,
): Promise<number | undefined> {
    await entityHydrator.hydrate(ctx, order, {
        relations: ['lines', 'lines.productVariant'],
    });

    if (!order.lines?.length) return undefined;

    // Same weight the Shiprocket order will use; none when an item has no
    // weight (checkout then shows which product needs one)
    try {
        const totalGrams = orderLinesShippingGrams(order.lines);
        return totalGrams > 0 ? totalGrams / 1000 : undefined;
    } catch (error) {
        if (error instanceof MissingShippingWeightError) return undefined;
        throw error;
    }
}

async function isManualDeliveryOrder(
    ctx: RequestContext,
    order: Order,
): Promise<boolean> {
    return pincodeService.isManualDeliveryPincode(
        ctx,
        order.shippingAddress?.postalCode,
    );
}

export const manualDeliveryChecker = new ShippingEligibilityChecker({
    code: 'ahmedabad-manual-checker',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Pincodes configured for manual delivery',
        },
    ],
    args: {},
    init(injector: Injector) {
        pincodeService = injector.get(DeliverablePincodeService);
    },
    check: async (ctx, order) => {
        const pincode = order.shippingAddress?.postalCode;

        return (
            (await pincodeService.isValidIndianPincode(pincode)) &&
            (await isManualDeliveryOrder(ctx, order))
        );
    },
});

export const shiprocketChecker = new ShippingEligibilityChecker({
    code: 'shiprocket-serviceability-checker',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Shiprocket courier available for the address and cart weight',
        },
    ],
    args: {},
    init(injector: Injector) {
        pincodeService = injector.get(DeliverablePincodeService);
        shiprocketService = injector.get(ShiprocketService);
        entityHydrator = injector.get(EntityHydrator);
    },
    check: async (ctx, order) => {
        try {
            const pincode = order.shippingAddress?.postalCode;

            if (!(await pincodeService.isValidIndianPincode(pincode))) {
                return false;
            }

            if (await isManualDeliveryOrder(ctx, order)) return false;

            const weightKg = await getWeightKg(ctx, order);

            if (!pincode || !weightKg) return false;

            const couriers = await shiprocketService.getCourierOptions({
                deliveryPincode: pincode,
                weightKg,
                cod: false,
            });

            return couriers.length > 0;
        } catch (error) {
            console.error('[Shiprocket eligibility checker failed]', {
                pincode: order.shippingAddress?.postalCode,
                error: error instanceof Error ? error.message : error,
            });

            return false;
        }
    },
});

export const manualDeliveryCalculator = new ShippingCalculator({
    code: 'ahmedabad-manual-calculator',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Manual delivery fee. Free delivery is managed in Marketing > Cart Rewards.',
        },
    ],
    args: {
        fee: {
            type: 'int',
            ui: { component: 'currency-form-input' },
            label: [
                {
                    languageCode: LanguageCode.en,
                    value: 'Manual delivery fee',
                },
            ],
        },
    },
    init(injector: Injector) {
        cartRewards = injector.get(CartRewardsService);
    },
    calculate: async (ctx, order, args) => ({
        price: await cartRewards.deliveryCharge(ctx, order, 'manual', args.fee),
        priceIncludesTax: false,
        taxRate: 0,
        metadata: { deliveryType: 'manual' },
    }),
});

export const shiprocketCalculator = new ShippingCalculator({
    code: 'shiprocket-rate-calculator',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Lowest available Shiprocket courier rate. Free delivery is managed in Marketing > Cart Rewards.',
        },
    ],
    args: {},
    init(injector: Injector) {
        shiprocketService = injector.get(ShiprocketService);
        entityHydrator = injector.get(EntityHydrator);
    },
    calculate: async (ctx, order) => {
        const pincode = order.shippingAddress?.postalCode;
        const weightKg = await getWeightKg(ctx, order);

        if (!pincode || !weightKg) {
            throw new Error('Shipping address or product shipping weight is missing.');
        }

        const couriers = await shiprocketService.getCourierOptions({
            deliveryPincode: pincode,
            weightKg,
            cod: false,
        });

        const cheapest = couriers[0];

        if (!cheapest) {
            throw new Error('No Shiprocket courier is available for this address.');
        }

        return {
            // The courier is still quoted so the shipment gets one booked.
            price: await cartRewards.deliveryCharge(ctx, order, 'partner', Math.round(cheapest.rate * 100)),
            priceIncludesTax: false,
            taxRate: 0,
            metadata: {
                deliveryType: 'shiprocket',
                courierId: cheapest.courierId,
                courierRate: cheapest.rate,
                courierName: cheapest.courierName,
                estimatedDelivery: cheapest.estimatedDelivery,
            },
        };
    },
});

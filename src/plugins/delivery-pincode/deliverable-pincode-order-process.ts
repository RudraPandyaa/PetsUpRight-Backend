import {
    EntityHydrator,
    Injector,
    OrderProcess,
    OrderState,
} from '@vendure/core';

import {
    DeliverablePincodeService,
    normalizePincode,
} from './services/deliverable-pincode.service';
import { ShiprocketService } from './services/shiprocket.service';
import { MissingShippingWeightError, orderLinesShippingGrams } from '../../shipping/shipping-weight';

let pincodes: DeliverablePincodeService;
let shiprocket: ShiprocketService;
let entityHydrator: EntityHydrator;

export const deliverablePincodeOrderProcess: OrderProcess<OrderState> = {
    init(injector: Injector) {
        pincodes = injector.get(DeliverablePincodeService);
        shiprocket = injector.get(ShiprocketService);
        entityHydrator = injector.get(EntityHydrator);
    },

    async onTransitionStart(_fromState, toState, { ctx, order }) {
        if (toState !== 'ArrangingPayment' || ctx.apiType !== 'shop') {
            return;
        }

        const pincode = normalizePincode(
            order.shippingAddress?.postalCode,
        );

        if (!pincode) {
            return 'Please add a shipping address with a pincode.';
        }

        let isValidIndianPincode: boolean;

        try {
            isValidIndianPincode =
                await pincodes.isValidIndianPincode(pincode);
        } catch {
            return 'We could not verify this pincode right now. Please try again.';
        }

        if (!isValidIndianPincode) {
            return 'Please enter a valid Indian 6-digit pincode.';
        }

        // Ensure variant custom fields, including shippingWeightGrams, are loaded.
        await entityHydrator.hydrate(ctx, order, {
            relations: ['lines', 'lines.productVariant'],
        });

        // Pincodes configured in the admin are delivered manually.
        if (await pincodes.isManualDeliveryPincode(ctx, pincode)) {
            return;
        }

        const lines = order.lines ?? [];

        if (!lines.length) {
            return 'Your cart is empty.';
        }

        // The weight the Shiprocket order will be created with
        let totalWeightGrams: number;

        try {
            totalWeightGrams = orderLinesShippingGrams(lines);
        } catch (error) {
            if (error instanceof MissingShippingWeightError) {
                return `Shipping weight is missing for ${error.variantNames.map(name => `"${name}"`).join(', ')}. Please contact support.`;
            }
            throw error;
        }

        try {
            const couriers = await shiprocket.getCourierOptions({
                deliveryPincode: pincode,
                weightKg: totalWeightGrams / 1000,
                // Checkout currently uses online payment.
                cod: false,
            });

            if (!couriers.length) {
                return `Shiprocket has no courier service for pincode ${pincode}.`;
            }
        } catch {
            return 'We could not verify delivery right now. Please try again.';
        }
    },
};
import {
    EntityHydrator,
    FulfillmentHandler,
    Injector,
    LanguageCode,
    Order,
    TransactionalConnection,
} from '@vendure/core';
import { ShiprocketShipment } from './entities/shiprocket-shipment.entity';
import {
    ShiprocketAdhocOrderPayload,
    ShiprocketService,
} from './services/shiprocket.service';

let shiprocketService: ShiprocketService;
let entityHydrator: EntityHydrator;
let connection: TransactionalConnection;

async function getOrCreateShipment(payload: ShiprocketAdhocOrderPayload) {
    // Commit the provider IDs independently of Vendure's fulfillment transaction,
    // which can roll back if AWB assignment or pickup fails.
    return connection.rawConnection.transaction(async manager => {
        const repo = manager.getRepository(ShiprocketShipment);
        const orderCode = payload.order_id;
        await repo.createQueryBuilder().insert().values({ orderCode }).orIgnore().execute();
        const shipment = await repo.findOneOrFail({
            where: { orderCode },
            lock: { mode: 'pessimistic_write' },
        });
        if (shipment.shipmentId != null && shipment.shiprocketOrderId != null) {
            return { shipmentId: shipment.shipmentId, shiprocketOrderId: shipment.shiprocketOrderId };
        }
        const created = await shiprocketService.createAdhocOrder(payload);
        const shipmentId = Number(created.shipment_id);
        const shiprocketOrderId = Number(created.order_id);
        if (![shipmentId, shiprocketOrderId].every(id => Number.isSafeInteger(id) && id > 0)) {
            throw new Error('Shiprocket returned invalid shipment IDs.');
        }
        await repo.update(orderCode, { shipmentId, shiprocketOrderId });
        return { shipmentId, shiprocketOrderId };
    });
}

function trackingNumber(value: unknown): string | undefined {
    if (typeof value === 'string') return value.trim() || undefined;
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
}

const requiredValue = (value: unknown, label: string): string => {
    const result = String(value ?? '').trim();
    if (!result) {
        throw new Error(`Missing ${label} for Shiprocket shipment.`);
    }
    return result;
};

const positiveNumber = (
    value: string | undefined,
    fallback: number,
    label: string,
): number => {
    const result = value?.trim() ? Number(value) : fallback;
    if (!Number.isFinite(result) || result <= 0) {
        throw new Error(`${label} must be a positive number.`);
    }
    return result;
};

const rupees = (minorUnits: number): number =>
    Math.round((minorUnits / 100) * 100) / 100;

async function buildShiprocketPayload(
    order: Order,
): Promise<{ payload: ShiprocketAdhocOrderPayload; weightKg: number }> {
    const address = order.shippingAddress as any;
    const billingAddress = (order.billingAddress as any) ?? address;
    const email = order.customer?.emailAddress;

    if (!address) {
        throw new Error('Shipping address is missing.');
    }

    const phone = requiredValue(
        address.phoneNumber ?? billingAddress.phoneNumber,
        'customer phone',
    );
    const customerEmail = requiredValue(email, 'customer email');

    const lines = order.lines ?? [];
    if (!lines.length) {
        throw new Error('Cannot create a Shiprocket shipment for an empty order.');
    }
    
    
    const defaultWeightGrams = positiveNumber(
        process.env.SHIPROCKET_DEFAULT_WEIGHT_GRAMS,
        500,
        'SHIPROCKET_DEFAULT_WEIGHT_GRAMS',
    );
    let totalWeightGrams = 0;

    const orderItems = lines.map(line => {
        const variant = line.productVariant as any;
        const customFields = variant?.customFields ?? {};
        const variantWeightGrams = Number(customFields.shippingWeightGrams);

        const grams =
            Number.isFinite(variantWeightGrams) && variantWeightGrams > 0
                ? variantWeightGrams
                : defaultWeightGrams;

        totalWeightGrams += grams * line.quantity;

        return {
            name: requiredValue(variant?.name, 'product name'),
            sku: requiredValue(variant?.sku, 'product SKU'),
            units: line.quantity,
            selling_price: rupees(line.unitPriceWithTax),
            ...(customFields.hsnCode
                ? { hsn: String(customFields.hsnCode) }
                : {}),
        };
    });

    const weightKg = totalWeightGrams / 1000;
    const subTotal = Math.round(
        orderItems.reduce(
            (sum, item) => sum + item.selling_price * item.units,
            0,
        ) * 100,
    ) / 100;

    // Temporary parcel dimensions for initial testing.
    // Set these to the packed parcel measurements before live shipping.
    const length = positiveNumber(
        process.env.SHIPROCKET_DEFAULT_LENGTH_CM,
        10,
        'SHIPROCKET_DEFAULT_LENGTH_CM',
    );
    const breadth = positiveNumber(
        process.env.SHIPROCKET_DEFAULT_BREADTH_CM,
        10,
        'SHIPROCKET_DEFAULT_BREADTH_CM',
    );
    const height = positiveNumber(
        process.env.SHIPROCKET_DEFAULT_HEIGHT_CM,
        10,
        'SHIPROCKET_DEFAULT_HEIGHT_CM',
    );

    const customer = order.customer as any;

    const fullName = String(
        billingAddress.fullName ??
            address.fullName ??
            [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') ??
            '',
    ).trim();

        const nameParts = fullName.split(/\s+/).filter(Boolean);

        const firstName = requiredValue(
            billingAddress.firstName ??
                address.firstName ??
                customer?.firstName ??
                nameParts[0],
            'customer first name',
        );

        const lastName = String(
            billingAddress.lastName ??
                address.lastName ??
                customer?.lastName ??
                nameParts.slice(1).join(' ') ??
                '',
        ).trim();

        const shippingFirstName = requiredValue(
            address.firstName ?? nameParts[0] ?? firstName,
            'shipping first name',
        );

        const shippingLastName = String(
            address.lastName ?? nameParts.slice(1).join(' ') ?? lastName,
        ).trim();

    const payload: ShiprocketAdhocOrderPayload = {
        order_id: order.code,
        order_date: new Date(order.createdAt).toISOString().slice(0, 10),
        pickup_location: requiredValue(
            process.env.SHIPROCKET_PICKUP_LOCATION,
            'SHIPROCKET_PICKUP_LOCATION',
        ),

        billing_customer_name: firstName,
        billing_last_name: String(
            billingAddress.lastName ?? address.lastName ?? '',
        ),
        billing_address: requiredValue(
            billingAddress.streetLine1 ?? address.streetLine1,
            'billing address',
        ),
        billing_address_2: String(
            billingAddress.streetLine2 ?? address.streetLine2 ?? '',
        ),
        billing_city: requiredValue(
            billingAddress.city ?? address.city,
            'billing city',
        ),
        billing_pincode: requiredValue(
            billingAddress.postalCode ?? address.postalCode,
            'billing pincode',
        ),
        billing_state: requiredValue(
            billingAddress.province ?? address.province,
            'billing state',
        ),
        billing_country: requiredValue(
            billingAddress.country ?? address.country,
            'billing country',
        ),
        billing_email: customerEmail,
        billing_phone: phone,

        shipping_is_billing: false,
        shipping_customer_name: shippingFirstName,
        shipping_last_name: String(address.lastName ?? ''),
        shipping_address: requiredValue(
            address.streetLine1,
            'shipping address',
        ),
        shipping_address_2: String(address.streetLine2 ?? ''),
        shipping_city: requiredValue(address.city, 'shipping city'),
        shipping_pincode: requiredValue(
            address.postalCode,
            'shipping pincode',
        ),
        shipping_state: requiredValue(address.province, 'shipping state'),
        shipping_country: requiredValue(address.country, 'shipping country'),
        shipping_email: customerEmail,
        shipping_phone: phone,

        order_items: orderItems,
        payment_method: 'Prepaid',
        sub_total: subTotal,

        length,
        breadth,
        height,
        weight: weightKg,
    };

    return { payload, weightKg };
}

export const shiprocketFulfillmentHandler = new FulfillmentHandler({
    code: 'shiprocket-fulfillment',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Shiprocket fulfillment',
        },
    ],
    args: {},

    init(injector: Injector) {
        shiprocketService = injector.get(ShiprocketService);
        entityHydrator = injector.get(EntityHydrator);
        connection = injector.get(TransactionalConnection);
    },

    createFulfillment: async (ctx, orders) => {
        let stage = 'validating order';
        let savedShipmentId: number | undefined;

        try {
            const order = orders[0];
            if (!order) {
                throw new Error('No order was provided for fulfillment.');
            }

            stage = 'hydrating order';
            await entityHydrator.hydrate(ctx, order, {
                relations: ['lines', 'lines.productVariant', 'customer'],
            });

            stage = 'building Shiprocket payload';
            const { payload, weightKg } = await buildShiprocketPayload(order);

            const deliveryPincode = requiredValue(
                payload.shipping_pincode,
                'shipping pincode',
            );

            stage = 'loading or creating Shiprocket shipment';
            const { shipmentId, shiprocketOrderId } = await getOrCreateShipment(payload);
            savedShipmentId = shipmentId;

            const readDetails = async () => {
                const details = await shiprocketService.getShipmentDetails(shipmentId);
                if (Number(details.order_id) !== shiprocketOrderId) {
                    throw new Error('Shiprocket shipment belongs to a different order.');
                }
                return details;
            };

            stage = 'checking existing AWB';
            const details = await readDetails();
            let awb = trackingNumber(details.awb);
            let courierName = details.courier;
            if (!awb) {
                stage = 'checking courier availability';
                const [courier] = await shiprocketService.getCourierOptions({ deliveryPincode, weightKg, cod: false });
                if (!courier) throw new Error('No Shiprocket courier is available.');

                stage = 'assigning AWB';
                try {
                    const result = await shiprocketService.assignAwb(shipmentId, courier.courierId) as {
                        awb_assign_status?: number;
                        response?: { data?: { awb_code?: string; courier_name?: string } };
                    };
                    if (result.awb_assign_status !== 0) {
                        awb = trackingNumber(result.response?.data?.awb_code);
                        courierName = result.response?.data?.courier_name ?? courier.courierName;
                    }
                } catch {
                    // A transport or provider error can still leave the shipment with an assigned AWB.
                }
                if (!awb) {
                    stage = 'recovering AWB from shipment details';
                    const recovered = await readDetails();
                    awb = trackingNumber(recovered.awb);
                    courierName = recovered.courier;
                }
            }
            if (!awb) throw new Error('Shiprocket has not assigned an AWB.');

            stage = 'requesting pickup';
            const pickupResult = await shiprocketService.requestPickup(shipmentId);

            const pickupStatus =
                typeof pickupResult.status === 'string'
                    ? pickupResult.status
                    : 'PICKUP_REQUESTED';

            return {
                method: 'Shiprocket',
                trackingCode: awb,
                customFields: {
                    shiprocketOrderId: String(shiprocketOrderId),
                    shiprocketShipmentId: String(shipmentId),
                    shiprocketAwbCode: awb,
                    shiprocketCourierName: courierName,
                    shiprocketStatus: pickupStatus,
                },
            };
        } catch {
            console.error(
                `[Shiprocket fulfillment failed at: ${stage}]`,
                savedShipmentId == null ? 'No shipment ID recorded.' : `Shipment ID: ${savedShipmentId}.`,
            );
            throw new Error(
                savedShipmentId == null
                    ? `Shiprocket fulfillment failed while ${stage}.`
                    : `Shiprocket fulfillment failed while ${stage}. Retry will reuse shipment ${savedShipmentId}.`,
            );
        }
    },
});

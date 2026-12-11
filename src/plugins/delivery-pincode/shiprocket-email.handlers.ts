import {
    Fulfillment,
    FulfillmentStateTransitionEvent,
    TransactionalConnection,
} from '@vendure/core';
import { EmailEventListener } from '@vendure/email-plugin';

export function matchesFulfillmentEmailTransition(
    fromState: string,
    toState: string,
    targetState: 'Shipped' | 'Delivered',
): boolean {
    if (targetState === 'Shipped') {
        return fromState === 'Created' && toState === 'Pending';
    }
    return toState === 'Delivered';
}

function createShiprocketEmailHandler(
    templateType: 'shiprocket-shipped' | 'shiprocket-delivered',
    targetState: 'Shipped' | 'Delivered',
    subject: string,
) {
    return new EmailEventListener(templateType)
        .on(FulfillmentStateTransitionEvent)
        .filter(event => {
            const matches = matchesFulfillmentEmailTransition(
                event.fromState,
                event.toState,
                targetState,
            );

            console.info('[Fulfillment email filter]', {
                templateType,
                fromState: event.fromState,
                toState: event.toState,
                handlerCode: event.fulfillment.handlerCode,
                matches,
            });

            return matches;
        })
        .loadData(async ({ event, injector }) => {
            const connection = injector.get(TransactionalConnection);
            const fulfillment = await connection.getEntityOrThrow(
                event.ctx,
                Fulfillment,
                event.fulfillment.id,
                {
                    relations: [
                        'orders',
                        'orders.customer',
                        'orders.shippingLines',
                        'orders.shippingLines.shippingMethod',
                    ],
                },
            );

            const order = fulfillment.orders?.[0];
            const email = order?.customer?.emailAddress;

            if (!order || !email) {
                throw new Error(
                    `Order or customer email missing for fulfillment ${fulfillment.id}.`,
                );
            }

            console.info('[Fulfillment email prepared]', {
                templateType,
                orderCode: order.code,
                hasRecipient: !!email,
            });

            const shiprocketFields = fulfillment.customFields as unknown as {
                shiprocketAwbCode?: string | null;
                shiprocketCourierName?: string | null;
                shiprocketStatus?: string | null;
            };

            const shippingMethodName =
                (order.shippingLines ?? [])
                    .map(line => line.shippingMethod?.name)
                    .filter(Boolean)
                    .join(', ') || '';

            const awb =
                fulfillment.trackingCode?.trim() ||
                shiprocketFields.shiprocketAwbCode?.trim() ||
                '';

            const courierName =
                shiprocketFields.shiprocketCourierName?.trim() ||
                fulfillment.method?.trim() ||
                shippingMethodName ||
                'Standard Delivery';

            const isLiveShiprocket =
                fulfillment.handlerCode === 'shiprocket-fulfillment';

            return {
                recipient: email,
                order: { code: order.code },
                fulfillment: {
                    trackingCode: awb || 'Not assigned',
                    trackingUrl:
                        awb && isLiveShiprocket
                            ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`
                            : undefined,
                    method: fulfillment.method || courierName,
                    state: fulfillment.state,
                    customFields: {
                        shiprocketAwbCode: shiprocketFields.shiprocketAwbCode ?? '',
                        shiprocketCourierName: courierName,
                        shiprocketStatus: shiprocketFields.shiprocketStatus ?? '',
                    },
                },
            };
        })
        .setRecipient(event => event.data.recipient)
        .setFrom('{{ fromAddress }}')
        .setSubject(subject)
        .setTemplateVars(event => ({
            order: event.data.order,
            fulfillment: event.data.fulfillment,
        }));
}

export const shiprocketEmailHandlers = [
    createShiprocketEmailHandler(
        'shiprocket-shipped',
        'Shipped',
        'Your order {{ order.code }} has shipped',
    ),
    createShiprocketEmailHandler(
        'shiprocket-delivered',
        'Delivered',
        'Your order {{ order.code }} has been delivered',
    ),
];

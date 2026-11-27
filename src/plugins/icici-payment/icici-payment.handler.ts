import { LanguageCode, PaymentMethodHandler } from '@vendure/core';
import { IciciPaymentService } from './icici-payment.service';
import { ICICI_METHOD } from './icici-payment.types';

let service: IciciPaymentService;

export const iciciPaymentHandler = new PaymentMethodHandler({
    code: ICICI_METHOD,
    description: [{ languageCode: LanguageCode.en, value: 'ICICI hosted checkout' }],
    args: {},
    init(injector) {
        service = injector.get(IciciPaymentService);
    },
    async createPayment(ctx, order, amount) {
        const sale = service.verifiedSettlement(ctx);
        if (!sale || String(sale.orderId) !== String(order.id) || sale.orderCode !== order.code ||
            amount !== sale.amount || order.currencyCode !== 'INR' || !sale.gatewayId) {
            return { amount, state: 'Declined', errorMessage: 'A verified ICICI sale is required' };
        }
        return {
            amount, state: 'Settled', transactionId: sale.gatewayId,
            metadata: { merchantTransactionId: sale.reference },
        };
    },
    async settlePayment() {
        return { success: false, errorMessage: 'ICICI settlement requires a verified sale' };
    },
});

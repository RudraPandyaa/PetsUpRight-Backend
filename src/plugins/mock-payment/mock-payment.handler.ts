import {
    CreatePaymentResult,
    CreateRefundResult,
    LanguageCode,
    PaymentMethodHandler,
    SettlePaymentResult,
} from '@vendure/core';

/** Handled by the mock payment method used for local development. */
export const MOCK_PAYMENT_METHOD = 'mock-payment';

/**
 * Mock payments are only available when explicitly enabled for a local,
 * non-production environment.
 */
export function isMockPaymentEnabled(): boolean {
    const mode = (process.env.PAYMENT_MODE ?? '').trim().toLowerCase();
    const isProduction =
        (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production' ||
        (process.env.APP_ENV ?? '').trim().toLowerCase() === 'production';
    return mode === 'mock' && !isProduction;
}

export function isMockPaymentMode(): boolean {
    return (process.env.PAYMENT_MODE ?? '').trim().toLowerCase() === 'mock';
}

/**
 * Saves a settled payment without contacting ICICI, Razorpay or any other
 * external gateway. Only registered when {@link isMockPaymentEnabled} is true.
 */
export const mockPaymentHandler = new PaymentMethodHandler({
    code: MOCK_PAYMENT_METHOD,
    description: [{ languageCode: LanguageCode.en, value: 'Mock payment (local development only)' }],
    args: {},
    createPayment: (ctx, order, amount): CreatePaymentResult => ({
        amount,
        state: 'Settled',
        transactionId: `MOCK-${order.code}`,
        metadata: {
            mockPayment: true,
            public: { mockPayment: true },
        },
    }),
    settlePayment: async (): Promise<SettlePaymentResult> => ({ success: true }),
    createRefund: async (): Promise<CreateRefundResult> => ({
        state: 'Settled',
        metadata: { mockPayment: true },
    }),
});

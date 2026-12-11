import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
    ConfigService,
    LanguageCode,
    Order,
    OrderService,
    PaymentMethod,
    PaymentMethodService,
    ProcessContext,
    RequestContext,
    RequestContextService,
    TransactionalConnection,
    isGraphQlErrorResult,
} from '@vendure/core';
import { randomBytes } from 'node:crypto';

import { MOCK_PAYMENT_METHOD, isMockPaymentEnabled, isMockPaymentMode } from './mock-payment.handler';

interface MockPaymentResult {
    merchantTransactionId: string;
    status: 'SUCCESS';
    paymentUrl: null;
    initiationIncomplete: boolean;
    manualReview: boolean;
    gatewayRejected: boolean;
}

@Injectable()
export class MockPaymentService implements OnApplicationBootstrap {
    private readonly logger = new Logger(MockPaymentService.name);

    constructor(
        private readonly connection: TransactionalConnection,
        private readonly contexts: RequestContextService,
        private readonly orders: OrderService,
        private readonly methods: PaymentMethodService,
        private readonly config: ConfigService,
        private readonly processContext: ProcessContext,
    ) {}

    isEnabled(): boolean {
        return isMockPaymentEnabled();
    }

    async onApplicationBootstrap() {
        if (isMockPaymentMode() && !this.isEnabled()) {
            this.logger.error('PAYMENT_MODE=mock is ignored because the application is running in production.');
            return;
        }
        if (!this.isEnabled() || this.processContext.isWorker) {
            return;
        }

        const ctx = await this.contexts.create({ apiType: 'admin' });
        const repo = this.connection.rawConnection.getRepository(PaymentMethod);
        const existing = await repo.findOneBy({ code: MOCK_PAYMENT_METHOD });
        if (existing) {
            if (!existing.enabled) {
                existing.enabled = true;
                await repo.save(existing);
            }
            return;
        }

        await this.methods.create(ctx, {
            code: MOCK_PAYMENT_METHOD,
            enabled: true,
            handler: { code: MOCK_PAYMENT_METHOD, arguments: [] },
            translations: [{
                languageCode: LanguageCode.en,
                name: 'Mock payment',
                description: 'Automatically settles payments for local development.',
            }],
        });
        this.logger.log('Created the mock payment method');
    }

    /**
     * Pays the order through Vendure's normal payment workflow so the Payment
     * row is saved and the order state is updated as usual.
     */
    async pay(ctx: RequestContext, order: Order): Promise<MockPaymentResult> {
        if (!this.isEnabled()) {
            throw new BadRequestException('Mock payments are not enabled');
        }

        await this.connection.withTransaction(ctx, async tx => {
            const result = await this.orders.addPaymentToOrder(tx, order.id, {
                method: MOCK_PAYMENT_METHOD,
                metadata: { mockPayment: true },
            });
            if (isGraphQlErrorResult(result)) {
                throw new BadRequestException(result.message);
            }
        });

        return this.result();
    }

    /**
     * The storefront polls the ICICI status query after checkout. In mock mode
     * the payment has already settled, so return a successful result after the
     * same order-code access check used by the real ICICI flow.
     */
    async status(ctx: RequestContext, reference: string, orderCode?: string): Promise<MockPaymentResult> {
        const inaccessible = new BadRequestException('Payment transaction not accessible');
        if (!this.isEnabled() || !orderCode) {
            throw inaccessible;
        }
        const order = await this.orders.findOneByCode(ctx, orderCode, ['customer.user']);
        if (!order) {
            throw inaccessible;
        }
        const owner = order.customer?.user?.id;
        const ownsOrder = ctx.activeUserId != null && owner != null && String(owner) === String(ctx.activeUserId);
        const canAccessGuestOrder = owner == null && ctx.activeUserId == null && !!order.orderPlacedAt &&
            await this.config.orderOptions.orderByCodeAccessStrategy.canAccessOrder(ctx, order);
        if (!ownsOrder && !canAccessGuestOrder) {
            throw inaccessible;
        }
        return this.result(reference);
    }

    private result(reference = randomBytes(10).toString('hex').toUpperCase()): MockPaymentResult {
        return {
            merchantTransactionId: reference,
            status: 'SUCCESS',
            paymentUrl: null,
            initiationIncomplete: false,
            manualReview: false,
            gatewayRejected: false,
        };
    }
}

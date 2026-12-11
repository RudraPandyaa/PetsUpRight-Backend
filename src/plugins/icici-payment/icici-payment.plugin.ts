import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import gql from 'graphql-tag';
import { IciciTransaction } from './entities/icici-transaction.entity';
import { IciciPaymentController } from './icici-payment.controller';
import { iciciPaymentHandler } from './icici-payment.handler';
import { IciciPaymentResolver } from './icici-payment.resolver';
import { IciciPaymentService } from './icici-payment.service';
import { ICICI_OPTIONS, IciciOptions } from './icici-payment.types';
import { MockPaymentService } from '../mock-payment/mock-payment.service';

const shopSchema = gql`
    enum IciciPaymentStatus { CREATED INITIATED PENDING SUCCESS FAILED EXPIRED }
    type IciciPaymentResult {
        merchantTransactionId: String!
        status: IciciPaymentStatus!
        paymentUrl: String
        initiationIncomplete: Boolean!
        manualReview: Boolean!
        gatewayRejected: Boolean!
    }
    extend type Mutation { initiateIciciPayment: IciciPaymentResult! }
    extend type Query {
        iciciPaymentStatus(merchantTransactionId: String!, orderCode: String): IciciPaymentResult!
    }
`;

const reconcile = new ScheduledTask({
    id: 'icici-payment-reconciliation',
    schedule: cron => cron.every(2).minutes(),
    timeout: 120_000,
    preventOverlap: true,
    execute: ({ injector }) => injector.get(IciciPaymentService).reconcilePayments(),
});

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [IciciTransaction],
    providers: [IciciPaymentService, MockPaymentService, { provide: ICICI_OPTIONS, useFactory: () => IciciPaymentPlugin.options }],
    controllers: [IciciPaymentController],
    shopApiExtensions: { schema: shopSchema, resolvers: [IciciPaymentResolver] },
    configuration: config => {
        config.paymentOptions.paymentMethodHandlers.push(iciciPaymentHandler);
        config.schedulerOptions.tasks.push(reconcile);
        return config;
    },
})
export class IciciPaymentPlugin {
    static options: IciciOptions;

    static init(options: IciciOptions) {
        this.options = options;
        return this;
    }
}

import { BadRequestException } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { ActiveOrderService, Allow, ConfigService, Ctx, OrderService, Permission, RequestContext } from '@vendure/core';
import { MockPaymentService } from '../mock-payment/mock-payment.service';
import { IciciPaymentService } from './icici-payment.service';

@Resolver()
export class IciciPaymentResolver {
    constructor(
        private readonly service: IciciPaymentService,
        private readonly mockPayment: MockPaymentService,
        private readonly activeOrders: ActiveOrderService,
        private readonly orders: OrderService,
        private readonly config: ConfigService,
    ) {}

    @Mutation()
    @Allow(Permission.Owner)
    async initiateIciciPayment(@Ctx() ctx: RequestContext) {
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        const order = active && await this.orders.findOne(ctx, active.id, ['customer', 'shippingLines']);
        if (!order || order.state !== 'ArrangingPayment') {
            throw new BadRequestException('Order is not ready for payment');
        }
        if (this.mockPayment.isEnabled()) {
            return this.mockPayment.pay(ctx, order);
        }
        return this.service.initiate(ctx, order);
    }

    @Query()
    @Allow(Permission.Owner)
    async iciciPaymentStatus(
        @Ctx() ctx: RequestContext,
        @Args('merchantTransactionId') reference: string,
        @Args('orderCode') orderCode?: string,
    ) {
        const inaccessible = new BadRequestException('Payment transaction not accessible');
        if (!/^[A-F0-9]{20}$/.test(reference)) throw inaccessible;
        if (this.mockPayment.isEnabled()) {
            return this.mockPayment.status(ctx, reference, orderCode);
        }
        const sale = await this.service.find(ctx, reference);
        if (!sale || sale.channelToken !== ctx.channel.token) throw inaccessible;
        const order = await this.orders.findOne(ctx, sale.orderId, ['customer.user']);
        if (!order || order.code !== sale.orderCode) throw inaccessible;

        const owner = order.customer?.user?.id;
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        const ownsOrder = ctx.activeUserId != null && owner != null && String(owner) === String(ctx.activeUserId);
        const ownsActiveGuestOrder = owner == null && active && String(active.id) === String(order.id);
        const canAccessCompletedGuestOrder = owner == null && ctx.activeUserId == null && orderCode === order.code &&
            !!order.orderPlacedAt && await this.config.orderOptions.orderByCodeAccessStrategy.canAccessOrder(ctx, order);
        if (!ownsOrder && !ownsActiveGuestOrder && !canAccessCompletedGuestOrder) throw inaccessible;

        return this.service.status(ctx, sale);
    }
}

import { OnApplicationBootstrap } from '@nestjs/common';
import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import {
    ActiveOrderService, Allow, Channel, ChannelEvent, CurrencyCode, Ctx, defaultOrderProcess, EntityHydrator, EventBus,
    LanguageCode, Logger, Order, OrderProcess, OrderService, Permission, PluginCommonModule, ProcessContext, PromotionCondition,
    PromotionOrderAction, RequestContext, RequestContextService, Transaction, TransactionalConnection, VendurePlugin,
} from '@vendure/core';
import gql from 'graphql-tag';
import { CartRewardSettings } from './cart-reward-settings.entity';
import { CartRewardsService, merchandiseSubtotal, nominalSavings, rewardActionCode, rewardConditionCode, supportsInr } from './cart-rewards.service';
import { RewardConfig, enabledSavings } from './cart-rewards.types';

const common = gql`
    type CartFreeDelivery { enabled: Boolean!, minimum: Int!, label: String!, message: String! }
    type CartSavingsMilestone { enabled: Boolean!, minimum: Int!, savings: Int!, label: String!, message: String! }
    "Flat delivery fees in paise, charged while free delivery is switched off."
    type CartDeliveryFees { manual: Int!, partner: Int! }
    type CartRewardsConfiguration { freeDelivery: CartFreeDelivery!, deliveryFees: CartDeliveryFees!, savings: [CartSavingsMilestone!]! }
`;
const adminSchema = gql`
    ${common}
    input CartFreeDeliveryInput { enabled: Boolean!, minimum: Int!, label: String!, message: String! }
    input CartSavingsMilestoneInput { enabled: Boolean!, minimum: Int!, savings: Int!, label: String!, message: String! }
    input CartDeliveryFeesInput { manual: Int!, partner: Int! }
    input UpdateCartRewardSettingsInput {
        freeDelivery: CartFreeDeliveryInput!, deliveryFees: CartDeliveryFeesInput!, savings: [CartSavingsMilestoneInput!]!
    }
    extend type Query { cartRewardSettings: CartRewardsConfiguration! }
    extend type Mutation { updateCartRewardSettings(input: UpdateCartRewardSettingsInput!): CartRewardsConfiguration! }
`;
const shopSchema = gql`
    ${common}
    type CartRewardMilestone { kind: String!, minimum: Int!, savings: Int!, label: String!, message: String! }
    type CartRewardStatus {
        qualifyingSubtotal: Int!
        freeDeliveryEligible: Boolean!
        freeDeliveryConfirmed: Boolean!
        highestUnlockedSavings: CartRewardMilestone
        appliedSavings: Int!
        nextMilestone: CartRewardMilestone
        remaining: Int!
        milestones: [CartRewardMilestone!]!
        couponBlocksSavings: Boolean!
    }
    extend type Query { cartRewards: CartRewardsConfiguration!, freeDeliveryThreshold: Int }
    extend type Mutation { refreshCartRewards: Order }
    extend type Order { cartRewardStatus: CartRewardStatus }
`;

@Resolver()
class CartRewardsAdminResolver {
    constructor(private rewards: CartRewardsService) {}

    @Query()
    @Allow(Permission.ReadPromotion, Permission.UpdatePromotion)
    async cartRewardSettings(@Ctx() ctx: RequestContext) {
        return (await this.rewards.get(ctx)).settings;
    }

    @Mutation()
    @Allow(Permission.UpdatePromotion)
    updateCartRewardSettings(@Ctx() ctx: RequestContext, @Args('input') input: RewardConfig) {
        return this.rewards.provision(ctx, input);
    }
}

@Resolver()
class CartRewardsShopResolver {
    constructor(private rewards: CartRewardsService, private activeOrders: ActiveOrderService, private orders: OrderService) {}

    @Query()
    @Allow(Permission.Public)
    cartRewards(@Ctx() ctx: RequestContext) {
        return this.rewards.publicSettings(ctx);
    }

    @Query()
    @Allow(Permission.Public)
    async freeDeliveryThreshold(@Ctx() ctx: RequestContext) {
        const { freeDelivery } = await this.rewards.publicSettings(ctx);
        return freeDelivery.enabled ? freeDelivery.minimum : null;
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Owner)
    async refreshCartRewards(@Ctx() ctx: RequestContext) {
        const active = await this.activeOrders.getActiveOrder(ctx, undefined);
        if (!active) return null;
        const order = await this.orders.findOne(ctx, active.id, [
            'lines', 'lines.productVariant', 'lines.productVariant.productVariantPrices', 'shippingLines', 'surcharges', 'customer',
        ]);
        if (!order) return null;
        return order.active && order.state === 'AddingItems'
            ? this.orders.applyPriceAdjustments(ctx, order)
            : order;
    }
}

@Resolver('Order')
class CartRewardOrderResolver {
    constructor(private rewards: CartRewardsService, private hydrator: EntityHydrator) {}

    @ResolveField()
    async cartRewardStatus(@Ctx() ctx: RequestContext, @Parent() order: Order) {
        if (!order.active || order.currencyCode !== ctx.currencyCode) return null;
        await this.hydrator.hydrate(ctx, order, { relations: ['lines', 'shippingLines', 'shippingLines.shippingMethod'] });
        const config = await this.rewards.publicSettings(ctx);
        const { promotionId } = await this.rewards.get(ctx);
        const source = this.rewards.source(promotionId);
        const qualifyingSubtotal = merchandiseSubtotal(order, source);
        const appliedSavings = Math.max(0, qualifyingSubtotal - merchandiseSubtotal(order));
        const freeDeliveryEligible = config.freeDelivery.enabled && qualifyingSubtotal >= config.freeDelivery.minimum;
        const freeDeliveryConfirmed = freeDeliveryEligible && order.shippingLines.some(line =>
            line.listPrice === 0 && ['ahmedabad-manual-calculator', 'shiprocket-rate-calculator']
                .includes(line.shippingMethod?.calculator.code ?? ''),
        );
        const milestones = [
            ...(config.freeDelivery.enabled ? [{ ...config.freeDelivery, kind: 'delivery', savings: 0 }] : []),
            ...config.savings.map(reward => ({ ...reward, kind: 'savings' })),
        ];
        const nextMilestone = milestones.find(reward => reward.minimum > qualifyingSubtotal);
        return {
            qualifyingSubtotal, freeDeliveryEligible, freeDeliveryConfirmed, appliedSavings, milestones, nextMilestone,
            highestUnlockedSavings: appliedSavings > 0
                ? milestones.filter(reward => reward.kind === 'savings' && reward.minimum <= qualifyingSubtotal).pop()
                : null,
            remaining: nextMilestone ? nextMilestone.minimum - qualifyingSubtotal : 0,
            couponBlocksSavings: !!order.couponCodes?.length && config.savings.length > 0,
        };
    }
}

let rewards: CartRewardsService;
let orders: OrderService;

const rewardCondition = new PromotionCondition({
    code: rewardConditionCode,
    description: [{ languageCode: LanguageCode.en, value: 'System Cart Rewards for channel { channel }' }],
    args: { channel: { type: 'string' } },
    check: (ctx, order, args) => ctx.currencyCode === CurrencyCode.INR &&
        order.currencyCode === CurrencyCode.INR && String(ctx.channelId) === args.channel &&
        !order.couponCodes?.length,
});

const rewardAction = new PromotionOrderAction({
    code: rewardActionCode,
    description: [{ languageCode: LanguageCode.en, value: 'Apply the highest eligible Cart Rewards milestone' }],
    priorityValue: 1000000,
    args: {},
    init(injector) { rewards = injector.get(CartRewardsService); },
    async execute(ctx, order, _args, _state, promotion) {
        if (ctx.currencyCode !== CurrencyCode.INR || order.currencyCode !== CurrencyCode.INR || order.couponCodes?.length) return 0;
        const { settings, promotionId } = await rewards.get(ctx);
        if (String(promotion.id) !== String(promotionId)) return 0;
        const subtotal = merchandiseSubtotal(order, rewards.source(promotionId));
        const best = enabledSavings(settings).filter(reward => subtotal >= reward.minimum).pop();
        return best ? -nominalSavings(order.lines, best.savings) : 0;
    },
});


const refreshBeforePayment: OrderProcess<never> = {
    init(injector) {
        orders = injector.get(OrderService);
    },

    async onTransitionStart(from, to, { ctx, order }) {
        if (from === 'AddingItems' && to === 'ArrangingPayment' && order.active) {
            await orders.applyPriceAdjustments(ctx, order);
        }
    },
};


@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [CartRewardSettings],
    providers: [CartRewardsService],
    exports: [CartRewardsService],
    adminApiExtensions: { schema: adminSchema, resolvers: [CartRewardsAdminResolver] },
    shopApiExtensions: { schema: shopSchema, resolvers: [CartRewardsShopResolver, CartRewardOrderResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.7.0',
    configuration(config) {
        config.promotionOptions.promotionConditions.push(rewardCondition);
        config.promotionOptions.promotionActions.push(rewardAction);
        config.orderOptions.process = [refreshBeforePayment, ...(config.orderOptions.process ?? [defaultOrderProcess])];
        return config;
    },
})
export class CartRewardsPlugin implements OnApplicationBootstrap {
    constructor(
        private connection: TransactionalConnection,
        private contexts: RequestContextService,
        private rewardsService: CartRewardsService,
        private events: EventBus,
        private process: ProcessContext,
    ) {}

    async onApplicationBootstrap() {
        if (this.process.isWorker) return;
        const provision = async (channel: Channel) => {
            if (supportsInr(channel)) {
                const ctx = await this.contexts.create({ apiType: 'admin', channelOrToken: channel, currencyCode: CurrencyCode.INR });
                await this.rewardsService.provision(ctx);
            }
        };
        for (const channel of await this.connection.rawConnection.getRepository(Channel).find()) {
            await provision(channel);
        }
        this.events.ofType(ChannelEvent).subscribe(event => {
            if (event.type !== 'deleted') {
                void provision(event.entity).catch(error => Logger.error(String(error), 'CartRewardsPlugin'));
            }
        });
    }
}

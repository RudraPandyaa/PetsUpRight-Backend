import { Injectable } from '@nestjs/common';
import {
    AdjustmentType, Channel, CurrencyCode, Order, OrderLine, Promotion, PromotionService, RequestContext,
    RequestContextCacheService, TransactionalConnection, UserInputError, prorate,
} from '@vendure/core';
import { CartRewardSettings } from './cart-reward-settings.entity';
import { DeliveryKind, RewardConfig, defaultRewards, enabledSavings, normalizeRewards, validateRewards } from './cart-rewards.types';

export const rewardActionCode = 'petsupright-cart-rewards';
export const rewardConditionCode = 'petsupright-cart-rewards-channel';

export function supportsInr(channel: Channel) {
    return (channel.availableCurrencyCodes ?? [channel.defaultCurrencyCode]).includes(CurrencyCode.INR);
}

function pricedLine(line: OrderLine, adjustments: OrderLine['adjustments']) {
    return new OrderLine({
        listPrice: line.listPrice, listPriceIncludesTax: line.listPriceIncludesTax,
        quantity: line.quantity, orderPlacedQuantity: line.orderPlacedQuantity,
        taxLines: line.taxLines, adjustments,
    });
}

export function merchandiseSubtotal(order: Pick<Order, 'lines'>, rewardSource?: string) {
    return order.lines.reduce((total, line) => {
        if (!rewardSource || !line.adjustments.some(adjustment => adjustment.adjustmentSource === rewardSource)) {
            return total + line.proratedLinePriceWithTax;
        }
        const beforeReward = pricedLine(line, line.adjustments.filter(adjustment => adjustment.adjustmentSource !== rewardSource));
        return total + beforeReward.proratedLinePriceWithTax;
    }, 0);
}

// Vendure distributes order adjustments in the listed price basis of each line.
export function nominalSavings(lines: OrderLine[], target: number): number {
    if (lines.every(line => line.listPriceIncludesTax)) return target;
    const weights = lines.map(line => line.quantity ? line.proratedLinePriceWithTax : 0);
    const grossSaving = (amount: number) => prorate(weights, -amount).reduce((total, share, index) => {
        const line = lines[index];
        const adjusted = pricedLine(line, [...line.adjustments]);
        adjusted.addAdjustment({
            amount: share, type: AdjustmentType.DISTRIBUTED_ORDER_PROMOTION,
            adjustmentSource: rewardActionCode, description: '', data: {},
        });
        return total + line.proratedLinePriceWithTax - adjusted.proratedLinePriceWithTax;
    }, 0);
    let low = 0;
    let high = target;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (grossSaving(middle) <= target) low = middle;
        else high = middle - 1;
    }
    return low;
}

@Injectable()
export class CartRewardsService {
    constructor(
        private connection: TransactionalConnection,
        private promotions: PromotionService,
        private cache: RequestContextCacheService,
    ) {}

    async get(ctx: RequestContext) {
        const row = await this.cache.get(ctx, `cart-rewards:${ctx.channelId}`, () =>
            this.connection.getRepository(ctx, CartRewardSettings).findOneBy({ channelId: ctx.channelId }),
        );
        return { settings: normalizeRewards(row?.settings ?? defaultRewards), promotionId: row?.promotionId ?? null };
    }

    async provision(ctx: RequestContext, settings?: RewardConfig) {
        if (settings) {
            if (!supportsInr(ctx.channel)) throw new UserInputError('Cart Rewards is configured in INR.');
            const error = validateRewards(settings);
            if (error) throw new UserInputError(error);
        }
        return this.connection.withTransaction(ctx, async tx => {
            // Serialize provisioning and updates for this channel across server instances.
            const channel = this.connection.getRepository(tx, Channel).createQueryBuilder('channel')
                .where('channel.id = :id', { id: tx.channelId });
            if (['postgres', 'mysql'].includes(this.connection.rawConnection.options.type)) {
                channel.setLock('pessimistic_write');
            }
            await channel.getOneOrFail();
            const repo = this.connection.getRepository(tx, CartRewardSettings);
            const row = await repo.findOneBy({ channelId: tx.channelId })
                ?? repo.create({ channelId: tx.channelId, settings: defaultRewards });
            const existing = row.promotionId == null ? undefined : await this.promotions.findOne(tx, row.promotionId);
            if (!existing) {
                const promotion = await this.promotions.createPromotion(tx, {
                    enabled: true,
                    translations: [{ languageCode: tx.channel.defaultLanguageCode, name: 'Cart Rewards savings',
                        description: 'System managed in Marketing > Cart Rewards' }],
                    conditions: [{ code: rewardConditionCode, arguments: [{ name: 'channel', value: String(tx.channelId) }] }],
                    actions: [{ code: rewardActionCode, arguments: [] }],
                });
                if (!(promotion instanceof Promotion)) throw promotion;
                row.promotionId = promotion.id;
            } else if (!existing.enabled) {
                await this.promotions.updatePromotion(tx, { id: existing.id, enabled: true });
            }
            if (settings) row.settings = settings;
            if (settings || !existing) await repo.save(row);
            return normalizeRewards(row.settings);
        });
    }

    async freeDeliveryEligible(ctx: RequestContext, order: Order) {
        if (order.currencyCode !== CurrencyCode.INR) return false;
        const { settings, promotionId } = await this.get(ctx);
        return settings.freeDelivery.enabled && merchandiseSubtotal(order, this.source(promotionId)) >= settings.freeDelivery.minimum;
    }

    /**
     * Delivery price for a shipping calculator. Free delivery on: free above the
     * minimum, otherwise the method's own price. Free delivery off: the flat fee
     * set for this delivery type in Cart Rewards.
     */
    async deliveryCharge(ctx: RequestContext, order: Order, kind: DeliveryKind, standardPrice: number) {
        if (order.currencyCode !== CurrencyCode.INR) return standardPrice;
        const { settings } = await this.get(ctx);
        if (!settings.freeDelivery.enabled) return settings.deliveryFees[kind];
        return await this.freeDeliveryEligible(ctx, order) ? 0 : standardPrice;
    }

    source(id: CartRewardSettings['promotionId']): string | undefined {
        return id == null ? undefined : `${AdjustmentType.PROMOTION}:${id}`;
    }

    async publicSettings(ctx: RequestContext) {
        const { settings } = await this.get(ctx);
        const inr = ctx.currencyCode === CurrencyCode.INR;
        return {
            freeDelivery: { ...settings.freeDelivery, enabled: inr && settings.freeDelivery.enabled, label: settings.freeDelivery.label.trim() || 'FREE DELIVERY' },
            deliveryFees: settings.deliveryFees,
            savings: inr ? enabledSavings(settings).map(reward => ({
                ...reward,
                label: reward.label.trim() || `SAVE ${new Intl.NumberFormat('en-IN', {
                    style: 'currency', currency: 'INR', maximumFractionDigits: reward.savings % 100 ? 2 : 0,
                }).format(reward.savings / 100)}`,
            })) : [],
        };
    }
}


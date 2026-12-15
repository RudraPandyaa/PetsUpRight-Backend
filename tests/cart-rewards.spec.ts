import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import {
    bootstrap, Channel, ChannelService, CurrencyCode, Customer, CustomerService, DefaultLogger, LanguageCode, LogLevel, ProductService,
    ProductVariantService, PromotionService, RequestContextService, TaxCategoryService, TransactionalConnection, ZoneService,
} from '@vendure/core';
import { CartRewardsPlugin } from '../src/plugins/cart-rewards/cart-rewards.plugin';
import { CartRewardsService } from '../src/plugins/cart-rewards/cart-rewards.service';
import { CartRewardSettings } from '../src/plugins/cart-rewards/cart-reward-settings.entity';
import { defaultRewards, validateRewards } from '../src/plugins/cart-rewards/cart-rewards.types';

test('validation ignores disabled slots and requires increasing active rewards', () => {
    const draft = structuredClone(defaultRewards);
    draft.savings[4].savings = 0;
    assert.equal(validateRewards(draft), undefined);
    draft.savings[4].enabled = true;
    assert.ok(validateRewards(draft));
    draft.savings[4].savings = 150000;
    draft.savings[4].minimum = draft.savings[1].minimum;
    assert.ok(validateRewards(draft));
    draft.savings[4].minimum = 1500000;
    assert.equal(validateRewards(draft), undefined);
});

test('Vendure recalculates the managed reward across thresholds and coupon changes', async () => {
    const app = await bootstrap({
        apiOptions: { port: 0, hostname: '127.0.0.1' },
        authOptions: { tokenMethod: 'bearer' },
        dbConnectionOptions: { type: 'better-sqlite3', database: ':memory:', synchronize: true },
        paymentOptions: { paymentMethodHandlers: [] },
        logger: new DefaultLogger({ level: LogLevel.Error }),
        plugins: [CartRewardsPlugin],
    });

    try {
        const connection = app.get(TransactionalConnection);
        const contexts = app.get(RequestContextService);
        const initial = await contexts.create({ apiType: 'admin' });
        const zone = await app.get(ZoneService).create(initial, { name: 'Cart rewards test zone' });
        const channel = await app.get(ChannelService).update(initial, {
            id: initial.channelId, defaultCurrencyCode: CurrencyCode.INR,
            availableCurrencyCodes: [CurrencyCode.INR], pricesIncludeTax: true, defaultTaxZoneId: zone.id,
        });
        assert.ok(channel instanceof Channel);
        const ctx = await contexts.create({ apiType: 'admin', channelOrToken: channel, currencyCode: CurrencyCode.INR });
        const rewards = app.get(CartRewardsService);
        // Channel creation/update provisions the managed promotion asynchronously.
        const settingsRepo = connection.rawConnection.getRepository(CartRewardSettings);
        for (let attempt = 0; attempt < 50 && !(await settingsRepo.count()); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        await rewards.provision(ctx);
        await rewards.provision(ctx);
        const count = await connection.rawConnection.getRepository(CartRewardSettings).count();
        assert.equal(count, 1);
        assert.equal((await app.get(PromotionService).getActivePromotionsInChannel(ctx)).length, 1);

        const product = await app.get(ProductService).create(ctx, {
            enabled: true,
            translations: [{ languageCode: LanguageCode.en, name: 'Rewards fixture', slug: 'rewards-fixture', description: '' }],
        });
        const tax = await app.get(TaxCategoryService).create(ctx, { name: 'Rewards tax' });
        const [variant] = await app.get(ProductVariantService).create(ctx, [{
            productId: product.id, sku: 'REWARDS-TEST', price: 100000, taxCategoryId: tax.id, stockOnHand: 30,
            translations: [{ languageCode: LanguageCode.en, name: 'Rewards fixture' }],
        }]);
        await app.get(PromotionService).createPromotion(ctx, {
            enabled: true, couponCode: 'TESTCOUPON',
            translations: [{ languageCode: LanguageCode.en, name: 'Fixture coupon', description: '' }],
            conditions: [],
            actions: [{ code: 'order_percentage_discount', arguments: [{ name: 'discount', value: '10' }] }],
        });

        const port = (app.getHttpServer().address() as AddressInfo).port;
        let token: string | null = null;
        async function request(query: string, variables: object = {}) {
            const response = await fetch(`http://127.0.0.1:${port}/shop-api`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                body: JSON.stringify({ query, variables }),
            });
            token = response.headers.get('vendure-auth-token') ?? token;
            const json = await response.json();
            assert.equal(json.errors, undefined, JSON.stringify(json.errors));
            return Object.values(json.data)[0] as {
                id: string; totalWithTax: number; lines: { id: string }[];
                cartRewardStatus: { appliedSavings: number; qualifyingSubtotal: number; couponBlocksSavings: boolean };
            };
        }

        const fields = 'id totalWithTax lines { id } cartRewardStatus { appliedSavings qualifyingSubtotal couponBlocksSavings }';
        const added = await request(`mutation($id: ID!) {
            addItemToOrder(productVariantId: $id, quantity: 2) { ... on Order { ${fields} } }
        }`, { id: String(variant.id) });
        assert.equal(added.cartRewardStatus.appliedSavings, 0);
        const adjust = (quantity: number) => request(`mutation($line: ID!, $quantity: Int!) {
            adjustOrderLine(orderLineId: $line, quantity: $quantity) { ... on Order { ${fields} } }
        }`, { line: added.lines[0].id, quantity });
        assert.equal((await adjust(3)).cartRewardStatus.appliedSavings, 20000);
        assert.equal((await adjust(4)).cartRewardStatus.appliedSavings, 20000);
        const second = await adjust(5);
        assert.equal(second.cartRewardStatus.appliedSavings, 40000);
        assert.equal(second.totalWithTax, 460000);
        assert.equal(second.cartRewardStatus.qualifyingSubtotal, 500000);
        assert.equal((await adjust(6)).cartRewardStatus.appliedSavings, 40000);

        const coupon = await request(`mutation { applyCouponCode(couponCode: "TESTCOUPON") { ... on Order { ${fields} } } }`);
        assert.equal(coupon.cartRewardStatus.appliedSavings, 0);
        assert.equal(coupon.cartRewardStatus.couponBlocksSavings, true);
        assert.equal(coupon.totalWithTax, 540000);
        const removed = await request(`mutation { removeCouponCode(couponCode: "TESTCOUPON") { ${fields} } }`);
        assert.equal(removed.cartRewardStatus.appliedSavings, 40000);

        const settings = structuredClone(defaultRewards);
        settings.savings[1].enabled = false;
        await rewards.provision(ctx, settings);
        const refreshed = await request(`mutation { refreshCartRewards { ${fields} } }`);
        assert.equal(refreshed.cartRewardStatus.appliedSavings, 20000);
        assert.equal((await adjust(2)).cartRewardStatus.appliedSavings, 0);

        const allEnabled = structuredClone(defaultRewards);
        allEnabled.savings.forEach(reward => { reward.enabled = true; });
        await rewards.provision(ctx, allEnabled);
        assert.equal((await adjust(17)).cartRewardStatus.appliedSavings, 150000);

        const customer = await app.get(CustomerService).create(ctx, {
            firstName: 'Rewards', lastName: 'Fixture', emailAddress: 'rewards@example.test',
        }, 'Only-a-local-rewards-test-39');
        assert.ok(customer instanceof Customer);
        await request(`mutation {
            login(username: "rewards@example.test", password: "Only-a-local-rewards-test-39") { __typename }
        }`);
        const signedIn = await request(`{ activeOrder { ${fields} } }`);
        assert.equal(signedIn.cartRewardStatus.appliedSavings, 150000);

        allEnabled.savings.forEach(reward => { reward.enabled = false; });
        await rewards.provision(ctx, allEnabled);
        assert.equal((await request(`mutation { refreshCartRewards { ${fields} } }`)).cartRewardStatus.appliedSavings, 0);

        const other = await app.get(ChannelService).create(ctx, {
            code: 'rewards-other', token: 'rewards-other', defaultLanguageCode: LanguageCode.en,
            defaultCurrencyCode: CurrencyCode.INR, availableCurrencyCodes: [CurrencyCode.INR],
            defaultTaxZoneId: zone.id, defaultShippingZoneId: zone.id, pricesIncludeTax: true,
        });
        assert.ok(other instanceof Channel);
        const otherCtx = await contexts.create({ apiType: 'shop', channelOrToken: other, currencyCode: CurrencyCode.INR });
        assert.equal((await rewards.publicSettings(otherCtx)).savings.length, 2);
        assert.equal((await rewards.publicSettings(ctx)).savings.length, 0);
    } finally {
        await app.close();
    }
});

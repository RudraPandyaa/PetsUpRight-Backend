import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AddressInfo } from 'node:net';
import {
    bootstrap, Channel, ChannelService, Customer, CustomerService, DefaultLogger, LanguageCode, LogLevel,
    ProductService, ProductVariantService, RequestContextService, TaxCategoryService, ZoneService,
} from '@vendure/core';

import { WishlistPlugin } from '../src/plugins/wishlist/wishlist.plugin';

test('shop wishlist persists across sessions and is scoped to the authenticated customer', async () => {
    const app = await bootstrap({
        apiOptions: { port: 0, hostname: '127.0.0.1' },
        authOptions: { tokenMethod: 'bearer' },
        dbConnectionOptions: { type: 'better-sqlite3', database: ':memory:', synchronize: true },
        paymentOptions: { paymentMethodHandlers: [] },
        logger: new DefaultLogger({ level: LogLevel.Error }),
        plugins: [WishlistPlugin],
    });

    try {
        const port = (app.getHttpServer().address() as AddressInfo).port;
        const contexts = app.get(RequestContextService);
        const initialContext = await contexts.create({ apiType: 'admin' });
        const taxZone = await app.get(ZoneService).create(initialContext, { name: 'Wishlist test zone' });
        const channel = await app.get(ChannelService).update(initialContext, {
            id: initialContext.channelId, defaultTaxZoneId: taxZone.id,
        });
        assert.ok(channel instanceof Channel);
        const ctx = await contexts.create({ apiType: 'admin', channelOrToken: channel });
        const products = app.get(ProductService);
        const first = await products.create(ctx, {
            enabled: true,
            translations: [{ languageCode: LanguageCode.en, name: 'First', slug: 'first', description: '' }],
        });
        const second = await products.create(ctx, {
            enabled: true,
            translations: [{ languageCode: LanguageCode.en, name: 'Second', slug: 'second', description: '' }],
        });

        const tax = await app.get(TaxCategoryService).create(ctx, { name: 'Wishlist test tax' });
        const [variant] = await app.get(ProductVariantService).create(ctx, [{
            productId: first.id, sku: 'WISHLIST-TEST', price: 1250, taxCategoryId: tax.id,
            translations: [{ languageCode: LanguageCode.en, name: 'First variant' }],
        }]);

        const password = 'Only-for-local-wishlist-tests-39';
        const customers = app.get(CustomerService);
        const alice = await customers.create(ctx, {
            firstName: 'Alice', lastName: 'Example', emailAddress: 'alice@example.test',
        }, password);
        const bob = await customers.create(ctx, {
            firstName: 'Bob', lastName: 'Example', emailAddress: 'bob@example.test',
        }, password);
        assert.ok(alice instanceof Customer && bob instanceof Customer);

        async function request(query: string, variables: object = {}, token?: string) {
            const response = await fetch(`http://127.0.0.1:${port}/shop-api`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ query, variables }),
            });
            return { body: await response.json(), token: response.headers.get('vendure-auth-token') };
        }

        async function login(email: string) {
            const response = await request(
                'mutation($email: String!, $password: String!) { login(username: $email, password: $password) { __typename } }',
                { email, password },
            );
            assert.equal(response.body.data?.login.__typename, 'CurrentUser');
            assert.ok(response.token);
            return response.token;
        }

        const fields = '{ customerId items { preferredVariantId product { id name enabled variants { id stockLevel priceWithTax } } } }';
        const query = `{ myWishlist ${fields} }`;
        const add = `mutation($owner: ID!, $input: WishlistProductInput!) {
            addWishlistItem(expectedCustomerId: $owner, input: $input) ${fields}
        }`;
        const remove = `mutation($owner: ID!, $product: ID!) {
            removeWishlistItem(expectedCustomerId: $owner, productId: $product) ${fields}
        }`;
        const merge = `mutation($owner: ID!, $inputs: [WishlistProductInput!]!) {
            mergeWishlistItems(expectedCustomerId: $owner, inputs: $inputs) ${fields}
        }`;
        const owner = String(alice.id);
        const firstId = String(first.id);
        const secondId = String(second.id);
        const input = { productId: firstId, variantId: String(variant.id) };

        function ids(response: Awaited<ReturnType<typeof request>>, field = 'myWishlist') {
            assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
            return response.body.data[field].items.map((item: { product: { id: string } }) => item.product.id);
        }

        assert.ok((await request(query)).body.errors?.length);
        const desktop = await login(alice.emailAddress);
        assert.deepEqual(ids(await request(add, { owner, input }, desktop), 'addWishlistItem'), [firstId]);
        const mobile = await login(alice.emailAddress);
        const mobileWishlist = await request(query, {}, mobile);
        assert.deepEqual(ids(mobileWishlist), [firstId]);
        const [saved] = mobileWishlist.body.data.myWishlist.items;
        assert.equal(saved.preferredVariantId, String(variant.id));
        assert.equal(saved.product.variants[0].priceWithTax, 1250);
        assert.deepEqual(ids(await request(add, { owner, input }, mobile), 'addWishlistItem'), [firstId]);

        const merged = await request(merge, {
            owner,
            inputs: [{ productId: secondId }, { productId: secondId }, { productId: 'missing' }],
        }, mobile);
        assert.deepEqual(ids(merged, 'mergeWishlistItems'), [firstId, secondId]);

        const otherAccount = await login(bob.emailAddress);
        assert.deepEqual(ids(await request(query, {}, otherAccount)), []);
        assert.ok((await request(remove, { owner, product: firstId }, otherAccount)).body.errors?.length);
        assert.deepEqual(ids(await request(query, {}, desktop)), [firstId, secondId]);

        assert.deepEqual(ids(await request(remove, { owner, product: firstId }, mobile), 'removeWishlistItem'), [secondId]);
        assert.deepEqual(ids(await request(query, {}, desktop)), [secondId]);

        assert.equal((await request('mutation { logout { success } }', {}, desktop)).body.data.logout.success, true);
        assert.ok((await request(query, {}, desktop)).body.errors?.length);
        const freshSession = await login(alice.emailAddress);
        assert.deepEqual(ids(await request(query, {}, freshSession)), [secondId]);

        await products.update(ctx, { id: second.id, enabled: false });
        assert.deepEqual(ids(await request(query, {}, freshSession)), []);
        assert.ok((await request(add, { owner, input: { productId: secondId } }, freshSession)).body.errors?.length);
    } finally {
        await app.close();
    }
});

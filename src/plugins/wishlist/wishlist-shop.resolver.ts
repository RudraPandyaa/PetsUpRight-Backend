import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
    Allow, Ctx, CustomerService, ForbiddenError, ID, Permission, ProductService,
    RequestContext, Transaction, TransactionalConnection, UserInputError,
} from '@vendure/core';

import { WishlistItem } from './wishlist-item.entity';

interface WishlistProductInput {
    productId: ID;
    variantId?: ID;
}

function catalogId(value: ID | undefined): number | null {
    const id = Number(value);
    return /^\d+$/.test(String(value)) && Number.isInteger(id) && id > 0 && id <= 2147483647
        ? id
        : null;
}

@Resolver()
export class WishlistShopResolver {
    constructor(
        private connection: TransactionalConnection,
        private customers: CustomerService,
        private products: ProductService,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    async myWishlist(@Ctx() ctx: RequestContext) {
        return this.read(ctx, await this.scope(ctx));
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    @Transaction()
    async addWishlistItem(
        @Ctx() ctx: RequestContext,
        @Args('expectedCustomerId') expectedCustomerId: ID,
        @Args('input') input: WishlistProductInput,
    ) {
        const scope = await this.scope(ctx, expectedCustomerId);
        const accepted = await this.insert(ctx, scope, [input]);
        if (!accepted.length) throw new UserInputError('This product is no longer available.');
        return this.read(ctx, scope);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    @Transaction()
    async removeWishlistItem(
        @Ctx() ctx: RequestContext,
        @Args('expectedCustomerId') expectedCustomerId: ID,
        @Args('productId') productId: ID,
    ) {
        const scope = await this.scope(ctx, expectedCustomerId);
        const id = catalogId(productId);
        if (id !== null) {
            await this.connection.getRepository(ctx, WishlistItem).delete({ ...scope, productId: id });
        }
        return this.read(ctx, scope);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    @Transaction()
    async mergeWishlistItems(
        @Ctx() ctx: RequestContext,
        @Args('expectedCustomerId') expectedCustomerId: ID,
        @Args('inputs') inputs: WishlistProductInput[],
    ) {
        const scope = await this.scope(ctx, expectedCustomerId);
        if (inputs.length > 100) throw new UserInputError('Merge up to 100 wishlist products at a time.');
        await this.insert(ctx, scope, inputs);
        return this.read(ctx, scope);
    }

    private async scope(ctx: RequestContext, expectedCustomerId?: ID) {
        const customer = ctx.activeUserId == null
            ? undefined
            : await this.customers.findOneByUserId(ctx, ctx.activeUserId);
        // The expected ID only guards against a browser switching sessions before submitting.
        if (!customer || (expectedCustomerId != null && String(customer.id) !== String(expectedCustomerId))) {
            throw new ForbiddenError();
        }
        return { customerId: customer.id, channelId: ctx.channelId };
    }

    private async insert(
        ctx: RequestContext,
        scope: { customerId: ID; channelId: ID },
        inputs: WishlistProductInput[],
    ) {
        const variants = new Map<number, number | null>();
        for (const input of inputs) {
            const id = catalogId(input.productId);
            if (id !== null && !variants.has(id)) variants.set(id, catalogId(input.variantId));
        }
        if (!variants.size) return [];

        const products = await this.products.findByIds(ctx, [...variants.keys()]);
        const rows = products.filter(product => product.enabled).map(product => ({
            ...scope,
            productId: product.id,
            preferredVariantId: variants.get(Number(product.id)) ?? null,
        })).sort((a, b) => Number(a.productId) - Number(b.productId));

        if (rows.length) {
            await this.connection.getRepository(ctx, WishlistItem)
                .createQueryBuilder().insert().values(rows).orIgnore().execute();
        }
        return rows;
    }

    private async read(ctx: RequestContext, scope: { customerId: ID; channelId: ID }) {
        const rows = await this.connection.getRepository(ctx, WishlistItem).find({
            where: scope,
            order: { id: 'ASC' },
        });
        const products = rows.length ? await this.products.findByIds(ctx, rows.map(row => row.productId)) : [];
        const byId = new Map(products.filter(product => product.enabled).map(product => [String(product.id), product]));
        return {
            customerId: scope.customerId,
            items: rows.flatMap(row => {
                const product = byId.get(String(row.productId));
                return product ? [{ product, preferredVariantId: row.preferredVariantId }] : [];
            }),
        };
    }
}

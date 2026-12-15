import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import gql from 'graphql-tag';

import { WishlistItem } from './wishlist-item.entity';
import { WishlistShopResolver } from './wishlist-shop.resolver';

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [WishlistItem],
    shopApiExtensions: {
        schema: gql`
            type CustomerWishlist {
                customerId: ID!
                items: [CustomerWishlistItem!]!
            }

            type CustomerWishlistItem {
                product: Product!
                preferredVariantId: ID
            }

            input WishlistProductInput {
                productId: ID!
                variantId: ID
            }

            extend type Query {
                myWishlist: CustomerWishlist!
            }

            extend type Mutation {
                addWishlistItem(expectedCustomerId: ID!, input: WishlistProductInput!): CustomerWishlist!
                removeWishlistItem(expectedCustomerId: ID!, productId: ID!): CustomerWishlist!
                mergeWishlistItems(expectedCustomerId: ID!, inputs: [WishlistProductInput!]!): CustomerWishlist!
            }
        `,
        resolvers: [WishlistShopResolver],
    },
    compatibility: '^3.7.0',
})
export class WishlistPlugin {}

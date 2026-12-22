import { OnApplicationBootstrap } from '@nestjs/common';
import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import {
    Allow, Ctx, EventBus, GlobalSettingsEvent, Logger, Permission, PluginCommonModule, ProductVariant, RequestContext, ScheduledTask, SettingsStoreScopes,
    SearchService, Transaction, VendurePlugin,
} from '@vendure/core';
import gql from 'graphql-tag';

import { StockManagementService, StockSettingsWithTracking } from './stock-management.service';

const settingsFields = `
    trackInventory: Boolean!
    "SHOW (with an Out of stock label) or HIDE"
    outOfStockDisplay: String!
    lowStockThreshold: Int!
    showCountAtOrBelow: Int!
    fewLeftMessage: String!
    countMessage: String!
    reportEnabled: Boolean!
    reportRecipients: [String!]!
`;

const adminSchema = gql`
    type StockManagementSettings { ${settingsFields} }
    input StockManagementSettingsInput { ${settingsFields} }
    type StockAttentionItem {
        productName: String!
        variantName: String!
        sku: String!
        status: String!
        available: Int!
        onHand: Int!
        reserved: Int!
        openOrderCodes: [String!]!
    }
    type StockAttention { outOfStock: Int!, lowStock: Int!, items: [StockAttentionItem!]! }
    type StockUpdateChange { rowNumber: Int!, sku: String!, productName: String!, variantName: String!, from: Int!, to: Int! }
    type StockSheetIssue { rowNumber: Int!, message: String! }
    type StockUpdateResult { applied: Boolean!, changes: [StockUpdateChange!]!, unchanged: Int!, issues: [StockSheetIssue!]! }
    extend type Query {
        stockManagementSettings: StockManagementSettings!
        "Sizes that are, or would be with tracking on, out of stock or low"
        stockAttention: StockAttention!
        "Every size with its stock, as a base64 Excel file"
        stockSheet: String!
    }
    extend type Mutation {
        updateStockManagementSettings(input: StockManagementSettingsInput!): StockManagementSettings!
        "Preview (apply: false) or save (apply: true) a stock sheet, sent as base64"
        uploadStockSheet(fileBase64: String!, apply: Boolean!): StockUpdateResult!
        "Emails yesterday's inventory report now; returns its day"
        sendStockReport: String!
    }
`;

const shopSchema = gql`
    type StockDisplaySettings { trackInventory: Boolean!, hideOutOfStock: Boolean! }
    type VariantStockInfo {
        "IN_STOCK, LOW_STOCK or OUT_OF_STOCK"
        status: String!
        "e.g. Out of stock, Only 3 left, Few left; null when nothing is shown"
        label: String
        quantityLeft: Int
    }
    extend type ProductVariant { stockInfo: VariantStockInfo! }
    type ProductStockLabel {
        productId: ID!
        "IN_STOCK, LOW_STOCK or OUT_OF_STOCK, for all the product's sizes together"
        status: String!
        label: String
        quantityLeft: Int
    }
    extend type Query {
        stockDisplaySettings: StockDisplaySettings!
        "Stock labels for product cards (at most 200 products)"
        productStockLabels(productIds: [ID!]!): [ProductStockLabel!]!
    }
`;

const ATTENTION_LIMIT = 500;

@Resolver()
class StockManagementAdminResolver {
    constructor(private stock: StockManagementService) {}

    @Query()
    @Allow(Permission.ReadCatalog)
    stockManagementSettings(@Ctx() ctx: RequestContext) {
        return this.stock.settingsWithTracking(ctx);
    }

    @Query()
    @Allow(Permission.ReadCatalog)
    async stockAttention(@Ctx() ctx: RequestContext) {
        const items = await this.stock.attentionList(ctx);
        return {
            outOfStock: items.filter(item => item.status === 'OUT_OF_STOCK').length,
            lowStock: items.filter(item => item.status === 'LOW_STOCK').length,
            items: items.slice(0, ATTENTION_LIMIT),
        };
    }

    @Query()
    @Allow(Permission.ReadCatalog)
    stockSheet(@Ctx() ctx: RequestContext) {
        return this.stock.exportStock(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.UpdateCatalog, Permission.UpdateSettings)
    updateStockManagementSettings(@Ctx() ctx: RequestContext, @Args('input') input: StockSettingsWithTracking) {
        return this.stock.saveSettings(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.UpdateCatalog)
    uploadStockSheet(@Ctx() ctx: RequestContext, @Args('fileBase64') fileBase64: string, @Args('apply') apply: boolean) {
        return this.stock.importStock(ctx, fileBase64, apply);
    }

    @Mutation()
    @Allow(Permission.UpdateCatalog)
    sendStockReport(@Ctx() ctx: RequestContext) {
        return this.stock.sendReport(ctx);
    }
}

@Resolver()
class StockDisplayShopResolver {
    constructor(private stock: StockManagementService) {}

    @Query()
    @Allow(Permission.Public)
    async stockDisplaySettings(@Ctx() ctx: RequestContext) {
        const settings = await this.stock.settingsWithTracking(ctx);
        return {
            trackInventory: settings.trackInventory,
            hideOutOfStock: settings.trackInventory && settings.outOfStockDisplay === 'HIDE',
        };
    }

    @Query()
    @Allow(Permission.Public)
    productStockLabels(@Ctx() ctx: RequestContext, @Args() args: { productIds: string[] }) {
        return this.stock.productStockLabels(ctx, args.productIds);
    }
}

@Resolver('ProductVariant')
class VariantStockInfoResolver {
    constructor(private stock: StockManagementService) {}

    @ResolveField()
    stockInfo(@Ctx() ctx: RequestContext, @Parent() variant: ProductVariant) {
        return this.stock.variantStockInfo(ctx, variant);
    }
}

const dailyReport = new ScheduledTask({
    id: 'stock-daily-report',
    description: 'Emails the daily inventory report once a day from 9 AM India time',
    // Hourly; the service sends once per day, so a missed run catches up
    schedule: '5 * * * *',
    timeout: 300_000,
    preventOverlap: true,
    execute: ({ injector, scheduledContext }) =>
        injector.get(StockManagementService).sendDailyReportIfDue(scheduledContext),
});

@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [StockManagementService],
    exports: [StockManagementService],
    adminApiExtensions: { schema: adminSchema, resolvers: [StockManagementAdminResolver] },
    shopApiExtensions: { schema: shopSchema, resolvers: [StockDisplayShopResolver, VariantStockInfoResolver] },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.7.0',
    configuration(config) {
        config.settingsStoreFields = {
            ...config.settingsStoreFields,
            stockManagement: [
                {
                    name: 'settings', scope: SettingsStoreScopes.global, readonly: true,
                    requiresPermission: Permission.ReadCatalog,
                },
                {
                    name: 'reportLastSent', scope: SettingsStoreScopes.global, readonly: true,
                    requiresPermission: Permission.ReadCatalog,
                },
            ],
        };
        config.schedulerOptions.tasks.push(dailyReport);
        return config;
    },
})
export class StockManagementPlugin implements OnApplicationBootstrap {
    constructor(private eventBus: EventBus, private search: SearchService) {}

    onApplicationBootstrap() {
        // Turning tracking on or off changes every product's "in stock" flag in the
        // shop's product lists. Rebuild them whichever admin page made the change.
        this.eventBus.ofType(GlobalSettingsEvent).subscribe(event => {
            if (event.type !== 'updated' || event.input?.trackInventory === undefined) return;
            this.search.reindex(event.ctx).catch((error: unknown) =>
                Logger.error(`Could not rebuild the product lists after a stock tracking change: ${String(error)}`, 'StockManagement'));
        });
    }
}

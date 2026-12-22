import { Injectable } from '@nestjs/common';
import {
    EventBus, GlobalSettingsService, ID, Logger, Order, OrderLine, ProductVariant, ProductVariantService,
    RequestContext, RequestContextCacheService, SettingsStoreService, StockLevel, TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { GlobalFlag } from '@vendure/common/lib/generated-types';
import { In, IsNull, MoreThanOrEqual, Not } from 'typeorm';

import { StockReportEvent } from './stock-report.event';
import {
    StockRow, SoldLine, buildStockExportWorkbook, buildStockReportWorkbook, parseStockSheet, summarizeStockReport,
} from './stock-report';
import {
    STOCK_SETTINGS_KEY, StockSettings, cleanStockSettings, normalizeStockSettings, previousIstDay, productStockInfo, stockInfo,
    validateStockSettings,
} from './stock-settings';

export const STOCK_REPORT_STATE_KEY = 'stockManagement.reportLastSent';
const loggerCtx = 'StockManagement';
/** Paid orders that still need fulfilling */
const OPEN_STATES = ['PaymentAuthorized', 'PaymentSettled'];
const REPORT_HOUR_IST = 9;

export type StockSettingsWithTracking = StockSettings & { trackInventory: boolean };

export interface StockUpdateChange {
    rowNumber: number;
    sku: string;
    productName: string;
    variantName: string;
    from: number;
    to: number;
}

const key = (value: string) => value.trim().toLowerCase();

@Injectable()
export class StockManagementService {
    constructor(
        private connection: TransactionalConnection,
        private settingsStore: SettingsStoreService,
        private globalSettings: GlobalSettingsService,
        private variants: ProductVariantService,
        private cache: RequestContextCacheService,
        private events: EventBus,
    ) {}

    async settings(ctx: RequestContext): Promise<StockSettings> {
        return this.cache.get(ctx, 'stock-settings', async () =>
            normalizeStockSettings(await this.settingsStore.get(ctx, STOCK_SETTINGS_KEY)));
    }

    async settingsWithTracking(ctx: RequestContext): Promise<StockSettingsWithTracking> {
        const [settings, global] = await Promise.all([this.settings(ctx), this.globalSettings.getSettings(ctx)]);
        return { ...settings, trackInventory: global.trackInventory };
    }

    async saveSettings(ctx: RequestContext, input: StockSettingsWithTracking) {
        const { trackInventory, ...rest } = input;
        const settings = cleanStockSettings(normalizeStockSettings(rest));
        const error = validateStockSettings(settings);
        if (error) throw new UserInputError(error);
        const saved = await this.settingsStore.set(ctx, STOCK_SETTINGS_KEY, settings as never);
        if (!saved.result) throw new UserInputError(saved.error || 'Could not save the stock settings.');
        const global = await this.globalSettings.getSettings(ctx);
        // Over-ordering is never allowed, so the out-of-stock threshold is always 0
        if (global.trackInventory !== trackInventory || global.outOfStockThreshold !== 0) {
            await this.globalSettings.updateSettings(ctx, { trackInventory, outOfStockThreshold: 0 });
        }
        this.cache.set(ctx, 'stock-settings', settings);
        return { ...settings, trackInventory };
    }

    /** What the website shows for one product size. */
    async variantStockInfo(ctx: RequestContext, variant: ProductVariant) {
        const [settings, global] = await Promise.all([this.settings(ctx), this.globalSettings.getSettings(ctx)]);
        const tracked = this.isTracked(variant, global.trackInventory);
        if (!tracked) return stockInfo(settings, false, 0);
        // Saleable stock, as Vendure counts it: on hand - reserved - out-of-stock threshold
        const threshold = variant.useGlobalOutOfStockThreshold === false
            ? variant.outOfStockThreshold ?? 0
            : global.outOfStockThreshold;
        return stockInfo(settings, true, (await this.batchedStock(ctx, variant.id)) - threshold);
    }

    /** What product cards show, for up to 200 products at once. */
    async productStockLabels(ctx: RequestContext, productIds: ID[]) {
        const ids = [...new Set(productIds.map(String))].slice(0, 200);
        if (!ids.length) return [];
        const [settings, global] = await Promise.all([this.settings(ctx), this.globalSettings.getSettings(ctx)]);
        const variants = await this.connection.getRepository(ctx, ProductVariant).find({
            where: { productId: In(ids), deletedAt: IsNull(), enabled: true, channels: { id: ctx.channelId } },
            relations: { stockLevels: true },
        });
        const sizes = new Map<string, Array<{ tracked: boolean; available: number }>>();
        for (const variant of variants) {
            const threshold = variant.useGlobalOutOfStockThreshold === false
                ? variant.outOfStockThreshold ?? 0
                : global.outOfStockThreshold;
            const onHand = variant.stockLevels.reduce((sum, level) => sum + level.stockOnHand - level.stockAllocated, 0);
            const list = sizes.get(String(variant.productId)) ?? [];
            list.push({ tracked: this.isTracked(variant, global.trackInventory), available: onHand - threshold });
            sizes.set(String(variant.productId), list);
        }
        return ids.map(productId => ({ productId, ...productStockInfo(settings, sizes.get(productId) ?? []) }));
    }

    /**
     * On hand minus reserved for a size. A product list asks for many sizes
     * at once; their stock is loaded with one query per batch instead of one each.
     */
    private batchedStock(ctx: RequestContext, variantId: ID): Promise<number> {
        type Batch = { ids: ID[]; started: boolean; result: Promise<Map<string, number>> };
        let batch = this.cache.get<Batch | undefined>(ctx, 'stock-level-batch');
        if (!batch || batch.started) {
            const next: Batch = { ids: [], started: false, result: Promise.resolve(new Map()) };
            next.result = new Promise<void>(resolve => setImmediate(resolve)).then(async () => {
                next.started = true;
                const levels = await this.connection.getRepository(ctx, StockLevel).find({
                    where: { productVariantId: In([...new Set(next.ids)]) },
                });
                const available = new Map<string, number>();
                for (const level of levels) {
                    const id = String(level.productVariantId);
                    available.set(id, (available.get(id) ?? 0) + level.stockOnHand - level.stockAllocated);
                }
                return available;
            });
            this.cache.set(ctx, 'stock-level-batch', next);
            batch = next;
        }
        batch.ids.push(variantId);
        return batch.result.then(available => available.get(String(variantId)) ?? 0);
    }

    private isTracked(variant: Pick<ProductVariant, 'trackInventory'>, globalTracking: boolean) {
        return variant.trackInventory === GlobalFlag.TRUE ||
            (variant.trackInventory !== GlobalFlag.FALSE && globalTracking);
    }

    /** Every product size that is not deleted, with its stock. */
    private async stockRows(ctx: RequestContext, sales?: { yesterday: Map<ID, number>; last30: Map<ID, number> }) {
        const { trackInventory } = await this.globalSettings.getSettings(ctx);
        const variants = await this.connection.getRepository(ctx, ProductVariant).find({
            where: { deletedAt: IsNull(), product: { deletedAt: IsNull() } },
            relations: { translations: true, product: { translations: true }, stockLevels: true },
        });
        const open = await this.openOrderCodes(ctx);
        return variants.map(variant => {
            const onHand = variant.stockLevels.reduce((total, level) => total + level.stockOnHand, 0);
            const reserved = variant.stockLevels.reduce((total, level) => total + level.stockAllocated, 0);
            const row: StockRow & { id: ID } = {
                id: variant.id,
                productName: this.name(variant.product.translations, ctx),
                variantName: this.name(variant.translations, ctx),
                sku: variant.sku,
                barcode: String((variant.customFields as { barcode?: string } | undefined)?.barcode ?? ''),
                enabled: variant.enabled && variant.product.enabled,
                tracked: this.isTracked(variant, trackInventory),
                onHand, reserved, available: onHand - reserved,
                soldYesterday: sales?.yesterday.get(variant.id) ?? 0,
                soldLast30Days: sales?.last30.get(variant.id) ?? 0,
                openOrderCodes: open.get(variant.id) ?? [],
            };
            return row;
        });
    }

    private name(translations: { languageCode: string; name: string }[], ctx: RequestContext) {
        return (translations.find(t => t.languageCode === ctx.languageCode) ?? translations[0])?.name ?? '';
    }

    private async openOrderCodes(ctx: RequestContext) {
        const lines = await this.connection.getRepository(ctx, OrderLine).find({
            where: { order: { state: In(OPEN_STATES) }, quantity: Not(0) },
            relations: { order: true },
            select: { id: true, productVariantId: true, order: { id: true, code: true } },
        });
        const codes = new Map<ID, string[]>();
        for (const line of lines) {
            const list = codes.get(line.productVariantId) ?? [];
            if (!list.includes(line.order.code)) list.push(line.order.code);
            codes.set(line.productVariantId, list);
        }
        return codes;
    }

    /** Low and out of stock sizes for the dashboard, as they are or would be with tracking on. */
    async attentionList(ctx: RequestContext) {
        const settings = await this.settings(ctx);
        return (await this.stockRows(ctx))
            .filter(row => row.enabled)
            .map(row => ({ ...row, status: stockInfo(settings, true, row.available).status }))
            .filter(row => row.status !== 'IN_STOCK')
            .sort((a, b) => a.available - b.available || a.productName.localeCompare(b.productName));
    }

    async exportStock(ctx: RequestContext) {
        return buildStockExportWorkbook(await this.stockRows(ctx)).toString('base64');
    }

    /** Reads a stock sheet; with `apply` it also saves the new stock. */
    async importStock(ctx: RequestContext, fileBase64: string, apply: boolean) {
        const file = Buffer.from(fileBase64, 'base64');
        if (!file.length || file.length > 10 * 1024 * 1024) throw new UserInputError('Upload an Excel file of up to 10 MB.');
        let parsed: ReturnType<typeof parseStockSheet>;
        try {
            parsed = parseStockSheet(file);
        } catch {
            throw new UserInputError('The file could not be read. Upload the Excel (.xlsx) stock sheet.');
        }
        const rows = await this.stockRows(ctx);
        const bySku = new Map(rows.map(row => [key(row.sku), row]));
        const byBarcode = new Map<string, typeof rows>();
        for (const row of rows.filter(row => row.barcode)) {
            byBarcode.set(key(row.barcode), [...(byBarcode.get(key(row.barcode)) ?? []), row]);
        }
        const issues = [...parsed.issues];
        const changes: (StockUpdateChange & { id: ID })[] = [];
        const seen = new Map<ID, number>();
        let unchanged = 0;
        for (const sheetRow of parsed.rows) {
            const barcodeMatches = sheetRow.barcode ? byBarcode.get(key(sheetRow.barcode)) ?? [] : [];
            const row = (sheetRow.sku && bySku.get(key(sheetRow.sku))) || (barcodeMatches.length === 1 ? barcodeMatches[0] : undefined);
            if (!row) {
                issues.push({
                    rowNumber: sheetRow.rowNumber,
                    message: barcodeMatches.length > 1
                        ? `Barcode ${sheetRow.barcode} belongs to ${barcodeMatches.length} sizes; add the SKU.`
                        : `No product found with SKU "${sheetRow.sku || '-'}"${sheetRow.barcode ? ` or barcode ${sheetRow.barcode}` : ''}.`,
                });
                continue;
            }
            if (seen.has(row.id)) {
                issues.push({ rowNumber: sheetRow.rowNumber, message: `${row.sku} is also on row ${seen.get(row.id)}; this row was skipped.` });
                continue;
            }
            seen.set(row.id, sheetRow.rowNumber);
            if (row.onHand === sheetRow.newStock) {
                unchanged++;
                continue;
            }
            changes.push({
                id: row.id, rowNumber: sheetRow.rowNumber, sku: row.sku, productName: row.productName,
                variantName: row.variantName, from: row.onHand, to: sheetRow.newStock,
            });
        }
        if (apply && changes.length) {
            for (let i = 0; i < changes.length; i += 50) {
                await this.variants.update(ctx, changes.slice(i, i + 50).map(change => ({ id: change.id, stockOnHand: change.to })));
            }
        }
        return {
            applied: apply && changes.length > 0,
            changes: changes.map(({ id: _id, ...change }) => change),
            unchanged,
            issues,
        };
    }

    async buildReport(ctx: RequestContext, now = new Date()) {
        const day = previousIstDay(now);
        const since30 = new Date(day.end.getTime() - 30 * 86_400_000);
        const lines = await this.connection.getRepository(ctx, OrderLine).find({
            where: { order: { orderPlacedAt: MoreThanOrEqual(since30), state: Not('Cancelled'), active: false } },
            relations: { order: true, productVariant: { translations: true, product: { translations: true } } },
        });
        const yesterday = new Map<ID, number>();
        const last30 = new Map<ID, number>();
        const soldYesterday: SoldLine[] = [];
        for (const line of lines) {
            const placedAt = (line.order as Order).orderPlacedAt as Date;
            if (!line.quantity || placedAt >= day.end) continue;
            last30.set(line.productVariantId, (last30.get(line.productVariantId) ?? 0) + line.quantity);
            if (placedAt < day.start) continue;
            yesterday.set(line.productVariantId, (yesterday.get(line.productVariantId) ?? 0) + line.quantity);
            soldYesterday.push({
                orderCode: line.order.code, placedAt, state: line.order.state,
                productName: this.name(line.productVariant.product.translations, ctx),
                variantName: this.name(line.productVariant.translations, ctx),
                sku: line.productVariant.sku, quantity: line.quantity, lineTotal: line.proratedLinePriceWithTax,
            });
        }
        const [settings, { trackInventory }] = await Promise.all([this.settings(ctx), this.globalSettings.getSettings(ctx)]);
        const data = {
            day: day.label, generatedAt: now, trackingOn: trackInventory, settings,
            stock: await this.stockRows(ctx, { yesterday, last30 }), soldYesterday,
        };
        return { day: day.label, summary: summarizeStockReport(data), workbook: buildStockReportWorkbook(data), settings };
    }

    /** Sends the report to the given addresses, or to the saved recipients. */
    async sendReport(ctx: RequestContext, now = new Date(), recipients?: string[]) {
        const report = await this.buildReport(ctx, now);
        const to = recipients ?? report.settings.reportRecipients;
        if (!to.length) throw new UserInputError('Add an email address for the daily report first.');
        await this.events.publish(new StockReportEvent(
            ctx, to, report.summary, report.workbook.toString('base64'), `PetsUpRight-Inventory-${report.day}.xlsx`,
        ));
        return report.day;
    }

    /**
     * Run every hour by the scheduler: sends yesterday's report once a day,
     * from 9 AM India time, even if the worker was down at 9.
     */
    async sendDailyReportIfDue(ctx: RequestContext, now = new Date()) {
        const settings = await this.settings(ctx);
        if (!settings.reportEnabled || !settings.reportRecipients.length) return 'disabled';
        const istHour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
        if (istHour < REPORT_HOUR_IST) return 'not yet';
        const day = previousIstDay(now).label;
        if (await this.settingsStore.get<string>(ctx, STOCK_REPORT_STATE_KEY) === day) return 'already sent';
        // Marked first: a failed send is logged, not repeated every hour
        await this.settingsStore.set(ctx, STOCK_REPORT_STATE_KEY, day as never);
        try {
            await this.sendReport(ctx, now);
            Logger.info(`Daily inventory report for ${day} sent to ${settings.reportRecipients.length} recipient(s)`, loggerCtx);
            return 'sent';
        } catch (error) {
            Logger.error(`Daily inventory report for ${day} failed: ${String(error)}`, loggerCtx);
            throw error;
        }
    }
}

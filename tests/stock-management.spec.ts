import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';

import {
    StockRow, buildStockExportWorkbook, buildStockReportWorkbook, parseStockSheet, summarizeStockReport,
} from '../src/plugins/stock-management/stock-report';
import {
    defaultStockSettings, normalizeStockSettings, previousIstDay, productStockInfo, stockInfo, suggestedReorder, validateStockSettings,
} from '../src/plugins/stock-management/stock-settings';

const settings = { ...defaultStockSettings, lowStockThreshold: 10, showCountAtOrBelow: 5 };

test('website stock message follows the low stock settings', () => {
    assert.deepEqual(stockInfo(settings, false, 0), { status: 'IN_STOCK', label: null, quantityLeft: null });
    assert.deepEqual(stockInfo(settings, true, 0), { status: 'OUT_OF_STOCK', label: 'Out of stock', quantityLeft: null });
    assert.deepEqual(stockInfo(settings, true, -2).status, 'OUT_OF_STOCK');
    assert.deepEqual(stockInfo(settings, true, 3), { status: 'LOW_STOCK', label: 'Only 3 left', quantityLeft: 3 });
    assert.deepEqual(stockInfo(settings, true, 5).label, 'Only 5 left');
    assert.deepEqual(stockInfo(settings, true, 6), { status: 'LOW_STOCK', label: 'Few left, order soon', quantityLeft: null });
    assert.deepEqual(stockInfo(settings, true, 10).status, 'LOW_STOCK');
    assert.deepEqual(stockInfo(settings, true, 11), { status: 'IN_STOCK', label: null, quantityLeft: null });
    // Never show numbers / no low stock message
    assert.equal(stockInfo({ ...settings, showCountAtOrBelow: 0 }, true, 2).label, 'Few left, order soon');
    assert.equal(stockInfo({ ...settings, lowStockThreshold: 0, showCountAtOrBelow: 0 }, true, 2).status, 'IN_STOCK');
});

test('settings validation and older saved settings', () => {
    assert.equal(validateStockSettings(settings), undefined);
    assert.ok(validateStockSettings({ ...settings, showCountAtOrBelow: 11 }));
    assert.ok(validateStockSettings({ ...settings, countMessage: 'Hurry' }));
    assert.ok(validateStockSettings({ ...settings, reportRecipients: ['not-an-email'] }));
    assert.ok(validateStockSettings({ ...settings, reportRecipients: [] }));
    assert.equal(validateStockSettings({ ...settings, reportEnabled: false, reportRecipients: [] }), undefined);
    assert.ok(validateStockSettings({ ...settings, lowStockThreshold: 2.5 }));
    assert.deepEqual(normalizeStockSettings({ lowStockThreshold: 4 }), { ...defaultStockSettings, lowStockThreshold: 4 });
    assert.deepEqual(normalizeStockSettings(undefined), defaultStockSettings);
});

test('report day is the previous calendar day in India', () => {
    // 22 Dec 2026, 09:05 IST
    const day = previousIstDay(new Date('2026-12-22T03:35:00Z'));
    assert.equal(day.label, '2026-12-21');
    assert.equal(day.start.toISOString(), '2026-12-20T18:30:00.000Z');
    assert.equal(day.end.toISOString(), '2026-12-21T18:30:00.000Z');
    // 00:10 IST on 22 Dec is still 21 Dec 18:40 UTC
    assert.equal(previousIstDay(new Date('2026-12-21T18:40:00Z')).label, '2026-12-21');
});

test('suggested re-order covers 30 days of sales plus the low stock level', () => {
    assert.equal(suggestedReorder(20, 4, 10), 26);
    assert.equal(suggestedReorder(20, -2, 10), 30);
    assert.equal(suggestedReorder(0, 50, 10), 0);
    assert.equal(suggestedReorder(0, 0, 0), 1);
});

const row = (patch: Partial<StockRow>): StockRow => ({
    productName: 'Fixture food', variantName: '1kg', sku: 'FIX-1KG', barcode: '890000000001', enabled: true, tracked: true,
    onHand: 0, reserved: 0, available: 0, soldYesterday: 0, soldLast30Days: 0, openOrderCodes: [], ...patch,
});

test('stock sheet round trip: export, fill in, read back', () => {
    const exported = buildStockExportWorkbook([
        row({ sku: 'FIX-1KG', onHand: 3 }),
        row({ sku: 'FIX-3KG', variantName: '3kg', barcode: '', onHand: 7 }),
    ]);
    const book = XLSX.read(exported, { type: 'buffer' });
    assert.deepEqual(book.SheetNames, ['Stock', 'Instructions']);
    const sheet = book.Sheets.Stock;
    XLSX.utils.sheet_add_aoa(sheet, [[12]], { origin: 'F2' });
    XLSX.utils.sheet_add_aoa(sheet, [['', '', '', '', 7, '']], { origin: 'A3' });
    XLSX.utils.sheet_add_aoa(sheet, [['Extra', '', '', '890000000009', '', '2.5']], { origin: 'A4' });
    const parsed = parseStockSheet(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    assert.deepEqual(parsed.rows, [{ rowNumber: 2, sku: 'FIX-1KG', barcode: '890000000001', newStock: 12 }]);
    assert.deepEqual(parsed.issues, [{ rowNumber: 4, message: '"2.5" is not a whole number of 0 or more.' }]);
});

test('a simple SKU + Stock sheet is accepted too', () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['SKU', 'Stock'], ['A-1', 5], ['', 3], ['B-2', '1,200']]), 'S');
    const parsed = parseStockSheet(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    assert.deepEqual(parsed.rows.map(r => [r.sku, r.newStock]), [['A-1', 5], ['B-2', 1200]]);
    assert.equal(parsed.issues[0].rowNumber, 3);
    const noStock = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(noStock, XLSX.utils.aoa_to_sheet([['SKU', 'Price'], ['A-1', 5]]), 'S');
    assert.match(parseStockSheet(XLSX.write(noStock, { type: 'buffer', bookType: 'xlsx' }) as Buffer).issues[0].message, /Stock/);
});

test('daily report workbook and summary', () => {
    const data = {
        day: '2026-12-21', generatedAt: new Date('2026-12-22T03:35:00Z'), trackingOn: true, settings,
        stock: [
            row({ sku: 'OUT', onHand: 0, available: 0, soldLast30Days: 6 }),
            row({ sku: 'LOW', onHand: 4, available: 3, reserved: 1, soldLast30Days: 20 }),
            row({ sku: 'OVER', onHand: 1, reserved: 3, available: -2, openOrderCodes: ['ABC', 'DEF'] }),
            row({ sku: 'OK', onHand: 50, available: 50 }),
            row({ sku: 'OFF', enabled: false }),
        ],
        soldYesterday: [
            { orderCode: 'ABC', placedAt: new Date('2026-12-21T05:00:00Z'), state: 'PaymentSettled', productName: 'Fixture food',
                variantName: '1kg', sku: 'OVER', quantity: 2, lineTotal: 50000 },
            { orderCode: 'ABC', placedAt: new Date('2026-12-21T05:00:00Z'), state: 'PaymentSettled', productName: 'Fixture food',
                variantName: '3kg', sku: 'LOW', quantity: 1, lineTotal: 25050 },
        ],
    };
    assert.deepEqual(summarizeStockReport(data), {
        day: '2026-12-21', trackingOn: true, orders: 1, unitsSold: 3, salesTotal: '₹750.50', outOfStock: 2, lowStock: 1, oversold: 1,
    });
    const book = XLSX.read(buildStockReportWorkbook(data), { type: 'buffer' });
    assert.deepEqual(book.SheetNames, ['Summary', 'Re-order list', 'Sold yesterday', 'Out of stock', 'Needs attention', 'Full stock list']);
    const rows = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1 });
    // Most urgent first; suggested = 30-day sales + low level - available
    assert.deepEqual(rows('Re-order list').slice(1).map(r => [r[2], r[9]]), [['OVER', 10], ['OUT', 16], ['LOW', 27]]);
    assert.deepEqual(rows('Needs attention')[2], ['Fixture food', '1kg', 'OVER', 1, 3, 2, 'ABC, DEF']);
    assert.equal(rows('Sold yesterday')[1][1], '2026-12-21 10:30');
    assert.equal(rows('Full stock list').length, 5);
});

test('product lists load the stock of all their sizes with one query', async () => {
    const { StockManagementService } = await import('../src/plugins/stock-management/stock-management.service');
    const { GlobalFlag } = await import('@vendure/common/lib/generated-types');
    const levels = [
        { productVariantId: 1, stockOnHand: 0, stockAllocated: 0 },
        { productVariantId: 2, stockOnHand: 5, stockAllocated: 2 },
        { productVariantId: 3, stockOnHand: 40, stockAllocated: 0 },
    ];
    let queries = 0;
    const connection = { getRepository: () => ({ find: async ({ where }: any) => {
        queries++;
        const ids = where.productVariantId.value as number[];
        return levels.filter(level => ids.includes(level.productVariantId));
    } }) };
    const store = new Map<string, unknown>();
    // Request cache: settings and the stock batch are shared within one request
    const cache = {
        get: (_ctx: unknown, key: string, make?: () => unknown) => {
            if (!store.has(key) && make) store.set(key, make());
            return store.get(key);
        },
        set: (_ctx: unknown, key: string, value: unknown) => store.set(key, value),
    };
    const globalSettings = { getSettings: async () => ({ trackInventory: true, outOfStockThreshold: 0 }) };
    const settingsStore = { get: async () => undefined };
    const service = new StockManagementService(
        connection as never, settingsStore as never, globalSettings as never, null as never, cache as never, null as never,
    );
    const variant = (id: number, patch = {}) => ({ id, trackInventory: GlobalFlag.INHERIT, useGlobalOutOfStockThreshold: true, ...patch });
    const results = await Promise.all([
        service.variantStockInfo({} as never, variant(1) as never),
        service.variantStockInfo({} as never, variant(2) as never),
        service.variantStockInfo({} as never, variant(3) as never),
        service.variantStockInfo({} as never, variant(3, { trackInventory: GlobalFlag.FALSE }) as never),
    ]);
    assert.deepEqual(results.map(result => result.label), ['Out of stock', 'Only 3 left', null, null]);
    assert.equal(queries, 1);
});

test('product cards add up all sizes, and show nothing when any size is untracked', () => {
    const label = (sizes: Array<{ tracked: boolean; available: number }>) => productStockInfo(settings, sizes).label;
    assert.equal(label([{ tracked: true, available: 0 }, { tracked: true, available: -2 }]), 'Out of stock');
    assert.equal(label([{ tracked: true, available: 2 }, { tracked: true, available: 1 }]), 'Only 3 left');
    assert.equal(label([{ tracked: true, available: 4 }, { tracked: true, available: 4 }]), 'Few left, order soon');
    assert.equal(label([{ tracked: true, available: 0 }, { tracked: false, available: 0 }]), null);
    assert.equal(label([{ tracked: true, available: 30 }]), null);
    assert.equal(label([]), null);
});

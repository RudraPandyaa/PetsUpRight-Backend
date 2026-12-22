import * as XLSX from 'xlsx';

import { StockSettings, stockInfo, suggestedReorder } from './stock-settings';

export interface StockRow {
    productName: string;
    variantName: string;
    sku: string;
    barcode: string;
    enabled: boolean;
    tracked: boolean;
    onHand: number;
    reserved: number;
    /** On hand minus reserved */
    available: number;
    soldYesterday: number;
    soldLast30Days: number;
    /** Codes of paid orders not yet fulfilled that contain this size */
    openOrderCodes: string[];
}

export interface SoldLine {
    orderCode: string;
    placedAt: Date;
    state: string;
    productName: string;
    variantName: string;
    sku: string;
    quantity: number;
    /** Paise, with tax */
    lineTotal: number;
}

export interface StockReportData {
    day: string;
    generatedAt: Date;
    trackingOn: boolean;
    settings: StockSettings;
    stock: StockRow[];
    soldYesterday: SoldLine[];
}

export interface StockReportSummary {
    day: string;
    trackingOn: boolean;
    orders: number;
    unitsSold: number;
    salesTotal: string;
    outOfStock: number;
    lowStock: number;
    oversold: number;
}

const rupees = (paise: number) => Math.round(paise) / 100;
const ist = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');

export function summarizeStockReport(data: StockReportData): StockReportSummary {
    const sellable = data.stock.filter(row => row.enabled);
    const statuses = sellable.map(row => stockInfo(data.settings, row.tracked, row.available).status);
    const salesTotal = data.soldYesterday.reduce((total, line) => total + line.lineTotal, 0);
    return {
        day: data.day,
        trackingOn: data.trackingOn,
        orders: new Set(data.soldYesterday.map(line => line.orderCode)).size,
        unitsSold: data.soldYesterday.reduce((total, line) => total + line.quantity, 0),
        salesTotal: new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(salesTotal / 100),
        outOfStock: statuses.filter(status => status === 'OUT_OF_STOCK').length,
        lowStock: statuses.filter(status => status === 'LOW_STOCK').length,
        oversold: sellable.filter(row => row.tracked && row.available < 0).length,
    };
}

function sheet(rows: (string | number | null)[][], widths: number[]) {
    const result = XLSX.utils.aoa_to_sheet(rows);
    result['!cols'] = widths.map(wch => ({ wch }));
    return result;
}

/** The daily inventory workbook attached to the report email. */
export function buildStockReportWorkbook(data: StockReportData): Buffer {
    const summary = summarizeStockReport(data);
    const sellable = data.stock.filter(row => row.enabled)
        .sort((a, b) => a.available - b.available || a.productName.localeCompare(b.productName));
    const status = (row: StockRow) => stockInfo(data.settings, row.tracked, row.available).status;
    const book = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(book, sheet([
        ['PetsUpRight daily inventory report'],
        ['Sales of', data.day],
        ['Generated (IST)', ist(data.generatedAt)],
        ['Stock tracking', data.trackingOn ? 'On' : 'Off (stock does not limit orders; numbers may not be current)'],
        [],
        ['Orders placed', summary.orders],
        ['Units sold', summary.unitsSold],
        ['Sales (incl. GST)', summary.salesTotal],
        ['Out of stock', summary.outOfStock],
        [`Low stock (${data.settings.lowStockThreshold} or fewer left)`, summary.lowStock],
        ['Sold more than in stock', summary.oversold],
        [],
        ['Tabs: Re-order list, Sold yesterday, Out of stock, Needs attention, Full stock list'],
        ['Suggested re-order = units sold in the last 30 days + the low stock level - units available now.'],
    ], [36, 60]), 'Summary');

    const reorderRows = sellable.filter(row => row.tracked && status(row) !== 'IN_STOCK');
    XLSX.utils.book_append_sheet(book, sheet([
        ['Product', 'Size', 'SKU', 'Barcode', 'Status', 'Available', 'On hand', 'Reserved', 'Sold last 30 days', 'Suggested re-order'],
        ...reorderRows.map(row => [
            row.productName, row.variantName, row.sku, row.barcode,
            status(row) === 'OUT_OF_STOCK' ? 'Out of stock' : 'Low stock',
            row.available, row.onHand, row.reserved, row.soldLast30Days,
            suggestedReorder(row.soldLast30Days, row.available, data.settings.lowStockThreshold),
        ]),
    ], [50, 30, 40, 16, 13, 10, 9, 9, 16, 17]), 'Re-order list');

    XLSX.utils.book_append_sheet(book, sheet([
        ['Order', 'Placed (IST)', 'Order status', 'Product', 'Size', 'SKU', 'Quantity', 'Amount (₹, incl. GST)'],
        ...[...data.soldYesterday].sort((a, b) => a.placedAt.getTime() - b.placedAt.getTime()).map(line => [
            line.orderCode, ist(line.placedAt), line.state, line.productName, line.variantName, line.sku,
            line.quantity, rupees(line.lineTotal),
        ]),
    ], [20, 17, 18, 50, 30, 40, 9, 20]), 'Sold yesterday');

    XLSX.utils.book_append_sheet(book, sheet([
        ['Product', 'Size', 'SKU', 'Barcode', 'On hand', 'Reserved', 'Sold last 30 days'],
        ...sellable.filter(row => row.tracked && row.available <= 0).map(row => [
            row.productName, row.variantName, row.sku, row.barcode, row.onHand, row.reserved, row.soldLast30Days,
        ]),
    ], [50, 30, 40, 16, 9, 9, 16]), 'Out of stock');

    XLSX.utils.book_append_sheet(book, sheet([
        ['More units are ordered than in stock. Contact these customers or restock before fulfilling.'],
        ['Product', 'Size', 'SKU', 'On hand', 'Reserved', 'Short by', 'Unfulfilled orders'],
        ...sellable.filter(row => row.tracked && row.available < 0).map(row => [
            row.productName, row.variantName, row.sku, row.onHand, row.reserved, -row.available, row.openOrderCodes.join(', '),
        ]),
    ], [50, 30, 40, 9, 9, 9, 60]), 'Needs attention');

    XLSX.utils.book_append_sheet(book, sheet([
        ['Product', 'Size', 'SKU', 'Barcode', 'Status', 'Available', 'On hand', 'Reserved', 'Sold yesterday', 'Sold last 30 days'],
        ...sellable.map(row => [
            row.productName, row.variantName, row.sku, row.barcode,
            !row.tracked ? 'Not tracked' : status(row) === 'OUT_OF_STOCK' ? 'Out of stock' : status(row) === 'LOW_STOCK' ? 'Low stock' : 'In stock',
            row.available, row.onHand, row.reserved, row.soldYesterday, row.soldLast30Days,
        ]),
    ], [50, 30, 40, 16, 13, 10, 9, 9, 14, 16]), 'Full stock list');

    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export const STOCK_SHEET_COLUMNS = ['Product', 'Size', 'SKU', 'Barcode', 'Current stock', 'New stock'] as const;

/** Every product size with its stock, for the client to fill in "New stock" and upload back. */
export function buildStockExportWorkbook(rows: Pick<StockRow, 'productName' | 'variantName' | 'sku' | 'barcode' | 'onHand'>[]): Buffer {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet([
        [...STOCK_SHEET_COLUMNS],
        ...[...rows].sort((a, b) => a.productName.localeCompare(b.productName) || a.variantName.localeCompare(b.variantName))
            .map(row => [row.productName, row.variantName, row.sku, row.barcode, row.onHand, null]),
    ], [50, 30, 40, 16, 14, 12]), 'Stock');
    XLSX.utils.book_append_sheet(book, sheet([
        ['How to update stock'],
        ['1. Fill in "New stock" for the sizes you want to change: the number of units you have on the shelf.'],
        ['2. Leave "New stock" empty to keep a size as it is.'],
        ['3. Do not change the SKU column; it is how each size is found. Products can also be found by Barcode.'],
        ['4. Upload the file in Catalog > Stock Settings > "Upload stock sheet". You will see a preview before anything is saved.'],
        [],
        ['Units in paid orders that are not yet fulfilled are reserved automatically, so count them as on the shelf.'],
    ], [110]), 'Instructions');
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export interface StockSheetRow {
    rowNumber: number;
    sku: string;
    barcode: string;
    newStock: number;
}

export interface StockSheetIssue {
    rowNumber: number;
    message: string;
}

const headerKey = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Reads a stock sheet: the exported one ("New stock"), or any sheet with an
 * SKU or Barcode column and a "Stock" / "New stock" / "Quantity" column.
 */
export function parseStockSheet(file: Buffer): { rows: StockSheetRow[]; issues: StockSheetIssue[] } {
    const book = XLSX.read(file, { type: 'buffer' });
    const first = book.Sheets[book.SheetNames[0]];
    const table = XLSX.utils.sheet_to_json<unknown[]>(first, { header: 1, blankrows: false, defval: '' });
    const headerIndex = table.findIndex(row => row.some(cell => ['sku', 'barcode'].includes(headerKey(cell))));
    if (headerIndex < 0) return { rows: [], issues: [{ rowNumber: 1, message: 'No "SKU" or "Barcode" column found.' }] };
    const headers = table[headerIndex].map(headerKey);
    const column = (...names: string[]) => names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1;
    const skuColumn = column('sku');
    const barcodeColumn = column('barcode', 'upceancode', 'ean', 'eancode');
    const stockColumn = column('newstock', 'stock', 'quantity', 'qty', 'stockonhand');
    if (stockColumn < 0) {
        return { rows: [], issues: [{ rowNumber: headerIndex + 1, message: 'No "New stock" or "Stock" column found.' }] };
    }
    const rows: StockSheetRow[] = [];
    const issues: StockSheetIssue[] = [];
    table.slice(headerIndex + 1).forEach((cells, index) => {
        const rowNumber = headerIndex + index + 2;
        const raw = String(cells[stockColumn] ?? '').trim();
        if (raw === '') return;
        const sku = skuColumn >= 0 ? String(cells[skuColumn] ?? '').trim() : '';
        const barcode = barcodeColumn >= 0 ? String(cells[barcodeColumn] ?? '').trim() : '';
        const newStock = Number(raw.replace(/,/g, ''));
        if (!sku && !barcode) issues.push({ rowNumber, message: 'Stock is filled in but SKU and Barcode are empty.' });
        else if (!Number.isInteger(newStock) || newStock < 0 || newStock > 1_000_000) {
            issues.push({ rowNumber, message: `"${raw}" is not a whole number of 0 or more.` });
        } else rows.push({ rowNumber, sku, barcode, newStock });
    });
    return { rows, issues };
}

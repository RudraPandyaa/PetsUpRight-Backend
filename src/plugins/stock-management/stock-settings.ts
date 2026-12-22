/**
 * Stock Settings (Catalog > Stock Settings in the dashboard). Whether stock is
 * tracked at all is Vendure's own global "Track inventory" setting; everything
 * else is kept in the settings store under `stockManagement.settings`.
 * Over-ordering is never allowed: the global out-of-stock threshold stays 0.
 */
export interface StockSettings {
    /** What the website does with a product whose stock is 0 */
    outOfStockDisplay: 'SHOW' | 'HIDE';
    /** At or below this many left the product shows the "few left" message; 0 = off */
    lowStockThreshold: number;
    /** At or below this many left the exact number is shown instead; 0 = never */
    showCountAtOrBelow: number;
    fewLeftMessage: string;
    /** "{count}" is replaced with the number left */
    countMessage: string;
    reportEnabled: boolean;
    reportRecipients: string[];
}

export const defaultStockSettings: StockSettings = {
    outOfStockDisplay: 'SHOW',
    lowStockThreshold: 10,
    showCountAtOrBelow: 5,
    fewLeftMessage: 'Few left, order soon',
    countMessage: 'Only {count} left',
    reportEnabled: true,
    reportRecipients: ['petsupright@gmail.com', 'vashishth@albanoir.com'],
};

export const STOCK_SETTINGS_KEY = 'stockManagement.settings';

/** Settings saved by an older version may lack newer fields. */
export function normalizeStockSettings(value: unknown): StockSettings {
    const saved = value && typeof value === 'object' ? value as Partial<StockSettings> : {};
    return { ...defaultStockSettings, ...saved };
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function validateStockSettings(settings: StockSettings): string | undefined {
    const count = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100000;
    if (!['SHOW', 'HIDE'].includes(settings.outOfStockDisplay)) return 'Choose how out of stock products are shown.';
    if (!count(settings.lowStockThreshold)) return 'Low stock level must be a whole number of 0 or more.';
    if (!count(settings.showCountAtOrBelow)) return '"Show the number from" must be a whole number of 0 or more.';
    if (settings.lowStockThreshold && settings.showCountAtOrBelow > settings.lowStockThreshold) {
        return '"Show the number from" cannot be higher than the low stock level.';
    }
    if (!settings.fewLeftMessage.trim() || settings.fewLeftMessage.length > 60) return 'Enter a few-left message of up to 60 characters.';
    if (!settings.countMessage.includes('{count}') || settings.countMessage.length > 60) {
        return 'The number message must contain {count}, e.g. "Only {count} left", and be up to 60 characters.';
    }
    if (settings.reportRecipients.length > 10) return 'Add up to 10 report email addresses.';
    const invalid = settings.reportRecipients.find(address => !EMAIL.test(address));
    if (invalid) return `"${invalid}" is not a valid email address.`;
    if (settings.reportEnabled && !settings.reportRecipients.length) return 'Add at least one email address for the daily report.';
}

export function cleanStockSettings(settings: StockSettings): StockSettings {
    return {
        ...settings,
        fewLeftMessage: settings.fewLeftMessage.trim(),
        countMessage: settings.countMessage.trim(),
        reportRecipients: [...new Set(settings.reportRecipients.map(address => address.trim().toLowerCase()).filter(Boolean))],
    };
}

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export interface StockInfo {
    status: StockStatus;
    /** Shown on the website, e.g. "Only 3 left"; null when nothing is shown */
    label: string | null;
    /** The number left, only when the settings allow showing it */
    quantityLeft: number | null;
}

/**
 * What the website shows for one product size. `available` is Vendure's
 * saleable stock (on hand minus reserved); untracked stock is always in stock.
 */
export function stockInfo(settings: StockSettings, tracked: boolean, available: number): StockInfo {
    if (!tracked) return { status: 'IN_STOCK', label: null, quantityLeft: null };
    if (available <= 0) return { status: 'OUT_OF_STOCK', label: 'Out of stock', quantityLeft: null };
    if (settings.showCountAtOrBelow && available <= settings.showCountAtOrBelow) {
        return {
            status: 'LOW_STOCK',
            label: settings.countMessage.replace('{count}', String(available)),
            quantityLeft: available,
        };
    }
    if (settings.lowStockThreshold && available <= settings.lowStockThreshold) {
        return { status: 'LOW_STOCK', label: settings.fewLeftMessage, quantityLeft: null };
    }
    return { status: 'IN_STOCK', label: null, quantityLeft: null };
}

/**
 * What a product card shows: the product's sizes added together. A product
 * with any untracked size can always be ordered, so it shows nothing.
 */
export function productStockInfo(settings: StockSettings, sizes: Array<{ tracked: boolean; available: number }>): StockInfo {
    if (!sizes.length || sizes.some(size => !size.tracked)) return stockInfo(settings, false, 0);
    return stockInfo(settings, true, sizes.reduce((sum, size) => sum + Math.max(0, size.available), 0));
}

/** The day before `now` in India, as UTC instants [start, end). */
export function previousIstDay(now: Date): { start: Date; end: Date; label: string } {
    const offset = 330 * 60_000;
    const istMidnight = new Date(Math.floor((now.getTime() + offset) / 86_400_000) * 86_400_000 - offset);
    const start = new Date(istMidnight.getTime() - 86_400_000);
    const label = new Date(start.getTime() + offset).toISOString().slice(0, 10);
    return { start, end: istMidnight, label };
}

/**
 * Units to re-order so the product lasts about 30 days and stays above the
 * low stock level: last 30 days' sales plus the low stock level, minus what
 * is available now.
 */
export function suggestedReorder(soldLast30Days: number, available: number, lowStockThreshold: number): number {
    const target = soldLast30Days + lowStockThreshold;
    return Math.max(0, target - Math.max(0, available), available <= 0 && target === 0 ? 1 : 0);
}

import { ID, Injector, Logger, RequestContext } from '@vendure/core';

import { loggerCtx } from './constants';
import { InvoiceSettings } from './entities/invoice-settings.entity';
import { invoiceDownloadUrl, invoiceFileName } from './invoice-link';
import { InvoicePdfService } from './services/invoice-pdf.service';
import { InvoiceSettingsService } from './services/invoice-settings.service';
import { InvoiceService } from './services/invoice.service';

/** Seller details a tax invoice cannot go out without. */
export function hasSellerDetails(settings: InvoiceSettings): boolean {
    return Boolean(settings.sellerGstin?.trim() && settings.sellerAddress?.trim());
}

/**
 * True when invoices are issued at payment, so the order confirmation
 * (payment successful) email carries the invoice instead of a separate email.
 */
export function invoiceGoesWithConfirmation(settings: InvoiceSettings): boolean {
    return (
        settings.enabled &&
        settings.emailCustomer &&
        settings.issueOn === 'PAYMENT_SETTLED' &&
        hasSellerDetails(settings)
    );
}

export interface ConfirmationInvoice {
    invoiceNumber: string;
    downloadUrl: string;
    fileName: string;
    pdfBase64: string;
}

/**
 * Issues (or reuses) the order's invoice and renders its PDF for the order
 * confirmation email. Returns null when invoices don't go with that email or
 * anything fails: the confirmation email must still be sent without it.
 */
export async function loadConfirmationInvoice(
    ctx: RequestContext,
    injector: Injector,
    orderId: ID,
): Promise<ConfirmationInvoice | null> {
    try {
        const settings = await injector.get(InvoiceSettingsService).get(ctx);
        if (!invoiceGoesWithConfirmation(settings)) return null;

        const invoiceService = injector.get(InvoiceService);
        // Safe to call alongside the plugin's own issuing: it reuses an existing invoice.
        const invoice = await invoiceService.issueForOrder(ctx, orderId, { sendEmail: false });
        const pdf = await injector.get(InvoicePdfService).render(invoice.data);
        await invoiceService
            .markEmailed(ctx, invoice.id)
            .catch(error => Logger.warn(`Could not record emailedAt: ${String(error)}`, loggerCtx));

        return {
            invoiceNumber: invoice.invoiceNumber,
            downloadUrl: invoiceDownloadUrl(ctx, invoice.id, invoice.invoiceNumber),
            fileName: invoiceFileName(invoice.invoiceNumber),
            pdfBase64: pdf.toString('base64'),
        };
    } catch (error) {
        Logger.error(
            `Could not attach invoice to the order confirmation email (order ${String(orderId)}): ${
                error instanceof Error ? error.message : String(error)
            }`,
            loggerCtx,
        );
        return null;
    }
}

import { Customer, EntityHydrator, TransactionalConnection } from '@vendure/core';
import {
    orderConfirmationHandler,
    shippingLinesWithMethod,
    transformOrderLineAssetUrls,
} from '@vendure/email-plugin';

import { loadConfirmationInvoice } from '../invoice/invoice-attachment';

export const storefrontOrderConfirmationHandler = orderConfirmationHandler
    .loadData(async ({ event, injector }) => {
        await injector.get(EntityHydrator).hydrate(event.ctx, event.order, {
            relations: ['lines.featuredAsset', 'shippingLines.shippingMethod'],
        });
        transformOrderLineAssetUrls(event.ctx, event.order, injector);

        const customer = await injector.get(TransactionalConnection)
            .getRepository(event.ctx, Customer)
            .findOne({
                where: { id: event.order.customer!.id },
                relations: ['user'],
                select: { id: true, user: { id: true, verified: true } },
            });

        // The GST invoice travels with this (payment successful) email.
        const invoice = await loadConfirmationInvoice(event.ctx, injector, event.order.id);

        return {
            shippingLines: shippingLinesWithMethod(event.order),
            showAccountTrackingNote: customer != null && customer.user?.verified !== true,
            invoice,
        };
    })
    .setAttachments(event =>
        event.data.invoice
            ? [
                  {
                      filename: event.data.invoice.fileName,
                      content: Buffer.from(event.data.invoice.pdfBase64, 'base64'),
                      contentType: 'application/pdf',
                  },
              ]
            : [],
    )
    .setTemplateVars(event => ({
        order: event.order,
        shippingLines: event.data.shippingLines,
        showAccountTrackingNote: event.data.showAccountTrackingNote,
        invoiceNumber: event.data.invoice?.invoiceNumber ?? '',
        invoiceDownloadUrl: event.data.invoice?.downloadUrl ?? '',
    }));

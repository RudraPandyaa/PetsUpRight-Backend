import { EmailEventListener } from '@vendure/email-plugin';

import { StockReportEvent } from './stock-report.event';

export const stockReportEmailHandler = new EmailEventListener('stock-daily-report')
    .on(StockReportEvent)
    .filter(event => event.recipients.length > 0)
    .setRecipient(event => event.recipients.join(','))
    .setFrom('{{ fromAddress }}')
    .setSubject(event => {
        const { outOfStock, lowStock, oversold } = event.summary;
        const alerts = [
            oversold && `${oversold} oversold`,
            outOfStock && `${outOfStock} out of stock`,
            lowStock && `${lowStock} low`,
        ].filter(Boolean).join(', ');
        return `Daily inventory report ${event.summary.day}${alerts ? ` (${alerts})` : ''}`;
    })
    .setAttachments(event => [{
        filename: event.fileName,
        content: Buffer.from(event.workbookBase64, 'base64'),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }])
    .setTemplateVars(event => ({ ...event.summary }));

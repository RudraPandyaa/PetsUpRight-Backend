import { RequestContext, VendureEvent } from '@vendure/core';

import type { StockReportSummary } from './stock-report';

/** Published once a day (or from the "Send test report" button) to email the inventory report. */
export class StockReportEvent extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public recipients: string[],
        public summary: StockReportSummary,
        /** The Excel workbook, base64 so it survives the email job queue */
        public workbookBase64: string,
        public fileName: string,
    ) {
        super();
    }
}

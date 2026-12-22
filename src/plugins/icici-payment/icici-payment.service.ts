import {
    BadGatewayException, BadRequestException, Inject, Injectable, Logger, OnApplicationBootstrap, ServiceUnavailableException,
} from '@nestjs/common';
import {
    Order, OrderService, Payment, PaymentMethodService, RequestContext, RequestContextService,
    TransactionalConnection, isGraphQlErrorResult,
} from '@vendure/core';
import { createHash } from 'node:crypto';
import { In, IsNull, Raw } from 'typeorm';
import { IciciTransaction } from './entities/icici-transaction.entity';
import { secureHash, transactionReference, verifiedHash, verifiedStatusHash } from './icici-payment.crypto';
import { ICICI_METHOD, ICICI_OPTIONS, IciciFields, IciciOptions, IciciStatus } from './icici-payment.types';

const openStatuses: IciciStatus[] = ['CREATED', 'INITIATED', 'PENDING'];
const unreconciledStatuses: IciciStatus[] = [...openStatuses, 'SUCCESS'];
const successCodes = ['0', '00', '000', '0000'];
const notFoundCodes = ['P0039', 'P1100'];
const rejectedSaleCodes = ['01', '07', 'P1005', 'P1006', 'P1008', 'P1011', 'P1012', 'A1011'];
const expiryCodes = ['P0031', 'P9505'];
const inFlightWindowMinutes = 30;
const hosts = {
    uat: ['pgpayuat.icicibank.com', 'pgpayuat.icici.bank.in'],
    production: ['pgpay.icicibank.com', 'pgpay.icici.bank.in'],
};

@Injectable()
export class IciciPaymentService implements OnApplicationBootstrap {
    private readonly logger = new Logger(IciciPaymentService.name);
    private readonly settlements = new WeakMap<RequestContext, IciciTransaction>();

    constructor(
        private readonly connection: TransactionalConnection,
        private readonly contexts: RequestContextService,
        private readonly orders: OrderService,
        private readonly methods: PaymentMethodService,
        @Inject(ICICI_OPTIONS) private readonly options: IciciOptions,
    ) {}

    find(ctx: RequestContext, reference: string) {
        return this.connection.getRepository(ctx, IciciTransaction).findOneBy({ reference, ...this.scope() });
    }

    async initiate(ctx: RequestContext, order: Order) {
        return this.initiateAttempt(ctx, order, true);
    }

    private async initiateAttempt(ctx: RequestContext, order: Order, allowReplacement: boolean): Promise<ReturnType<IciciPaymentService['result']>> {
        const config = this.config();
        const amount = order.totalWithTax;
        const email = order.customer?.emailAddress?.trim() ?? '';
        const phone = (order.shippingAddress?.phoneNumber || order.customer?.phoneNumber || '').trim();
        const customerName = [order.customer?.firstName, order.customer?.lastName]
            .filter(Boolean).join(' ').trim().replace(/\s+/g, ' ');
        if (email.length > 48 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new BadRequestException('Please enter a valid email address of up to 48 characters.');
        }
        if (!/^\d{10,13}$/.test(phone)) {
            throw new BadRequestException('Please enter a mobile number with 10 to 13 digits.');
        }
        if (order.currencyCode !== 'INR' || !Number.isSafeInteger(amount) || amount <= 0 ||
            amount > 999999999 || !order.shippingLines.length) {
            throw new BadRequestException('Check the checkout email, phone, delivery and order amount');
        }
        const reservation = await this.connection.withTransaction(ctx, async tx => {
            const locked = await this.connection.getRepository(tx, Order).findOne({
                where: { id: order.id }, lock: { mode: 'pessimistic_write' },
            });
            if (!locked || locked.state !== 'ArrangingPayment' || locked.totalWithTax !== amount) {
                throw new BadRequestException('The order changed before payment could start');
            }
            const repo = this.connection.getRepository(tx, IciciTransaction);
            const existing = await repo.findOne({
                where: { orderId: order.id, status: In(unreconciledStatuses) },
                order: { id: 'DESC' },
            });
            if (existing) {
                if (!this.inScope(existing) || existing.manualReview) {
                    throw new BadRequestException('An earlier payment requires review. Please contact support before trying again.');
                }
                if (existing.channelToken !== ctx.channel.token) {
                    throw new BadRequestException('An unresolved payment already exists for this order');
                }
                // The total changed (e.g. a new address changed the delivery fee) after this attempt started.
                return { sale: existing, created: false, amountChanged: existing.amount !== amount };
            }
            const activeMethods = await this.methods.getActivePaymentMethods(tx);
            const method = activeMethods.find(candidate => candidate.code === ICICI_METHOD && candidate.handler.code === ICICI_METHOD);
            const eligible = (await this.methods.getEligiblePaymentMethods(tx, order))
                .some(quote => quote.code === ICICI_METHOD && quote.isEligible);
            if (!method || !eligible) throw new ServiceUnavailableException('ICICI payment is not available for this order');

            return {
                sale: await repo.save(repo.create({
                    orderId: order.id, orderCode: order.code, channelToken: ctx.channel.token,
                    amount, reference: transactionReference(), status: 'CREATED', ...this.scope(),
                })),
                created: true,
                amountChanged: false,
            };
        }); 
        const { sale } = reservation;
        const repo = this.connection.getRepository(ctx, IciciTransaction);
        if (reservation.amountChanged) {
            // Ask ICICI about the old attempt. Once it has failed or expired a new attempt
            // for the new total can start; while it can still be paid, keep blocking so the
            // customer is never charged twice.
            const updated = await this.refresh(ctx, sale).catch(() => sale);
            if (allowReplacement && ['FAILED', 'EXPIRED'].includes(updated.status)) {
                this.diagnostic(sale.reference, config.sale, 'SALE', 'amount_changed_attempt_replaced');
                return this.initiateAttempt(ctx, order, false);
            }
            throw new BadRequestException('An unresolved payment already exists for this order');
        }
        this.diagnostic(sale.reference, config.sale, 'SALE', reservation.created ? 'attempt_created' : 'attempt_reused');
        if (!reservation.created) {
            if (sale.status === 'SUCCESS') return this.result(sale);
            const existingLink = this.hostedUrl(sale.paymentUrl, config.bankHosts);
            if (sale.paymentUrl && !this.validTransactionContext(existingLink?.searchParams.get('tranCtx'))) {
                await repo.update({ id: sale.id, paymentUrl: sale.paymentUrl }, { paymentUrl: null });
            }
            // A concurrent Sale may still be in flight. Its owner records the outcome.
            if (sale.status === 'CREATED' && !await repo.existsBy({ id: sale.id, createdAt: this.agedAttempt() })) {
                return this.result(sale);
            }
            let updated: IciciTransaction;
            try {
                updated = await this.refresh(ctx, sale);
            } catch {
                return this.result(await repo.findOneByOrFail({ id: sale.id }));
            }
            if (allowReplacement && ['FAILED', 'EXPIRED'].includes(updated.status)) {
                return this.initiateAttempt(ctx, order, false);
            }
            // A local clock cannot expire a hosted session. Use the bank's verified STATUS outcome.
            const refreshedLink = this.hostedUrl(updated.paymentUrl, config.bankHosts);
            return this.result(updated,
                this.validTransactionContext(refreshedLink?.searchParams.get('tranCtx')) ? refreshedLink?.href : null);
        }

        try {
            // Format the instant of the request in IST. Database timestamps without
            // time zones can be interpreted in the Node process's local time zone.
            const date = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19).replace(/\D/g, '');
            const { merchantId, ...aggregatorFields } = this.merchantFields();
            const hasSupportedName = customerName.length <= 45 && /^[a-zA-Z0-9]+(?: [a-zA-Z0-9]+)*$/.test(customerName);
            const response = await this.request(config.sale, {
                ...aggregatorFields,
                amount: (amount / 100).toFixed(2),
                currencyCode: '356',
                customerEmailID: email,
                customerMobileNo: phone,
                ...(hasSupportedName && { customerName }),
                merchantId,
                merchantTxnNo: sale.reference,
                payType: 0,
                returnURL: config.callback.href,
                transactionType: 'SALE',
                txnDate: date,
            }, sale.reference);
            if (!this.matchesMerchant(response) || response.merchantTxnNo !== sale.reference) {
                this.diagnostic(sale.reference, config.sale, 'SALE', 'merchant_or_reference_mismatch', response);
                throw new BadGatewayException('ICICI sale reference does not match');
            }
            if (response.responseCode !== 'R1000') {
                this.diagnostic(sale.reference, config.sale, 'SALE', 'gateway_rejected_sale', response);
                await repo.update({ id: sale.id, status: In(openStatuses) }, { status: 'PENDING' });
                return this.result(await repo.findOneByOrFail({ id: sale.id }), null, true);
            }
            const redirect = this.hostedUrl(response.redirectURI, config.bankHosts);
            const context = response.tranCtx;
            const otpCaptureMode = response.showOTPCapturePage;
            const hostedFailure = !redirect ? 'invalid_redirect_uri'
                : !this.validTransactionContext(context) ? 'missing_or_invalid_transaction_context'
                : otpCaptureMode !== undefined && otpCaptureMode !== 'N' ? 'unexpected_otp_capture_mode' : undefined;
            if (!redirect || !this.validTransactionContext(context) || hostedFailure) {
                this.diagnostic(sale.reference, config.sale, 'SALE', hostedFailure ?? 'invalid_redirect_uri', response);
                throw new BadGatewayException('ICICI did not return a valid hosted checkout URL');
            }
            redirect.searchParams.set('tranCtx', context);
            await repo.update({ id: sale.id, status: In(openStatuses) }, { status: 'INITIATED', paymentUrl: redirect.href });
            const updated = await repo.findOneByOrFail({ id: sale.id });
            if (updated.paymentUrl === redirect.href) {
                this.diagnostic(sale.reference, config.sale, 'SALE', 'hosted_checkout_ready');
            }
            return this.result(updated, updated.paymentUrl);
        } catch (error) {
            this.logger.warn('ICICI initiation result is uncertain for transaction ' + sale.id + ': ' + this.errorText(error));
            await repo.update({ id: sale.id, status: 'CREATED' }, { status: 'PENDING' });
            return this.result(await repo.findOneByOrFail({ id: sale.id }));
        }
    }

    async status(ctx: RequestContext, sale: IciciTransaction) {
        this.requireScope(sale);
        if (sale.status === 'FAILED' || sale.status === 'EXPIRED') return this.result(sale);
        let fresh: IciciTransaction;
        try {
            fresh = await this.refresh(ctx, sale);
        } catch {
            return this.result(sale);
        }
        if (fresh.status !== 'SUCCESS' || fresh.vendurePaymentId) return this.result(fresh);

        try {
            return await this.reconcile(fresh);
        } catch (error) {
            this.logger.warn('Verified ICICI transaction awaits Vendure settlement: ' + fresh.id + ': ' + this.errorText(error));
            return this.result(fresh);
        }
    }

    async notify(body: unknown, browserReturn = false) {
        this.config();
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw new BadRequestException('Invalid ICICI notification');
        }
        const fields = body as IciciFields;
        const reference = fields.merchantTxnNo;
        const source = browserReturn ? 'browser_return' : 'payment_advice';
        const referenceValid = typeof reference === 'string' && /^[A-F0-9]{20}$/.test(reference);
        const merchantMatches = this.matchesMerchant(fields);
        const signatureVerified = referenceValid && merchantMatches && verifiedHash(fields, this.options.secretKey);
        const log = (stage: string, extra: Record<string, unknown> = {}) => this.logger[
            stage === 'notification_received' ? 'log' : 'warn'](JSON.stringify({
            environment: this.options.environment, operation: 'NOTIFY', source, stage,
            reference: referenceValid ? reference : undefined, referenceValid, merchantMatches, signatureVerified,
            responseCode: typeof fields.responseCode === 'string' ? fields.responseCode.slice(0, 8) : undefined,
            txnStatus: typeof fields.txnStatus === 'string' ? fields.txnStatus.slice(0, 8) : undefined,
            gatewayMessage: this.gatewayMessage(fields), fieldNames: Object.keys(fields).sort(), ...extra,
        }));
        // A browser return is only a hint: settlement always re-verifies with a signed STATUS call.
        // Without a payment-advice webhook, an unverifiable return still triggers that STATUS check.
        if (!referenceValid || !merchantMatches || (!signatureVerified && !browserReturn)) {
            log('notification_rejected');
            throw new BadRequestException('Invalid ICICI notification');
        }
        log(signatureVerified ? 'notification_received' : 'unverified_return_checking_status');
        const sale = await this.connection.rawConnection.getRepository(IciciTransaction).findOneBy({ reference, ...this.scope() });
        if (!sale) {
            log('notification_unknown_transaction');
            throw new BadRequestException('ICICI transaction not found');
        }
        try {
            const result = await this.reconcile(sale);
            return { reference, orderCode: sale.orderCode, status: result.status, manualReview: result.manualReview };
        } catch (error) {
            this.logger.warn('ICICI notification could not reconcile transaction ' + sale.id + ': ' + this.errorText(error));
            if (!browserReturn) throw error;
            return { reference, orderCode: sale.orderCode, status: 'PENDING' as const };
        }
    }

    returnUrl(reference?: string, orderCode?: string) {
        const url = this.httpsUrl(this.options.returnUrl);
        if (reference) url.searchParams.set('merchantTransactionId', reference);
        if (orderCode) {
            const fragment = new URLSearchParams(url.hash.slice(1));
            fragment.set('orderCode', orderCode);
            url.hash = fragment.toString();
        }
        return url.href;
    }

    async reconcilePayments() {
        if (!this.options.enabled) return;
        const repo = this.connection.rawConnection.getRepository(IciciTransaction);
        const unsettled = { ...this.scope(), manualReview: false, vendurePaymentId: IsNull() };
        const sales = await repo.find({
            where: [
                { ...unsettled, status: In(['INITIATED', 'PENDING', 'SUCCESS'] satisfies IciciStatus[]) },
                { ...unsettled, status: 'CREATED', createdAt: this.agedAttempt() },
            ],
            order: { updatedAt: 'ASC' }, take: 5,
        });
        for (const sale of sales) {
            await repo.update(sale.id, { updatedAt: new Date() });
            try {
                await this.reconcile(sale);
            } catch (error) {
                this.logger.warn('ICICI reconciliation will retry transaction ' + sale.id + ': ' + this.errorText(error));
            }
        }
    }

    verifiedSettlement(ctx: RequestContext) {
        return this.settlements.get(ctx);
    }

    private agedAttempt() {
        const cutoff = this.connection.rawConnection.options.type === 'postgres'
            ? `LOCALTIMESTAMP - INTERVAL '${inFlightWindowMinutes} minutes'`
            : `CURRENT_TIMESTAMP - INTERVAL ${inFlightWindowMinutes} MINUTE`;
        return Raw(column => `${column} <= ${cutoff}`);
    }

    private async refresh(ctx: RequestContext, sale: IciciTransaction) {
        const config = this.config();
        this.requireScope(sale);
        if (sale.status === 'SUCCESS' || sale.manualReview) return sale;
        const repo = this.connection.getRepository(ctx, IciciTransaction);
        if (sale.status === 'CREATED' && !await repo.existsBy({ id: sale.id, createdAt: this.agedAttempt() })) return sale;
        const requestReference = transactionReference();
        const response = await this.request(config.command, {
            ...this.merchantFields(),
            merchantTxnNo: requestReference,
            originalTxnNo: sale.reference,
            transactionType: 'STATUS',
        }, sale.reference);
        const requestCode = String(response.responseCode ?? '');
        const notFound = notFoundCodes.includes(requestCode);
        const explicitlyIdentifiesSale = response.merchantTxnNo === sale.reference || response.originalTxnNo === sale.reference;
        const matchesSale = response.merchantTxnNo === sale.reference ||
            (response.merchantTxnNo === requestReference && (response.originalTxnNo === sale.reference || notFound)) ||
            (notFound && response.merchantTxnNo == null);
        if (!this.matchesMerchant(response) || !matchesSale ||
            (response.originalTxnNo != null && response.originalTxnNo !== sale.reference)) {
            this.diagnostic(sale.reference, config.command, 'STATUS', 'merchant_or_reference_mismatch', response);
            throw new BadGatewayException('ICICI status response does not match the sale');
        }
        const requestSucceeded = successCodes.includes(requestCode);
        const outcome = requestSucceeded ? String(response.txnResponseCode ?? '') : requestCode;
        let status: IciciStatus = 'PENDING';
        let gatewayId: string | undefined;
        if (requestSucceeded && response.txnStatus === 'SUC') {
            const gatewayAmount = typeof response.amount === 'string' && /^\d{1,9}(\.\d{1,2})?$/.test(response.amount)
                ? Math.round(Number(response.amount) * 100) : undefined;
            if (!successCodes.includes(outcome) || gatewayAmount !== sale.amount ||
                typeof response.txnID !== 'string' || !/^[a-zA-Z0-9]{1,24}$/.test(response.txnID) ||
                (response.transactionType != null && response.transactionType !== 'SALE') ||
                (response.currencyCode != null && String(response.currencyCode) !== '356')) {
                this.diagnostic(sale.reference, config.command, 'STATUS', 'inconsistent_success', response);
                throw new BadGatewayException('ICICI returned an inconsistent successful payment');
            }
            status = 'SUCCESS';
            gatewayId = response.txnID;
        } else if (this.options.confirmedNotFoundCodes?.includes(requestCode) && notFound &&
            explicitlyIdentifiesSale && !sale.paymentUrl &&
            await repo.existsBy({ id: sale.id, createdAt: this.agedAttempt() })) {
            // A signed error must identify this specific original sale. An omitted reference is inconclusive.
            status = 'EXPIRED';
        } else if (expiryCodes.includes(outcome) && (requestSucceeded || explicitlyIdentifiesSale)) {
            status = 'EXPIRED';
        } else if (requestSucceeded && response.txnStatus === 'REJ' && outcome &&
            outcome !== 'P0030' && !successCodes.includes(outcome) && !notFoundCodes.includes(outcome)) {
            status = 'FAILED';
        }
        if (!requestSucceeded || response.txnStatus === 'REJ') {
            this.diagnostic(sale.reference, config.command, 'STATUS', 'gateway_status_not_successful', response);
        }
        await repo.update({ id: sale.id, status: In(openStatuses), ...this.scope() }, {
            status,
            ...(gatewayId && { gatewayId }),
            ...(status !== 'PENDING' && { paymentUrl: null }),
        });
        return repo.findOneByOrFail({ id: sale.id });
    }

    private async reconcile(sale: IciciTransaction) {
        this.requireScope(sale);
        if (sale.manualReview) return this.result(sale);
        const ctx = await this.contexts.create({ apiType: 'admin', channelOrToken: sale.channelToken });
        const fresh = await this.refresh(ctx, sale);
        if (fresh.status !== 'SUCCESS' || fresh.vendurePaymentId) return this.result(fresh);

        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.connection.getRepository(tx, Order).findOne({
                where: { id: sale.orderId }, lock: { mode: 'pessimistic_write' },
            });
            const repo = this.connection.getRepository(tx, IciciTransaction);
            const verified = await repo.findOneByOrFail({ id: sale.id });
            this.requireScope(verified);
            if (verified.vendurePaymentId) return this.result(verified);
            if (verified.manualReview) return this.result(verified);
            if (!order || order.code !== verified.orderCode || order.currencyCode !== 'INR' ||
                verified.status !== 'SUCCESS' || !verified.gatewayId) {
                throw new ServiceUnavailableException('Verified payment requires reconciliation');
            }
            const payments = this.connection.getRepository(tx, Payment);
            const criteria = {
                transactionId: verified.gatewayId, method: ICICI_METHOD,
                order: { id: order.id }, state: 'Settled' as const,
            };
            let payment = await payments.findOneBy(criteria);
            if (!payment) {
                if (order.state === 'Cancelled') {
                    await repo.update(verified.id, { manualReview: true });
                    this.logger.warn(JSON.stringify({ stage: 'cancelled_order_manual_review', reference: verified.reference,
                        environment: this.options.environment }));
                    return this.result({ ...verified, manualReview: true });
                }
                const method = (await this.methods.getMethodAndOperations(tx, ICICI_METHOD)).handler;
                if (order.state !== 'ArrangingPayment' || method.code !== ICICI_METHOD) {
                    throw new ServiceUnavailableException('Verified payment requires reconciliation');
                }
                this.settlements.set(tx, verified);
                try {
                    const result = await this.orders.addPaymentToOrder(tx, order.id, { method: ICICI_METHOD, metadata: {} });
                    if (isGraphQlErrorResult(result)) throw new ServiceUnavailableException('Vendure could not record payment');
                    payment = await payments.findOneByOrFail(criteria);
                } finally {
                    this.settlements.delete(tx);
                }
            }
            if (payment.amount !== verified.amount) throw new ServiceUnavailableException('Recorded payment amount mismatch');
            await repo.update(verified.id, { vendurePaymentId: String(payment.id), paymentUrl: null });
            return this.result(await repo.findOneByOrFail({ id: verified.id }));
        });
    }

    private result(sale: IciciTransaction, paymentUrl?: string | null, gatewayRejected = false) {
        const status = sale.status === 'SUCCESS' && !sale.vendurePaymentId ? 'PENDING' : sale.status;
        return {
            merchantTransactionId: sale.reference, status,
            paymentUrl: ['INITIATED', 'PENDING'].includes(status) ? paymentUrl ?? null : null,
            initiationIncomplete: openStatuses.includes(sale.status) && !sale.paymentUrl,
            manualReview: sale.manualReview,
            gatewayRejected,
        };
    }

    private scope() {
        return {
            environment: this.options.environment,
            merchantId: this.options.merchantId,
            aggregatorId: this.options.aggregatorId || '',
        };
    }

    private inScope(sale: IciciTransaction) {
        const { environment, merchantId, aggregatorId } = this.scope();
        return sale.environment === environment && sale.merchantId === merchantId && sale.aggregatorId === aggregatorId;
    }

    private requireScope(sale: IciciTransaction) {
        if (!this.inScope(sale)) throw new BadRequestException('ICICI transaction is outside the active payment configuration');
    }

    private merchantFields() {
        return {
            merchantId: this.options.merchantId,
            ...(this.options.aggregatorId && { aggregatorID: this.options.aggregatorId }),
        };
    }

    private matchesMerchant(response: IciciFields) {
        return (response.merchantId ?? response.merchantID) === this.options.merchantId &&
            (response.aggregatorID == null || response.aggregatorID === this.options.aggregatorId);
    }

    private httpsUrl(value: string) {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.port) {
            throw new Error('ICICI URLs must use HTTPS');
        }
        return url;
    }

    private hostedUrl(value: unknown, allowedHosts: string[]) {
        if (typeof value !== 'string') return undefined;
        try {
            const url = this.httpsUrl(value);
            if (allowedHosts.includes(url.hostname) && url.pathname.endsWith('/authRedirect') && !url.hash) return url;
        } catch {
            return undefined;
        }
        return undefined;
    }

    private validTransactionContext(value: unknown): value is string {
        return typeof value === 'string' && value.trim().length > 0;
    }

    private config() {
        const { enabled, environment, merchantId, secretKey } = this.options;
        if (!enabled) throw new ServiceUnavailableException('ICICI payment is disabled');
        if ((environment !== 'uat' && environment !== 'production') || !merchantId || !secretKey) {
            throw new ServiceUnavailableException('ICICI merchant configuration is incomplete');
        }
        const bankHosts = hosts[environment];
        const apiPath = (environment === 'uat' ? '/tsp' : '') + '/pg/api';
        const base = 'https://' + bankHosts[0] + apiPath;
        try {
            const sale = this.httpsUrl(this.options.saleUrl || base + '/v2/initiateSale');
            const command = this.httpsUrl(this.options.commandUrl || base + '/command');
            const callback = this.httpsUrl(this.options.callbackUrl);
            this.httpsUrl(this.options.returnUrl);
            if (![sale, command].every(url => bankHosts.includes(url.hostname) && !url.hash) ||
                sale.pathname !== apiPath + '/v2/initiateSale' || command.pathname !== apiPath + '/command' ||
                callback.href.length > 128) {
                throw new Error('Invalid ICICI URL');
            }
            command.searchParams.set('reqType', 'JSON');
            return { sale, command, callback, bankHosts };
        } catch {
            throw new ServiceUnavailableException('ICICI gateway URLs are invalid');
        }
    }

    private diagnostic(reference: string, url: URL, operation: unknown, stage: string, fields?: IciciFields,
        httpStatus?: number, signatureVerified?: boolean, error?: string) {
        const code = fields?.responseCode;
        const responseCode = typeof code === 'string' && /^(?:\d{1,4}|[A-Z]{1,2}\d{3,4})$/.test(code) ? code : undefined;
        const responseDescription = responseCode === 'R1000' || successCodes.includes(responseCode ?? '') ? 'Request accepted'
            : notFoundCodes.includes(responseCode ?? '') ? 'Transaction not found'
            : expiryCodes.includes(responseCode ?? '') ? 'Transaction expired'
            : responseCode === 'P1006' ? 'Request validation error'
            : responseCode === 'P0030' ? 'Awaiting user action'
            : rejectedSaleCodes.includes(responseCode ?? '') ? 'Sale rejected' : undefined;
        let redirectHostname: string | undefined;
        if (typeof fields?.redirectURI === 'string') {
            try {
                const host = new URL(fields.redirectURI).hostname;
                redirectHostname = Object.values(hosts).flat().includes(host) ? host : '[unrecognized host]';
            } catch {
                redirectHostname = '[invalid URL]';
            }
        }
        const message = JSON.stringify({
            environment: this.options.environment, reference, operation, stage,
            endpoint: url.origin + url.pathname, httpStatus, responseCode, responseDescription,
            gatewayMessage: this.gatewayMessage(fields),
            txnStatus: typeof fields?.txnStatus === 'string' ? fields.txnStatus : undefined,
            txnResponseCode: typeof fields?.txnResponseCode === 'string' && /^[A-Z0-9]{1,6}$/.test(fields.txnResponseCode)
                ? fields.txnResponseCode : undefined,
            aggregatorIdEchoed: fields && 'aggregatorID' in fields ? fields.aggregatorID ?? null : undefined,
            error,
            secureHashPresent: fields ? typeof fields.secureHash === 'string' && !!fields.secureHash : undefined,
            signatureVerified, redirectUriPresent: fields ? !!fields.redirectURI : undefined,
            tranCtxPresent: fields ? !!fields.tranCtx : undefined, redirectHostname,
            showOTPCapturePage: fields?.showOTPCapturePage === 'Y' || fields?.showOTPCapturePage === 'N'
                ? fields.showOTPCapturePage : fields?.showOTPCapturePage == null ? undefined : '[unexpected value]',
        });
        if (['attempt_created', 'attempt_reused', 'response_verified', 'hosted_checkout_ready'].includes(stage)) {
            this.logger.log(message);
        } else {
            this.logger.warn(message);
        }
    }

    private async request(url: URL, fields: IciciFields, reference: string): Promise<IciciFields> {
        let stage = 'network_error';
        let httpStatus: number | undefined;
        let result: IciciFields | undefined;
        try {
            const sale = fields.transactionType === 'SALE';
            if (sale) {
                // Identifiers below are merchant configuration, not secrets. The key is logged only as a fingerprint.
                this.logger.log(JSON.stringify({
                    environment: this.options.environment, reference, operation: 'SALE', stage: 'sending_request',
                    endpoint: url.origin + url.pathname,
                    merchantId: fields.merchantId, aggregatorID: fields.aggregatorID ?? null,
                    keyFingerprint: this.keyFingerprint(),
                    amount: fields.amount, currencyCode: fields.currencyCode, txnDate: fields.txnDate,
                    returnURL: fields.returnURL,
                    customerNamePresent: typeof fields.customerName === 'string' && fields.customerName.length > 0,
                    customerEmailPresent: typeof fields.customerEmailID === 'string' && fields.customerEmailID.length > 0,
                    customerMobileLength: typeof fields.customerMobileNo === 'string' ? fields.customerMobileNo.length : 0,
                    payTypeType: typeof fields.payType,
                }));
            }
            const response = await fetch(url, {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(sale ? 30000 : 15000),
                headers: {
                    'Content-Type': 'application/json',
                    Accept: sale ? 'application/json, text/plain, */*' : 'application/json',
                },
                body: JSON.stringify({ ...fields, secureHash: secureHash(fields, this.options.secretKey) }),
            });
            httpStatus = response.status;
            if (!response.ok) {
                stage = 'http_error';
                throw new Error('Gateway HTTP error');
            }
            stage = 'invalid_response_body';
            const body: unknown = await response.json();
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                throw new Error('Invalid gateway response body');
            }
            result = body as IciciFields;
            if (result.secureHash == null || result.secureHash === '') {
                // ICICI leaves validation rejections (e.g. P1006 "Invalid aggregatorID passed.") unsigned.
                // Such a response carries no hosted URL, so it is only ever used to report the rejection.
                if (sale && this.isUnsignedSaleRejection(result, fields)) {
                    this.diagnostic(reference, url, 'SALE', 'unsigned_gateway_rejection', result, httpStatus, false);
                    return result;
                }
                stage = 'missing_response_signature';
                throw new Error('Gateway response is unsigned');
            }
            stage = 'invalid_signature';
            const verify = fields.transactionType === 'STATUS' ? verifiedStatusHash : verifiedHash;
            if (!verify(result, this.options.secretKey)) {
                throw new Error('Invalid gateway signature');
            }
            this.diagnostic(reference, url, fields.transactionType, 'response_verified', result, httpStatus, true);
            return result;
        } catch (error) {
            if (stage === 'network_error' && error instanceof Error && error.name === 'TimeoutError') stage = 'network_timeout';
            this.diagnostic(reference, url, fields.transactionType, stage, result, httpStatus,
                stage === 'invalid_signature' || stage === 'missing_response_signature' ? false : undefined,
                stage === 'network_error' || stage === 'invalid_response_body' ? this.errorText(error) : undefined);
            throw new BadGatewayException('ICICI payment verification is temporarily unavailable');
        }
    }

    private isUnsignedSaleRejection(response: IciciFields, request: IciciFields) {
        const code = response.responseCode;
        return typeof code === 'string' && code !== 'R1000' && /^[A-Z]{1,2}\d{3,4}$/.test(code) &&
            response.merchantTxnNo === request.merchantTxnNo && this.matchesMerchant(response) &&
            !response.redirectURI && !response.tranCtx;
    }

    private keyFingerprint() {
        const key = this.options.secretKey;
        return key ? createHash('sha256').update(key).digest('hex').slice(0, 8) + '/len' + key.length : 'missing';
    }

    private errorText(error: unknown) {
        // fetch() reports DNS/TLS/connection failures in error.cause.
        const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
        const text = error instanceof Error ? `${error.name}: ${error.message}` +
            (cause instanceof Error ? ` (cause: ${cause.name}: ${cause.message})` : '') : String(error);
        return text.slice(0, 300);
    }

    // Gateway descriptions may echo customer details. Mask e-mail addresses and long digit runs.
    private gatewayMessage(fields?: IciciFields) {
        const value = fields?.respDescription ?? fields?.responseDescription ?? fields?.txnRespDescription;
        if (typeof value !== 'string' || !value.trim()) return undefined;
        return value.replace(/[^\s@]+@[^\s@]+/g, '[email]').replace(/\d{6,}/g, '[digits]').slice(0, 200);
    }

    onApplicationBootstrap() {
        if (!this.options?.enabled) {
            this.logger.log('ICICI payment is disabled');
            return;
        }
        let endpoints: Record<string, string> | string;
        try {
            const { sale, command, callback } = this.config();
            endpoints = { sale: sale.origin + sale.pathname, command: command.origin + command.pathname, callback: callback.href };
        } catch (error) {
            endpoints = this.errorText(error);
        }
        this.logger.log(JSON.stringify({
            stage: 'configuration', environment: this.options.environment, merchantId: this.options.merchantId,
            aggregatorID: this.options.aggregatorId || null, keyFingerprint: this.keyFingerprint(),
            returnUrl: this.options.returnUrl, endpoints,
            confirmedNotFoundCodes: this.options.confirmedNotFoundCodes ?? [],
        }));
    }
}

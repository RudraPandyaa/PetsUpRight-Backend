import {
    BadGatewayException, BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import {
    Order, OrderService, Payment, PaymentMethodService, RequestContext, RequestContextService,
    TransactionalConnection, isGraphQlErrorResult,
} from '@vendure/core';
import { In, IsNull, Not } from 'typeorm';
import { IciciTransaction } from './entities/icici-transaction.entity';
import { secureHash, transactionReference, verifiedHash, verifiedStatusHash } from './icici-payment.crypto';
import { ICICI_METHOD, ICICI_OPTIONS, IciciFields, IciciOptions, IciciStatus } from './icici-payment.types';

const openStatuses: IciciStatus[] = ['CREATED', 'INITIATED', 'PENDING'];
const unreconciledStatuses: IciciStatus[] = [...openStatuses, 'SUCCESS'];
const successCodes = ['0', '00', '000', '0000'];
const notFoundCodes = ['P0039', 'P1100'];
const rejectedSaleCodes = ['01', '07', 'P1005', 'P1006', 'P1008', 'P1011', 'P1012', 'A1011'];
const expiryCodes = ['P0031', 'P9505'];
const linkLifetime = 30 * 60_000;
const hosts = {
    uat: ['pgpayuat.icicibank.com', 'pgpayuat.icici.bank.in'],
    production: ['pgpay.icicibank.com', 'pgpay.icici.bank.in'],
};

@Injectable()
export class IciciPaymentService {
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
        return this.connection.getRepository(ctx, IciciTransaction).findOneBy({ reference });
    }

    async initiate(ctx: RequestContext, order: Order) {
        const config = this.config();
        const amount = order.totalWithTax;
        const email = order.customer?.emailAddress;
        const phone = order.shippingAddress?.phoneNumber || order.customer?.phoneNumber || '';
        if (order.currencyCode !== 'INR' || !Number.isSafeInteger(amount) || amount <= 0 ||
            amount > 999999999 || !email || email.length > 48 || !/^\d{10,13}$/.test(phone) ||
            !order.shippingLines.length) {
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
                if (existing.channelToken !== ctx.channel.token || existing.amount !== amount) {
                    throw new BadRequestException('An unresolved payment already exists for this order');
                }
                return { sale: existing, created: false };
            }
            const activeMethods = await this.methods.getActivePaymentMethods(tx);
            const method = activeMethods.find(candidate => candidate.code === ICICI_METHOD && candidate.handler.code === ICICI_METHOD);
            const eligible = (await this.methods.getEligiblePaymentMethods(tx, order))
                .some(quote => quote.code === ICICI_METHOD && quote.isEligible);
            if (!method || !eligible) throw new ServiceUnavailableException('ICICI payment is not available for this order');

            return {
                sale: await repo.save(repo.create({
                    orderId: order.id, orderCode: order.code, channelToken: ctx.channel.token,
                    amount, reference: transactionReference(), status: 'CREATED',
                })),
                created: true,
            };
        });
        const { sale } = reservation;
        const repo = this.connection.getRepository(ctx, IciciTransaction);
        if (!reservation.created) {
            if (!sale.paymentUrl || sale.status === 'SUCCESS') return this.result(sale);
            if (!this.hostedUrl(sale.paymentUrl, config.bankHosts)?.searchParams.get('tranCtx') ||
                Date.now() - sale.createdAt.getTime() >= linkLifetime) {
                await repo.update({ id: sale.id, paymentUrl: sale.paymentUrl }, { paymentUrl: null });
                return this.result(await repo.findOneByOrFail({ id: sale.id }));
            }
            const updated = await this.refresh(ctx, sale);
            return this.result(updated, updated.paymentUrl);
        }

        try {
            const date = new Date(sale.createdAt.getTime() + 330 * 60_000).toISOString().slice(0, 19).replace(/\D/g, '');
            const response = await this.request(config.sale, {
                ...this.merchantFields(),
                merchantTxnNo: sale.reference,
                amount: (amount / 100).toFixed(2),
                currencyCode: '356',
                payType: 0,
                transactionType: 'SALE',
                txnDate: date,
                customerEmailID: email,
                customerMobileNo: phone,
                customerName: [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ').slice(0, 45),
                returnURL: config.callback.href,
            });
            if (!this.matchesMerchant(response) || response.merchantTxnNo !== sale.reference) {
                throw new BadGatewayException('ICICI sale reference does not match');
            }
            if (response.responseCode !== 'R1000') {
                const status = rejectedSaleCodes.includes(String(response.responseCode)) ? 'FAILED' : 'PENDING';
                await repo.update({ id: sale.id, status: In(openStatuses) }, { status });
                return this.result(await repo.findOneByOrFail({ id: sale.id }));
            }
            const redirect = this.hostedUrl(response.redirectURI, config.bankHosts);
            if (!redirect || typeof response.tranCtx !== 'string' || !response.tranCtx || response.showOTPCapturePage !== 'N') {
                throw new BadGatewayException('ICICI did not return a valid hosted checkout URL');
            }
            redirect.searchParams.set('tranCtx', response.tranCtx);
            await repo.update({ id: sale.id, status: In(openStatuses) }, { status: 'INITIATED', paymentUrl: redirect.href });
            const updated = await repo.findOneByOrFail({ id: sale.id });
            return this.result(updated, updated.paymentUrl);
        } catch {
            this.logger.warn('ICICI initiation result is uncertain for transaction ' + sale.id);
            await repo.update({ id: sale.id, status: 'CREATED' }, { status: 'PENDING' });
            return this.result(await repo.findOneByOrFail({ id: sale.id }));
        }
    }

    async status(ctx: RequestContext, sale: IciciTransaction) {
        if (sale.status === 'FAILED' || sale.status === 'EXPIRED') return this.result(sale);
        const fresh = await this.refresh(ctx, sale);
        if (fresh.status !== 'SUCCESS' || fresh.vendurePaymentId) return this.result(fresh);

        try {
            return await this.reconcile(fresh);
        } catch {
            this.logger.warn('Verified ICICI transaction awaits Vendure settlement: ' + fresh.id);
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
        if (typeof reference !== 'string' || !/^[A-F0-9]{20}$/.test(reference) ||
            !this.matchesMerchant(fields) || !verifiedHash(fields, this.options.secretKey)) {
            throw new BadRequestException('Invalid ICICI notification');
        }
        const sale = await this.connection.rawConnection.getRepository(IciciTransaction).findOneBy({ reference });
        if (!sale) throw new BadRequestException('ICICI transaction not found');
        try {
            const result = await this.reconcile(sale);
            return { reference, orderCode: sale.orderCode, status: result.status };
        } catch (error) {
            this.logger.warn('ICICI notification could not reconcile transaction ' + sale.id);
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
        const sales = await repo.find({
            where: { status: In(unreconciledStatuses), vendurePaymentId: IsNull() },
            order: { updatedAt: 'ASC' }, take: 5,
        });
        for (const sale of sales) {
            await repo.update(sale.id, { updatedAt: new Date() });
            try {
                await this.reconcile(sale);
            } catch {
                this.logger.warn('ICICI reconciliation will retry transaction ' + sale.id);
            }
        }
    }

    verifiedSettlement(ctx: RequestContext) {
        return this.settlements.get(ctx);
    }

    private async refresh(ctx: RequestContext, sale: IciciTransaction) {
        const config = this.config();
        if (sale.status === 'SUCCESS') return sale;
        const requestReference = transactionReference();
        const response = await this.request(config.command, {
            ...this.merchantFields(),
            merchantTxnNo: requestReference,
            originalTxnNo: sale.reference,
            transactionType: 'STATUS',
        });
        const requestCode = String(response.responseCode ?? '');
        const notFound = notFoundCodes.includes(requestCode);
        const matchesSale = response.merchantTxnNo === sale.reference ||
            (response.merchantTxnNo === requestReference && (response.originalTxnNo === sale.reference || notFound)) ||
            (notFound && response.merchantTxnNo == null);
        if (!this.matchesMerchant(response) || !matchesSale ||
            (response.originalTxnNo != null && response.originalTxnNo !== sale.reference)) {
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
                throw new BadGatewayException('ICICI returned an inconsistent successful payment');
            }
            status = 'SUCCESS';
            gatewayId = response.txnID;
        } else if (expiryCodes.includes(outcome)) {
            status = 'EXPIRED';
        } else if (requestSucceeded && response.txnStatus === 'REJ' && outcome &&
            outcome !== 'P0030' && !successCodes.includes(outcome) && !notFoundCodes.includes(outcome)) {
            status = 'FAILED';
        }
        const repo = this.connection.getRepository(ctx, IciciTransaction);
        await repo.update({ id: sale.id, status: status === 'SUCCESS' ? Not('SUCCESS') : In(openStatuses) }, {
            status,
            ...(gatewayId && { gatewayId }),
            ...(status !== 'PENDING' && { paymentUrl: null }),
        });
        return repo.findOneByOrFail({ id: sale.id });
    }

    private async reconcile(sale: IciciTransaction) {
        const ctx = await this.contexts.create({ apiType: 'admin', channelOrToken: sale.channelToken });
        const fresh = await this.refresh(ctx, sale);
        if (fresh.status !== 'SUCCESS' || fresh.vendurePaymentId) return this.result(fresh);

        return this.connection.withTransaction(ctx, async tx => {
            const order = await this.connection.getRepository(tx, Order).findOne({
                where: { id: sale.orderId }, lock: { mode: 'pessimistic_write' },
            });
            const repo = this.connection.getRepository(tx, IciciTransaction);
            const verified = await repo.findOneByOrFail({ id: sale.id });
            if (verified.vendurePaymentId) return this.result(verified);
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

    private result(sale: IciciTransaction, paymentUrl?: string | null) {
        const status = sale.status === 'SUCCESS' && !sale.vendurePaymentId ? 'PENDING' : sale.status;
        return {
            merchantTransactionId: sale.reference, status,
            paymentUrl: ['INITIATED', 'PENDING'].includes(status) ? paymentUrl ?? null : null,
        };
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
            if (allowedHosts.includes(url.hostname) && url.pathname.endsWith('/authRedirect')) return url;
        } catch {
            return undefined;
        }
        return undefined;
    }

    private config() {
        const { enabled, environment, merchantId, secretKey } = this.options;
        if (!enabled) throw new ServiceUnavailableException('ICICI payment is disabled');
        if ((environment !== 'uat' && environment !== 'production') || !merchantId || !secretKey) {
            throw new ServiceUnavailableException('ICICI merchant configuration is incomplete');
        }
        const bankHosts = hosts[environment];
        const base = 'https://' + bankHosts[0] + (environment === 'uat' ? '/tsp' : '') + '/pg/api';
        try {
            const sale = this.httpsUrl(this.options.saleUrl || base + '/v2/initiateSale');
            const command = this.httpsUrl(this.options.commandUrl || base + '/command');
            const callback = this.httpsUrl(this.options.callbackUrl);
            this.httpsUrl(this.options.returnUrl);
            if (![sale, command].every(url => bankHosts.includes(url.hostname)) || callback.href.length > 128) {
                throw new Error('Invalid ICICI URL');
            }
            command.searchParams.set('reqType', 'JSON');
            return { sale, command, callback, bankHosts };
        } catch {
            throw new ServiceUnavailableException('ICICI gateway URLs are invalid');
        }
    }

    private async request(url: URL, fields: IciciFields): Promise<IciciFields> {
        try {
            const response = await fetch(url, {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ ...fields, secureHash: secureHash(fields, this.options.secretKey) }),
            });
            if (!response.ok) throw new Error('Gateway HTTP error');
            const body: unknown = await response.json();
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                throw new Error('Invalid gateway response body');
            }
            const verify = fields.transactionType === 'STATUS' ? verifiedStatusHash : verifiedHash;
            if (!verify(body as IciciFields, this.options.secretKey)) {
                throw new Error('Invalid gateway signature');
            }
            return body as IciciFields;
        } catch {
            this.logger.warn('ICICI returned an invalid or unavailable ' + fields.transactionType + ' response');
            throw new BadGatewayException('ICICI payment verification is temporarily unavailable');
        }
    }
}

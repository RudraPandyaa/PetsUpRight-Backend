export const ICICI_OPTIONS = Symbol('ICICI_OPTIONS');
export const ICICI_METHOD = 'icici-payment';

export interface IciciOptions {
    enabled: boolean;
    environment: string;
    merchantId: string;
    aggregatorId: string;
    secretKey: string;
    saleUrl: string;
    commandUrl: string;
    callbackUrl: string;
    returnUrl: string;
    confirmedNotFoundCodes?: string[];
}

export type IciciStatus = 'CREATED' | 'INITIATED' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED';
export type IciciFields = Record<string, unknown>;

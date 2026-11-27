import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { IciciFields } from './icici-payment.types';

export function transactionReference(): string {
    return randomBytes(10).toString('hex').toUpperCase();
}

export function secureHash(fields: IciciFields, secretKey: string): string {
    const values = Object.keys(fields).sort().filter(key => key !== 'secureHash').map(key => {
        const value = fields[key];
        if (value == null) return '';
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
    return createHmac('sha256', secretKey).update(values.join(''), 'utf8').digest('hex');
}

export function verifiedHash(fields: IciciFields, secretKey: string): boolean {
    const hash = fields.secureHash;
    return typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash) &&
        timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(secureHash(fields, secretKey), 'hex'));
}

export function verifiedStatusHash(fields: IciciFields, secretKey: string): boolean {
    if (verifiedHash(fields, secretKey)) return true;

    // ICICI's UAT Status Check includes oth_charge in the response but leaves it out of the HMAC.
    // Payment verification uses the signed amount and never reads this optional surcharge field.
    if (!Object.prototype.hasOwnProperty.call(fields, 'oth_charge')) return false;
    const signedFields = { ...fields };
    delete signedFields.oth_charge;
    return verifiedHash(signedFields, secretKey);
}

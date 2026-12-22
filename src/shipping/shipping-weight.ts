/**
 * The weight a product variant ships at, used for courier rates at checkout
 * and for the Shiprocket order. One rule everywhere, with no guessed default:
 * a parcel declared lighter than it is costs a weight-discrepancy charge.
 */

function positive(value: unknown): number | undefined {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
}

/**
 * Grams for one unit of a variant: the packed shipping weight, or the
 * product's own weight when that is higher (a 10 kg bag never ships as
 * 500 g). Undefined when the variant has neither.
 */
export function variantShippingGrams(variant: unknown): number | undefined {
    const customFields = (variant as { customFields?: Record<string, unknown> } | undefined)
        ?.customFields ?? {};
    const shipping = positive(customFields.shippingWeightGrams) ?? 0;
    const product = positive(customFields.weightInGrams) ?? 0;
    const grams = Math.max(shipping, product);

    return grams > 0 ? Math.round(grams) : undefined;
}

export class MissingShippingWeightError extends Error {
    constructor(readonly variantNames: string[]) {
        super(
            `Shipping weight is missing for ${variantNames.map(name => `"${name}"`).join(', ')}. ` +
            'Set "Shipping weight (grams)" on the product variant.',
        );
    }
}

/** Total grams for order lines; throws when any variant has no weight. */
export function orderLinesShippingGrams(
    lines: Array<{ quantity: number; productVariant?: unknown }>,
): number {
    let total = 0;
    const missing: string[] = [];

    for (const line of lines) {
        if (!line.quantity) continue;

        const grams = variantShippingGrams(line.productVariant);

        if (grams === undefined) {
            missing.push(String((line.productVariant as { name?: string } | undefined)?.name ?? 'a product'));
            continue;
        }

        total += grams * line.quantity;
    }

    if (missing.length) {
        throw new MissingShippingWeightError(missing);
    }

    return total;
}

const UNIT_GRAMS: Record<string, number> = {
    mg: 0.001,
    g: 1,
    gm: 1,
    gms: 1,
    gram: 1,
    grams: 1,
    gr: 1,
    kg: 1000,
    kgs: 1000,
    kilo: 1000,
    kilogram: 1000,
    kilograms: 1000,
    // Liquids are counted at about 1 g per ml; packed slightly heavier is
    // safer than lighter for courier charges
    ml: 1,
    l: 1000,
    lt: 1000,
    ltr: 1000,
    litre: 1000,
    liter: 1000,
    litres: 1000,
    liters: 1000,
}

const UNIT_PATTERN = 'kilograms|kilogram|kilo|kgs|kg|grams|gram|gms|gm|gr|mg|g|litres|liters|litre|liter|ltr|lt|ml|l'

/**
 * Grams read from a size such as "3kg", "400 g", "500 ml", "5L" or
 * "12 x 85g". Undefined when the text has no weight in it ("2", "Large").
 */
export function gramsFromSizeLabel(label: string | null | undefined): number | undefined {
    const text = String(label ?? '').toLowerCase().replace(',', '.').trim();
    if (!text) return undefined;

    const multipack = text.match(
        new RegExp(`(\\d+)\\s*[x×*]\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})\\b`),
    );

    if (multipack) {
        const grams = Number(multipack[1]) * Number(multipack[2]) * UNIT_GRAMS[multipack[3]!]!;
        return grams > 0 ? Math.round(grams) : undefined;
    }

    const single = text.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})\\b`));

    if (single) {
        const grams = Number(single[1]) * UNIT_GRAMS[single[2]!]!;
        return grams > 0 ? Math.round(grams) : undefined;
    }

    return undefined;
}

/** Grams from a separate number and unit, e.g. 3 + "kg" or 500 + "ml". */
export function gramsFromWeightAndUnit(
    amount: number | null | undefined,
    unit: string | null | undefined,
): number | undefined {
    if (amount == null || !Number.isFinite(amount) || amount <= 0) return undefined;

    const factor = UNIT_GRAMS[String(unit ?? '').trim().toLowerCase()];
    return factor ? Math.round(amount * factor) : undefined;
}

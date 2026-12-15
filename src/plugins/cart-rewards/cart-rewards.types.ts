export interface Reward {
    enabled: boolean;
    minimum: number;
    savings: number;
    label: string;
    message: string;
}

export interface RewardConfig {
    freeDelivery: Omit<Reward, 'savings'>;
    savings: Reward[];
}

export const defaultRewards: RewardConfig = {
    freeDelivery: { enabled: true, minimum: 50000, label: 'FREE DELIVERY', message: "You've unlocked free delivery!" },
    savings: [
        { enabled: true, minimum: 300000, savings: 20000, label: '', message: '' },
        { enabled: true, minimum: 500000, savings: 40000, label: '', message: '' },
        { enabled: false, minimum: 750000, savings: 60000, label: '', message: '' },
        { enabled: false, minimum: 1000000, savings: 100000, label: '', message: '' },
        { enabled: false, minimum: 1500000, savings: 150000, label: '', message: '' },
    ],
};

export function enabledSavings(config: RewardConfig) {
    return config.savings.filter(reward => reward.enabled).sort((a, b) => a.minimum - b.minimum);
}

export function validateRewards(config: RewardConfig) {
    if (config.savings.length !== 5) return 'Configure exactly five savings slots.';
    const money = (value: number) => Number.isInteger(value) && value > 0 && value <= 2147483647;
    const free = config.freeDelivery;
    if (free.enabled && !money(free.minimum)) return 'Enter a positive free delivery minimum.';
    let previousMinimum = free.enabled ? free.minimum : 0;
    let previousSavings = 0;
    for (const reward of enabledSavings(config)) {
        if (!money(reward.minimum) || !money(reward.savings) || reward.savings >= reward.minimum) {
            return 'Each enabled savings amount must be positive and smaller than its minimum.';
        }
        if (reward.minimum <= previousMinimum || reward.savings <= previousSavings) {
            return 'Enabled savings must have distinct, increasing thresholds and amounts, above free delivery.';
        }
        previousMinimum = reward.minimum;
        previousSavings = reward.savings;
    }
}

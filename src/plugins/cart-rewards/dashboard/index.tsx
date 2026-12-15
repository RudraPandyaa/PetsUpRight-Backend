import { api, Button, Input, Page, PageActionBar, PageActionBarRight, PageBlock, PageLayout, PageTitle,
    Switch, toast, useBlocker, useChannel, usePermissions, defineDashboardExtension } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { graphql } from '@/gql';
import type { ResultOf } from 'gql.tada';

const query = graphql(`
    query CartRewardSettingsPage {
        cartRewardSettings {
            freeDelivery { enabled minimum label message }
            savings { enabled minimum savings label message }
        }
    }
`);
const mutation = graphql(`
    mutation SaveCartRewardSettings($input: UpdateCartRewardSettingsInput!) {
        updateCartRewardSettings(input: $input) {
            freeDelivery { enabled minimum label message }
            savings { enabled minimum savings label message }
        }
    }
`);

type RewardConfig = ResultOf<typeof query>['cartRewardSettings'];
type Reward = RewardConfig['savings'][number];
const formatMoney = (minor: number) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

function RewardFields({ reward, onChange, savings, readOnly }: {
    reward: Omit<Reward, 'savings'>; onChange: (patch: Partial<Reward>) => void; savings?: number; readOnly: boolean;
}) {
    return (
        <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-2 sm:col-span-2">
                <Switch checked={reward.enabled} onCheckedChange={enabled => onChange({ enabled })} disabled={readOnly} />
                Enabled
            </label>
            <label className="grid gap-1 text-sm">
                Minimum order value (₹)
                <Input type="number" min="0" step="0.01" value={reward.minimum / 100}
                    onChange={event => onChange({ minimum: Math.round(Number(event.target.value) * 100) })} />
            </label>
            {savings !== undefined && <label className="grid gap-1 text-sm">
                Savings amount (₹)
                <Input type="number" min="0" step="0.01" value={savings / 100}
                    onChange={event => onChange({ savings: Math.round(Number(event.target.value) * 100) })} />
            </label>}
            <label className="grid gap-1 text-sm">
                Display label
                <Input maxLength={100} value={reward.label} placeholder={savings === undefined ? 'FREE DELIVERY' : `SAVE ${formatMoney(savings)}`}
                    onChange={event => onChange({ label: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm">
                Unlocked message
                <Input maxLength={250} value={reward.message}
                    onChange={event => onChange({ message: event.target.value })} />
            </label>
        </fieldset>
    );
}

function RewardsEditor({ readOnly }: { readOnly: boolean }) {
    const [draft, setDraft] = useState<RewardConfig | null>(null);
    const [baseline, setBaseline] = useState('');
    const [sample, setSample] = useState(0);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const dirty = !!baseline && baseline !== JSON.stringify(draft);

    useEffect(() => {
        let current = true;
        setError('');
        api.query(query).then(({ cartRewardSettings }) => {
            if (!current) return;
            setDraft(cartRewardSettings);
            setBaseline(JSON.stringify(cartRewardSettings));
        }).catch(error => { if (current) setError(error.message || 'Could not load cart rewards.'); });
        return () => { current = false; };
    }, [loadAttempt]);

    useBlocker({
        shouldBlockFn: () => dirty && !window.confirm('Discard unsaved Cart Rewards changes?'),
        enableBeforeUnload: dirty,
    });

    async function save() {
        if (!draft) return;
        setSaving(true);
        setError('');
        try {
            const { updateCartRewardSettings } = await api.mutate(mutation, { input: draft });
            setDraft(updateCartRewardSettings);
            setBaseline(JSON.stringify(updateCartRewardSettings));
            toast.success('Cart rewards saved');
        } catch (error) {
            setError(error instanceof Error ? error.message : 'Could not save cart rewards.');
        } finally {
            setSaving(false);
        }
    }

    const milestones = [
        ...(draft?.freeDelivery.enabled ? [{ ...draft.freeDelivery, savings: 0 }] : []),
        ...(draft?.savings.filter(reward => reward.enabled).sort((a, b) => a.minimum - b.minimum) ?? []),
    ];
    const highest = milestones[milestones.length - 1]?.minimum ?? 0;

    return (
        <>
            <PageActionBar>
                <PageActionBarRight>
                    {dirty && <Button variant="outline" disabled={saving} onClick={() => setDraft(JSON.parse(baseline))}>Discard changes</Button>}
                    <Button disabled={readOnly || !dirty || saving} onClick={save}>
                        {saving ? 'Saving…' : 'Save Changes'}
                    </Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                {error && <PageBlock column="main"><p role="alert">{error}</p>
                    {!baseline && <Button variant="outline" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry</Button>}
                </PageBlock>}
                {!baseline && !error && <PageBlock column="main">Loading cart rewards…</PageBlock>}
                {draft && <>
                    <PageBlock column="main" title="Free Delivery">
                        <RewardFields reward={draft.freeDelivery} readOnly={readOnly || saving}
                            onChange={patch => setDraft(current => current && ({ ...current, freeDelivery: { ...current.freeDelivery, ...patch } }))} />
                    </PageBlock>
                    <PageBlock column="main" title="Savings Milestones">
                        <div className="space-y-6">
                            {draft.savings.map((reward, index) => <div key={index} className="space-y-3 border-b pb-4">
                                <h3 className="font-medium">Reward {index + 1}</h3>
                                <RewardFields reward={reward} savings={reward.savings} readOnly={readOnly || saving}
                                    onChange={patch => setDraft(current => current && ({
                                        ...current, savings: current.savings.map((slot, i) => i === index ? { ...slot, ...patch } : slot),
                                    }))} />
                            </div>)}
                        </div>
                        {dirty && <p className="mt-3 text-sm text-muted-foreground">Unsaved changes</p>}
                    </PageBlock>
                    <PageBlock column="side" title="Live Preview">
                        <label className="grid gap-1 text-sm">
                            Sample cart value (₹)
                            <Input type="number" min="0" step="0.01" value={sample / 100}
                                onChange={event => setSample(Math.max(0, Math.round(Number(event.target.value) * 100)))} />
                        </label>
                        {highest > 0 && <progress className="my-4 w-full" aria-label="Reward progress" max={highest} value={Math.min(sample, highest)} />}
                        <ul className="space-y-2">
                            {milestones.map((reward, index) => <li key={index} className={sample >= reward.minimum ? 'text-green-600' : 'text-muted-foreground'}>
                                {reward.label || (reward.savings ? `SAVE ${formatMoney(reward.savings)}` : 'FREE DELIVERY')} · {formatMoney(reward.minimum)}
                                {sample >= reward.minimum && <span> · {reward.message || 'Unlocked'}</span>}
                            </li>)}
                        </ul>
                    </PageBlock>
                </>}
            </PageLayout>
        </>
    );
}

function CartRewardsPage() {
    const { activeChannel } = useChannel();
    const { hasPermissions } = usePermissions();
    const inr = activeChannel?.availableCurrencyCodes.includes('INR');
    return (
        <Page pageId="cart-rewards">
            <PageTitle>Cart Rewards</PageTitle>
            <p className="text-sm text-muted-foreground">Manage free delivery thresholds and cart savings milestones displayed on the storefront.</p>
            {inr
                ? <RewardsEditor key={activeChannel.id} readOnly={!hasPermissions(['UpdatePromotion'])} />
                : <p className="mt-4">Cart Rewards is available on channels that support INR.</p>}
        </Page>
    );
}

defineDashboardExtension({
    routes: [{
        path: '/cart-rewards',
        loader: () => ({ breadcrumb: 'Cart Rewards' }),
        navMenuItem: {
            id: 'cart-rewards', title: 'Cart Rewards', sectionId: 'marketing',
            requiresPermission: ['ReadPromotion', 'UpdatePromotion'],
        },
        component: CartRewardsPage,
    }],
});

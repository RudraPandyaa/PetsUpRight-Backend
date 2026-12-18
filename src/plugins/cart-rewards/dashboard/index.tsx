import { api, Button, Input, Page, PageActionBar, PageActionBarRight, PageBlock, PageLayout, PageTitle,
    Switch, Tabs, TabsContent, TabsList, TabsTrigger, toast, useBlocker, useChannel, usePermissions,
    defineDashboardExtension } from '@vendure/dashboard';
import { useEffect, useState } from 'react';
import { graphql } from '@/gql';
import type { ResultOf } from 'gql.tada';

const query = graphql(`
    query CartRewardSettingsPage {
        cartRewardSettings {
            freeDelivery { enabled minimum label message }
            deliveryFees { manual partner }
            savings { enabled minimum savings label message }
        }
    }
`);
const mutation = graphql(`
    mutation SaveCartRewardSettings($input: UpdateCartRewardSettingsInput!) {
        updateCartRewardSettings(input: $input) {
            freeDelivery { enabled minimum label message }
            deliveryFees { manual partner }
            savings { enabled minimum savings label message }
        }
    }
`);

type RewardConfig = ResultOf<typeof query>['cartRewardSettings'];
type Reward = RewardConfig['savings'][number];
const formatMoney = (minor: number) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

type DeliveryKind = keyof RewardConfig['deliveryFees'];
const deliveryTabs: { kind: DeliveryKind; title: string; help: string }[] = [
    { kind: 'manual', title: 'Manual delivery', help: 'Orders delivered by your own team (manual delivery pincodes).' },
    { kind: 'partner', title: 'Delivery partner delivery', help: 'Orders shipped through Shiprocket.' },
];

function FreeDeliveryFields({ config, onChange, readOnly }: {
    config: RewardConfig; onChange: (patch: Partial<RewardConfig>) => void; readOnly: boolean;
}) {
    const free = config.freeDelivery;
    return (
        <div className="space-y-4">
        <label className="flex items-center gap-2">
            <Switch checked={free.enabled} disabled={readOnly}
                onCheckedChange={enabled => onChange({ freeDelivery: { ...free, enabled } })} />
            Free delivery {free.enabled ? 'enabled' : 'disabled'}
            <span className="text-sm text-muted-foreground">(applies to both Manual and Delivery partner delivery)</span>
        </label>
        <Tabs defaultValue="manual">
            <TabsList>
                {deliveryTabs.map(tab => <TabsTrigger key={tab.kind} value={tab.kind}>{tab.title}</TabsTrigger>)}
            </TabsList>
            {deliveryTabs.map(tab => <TabsContent key={tab.kind} value={tab.kind} className="space-y-4 pt-4">
                <p className="text-sm text-muted-foreground">{tab.help}</p>
                {free.enabled
                    ? <>
                        <RewardFields reward={free} readOnly={readOnly} hideSwitch
                            onChange={patch => onChange({ freeDelivery: { ...free, ...patch } })} />
                        <p className="text-sm text-muted-foreground">
                            Free delivery settings are shared by Manual delivery and Delivery partner delivery.
                            Below the minimum, the usual delivery charge applies.
                        </p>
                    </>
                    : <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
                        <label className="grid gap-1 text-sm">
                            Delivery fee (₹)
                            <Input type="number" min="0" step="0.01" value={config.deliveryFees[tab.kind] / 100}
                                onChange={event => onChange({ deliveryFees: {
                                    ...config.deliveryFees,
                                    [tab.kind]: Math.max(0, Math.round(Number(event.target.value) * 100)),
                                } })} />
                        </label>
                        <p className="text-sm text-muted-foreground sm:col-span-2">
                            Free delivery is off, so every {tab.title.toLowerCase()} order is charged this fee in the cart.
                            Enter 0 to deliver for free.
                        </p>
                    </fieldset>}
            </TabsContent>)}
        </Tabs>
        </div>
    );
}

function EnabledSwitch({ enabled, onChange, readOnly }: { enabled: boolean; onChange: (enabled: boolean) => void; readOnly: boolean }) {
    return (
        <label className="flex items-center gap-2 sm:col-span-2">
            <Switch checked={enabled} onCheckedChange={onChange} disabled={readOnly} />
            Enabled
        </label>
    );
}

function RewardFields({ reward, onChange, savings, readOnly, hideSwitch }: {
    reward: Omit<Reward, 'savings'>; onChange: (patch: Partial<Reward>) => void; savings?: number; readOnly: boolean;
    hideSwitch?: boolean;
}) {
    return (
        <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
            {!hideSwitch && <EnabledSwitch enabled={reward.enabled} readOnly={readOnly} onChange={enabled => onChange({ enabled })} />}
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
                        <FreeDeliveryFields config={draft} readOnly={readOnly || saving}
                            onChange={patch => setDraft(current => current && ({ ...current, ...patch }))} />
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
                        {!draft.freeDelivery.enabled && <ul className="mt-4 space-y-1 border-t pt-4 text-sm">
                            {deliveryTabs.map(tab => <li key={tab.kind}>
                                {tab.title}: {draft.deliveryFees[tab.kind] ? formatMoney(draft.deliveryFees[tab.kind]) : 'FREE'}
                            </li>)}
                        </ul>}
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

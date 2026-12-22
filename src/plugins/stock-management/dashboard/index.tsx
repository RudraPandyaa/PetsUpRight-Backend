import {
    api, Badge, Button, Input, Label, Page, PageActionBar, PageActionBarRight, PageBlock, PageLayout, PageTitle,
    RadioGroup, RadioGroupItem, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea, toast,
    useBlocker, usePermissions, defineDashboardExtension,
} from '@vendure/dashboard';
import { useEffect, useRef, useState } from 'react';
import { graphql } from '@/gql';
import type { ResultOf } from 'gql.tada';

const settingsQuery = graphql(`
    query StockSettingsPage {
        stockManagementSettings {
            trackInventory outOfStockDisplay lowStockThreshold showCountAtOrBelow fewLeftMessage
            countMessage reportEnabled reportRecipients
        }
    }
`);
const attentionQuery = graphql(`
    query StockAttention {
        stockAttention {
            outOfStock lowStock
            items { productName variantName sku status available onHand reserved openOrderCodes }
        }
    }
`);
const saveMutation = graphql(`
    mutation SaveStockSettings($input: StockManagementSettingsInput!) {
        updateStockManagementSettings(input: $input) {
            trackInventory outOfStockDisplay lowStockThreshold showCountAtOrBelow fewLeftMessage
            countMessage reportEnabled reportRecipients
        }
    }
`);
const sheetQuery = graphql(`query StockSheet { stockSheet }`);
const uploadMutation = graphql(`
    mutation UploadStockSheet($fileBase64: String!, $apply: Boolean!) {
        uploadStockSheet(fileBase64: $fileBase64, apply: $apply) {
            applied unchanged
            changes { rowNumber sku productName variantName from to }
            issues { rowNumber message }
        }
    }
`);
const sendReportMutation = graphql(`mutation SendStockReport { sendStockReport }`);

type Settings = ResultOf<typeof settingsQuery>['stockManagementSettings'];
type Attention = ResultOf<typeof attentionQuery>['stockAttention'];
type UploadResult = ResultOf<typeof uploadMutation>['uploadStockSheet'];

const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

function preview(settings: Settings, available: number) {
    if (available <= 0) return 'Out of stock';
    if (settings.showCountAtOrBelow && available <= settings.showCountAtOrBelow) {
        return settings.countMessage.replace('{count}', String(available));
    }
    if (settings.lowStockThreshold && available <= settings.lowStockThreshold) return settings.fewLeftMessage;
    return 'In stock (no message)';
}

function NumberField({ label, help, value, onChange }: {
    label: string; help: string; value: number; onChange: (value: number) => void;
}) {
    return (
        <label className="grid gap-1 text-sm">
            {label}
            <Input type="number" min="0" step="1" value={value}
                onChange={event => onChange(Math.max(0, Math.floor(Number(event.target.value) || 0)))} />
            <span className="text-xs text-muted-foreground">{help}</span>
        </label>
    );
}

function StockSheetBlock({ readOnly, onSaved }: { readOnly: boolean; onSaved: () => void }) {
    const fileInput = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
    const [result, setResult] = useState<UploadResult | null>(null);
    const [busy, setBusy] = useState('');

    async function download() {
        setBusy('download');
        try {
            const { stockSheet } = await api.query(sheetQuery);
            const bytes = Uint8Array.from(atob(stockSheet), char => char.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            }));
            const link = document.createElement('a');
            link.href = url;
            link.download = `PetsUpRight-Stock-${new Date().toISOString().slice(0, 10)}.xlsx`;
            link.click();
            URL.revokeObjectURL(url);
        } catch (error) {
            toast.error(errorText(error, 'Could not download the stock sheet.'));
        } finally {
            setBusy('');
        }
    }

    async function upload(selected: File, apply: boolean, base64?: string) {
        setBusy(apply ? 'apply' : 'preview');
        try {
            const content = base64 ?? await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(selected);
            });
            setFile({ name: selected.name, base64: content });
            const { uploadStockSheet } = await api.mutate(uploadMutation, { fileBase64: content, apply });
            setResult(uploadStockSheet);
            if (apply) {
                toast.success(`Stock updated for ${uploadStockSheet.changes.length} size(s)`);
                onSaved();
            }
        } catch (error) {
            toast.error(errorText(error, 'Could not read the stock sheet.'));
        } finally {
            setBusy('');
            if (fileInput.current) fileInput.current.value = '';
        }
    }

    return (
        <PageBlock column="main" blockId="stock-sheet" title="Update stock with a sheet">
            <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                    1. Download the stock sheet. 2. Fill in "New stock" for the sizes you want to change (leave the rest
                    empty). 3. Upload it and check the preview. 4. Click Save stock.
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" disabled={!!busy} onClick={download}>
                        {busy === 'download' ? 'Preparing…' : 'Download stock sheet'}
                    </Button>
                    <Button variant="outline" disabled={readOnly || !!busy} onClick={() => fileInput.current?.click()}>
                        {busy === 'preview' ? 'Reading…' : 'Upload stock sheet'}
                    </Button>
                    <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                        onChange={event => {
                            const selected = event.target.files?.[0];
                            if (selected) void upload(selected, false);
                        }} />
                </div>
                {result && file && <div className="space-y-3 rounded-md border p-4">
                    <p className="text-sm">
                        <strong>{file.name}</strong>: {result.changes.length} size(s) will change, {result.unchanged} already
                        match{result.issues.length ? `, ${result.issues.length} row(s) have a problem` : ''}.
                        {result.applied && <span className="text-green-600"> Saved.</span>}
                    </p>
                    {result.issues.length > 0 && <ul className="max-h-40 overflow-auto text-sm text-destructive">
                        {result.issues.map(issue => <li key={`${issue.rowNumber}-${issue.message}`}>Row {issue.rowNumber}: {issue.message}</li>)}
                    </ul>}
                    {result.changes.length > 0 && <div className="max-h-80 overflow-auto">
                        <Table>
                            <TableHeader><TableRow>
                                <TableHead>Row</TableHead><TableHead>Product</TableHead><TableHead>Size</TableHead>
                                <TableHead className="text-right">Now</TableHead><TableHead className="text-right">New</TableHead>
                            </TableRow></TableHeader>
                            <TableBody>
                                {result.changes.map(change => <TableRow key={change.sku}>
                                    <TableCell>{change.rowNumber}</TableCell>
                                    <TableCell>{change.productName}</TableCell>
                                    <TableCell>{change.variantName}</TableCell>
                                    <TableCell className="text-right">{change.from}</TableCell>
                                    <TableCell className="text-right font-medium">{change.to}</TableCell>
                                </TableRow>)}
                            </TableBody>
                        </Table>
                    </div>}
                    {!result.applied && result.changes.length > 0 && <Button disabled={readOnly || !!busy}
                        onClick={() => void upload(new File([], file.name), true, file.base64)}>
                        {busy === 'apply' ? 'Saving…' : `Save stock for ${result.changes.length} size(s)`}
                    </Button>}
                </div>}
            </div>
        </PageBlock>
    );
}

function AttentionBlock({ attention, tracking, lowStockThreshold }: {
    attention: Attention | null; tracking: boolean; lowStockThreshold: number;
}) {
    return (
        <PageBlock column="side" blockId="stock-attention" title="Needs attention">
            {!attention ? <p className="text-sm text-muted-foreground">Loading…</p> : <div className="space-y-3">
                {!tracking && <p className="text-sm text-amber-700">
                    Stock tracking is off. These counts show what would happen if you switched it on now.
                </p>}
                <div className="flex gap-2">
                    <Badge variant="destructive">{attention.outOfStock} out of stock</Badge>
                    <Badge variant="secondary">{attention.lowStock} low ({lowStockThreshold} or fewer)</Badge>
                </div>
                <ul className="max-h-[32rem] space-y-2 overflow-auto text-sm">
                    {attention.items.map(item => <li key={item.sku} className="border-b pb-2">
                        <div className="font-medium">{item.productName}</div>
                        <div className="text-muted-foreground">{item.variantName}</div>
                        <div className={item.available < 0 ? 'text-destructive' : ''}>
                            {item.available < 0 ? `Oversold by ${-item.available}` : `${item.available} available`}
                            {item.reserved > 0 && ` · ${item.reserved} reserved`}
                            {item.openOrderCodes.length > 0 && ` · orders ${item.openOrderCodes.join(', ')}`}
                        </div>
                    </li>)}
                </ul>
                {attention.items.length < attention.outOfStock + attention.lowStock &&
                    <p className="text-xs text-muted-foreground">Showing the first {attention.items.length}. The daily report has them all.</p>}
            </div>}
        </PageBlock>
    );
}

function StockSettingsEditor({ readOnly }: { readOnly: boolean }) {
    const [draft, setDraft] = useState<Settings | null>(null);
    const [baseline, setBaseline] = useState('');
    const [recipientsText, setRecipientsText] = useState('');
    const [attention, setAttention] = useState<Attention | null>(null);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [sending, setSending] = useState(false);
    const draftWithRecipients = draft && {
        ...draft,
        reportRecipients: recipientsText.split(/[\s,;]+/).map(address => address.trim()).filter(Boolean),
    };
    const dirty = !!baseline && baseline !== JSON.stringify(draftWithRecipients);

    function load(settings: Settings) {
        setDraft(settings);
        setRecipientsText(settings.reportRecipients.join('\n'));
        setBaseline(JSON.stringify(settings));
    }

    const loadAttention = () => api.query(attentionQuery)
        .then(({ stockAttention }) => setAttention(stockAttention))
        .catch(error => toast.error(errorText(error, 'Could not load the stock list.')));

    useEffect(() => {
        api.query(settingsQuery).then(({ stockManagementSettings }) => load(stockManagementSettings))
            .catch(error => setError(errorText(error, 'Could not load the stock settings.')));
        void loadAttention();
    }, []);

    useBlocker({
        shouldBlockFn: () => dirty && !window.confirm('Discard unsaved Stock Settings changes?'),
        enableBeforeUnload: dirty,
    });

    const set = (patch: Partial<Settings>) => setDraft(current => current && { ...current, ...patch });

    async function save() {
        if (!draftWithRecipients) return;
        const turningOn = draftWithRecipients.trackInventory && !JSON.parse(baseline).trackInventory;
        if (turningOn && attention && attention.outOfStock > 0 && !window.confirm(
            `${attention.outOfStock} product size(s) have no stock and will show as out of stock` +
            `${draftWithRecipients.outOfStockDisplay === 'HIDE' ? ' (hidden from the website)' : ''} ` +
            'and cannot be ordered. Switch on stock tracking?',
        )) return;
        setSaving(true);
        setError('');
        try {
            const { updateStockManagementSettings } = await api.mutate(saveMutation, { input: draftWithRecipients });
            load(updateStockManagementSettings);
            toast.success('Stock settings saved');
            void loadAttention();
        } catch (error) {
            setError(errorText(error, 'Could not save the stock settings.'));
        } finally {
            setSaving(false);
        }
    }

    async function sendTest() {
        setSending(true);
        try {
            const { sendStockReport } = await api.mutate(sendReportMutation, {});
            toast.success(`Report for ${sendStockReport} is being emailed to the saved addresses`);
        } catch (error) {
            toast.error(errorText(error, 'Could not send the report.'));
        } finally {
            setSending(false);
        }
    }

    const disabled = readOnly || saving;

    return (
        <>
            <PageActionBar>
                <PageActionBarRight>
                    {dirty && <Button variant="outline" disabled={saving} onClick={() => load(JSON.parse(baseline))}>Discard changes</Button>}
                    <Button disabled={readOnly || !dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save Changes'}</Button>
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                {error && <PageBlock column="main" blockId="stock-error"><p role="alert" className="text-destructive">{error}</p></PageBlock>}
                {!draft && !error && <PageBlock column="main" blockId="stock-loading">Loading stock settings…</PageBlock>}
                {draft && <>
                    <PageBlock column="main" blockId="stock-tracking" title="Stock tracking">
                        <fieldset disabled={disabled} className="space-y-2">
                            <label className="flex items-center gap-2">
                                <Switch checked={draft.trackInventory} disabled={disabled}
                                    onCheckedChange={trackInventory => set({ trackInventory })} />
                                Track stock {draft.trackInventory ? 'on' : 'off'}
                            </label>
                            <p className="text-sm text-muted-foreground">
                                On: customers can only order what is in stock. A paid order reserves its units, fulfilling it
                                takes them off the stock, and cancelling puts them back. Over-ordering is not allowed.
                                Off: stock does not limit orders.
                            </p>
                        </fieldset>
                    </PageBlock>
                    <PageBlock column="main" blockId="stock-out" title="Out of stock products">
                        <RadioGroup value={draft.outOfStockDisplay} disabled={disabled}
                            onValueChange={value => set({ outOfStockDisplay: value })} className="space-y-1">
                            <Label className="flex items-center gap-2 font-normal">
                                <RadioGroupItem value="SHOW" /> Show them with an "Out of stock" label (cannot be added to cart)
                            </Label>
                            <Label className="flex items-center gap-2 font-normal">
                                <RadioGroupItem value="HIDE" /> Hide them from the shop and category pages
                            </Label>
                        </RadioGroup>
                        <p className="mt-2 text-sm text-muted-foreground">
                            Hidden products still open from a direct link, showing "Out of stock".
                        </p>
                    </PageBlock>
                    <PageBlock column="main" blockId="stock-low" title="Low stock message">
                        <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
                            <NumberField label="Low stock level" value={draft.lowStockThreshold}
                                help="At or below this many left, the few-left message shows. 0 = off."
                                onChange={lowStockThreshold => set({ lowStockThreshold })} />
                            <NumberField label="Show the exact number from" value={draft.showCountAtOrBelow}
                                help="At or below this many left, the number is shown instead. 0 = never show numbers."
                                onChange={showCountAtOrBelow => set({ showCountAtOrBelow })} />
                            <label className="grid gap-1 text-sm">
                                Few-left message
                                <Input maxLength={60} value={draft.fewLeftMessage} onChange={event => set({ fewLeftMessage: event.target.value })} />
                            </label>
                            <label className="grid gap-1 text-sm">
                                Number message ({'{count}'} = units left)
                                <Input maxLength={60} value={draft.countMessage} onChange={event => set({ countMessage: event.target.value })} />
                            </label>
                        </fieldset>
                        <p className="mt-3 text-sm text-muted-foreground">
                            Preview: 20 left: {preview(draft, 20)} · {draft.lowStockThreshold || 8} left: {preview(draft, draft.lowStockThreshold || 8)}
                            {' '}· 3 left: {preview(draft, 3)} · 0 left: {preview(draft, 0)}
                        </p>
                    </PageBlock>
                    <PageBlock column="main" blockId="stock-report" title="Daily inventory report">
                        <fieldset disabled={disabled} className="space-y-3">
                            <label className="flex items-center gap-2">
                                <Switch checked={draft.reportEnabled} disabled={disabled}
                                    onCheckedChange={reportEnabled => set({ reportEnabled })} />
                                Email the report every day at 9 AM
                            </label>
                            <label className="grid gap-1 text-sm">
                                Send to (one email address per line)
                                <Textarea rows={3} value={recipientsText} onChange={event => setRecipientsText(event.target.value)} />
                            </label>
                            <p className="text-sm text-muted-foreground">
                                Excel sheet with yesterday's sales, a re-order list with suggested quantities, out of stock
                                products, oversold orders and the full stock list.
                            </p>
                        </fieldset>
                        <Button className="mt-3" variant="outline" disabled={readOnly || sending || dirty} onClick={sendTest}>
                            {sending ? 'Sending…' : 'Send report now'}
                        </Button>
                        {dirty && <p className="mt-1 text-xs text-muted-foreground">Save your changes first.</p>}
                    </PageBlock>
                    <StockSheetBlock readOnly={readOnly} onSaved={() => void loadAttention()} />
                    <AttentionBlock attention={attention} tracking={draft.trackInventory} lowStockThreshold={draft.lowStockThreshold} />
                </>}
            </PageLayout>
        </>
    );
}

function StockSettingsPage() {
    const { hasPermissions } = usePermissions();
    return (
        <Page pageId="stock-settings">
            <PageTitle>Stock Settings</PageTitle>
            <p className="text-sm text-muted-foreground">
                Stock tracking, what customers see for low and out of stock products, stock updates and the daily report.
            </p>
            <StockSettingsEditor readOnly={!hasPermissions(['UpdateCatalog'])} />
        </Page>
    );
}

defineDashboardExtension({
    routes: [{
        path: '/stock-settings',
        loader: () => ({ breadcrumb: 'Stock Settings' }),
        navMenuItem: {
            id: 'stock-settings', title: 'Stock Settings', sectionId: 'catalog',
            requiresPermission: ['ReadCatalog'],
        },
        component: StockSettingsPage,
    }],
});

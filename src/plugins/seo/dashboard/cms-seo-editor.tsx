import { Button, Input, Label, Switch, toast } from '@vendure/dashboard';
import { useState } from 'react';

export interface CmsSeoFields {
    seoTitle?: string | null;
    seoDescription?: string | null;
    seoImage?: string | null;
    seoIndexable?: boolean | null;
}

export function CmsSeoEditor({ fields, fallbackTitle, save }: {
    fields?: CmsSeoFields | null;
    fallbackTitle: string;
    save: (draft: CmsSeoFields) => Promise<unknown>;
}) {
    const [draft, setDraft] = useState(() => ({
        seoTitle: fields?.seoTitle ?? '', seoDescription: fields?.seoDescription ?? '',
        seoImage: fields?.seoImage ?? '', seoIndexable: fields?.seoIndexable !== false,
    }));
    const [baseline, setBaseline] = useState(() => JSON.stringify(draft));
    const [saving, setSaving] = useState(false);
    async function submit() {
        setSaving(true);
        try {
            await save(draft);
            setBaseline(JSON.stringify(draft));
            toast.success('SEO settings saved');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Unable to save SEO settings');
        } finally {
            setSaving(false);
        }
    }
    return <fieldset disabled={saving} className="space-y-4">
        {([
            ['seoTitle', 'Meta title', 60],
            ['seoDescription', 'Meta description', 160],
            ['seoImage', 'Social sharing image URL', 0],
        ] as const).map(([key, label, recommended]) => (
            <Label key={key} className="grid gap-2">
                {label}
                <Input value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
                {!!recommended && <span className="text-muted-foreground">{draft[key].length} characters · aim for up to {recommended}</span>}
            </Label>
        ))}
        <Label className="flex items-center gap-2">
            <Switch checked={draft.seoIndexable} onCheckedChange={checked => setDraft({ ...draft, seoIndexable: checked })} disabled={saving} />
            Allow search engine indexing
        </Label>
        <div className="rounded border p-3">
            <h3 className="text-sm font-medium">Search preview</h3>
            <p className="text-primary">{draft.seoTitle || fallbackTitle}</p>
            <p className="text-muted-foreground">{draft.seoDescription || 'Uses the storefront page description.'}</p>
        </div>
        <Button type="button" disabled={saving || baseline === JSON.stringify(draft)} onClick={submit}>
            {saving ? 'Saving…' : 'Save SEO'}
        </Button>
    </fieldset>;
}

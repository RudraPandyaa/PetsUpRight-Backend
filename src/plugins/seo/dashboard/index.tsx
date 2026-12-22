import {
    api,
    Button,
    defineDashboardExtension,
    Input,
    Label,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    toast,
} from '@vendure/dashboard';
import { useEffect, useState } from 'react';

const fields = [
    ['seoSiteName', 'Website name'],
    ['seoTitleSuffix', 'Title suffix'],
    ['seoDefaultTitle', 'Default title'],
    ['seoDefaultDescription', 'Default description'],
    ['seoHomeTitle', 'Homepage title'],
    ['seoHomeDescription', 'Homepage description'],
    ['seoDefaultImage', 'Default social image URL'],
    ['seoOrganizationName', 'Organization name'],
    ['seoOrganizationLogo', 'Organization logo URL'],
    ['seoSocialProfiles', 'Official social profiles (one URL per line)'],
    ['recommendationBrandCode', 'Recommended brand facet code'],
    ['recommendationBadgeText', 'Recommended product badge text'],
] as const;

const selection = fields.map(([key]) => key).join(' ');
type Settings = Record<string, string | null>;

function SeoSettingsPage() {
    const [draft, setDraft] = useState<Settings | null>(null);
    const [baseline, setBaseline] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        api.query<{ globalSettings: { customFields: Settings } }>(
            `query { globalSettings { customFields { ${selection} } } }`,
        )
            .then(({ globalSettings }) => {
                setDraft(globalSettings.customFields);
                setBaseline(JSON.stringify(globalSettings.customFields));
            })
            .catch(() => setError('Unable to load SEO settings.'));
    }, []);

    async function save() {
        setSaving(true);
        setError('');

        try {
            await api.query(
                `mutation($input: UpdateGlobalSettingsInput!) {
                    updateGlobalSettings(input: $input) {
                        __typename
                        ... on ErrorResult {
                            errorCode
                            message
                        }
                    }
                }`,
                { input: { customFields: draft } },
            ).then((result: unknown) => {
                const response = (
                    result as { updateGlobalSettings: { message?: string } }
                ).updateGlobalSettings;

                if (response.message) {
                    throw new Error(response.message);
                }
            });
            setBaseline(JSON.stringify(draft));
            toast.success('SEO settings saved');
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : 'Unable to save SEO settings.',
            );
        } finally {
            setSaving(false);
        }
    }

    return <Page pageId="seo-settings">
        <PageTitle>SEO Settings</PageTitle>
        <PageLayout>
            <PageBlock column="main" title="Search Engine Optimization">
                {error && <p role="alert">{error}</p>}
                {!draft && !error && <p>Loading SEO settings…</p>}
                {draft && <fieldset disabled={saving} className="space-y-4">
                    {fields.map(([key, label]) => <Label key={key} className="grid gap-2">
                        {label}
                        {key === 'seoSocialProfiles'
                            ? <textarea
                                className="w-full rounded border bg-background p-2"
                                rows={3}
                                value={draft[key] ?? ''}
                                onChange={event => setDraft({
                                    ...draft,
                                    [key]: event.target.value,
                                })}
                            />
                            : <Input
                                value={draft[key] ?? ''}
                                onChange={event => setDraft({
                                    ...draft,
                                    [key]: event.target.value,
                                })}
                            />}
                    </Label>)}
                    <Button
                        onClick={save}
                        disabled={saving || baseline === JSON.stringify(draft)}
                    >
                        {saving ? 'Saving…' : 'Save Changes'}
                    </Button>
                </fieldset>}
            </PageBlock>
        </PageLayout>
    </Page>;
}

defineDashboardExtension({
    routes: [{
        path: '/seo-settings',
        loader: () => ({ breadcrumb: 'SEO Settings' }),
        component: SeoSettingsPage,
        navMenuItem: {
            id: 'seo-settings',
            title: 'SEO Settings',
            sectionId: 'settings',
            requiresPermission: ['UpdateSettings', 'UpdateGlobalSettings'],
        },
    }],
});

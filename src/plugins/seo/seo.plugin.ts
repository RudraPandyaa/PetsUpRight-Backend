import { Query, Resolver } from '@nestjs/graphql';
import {
    Allow,
    Ctx,
    CustomFieldConfig,
    GlobalSettingsService,
    LanguageCode,
    Permission,
    PluginCommonModule,
    RequestContext,
    VendurePlugin,
} from '@vendure/core';
import gql from 'graphql-tag';

const seoTab = { tab: 'Search Engine Optimization' };

function textField(name: string, label: string): CustomFieldConfig {
    return {
        name,
        type: 'text',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: label }],
        ui: seoTab,
    };
}

const pageFields: CustomFieldConfig[] = [
    textField('seoTitle', 'Meta title'),
    textField('seoDescription', 'Meta description'),
    textField('seoImage', 'Social sharing image URL'),
    {
        name: 'seoIndexable',
        type: 'boolean',
        defaultValue: true,
        label: [{ languageCode: LanguageCode.en, value: 'Allow search engine indexing' }],
        ui: seoTab,
    },
];

const siteFields = [
    textField('seoSiteName', 'Website name'),
    textField('seoTitleSuffix', 'Title suffix'),
    textField('seoDefaultTitle', 'Default title'),
    textField('seoDefaultDescription', 'Default description'),
    textField('seoHomeTitle', 'Homepage title'),
    textField('seoHomeDescription', 'Homepage description'),
    textField('seoDefaultImage', 'Default social sharing image URL'),
    textField('seoOrganizationName', 'Organization name'),
    textField('seoOrganizationLogo', 'Organization logo URL'),
    textField('seoSocialProfiles', 'Official social profile URLs (one per line)'),
    textField('recommendationBrandCode', 'Recommended brand facet code'),
    textField('recommendationBadgeText', 'Recommended product badge text'),
];

@Resolver()
class StorefrontSeoResolver {
    constructor(private settings: GlobalSettingsService) {}

    @Query()
    @Allow(Permission.Public)
    async storefrontSeoSettings(@Ctx() ctx: RequestContext) {
        const { customFields } = await this.settings.getSettings(ctx);
        const values = customFields as Record<string, unknown>;

        return Object.fromEntries(
            siteFields.map(({ name }) => [name, values?.[name] ?? null]),
        );
    }
}

@VendurePlugin({
    imports: [PluginCommonModule],
    configuration(config) {
        for (const entity of ['Product', 'Collection', 'CmsPage']) {
            config.customFields[entity] = [
                ...(config.customFields[entity] ?? []),
                ...pageFields,
            ];
        }

        config.customFields.GlobalSettings = [
            ...(config.customFields.GlobalSettings ?? []),
            ...siteFields,
        ];

        return config;
    },
    shopApiExtensions: {
        schema: gql`
            type StorefrontSeoSettings {
                seoSiteName: String
                seoTitleSuffix: String
                seoDefaultTitle: String
                seoDefaultDescription: String
                seoHomeTitle: String
                seoHomeDescription: String
                seoDefaultImage: String
                seoOrganizationName: String
                seoOrganizationLogo: String
                seoSocialProfiles: String
                recommendationBrandCode: String
                recommendationBadgeText: String
            }

            extend type Query {
                storefrontSeoSettings: StorefrontSeoSettings!
            }
        `,
        resolvers: [StorefrontSeoResolver],
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.7.0',
})
export class SeoPlugin {}

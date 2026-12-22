import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

const pageTables = ['product', 'collection', 'cms_page'];
const pageFields = ['Seotitle', 'Seodescription', 'Seoimage'];
const siteFields = [
    'Seositename', 'Seotitlesuffix', 'Seodefaulttitle', 'Seodefaultdescription', 'Seohometitle',
    'Seohomedescription', 'Seodefaultimage', 'Seoorganizationname', 'Seoorganizationlogo', 'Seosocialprofiles',
];
const fieldName = (name: string) => `customFields${name}`;
const textColumn = (name: string) => new TableColumn({ name: fieldName(name), type: 'text', isNullable: true });

export class AddStorefrontSeo1795700000006 implements MigrationInterface {
    async up(runner: QueryRunner) {
        for (const table of pageTables) {
            await runner.addColumns(table, [
                ...pageFields.map(textColumn),
                new TableColumn({ name: fieldName('Seoindexable'), type: 'boolean', isNullable: true, default: true }),
            ]);
        }
        await runner.addColumns('global_settings', siteFields.map(textColumn));
    }

    async down(runner: QueryRunner) {
        await runner.dropColumns('global_settings', siteFields.map(fieldName));
        for (const table of pageTables) {
            await runner.dropColumns(table, [...pageFields, 'Seoindexable'].map(fieldName));
        }
    }
}

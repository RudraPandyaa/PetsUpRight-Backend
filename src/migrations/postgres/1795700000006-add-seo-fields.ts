import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

const pageFields = ['Seotitle', 'Seodescription', 'Seoimage'];
const siteFields = [
    'Seositename',
    'Seotitlesuffix',
    'Seodefaulttitle',
    'Seodefaultdescription',
    'Seohometitle',
    'Seohomedescription',
    'Seodefaultimage',
    'Seoorganizationname',
    'Seoorganizationlogo',
    'Seosocialprofiles',
];

const fieldName = (name: string) => `customFields${name}`;

export class AddSeoFields1795700000006 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        const textColumns = pageFields.map(name => new TableColumn({
            name: fieldName(name),
            type: 'text',
            isNullable: true,
        }));

        for (const table of ['product', 'collection', 'cms_page']) {
            await runner.addColumns(table, [
                ...textColumns.map(column => column.clone()),
                new TableColumn({
                    name: fieldName('Seoindexable'),
                    type: 'boolean',
                    default: true,
                }),
            ]);
        }

        await runner.addColumns('global_settings', siteFields.map(name => new TableColumn({
            name: fieldName(name),
            type: 'text',
            isNullable: true,
        })));
    }

    async down(runner: QueryRunner): Promise<void> {
        for (const table of ['product', 'collection', 'cms_page']) {
            await runner.dropColumns(table, [
                ...pageFields.map(fieldName),
                fieldName('Seoindexable'),
            ]);
        }

        await runner.dropColumns('global_settings', siteFields.map(fieldName));
    }
}

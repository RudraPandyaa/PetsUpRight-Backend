import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

const fields = [
    'Recommendationbrandcode',
    'Recommendationbadgetext',
];

const fieldName = (name: string) => `customFields${name}`;

export class AddStorefrontRecommendations1795700000007 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.addColumns('global_settings', fields.map(name => new TableColumn({
            name: fieldName(name),
            type: 'text',
            isNullable: true,
        })));
    }

    async down(runner: QueryRunner) {
        await runner.dropColumns('global_settings', fields.map(fieldName));
    }
}

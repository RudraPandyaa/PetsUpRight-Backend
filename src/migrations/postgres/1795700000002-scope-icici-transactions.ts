import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from 'typeorm';

export class ScopeIciciTransactions1795700000002 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumns('icici_transaction', [
            new TableColumn({ name: 'environment', type: 'varchar', length: '16', isNullable: true }),
            new TableColumn({ name: 'merchantId', type: 'varchar', length: '255', isNullable: true }),
            new TableColumn({ name: 'aggregatorId', type: 'varchar', length: '255', isNullable: true }),
            new TableColumn({ name: 'manualReview', type: 'boolean', default: false }),
        ]);
        await queryRunner.createIndex('icici_transaction', new TableIndex({
            name: 'IDX_icici_transaction_reconciliation_scope',
            columnNames: ['environment', 'merchantId', 'aggregatorId', 'manualReview', 'status', 'updatedAt'],
        }));
    }

    async down(): Promise<void> {
        throw new Error('Keep ICICI transaction identity and review metadata when rolling back the application');
    }
}

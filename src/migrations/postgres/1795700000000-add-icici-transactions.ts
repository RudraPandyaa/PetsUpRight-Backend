import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class AddIciciTransactions1795700000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        const postgres = queryRunner.connection.options.type === 'postgres';
        const timestamp = postgres
            ? { type: 'timestamp', default: 'now()' }
            : { type: 'datetime', precision: 6, default: 'CURRENT_TIMESTAMP(6)' };

        await queryRunner.createTable(new Table({
            name: 'icici_transaction',
            columns: [
                { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
                { name: 'createdAt', ...timestamp },
                { name: 'updatedAt', ...timestamp },
                { name: 'orderId', type: 'int' },
                { name: 'orderCode', type: 'varchar', length: '255' },
                { name: 'channelToken', type: 'varchar', length: '255' },
                { name: 'reference', type: 'varchar', length: '20' },
                { name: 'amount', type: 'int' },
                { name: 'status', type: 'varchar', length: '16' },
                { name: 'gatewayId', type: 'varchar', length: '24', isNullable: true },
                { name: 'paymentUrl', type: 'text', isNullable: true },
                { name: 'vendurePaymentId', type: 'varchar', length: '255', isNullable: true },
            ],
            indices: [
                { columnNames: ['orderId'] },
                { columnNames: ['reference'], isUnique: true },
                { columnNames: ['gatewayId'], isUnique: true },
                { columnNames: ['status'] },
            ],
            foreignKeys: [{
                columnNames: ['orderId'], referencedTableName: 'order',
                referencedColumnNames: ['id'], onDelete: 'RESTRICT',
            }],
        }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('icici_transaction');
    }
}

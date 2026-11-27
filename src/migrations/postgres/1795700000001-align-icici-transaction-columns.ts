import { MigrationInterface, QueryRunner } from 'typeorm';

export class AlignIciciTransactionColumns1795700000001 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable('icici_transaction');
        if (!table) throw new Error('The ICICI transaction table must be created before aligning its columns');

        const columns = [
            { previous: 'merchantTransactionId', current: 'reference' },
            { previous: 'gatewayTransactionId', current: 'gatewayId' },
        ];

        for (const { previous, current } of columns) {
            if (!table.findColumnByName(current)) {
                if (!table.findColumnByName(previous)) {
                    throw new Error(`Missing ICICI transaction column: ${previous} or ${current}`);
                }
                await queryRunner.renameColumn(table.name, previous, current);
            }
        }
    }

    async down(): Promise<void> {
        // The creation migration already expects the current names on fresh databases.
        // Keep that shared schema when reverting this repair.
    }
}

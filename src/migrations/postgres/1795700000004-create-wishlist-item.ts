import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateWishlistItem1795700000004 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        const postgres = queryRunner.connection.options.type === 'postgres';
        const dateColumn = {
            type: postgres ? 'timestamp' : 'datetime',
            precision: postgres ? undefined : 6,
            default: postgres ? 'now()' : 'CURRENT_TIMESTAMP(6)',
        };

        await queryRunner.createTable(new Table({
            name: 'wishlist_item',
            columns: [
                { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
                { name: 'createdAt', ...dateColumn },
                { name: 'updatedAt', ...dateColumn },
                { name: 'customerId', type: 'int' },
                { name: 'channelId', type: 'int' },
                { name: 'productId', type: 'int' },
                { name: 'preferredVariantId', type: 'int', isNullable: true },
            ],
            indices: [{
                name: 'UQ_wishlist_customer_channel_product',
                columnNames: ['customerId', 'channelId', 'productId'],
                isUnique: true,
            }],
            foreignKeys: [
                { columnNames: ['customerId'], referencedTableName: 'customer', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
                { columnNames: ['channelId'], referencedTableName: 'channel', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
                { columnNames: ['productId'], referencedTableName: 'product', referencedColumnNames: ['id'], onDelete: 'CASCADE' },
            ],
        }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('wishlist_item');
    }
}

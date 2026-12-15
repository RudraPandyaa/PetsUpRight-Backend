import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class AddCartRewardSettings1795700000005 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        const postgres = queryRunner.connection.options.type === 'postgres';
        const timestamp = {
            type: postgres ? 'timestamp' : 'datetime',
            precision: postgres ? undefined : 6,
            default: postgres ? 'now()' : 'CURRENT_TIMESTAMP(6)',
        };
        await queryRunner.createTable(new Table({
            name: 'cart_reward_settings',
            columns: [
                { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
                { name: 'createdAt', ...timestamp },
                { name: 'updatedAt', ...timestamp },
                { name: 'channelId', type: 'int' },
                { name: 'promotionId', type: 'int', isNullable: true },
                { name: 'settings', type: 'text' },
            ],
            indices: [{ name: 'UQ_cart_reward_settings_channel', columnNames: ['channelId'], isUnique: true }],
            foreignKeys: [{
                columnNames: ['channelId'], referencedTableName: 'channel', referencedColumnNames: ['id'], onDelete: 'CASCADE',
            }],
        }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('cart_reward_settings');
    }
}

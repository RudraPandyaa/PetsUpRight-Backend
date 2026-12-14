import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class SaveShiprocketShipment1795700000003 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.createTable(new Table({
            name: 'shiprocket_shipment',
            columns: [
                { name: 'orderCode', type: 'varchar', length: '255', isPrimary: true },
                { name: 'shiprocketOrderId', type: 'int', isNullable: true },
                { name: 'shipmentId', type: 'int', isNullable: true },
            ],
        }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable('shiprocket_shipment');
    }
}

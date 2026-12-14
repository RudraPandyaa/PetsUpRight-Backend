import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity()
export class ShiprocketShipment {
    @PrimaryColumn({ length: 255 })
    orderCode!: string;

    @Column({ type: 'int', nullable: true })
    shiprocketOrderId!: number | null;

    @Column({ type: 'int', nullable: true })
    shipmentId!: number | null;
}

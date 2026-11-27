import { DeepPartial, EntityId, ID, Order, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { IciciStatus } from '../icici-payment.types';

@Entity()
export class IciciTransaction extends VendureEntity {
    constructor(input?: DeepPartial<IciciTransaction>) {
        super(input);
    }

    @ManyToOne(() => Order, { nullable: false, onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'orderId' })
    order!: Order;

    @Index()
    @EntityId()
    orderId!: ID;

    @Column()
    orderCode!: string;

    @Column()
    channelToken!: string;

    @Index({ unique: true })
    @Column({ length: 20 })
    reference!: string;

    @Column({ type: 'int' })
    amount!: number;

    @Index()
    @Column({ type: 'varchar', length: 16 })
    status!: IciciStatus;

    @Index({ unique: true })
    @Column({ type: 'varchar', length: 24, nullable: true })
    gatewayId!: string | null;

    @Column({ type: 'text', nullable: true })
    paymentUrl!: string | null;

    @Column({ type: 'varchar', nullable: true })
    vendurePaymentId!: string | null;
}

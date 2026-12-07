import { DeepPartial, EntityId, ID, Order, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { IciciStatus } from '../icici-payment.types';

@Entity()
@Index(['environment', 'merchantId', 'aggregatorId', 'manualReview', 'status', 'updatedAt'])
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

    @Column({ type: 'varchar' })
    orderCode!: string;

    @Column({ type: 'varchar' })
    channelToken!: string;

    @Column({ type: 'varchar', length: 16, nullable: true })
    environment!: string | null;

    @Column({ type: 'varchar', length: 255, nullable: true })
    merchantId!: string | null;

    @Column({ type: 'varchar', length: 255, nullable: true })
    aggregatorId!: string | null;

    @Column({ type: 'boolean', default: false })
    manualReview!: boolean;

    @Index({ unique: true })
    @Column({ type: 'varchar', length: 20 })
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

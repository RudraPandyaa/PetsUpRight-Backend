import { Channel, Customer, DeepPartial, EntityId, ID, Product, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

@Entity()
@Index('UQ_wishlist_customer_channel_product', ['customerId', 'channelId', 'productId'], { unique: true })
export class WishlistItem extends VendureEntity {
    constructor(input?: DeepPartial<WishlistItem>) {
        super(input);
    }

    @ManyToOne(() => Customer, { nullable: false, onDelete: 'CASCADE' })
    customer: Customer;

    @EntityId()
    customerId: ID;

    @ManyToOne(() => Channel, { nullable: false, onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @ManyToOne(() => Product, { nullable: false, onDelete: 'CASCADE' })
    product: Product;

    @EntityId()
    productId: ID;

    @Column({ type: 'int', nullable: true })
    preferredVariantId: number | null;
}

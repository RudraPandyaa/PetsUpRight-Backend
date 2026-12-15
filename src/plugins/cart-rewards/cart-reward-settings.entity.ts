import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { RewardConfig } from './cart-rewards.types';

@Entity()
@Index('UQ_cart_reward_settings_channel', ['channelId'], { unique: true })
export class CartRewardSettings extends VendureEntity {
    constructor(input?: DeepPartial<CartRewardSettings>) {
        super(input);
    }

    @ManyToOne(() => Channel, { nullable: false, onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @EntityId({ nullable: true })
    promotionId: ID | null;

    @Column('simple-json')
    settings: RewardConfig;
}

import {
    defaultOrderProcess,
    LanguageCode,
    PluginCommonModule,
    VendurePlugin,
} from '@vendure/core';

import {
    DeliverablePincodeAdminResolver,
    DeliverablePincodeShopResolver,
} from './api/deliverable-pincode.resolver';
import {
    adminApiExtensions,
    shopApiExtensions,
} from './api/deliverable-pincode.schema';
import { deliverablePincodeOrderProcess } from './deliverable-pincode-order-process';
import { DeliverablePincode } from './entities/deliverable-pincode.entity';
import { ShiprocketShipment } from './entities/shiprocket-shipment.entity';
import { DeliverablePincodeService } from './services/deliverable-pincode.service';
import { IndiaPostPincodeService } from './services/india-post-pincode.service';
import { ShiprocketService } from './services/shiprocket.service';
import { shiprocketFulfillmentHandler } from './shiprocket-fulfillment.handler';
import { ShiprocketTrackingController } from './shiprocket-tracking.controller';


/**
 * Manual delivery pincodes are managed in the dashboard. Other
 * Shiprocket-serviceable pincodes are delivered through Shiprocket.
 */
@VendurePlugin({    
    imports: [PluginCommonModule],

    entities: [DeliverablePincode, ShiprocketShipment],

    providers: [
        DeliverablePincodeService,
        IndiaPostPincodeService,
        ShiprocketService,
    ],
    controllers: [ShiprocketTrackingController],
    shopApiExtensions: {
        schema: shopApiExtensions,
        resolvers: [DeliverablePincodeShopResolver],
    },

    adminApiExtensions: {
        schema: adminApiExtensions,
        resolvers: [DeliverablePincodeAdminResolver],
    },

    configuration: config => {
        const orderProcesses =
            config.orderOptions.process ?? [defaultOrderProcess];

        config.orderOptions.process = [
            ...orderProcesses,
            deliverablePincodeOrderProcess,
        ];

        config.shippingOptions.fulfillmentHandlers = [
            ...(config.shippingOptions.fulfillmentHandlers ?? []),
            shiprocketFulfillmentHandler,
        ];
        config.customFields.Order.push({
            name: 'originalTotalBeforeCancellation',
            type: 'int',
            nullable: true,
            label: [
                {
                languageCode: LanguageCode.en,
                value: 'Original total before cancellation',
                },
            ],
            });
        return config;
    },

    dashboard: './dashboard/index.tsx',

    compatibility: '^3.0.0',
})
export class DeliveryPincodePlugin {}

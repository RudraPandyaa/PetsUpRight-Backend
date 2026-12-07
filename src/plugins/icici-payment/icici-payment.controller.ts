import { Body, Controller, Header, HttpCode, Post, Redirect, ServiceUnavailableException } from '@nestjs/common';
import { IciciPaymentService } from './icici-payment.service';

@Controller('payments')
export class IciciPaymentController {
    constructor(private readonly service: IciciPaymentService) {}

    @Post('webhook')
    @HttpCode(200)
    async webhook(@Body() body: unknown) {
        const { status, manualReview } = await this.service.notify(body);
        if (!manualReview && (status === 'PENDING' || status === 'CREATED' || status === 'INITIATED')) {
            throw new ServiceUnavailableException('Payment confirmation is pending');
        }
    }

    @Post('callback')
    @Header('Cache-Control', 'no-store')
    @Redirect(undefined, 303)
    async callback(@Body() body: unknown) {
        try {
            const { reference, orderCode } = await this.service.notify(body, true);
            return { url: this.service.returnUrl(reference, orderCode) };
        } catch {
            return { url: this.service.returnUrl() };
        }
    }
}

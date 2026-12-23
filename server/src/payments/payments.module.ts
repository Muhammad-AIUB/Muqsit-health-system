import { Module } from '@nestjs/common';
import { SmsModule } from '../sms/sms.module';
import { WorkstationsModule } from '../workstations/workstations.module';
import { EpsGateway } from './eps.gateway';
import { PAYMENT_GATEWAY } from './payment-gateway';
import {
  AdminPaymentsController,
  PaymentReturnController,
  PaymentsController,
} from './payments.controller';
import { PaymentsService } from './payments.service';

// WorkstationsModule: WorkstationGuard needs WorkstationsService in this
// module's injector. SmsModule: a bought SMS goes through the one wallet.
@Module({
  imports: [WorkstationsModule, SmsModule],
  controllers: [
    PaymentReturnController,
    PaymentsController,
    AdminPaymentsController,
  ],
  providers: [
    PaymentsService,
    { provide: PAYMENT_GATEWAY, useClass: EpsGateway },
  ],
})
export class PaymentsModule {}

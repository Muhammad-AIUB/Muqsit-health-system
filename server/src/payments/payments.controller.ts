import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { OpenWhenOff } from '../workstations/open-when-off.decorator';
import {
  ActiveWorkstation,
  WorkstationDoctorId,
} from '../workstations/workstation.decorator';
import { WorkstationGuard } from '../workstations/workstation.guard';
import type { Workstation } from '../workstations/workstations.service';
import { CheckoutDto } from './dto/payments.dto';
import { PaymentsService } from './payments.service';

function requireOwner(ws: Workstation): void {
  if (ws.role !== 'owner')
    throw new ForbiddenException('Only the doctor can make payments.');
}

// Settings → Payment. Open when the account is off: this is how it is turned on.
@Controller('payments')
@UseGuards(JwtAuthGuard, WorkstationGuard)
@OpenWhenOff()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  // Anyone at the workstation: an assistant sees the warning too.
  @Get('summary')
  summary(
    @WorkstationDoctorId() doctorId: string,
    @ActiveWorkstation() ws: Workstation,
  ) {
    return this.payments.summary(doctorId, ws);
  }

  @Post('checkout')
  checkout(
    @WorkstationDoctorId() doctorId: string,
    @ActiveWorkstation() ws: Workstation,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutDto,
  ) {
    requireOwner(ws);
    return this.payments.checkout(doctorId, user.id, dto);
  }

  @Get(':id')
  get(
    @WorkstationDoctorId() doctorId: string,
    @ActiveWorkstation() ws: Workstation,
    @Param('id') id: string,
  ) {
    requireOwner(ws);
    return this.payments.get(doctorId, id);
  }
}

// PUBLIC on purpose: the gateway sends the doctor's browser here from its own
// site, where our SameSite cookies may not come along. It reads nothing from the
// query, shows nothing, and only makes the server ask the gateway.
@Controller('payments/return')
export class PaymentReturnController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(':outcome/:id')
  async comeBack(
    @Param('outcome') outcome: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    res.redirect(302, await this.payments.comeBack(outcome, id));
  }
}

@Controller('admin/payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AdminPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  list(@Query('status') status?: string) {
    return this.payments.adminList(status);
  }

  // Asks the gateway again about a payment that is not marked paid.
  @Post(':id/recheck')
  @HttpCode(200)
  recheck(@Param('id') id: string) {
    return this.payments.recheck(id);
  }
}

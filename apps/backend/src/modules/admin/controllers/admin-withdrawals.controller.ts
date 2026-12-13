import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../../common';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminWithdrawalsService } from '../services/admin-withdrawals.service';
import {
  AdminWithdrawalQueryDto,
  CompleteWithdrawalDto,
  OptionalReasonDto,
} from '../dto/process-withdrawal.dto';

@ApiTags('Admin Withdrawals')
@AdminAuth()
@Controller('admin/withdrawals')
export class AdminWithdrawalsController {
  constructor(
    private readonly adminWithdrawalsService: AdminWithdrawalsService,
  ) {}

  @Get()
  listWithdrawals(@Query() query: AdminWithdrawalQueryDto) {
    return this.adminWithdrawalsService.listWithdrawals(query);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  completeWithdrawal(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteWithdrawalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminWithdrawalsService.completeWithdrawal(
      id,
      dto,
      user.userId,
    );
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  rejectWithdrawal(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OptionalReasonDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminWithdrawalsService.rejectWithdrawal(id, dto, user.userId);
  }
}

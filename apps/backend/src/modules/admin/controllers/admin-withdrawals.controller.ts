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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  Roles,
  RolesGuard,
  type AuthenticatedUser,
} from '../../../common';
import { UserRole } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AdminWithdrawalsService } from '../services/admin-withdrawals.service';
import {
  AdminWithdrawalQueryDto,
  CompleteWithdrawalDto,
  RejectWithdrawalDto,
} from '../dto/process-withdrawal.dto';

@ApiTags('Admin Withdrawals')
@ApiBearerAuth('bearer')
@Controller('admin/withdrawals')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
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
    @Body() dto: RejectWithdrawalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminWithdrawalsService.rejectWithdrawal(id, dto, user.userId);
  }
}

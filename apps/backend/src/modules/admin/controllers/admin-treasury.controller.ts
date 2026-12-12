import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles, RolesGuard } from '../../../common';
import { UserRole } from '../../../generated/prisma';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AdminTreasuryService } from '../services/admin-treasury.service';
import { TreasuryLedgerQueryDto } from '../dto/treasury-ledger-query.dto';

@ApiTags('Admin Treasury')
@ApiBearerAuth('bearer')
@Controller('admin/treasury')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminTreasuryController {
  constructor(private readonly adminTreasuryService: AdminTreasuryService) {}

  @Get()
  @ApiOperation({ summary: 'Get platform fee treasury balances overview' })
  getOverview() {
    return this.adminTreasuryService.getTreasuryOverview();
  }

  @Get('ledger')
  @ApiOperation({ summary: 'Paginated fee treasury ledger history' })
  getLedger(@Query() query: TreasuryLedgerQueryDto) {
    return this.adminTreasuryService.getTreasuryLedger(query);
  }
}

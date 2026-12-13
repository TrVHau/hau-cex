import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminAuth } from '../admin-auth.decorator';
import { AdminTreasuryService } from '../services/admin-treasury.service';
import { TreasuryLedgerQueryDto } from '../dto/treasury-ledger-query.dto';

@ApiTags('Admin Treasury')
@AdminAuth()
@Controller('admin/treasury')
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

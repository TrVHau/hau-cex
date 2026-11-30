import { Module } from '@nestjs/common';
import { AdminAuditController } from './admin-audit.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminMarketsController } from './admin-markets.controller';
import { AdminAssetsController } from './admin-assets.controller';
import { AdminTreasuryController } from './admin-treasury.controller';
import { AdminWithdrawalsController } from './admin-withdrawals.controller';
import { AdminAuditService } from './admin-audit.service';
import { AdminUsersService } from './admin-users.service';
import { AdminAssetsService } from './admin-assets.service';
import { AdminMarketsService } from './admin-markets.service';
import { AdminTreasuryService } from './admin-treasury.service';
import { AdminWithdrawalsService } from './admin-withdrawals.service';
import { AuthModule } from '../auth/auth.module';
import { WalletsModule } from '../wallets/wallets.module';

@Module({
  imports: [AuthModule, WalletsModule],
  controllers: [
    AdminAuditController,
    AdminUsersController,
    AdminAssetsController,
    AdminMarketsController,
    AdminTreasuryController,
    AdminWithdrawalsController,
  ],
  providers: [
    AdminAuditService,
    AdminUsersService,
    AdminAssetsService,
    AdminMarketsService,
    AdminTreasuryService,
    AdminWithdrawalsService,
  ],
  exports: [AdminAuditService],
})
export class AdminModule {}

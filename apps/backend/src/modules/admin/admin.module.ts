import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WalletsModule } from '../wallets/wallets.module';
import { AdminAssetsController } from './controllers/admin-assets.controller';
import { AdminAuditController } from './controllers/admin-audit.controller';
import { AdminMarketsController } from './controllers/admin-markets.controller';
import { AdminTreasuryController } from './controllers/admin-treasury.controller';
import { AdminUsersController } from './controllers/admin-users.controller';
import { AdminWithdrawalsController } from './controllers/admin-withdrawals.controller';
import { AdminAssetsService } from './services/admin-assets.service';
import { AdminAuditService } from './services/admin-audit.service';
import { AdminMarketsService } from './services/admin-markets.service';
import { AdminTreasuryService } from './services/admin-treasury.service';
import { AdminUsersService } from './services/admin-users.service';
import { AdminWithdrawalsService } from './services/admin-withdrawals.service';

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

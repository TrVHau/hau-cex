import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LedgerController } from './controllers/ledger.controller';
import { WalletTransfersController } from './controllers/wallet-transfers.controller';
import { WalletWithdrawalsController } from './controllers/wallet-withdrawals.controller';
import { WalletsController } from './controllers/wallets.controller';
import { WalletBalanceService } from './services/wallet-balance.service';
import { WalletTransfersService } from './services/wallet-transfers.service';
import { WalletWithdrawalsService } from './services/wallet-withdrawals.service';
import { WalletsService } from './services/wallets.service';
import { WithdrawalRelayerService } from './services/withdrawal-relayer.service';

@Module({
  imports: [AuthModule],
  controllers: [
    WalletsController,
    LedgerController,
    WalletWithdrawalsController,
    WalletTransfersController,
  ],
  providers: [
    WalletsService,
    WalletBalanceService,
    WalletWithdrawalsService,
    WalletTransfersService,
    WithdrawalRelayerService,
  ],
  exports: [WalletsService, WalletBalanceService, WithdrawalRelayerService],
})
export class WalletsModule {}

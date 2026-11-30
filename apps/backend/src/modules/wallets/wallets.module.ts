import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LedgerController } from './ledger.controller';
import { WalletsController } from './wallets.controller';
import { WalletWithdrawalsController } from './wallet-withdrawals.controller';
import { WalletTransfersController } from './wallet-transfers.controller';
import { WalletsService } from './wallets.service';
import { WalletBalanceService } from './wallet-balance.service';
import { WalletWithdrawalsService } from './wallet-withdrawals.service';
import { WalletTransfersService } from './wallet-transfers.service';
import { WithdrawalRelayerService } from './withdrawal-relayer.service';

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

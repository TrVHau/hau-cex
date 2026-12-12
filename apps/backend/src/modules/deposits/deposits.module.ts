import { Module } from '@nestjs/common';
import { WalletsModule } from '../wallets/wallets.module';
import { DepositsController } from './deposits.controller';
import { DepositsService } from './deposits.service';
import { DepositCreditService } from './deposit-credit.service';

@Module({
  imports: [WalletsModule],
  controllers: [DepositsController],
  providers: [DepositsService, DepositCreditService],
  exports: [DepositCreditService],
})
export class DepositsModule {}

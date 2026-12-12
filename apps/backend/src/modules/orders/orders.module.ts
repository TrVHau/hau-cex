import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WalletsModule } from '../wallets/wallets.module';
import { OrdersController } from './controllers/orders.controller';
import { OrderAmendService } from './services/order-amend.service';
import { OrderCancelService } from './services/order-cancel.service';
import { OrderOcoService } from './services/order-oco.service';
import { OrderPlacementService } from './services/order-placement.service';
import { OrderQueryService } from './services/order-query.service';
import { OrdersService } from './services/orders.service';

@Module({
  imports: [AuthModule, WalletsModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderPlacementService,
    OrderOcoService,
    OrderCancelService,
    OrderAmendService,
    OrderQueryService,
  ],
  exports: [OrdersService, OrderQueryService],
})
export class OrdersModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WebhooksController } from './controllers/webhooks.controller';
import { EmailService } from './services/email.service';
import { WebhookDeliveryService } from './services/webhook-delivery.service';
import { WebhooksService } from './services/webhooks.service';

@Module({
  imports: [AuthModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookDeliveryService, EmailService],
  exports: [WebhooksService, EmailService],
})
export class NotificationsModule {}

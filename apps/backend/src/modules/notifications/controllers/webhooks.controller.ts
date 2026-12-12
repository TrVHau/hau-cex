import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ApiKeyPermission } from '../../../generated/prisma';
import {
  CurrentUser,
  RequireApiPermission,
  type AuthenticatedUser,
} from '../../../common';
import { JwtOrApiKeyGuard } from '../../auth/guards/jwt-or-api-key.guard';
import { CreateWebhookDto, UpdateWebhookDto } from '../dto/webhook.dto';
import { WebhooksService } from '../services/webhooks.service';

@ApiTags('Webhooks')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@Controller('webhooks')
@UseGuards(JwtOrApiKeyGuard)
@RequireApiPermission(ApiKeyPermission.READ)
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Get()
  @ApiOperation({ summary: 'List user webhook subscriptions' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.webhooksService.listSubscriptions(user.userId);
  }

  @Post()
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @ApiOperation({
    summary: 'Create a webhook subscription (returns HMAC secret once)',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWebhookDto,
  ) {
    return this.webhooksService.createSubscription(user.userId, dto);
  }

  @Patch(':webhookId')
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @ApiOperation({ summary: 'Update webhook URL, events, or active state' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
    @Body() dto: UpdateWebhookDto,
  ) {
    return this.webhooksService.updateSubscription(user.userId, webhookId, dto);
  }

  @Delete(':webhookId')
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @ApiOperation({ summary: 'Delete webhook subscription' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
  ) {
    return this.webhooksService.deleteSubscription(user.userId, webhookId);
  }

  @Get(':webhookId/deliveries')
  @ApiOperation({ summary: 'List recent webhook delivery logs' })
  deliveries(
    @CurrentUser() user: AuthenticatedUser,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
  ) {
    return this.webhooksService.listDeliveries(user.userId, webhookId);
  }

  @Post(':webhookId/test')
  @HttpCode(HttpStatus.OK)
  @RequireApiPermission(ApiKeyPermission.TRADE)
  @ApiOperation({ summary: 'Send a signed test ping to the webhook URL' })
  testPing(
    @CurrentUser() user: AuthenticatedUser,
    @Param('webhookId', ParseUUIDPipe) webhookId: string,
  ) {
    return this.webhooksService.sendTestPing(user.userId, webhookId);
  }
}

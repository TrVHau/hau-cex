import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { AppController } from './app.controller';
import { AdminAssetsController } from './modules/admin/admin-assets.controller';
import { AdminAuditController } from './modules/admin/admin-audit.controller';
import { AdminMarketsController } from './modules/admin/admin-markets.controller';
import { AdminTreasuryController } from './modules/admin/admin-treasury.controller';
import { AdminUsersController } from './modules/admin/admin-users.controller';
import { AdminWithdrawalsController } from './modules/admin/admin-withdrawals.controller';
import { Auth2faController } from './modules/auth/auth-2fa.controller';
import { AuthApiKeysController } from './modules/auth/auth-api-keys.controller';
import { AuthSessionsController } from './modules/auth/auth-sessions.controller';
import { AuthSettingsController } from './modules/auth/auth-settings.controller';
import { AuthController } from './modules/auth/auth.controller';
import { DepositsController } from './modules/deposits/deposits.controller';
import { MarketController } from './modules/market/market.controller';
import { MetricsController } from './modules/metrics/metrics.controller';
import { WebhooksController } from './modules/notifications/webhooks.controller';
import { OrdersController } from './modules/orders/orders.controller';
import { LedgerController } from './modules/wallets/ledger.controller';
import { WalletTransfersController } from './modules/wallets/wallet-transfers.controller';
import { WalletWithdrawalsController } from './modules/wallets/wallet-withdrawals.controller';
import { WalletsController } from './modules/wallets/wallets.controller';

const SWAGGER_API_TAGS_KEY = 'swagger/apiUseTags';

describe('OpenAPI Swagger Tag Coverage (P4-3B)', () => {
  const controllers = [
    AppController,
    MetricsController,
    OrdersController,
    DepositsController,
    MarketController,
    AdminTreasuryController,
    AdminAuditController,
    AdminUsersController,
    AdminWithdrawalsController,
    AdminAssetsController,
    AdminMarketsController,
    AuthApiKeysController,
    WalletWithdrawalsController,
    Auth2faController,
    LedgerController,
    WalletsController,
    AuthSettingsController,
    AuthController,
    AuthSessionsController,
    WalletTransfersController,
    WebhooksController,
  ];

  it.each(controllers)(
    '%p defines non-empty @ApiTags metadata',
    (controllerClass) => {
      const tags = Reflect.getMetadata(
        SWAGGER_API_TAGS_KEY,
        controllerClass,
      ) as string[] | undefined;
      expect(Array.isArray(tags)).toBe(true);
      expect(tags!.length).toBeGreaterThan(0);
    },
  );

  it('generates full OpenAPI document without circular dependency errors or default tags', async () => {
    const moduleRef = await Test.createTestingModule({ controllers })
      .useMocker(() => ({}))
      .compile();
    const app = moduleRef.createNestApplication();
    try {
      const config = new DocumentBuilder()
        .setTitle('HAU-CEX Test')
        .setVersion('1.0')
        .addBearerAuth(
          { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          'bearer',
        )
        .addApiKey(
          { type: 'apiKey', in: 'header', name: 'X-API-KEY' },
          'api-key',
        )
        .build();
      const doc: OpenAPIObject = SwaggerModule.createDocument(app, config);
      const pathEntries = Object.entries(doc.paths);
      expect(pathEntries.length).toBeGreaterThan(20);

      for (const [, pathItem] of pathEntries) {
        const ops = [
          pathItem.get,
          pathItem.post,
          pathItem.put,
          pathItem.patch,
          pathItem.delete,
        ].filter((op) => Boolean(op));
        for (const op of ops) {
          expect(op?.tags?.length).toBeGreaterThan(0);
          expect(op?.tags).not.toContain('default');
        }
      }
    } finally {
      await app.close();
    }
  });
});

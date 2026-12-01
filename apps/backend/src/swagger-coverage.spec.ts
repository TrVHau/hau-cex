import 'reflect-metadata';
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
});

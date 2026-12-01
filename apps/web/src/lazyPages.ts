import { lazy, type ComponentType } from 'react';

function lazyNamed<TModule, K extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: K,
) {
  return lazy(async () => {
    const mod = await loader();
    return { default: mod[exportName] as ComponentType<Record<string, never>> };
  });
}

export const LoginPage = lazyNamed(() => import('./pages/LoginPage'), 'LoginPage');
export const RegisterPage = lazyNamed(() => import('./pages/RegisterPage'), 'RegisterPage');
export const DashboardPage = lazyNamed(() => import('./pages/DashboardPage'), 'DashboardPage');
export const MarketListPage = lazyNamed(() => import('./pages/MarketListPage'), 'MarketListPage');
export const TradingPage = lazyNamed(() => import('./pages/TradingPage'), 'TradingPage');
export const WalletPage = lazyNamed(() => import('./pages/WalletPage'), 'WalletPage');
export const OrdersPage = lazyNamed(() => import('./pages/OrdersPage'), 'OrdersPage');
export const TradesPage = lazyNamed(() => import('./pages/TradesPage'), 'TradesPage');
export const LedgerPage = lazyNamed(() => import('./pages/LedgerPage'), 'LedgerPage');
export const ProfilePage = lazyNamed(() => import('./pages/ProfilePage'), 'ProfilePage');
export const AdminPage = lazyNamed(() => import('./pages/AdminPage'), 'AdminPage');

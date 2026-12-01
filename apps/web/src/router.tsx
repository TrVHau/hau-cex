import { Suspense, type ReactNode } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { RootLayout } from './components/layout/RootLayout';
import { LoadingPage } from './components/ui';
import {
  AdminPage,
  DashboardPage,
  LedgerPage,
  LoginPage,
  MarketListPage,
  OrdersPage,
  ProfilePage,
  RegisterPage,
  TradesPage,
  TradingPage,
  WalletPage,
} from './lazyPages';

function withSuspense(node: ReactNode) {
  return <Suspense fallback={<LoadingPage />}>{node}</Suspense>;
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    children: [
      {
        index: true,
        element: <ProtectedRoute>{withSuspense(<DashboardPage />)}</ProtectedRoute>,
      },
      {
        path: 'dashboard',
        element: <ProtectedRoute>{withSuspense(<DashboardPage />)}</ProtectedRoute>,
      },
      {
        path: 'login',
        element: withSuspense(<LoginPage />),
      },
      {
        path: 'register',
        element: withSuspense(<RegisterPage />),
      },
      {
        path: 'markets',
        element: withSuspense(<MarketListPage />),
      },
      {
        path: 'trade/:symbol',
        element: <ProtectedRoute>{withSuspense(<TradingPage />)}</ProtectedRoute>,
      },
      {
        path: 'wallet',
        element: <ProtectedRoute>{withSuspense(<WalletPage />)}</ProtectedRoute>,
      },
      {
        path: 'orders',
        element: <ProtectedRoute>{withSuspense(<OrdersPage />)}</ProtectedRoute>,
      },
      {
        path: 'trades',
        element: <ProtectedRoute>{withSuspense(<TradesPage />)}</ProtectedRoute>,
      },
      {
        path: 'ledger',
        element: <ProtectedRoute>{withSuspense(<LedgerPage />)}</ProtectedRoute>,
      },
      {
        path: 'profile',
        element: <ProtectedRoute>{withSuspense(<ProfilePage />)}</ProtectedRoute>,
      },
      {
        path: 'admin',
        element: <ProtectedRoute adminOnly>{withSuspense(<AdminPage />)}</ProtectedRoute>,
      },
    ],
  },
]);

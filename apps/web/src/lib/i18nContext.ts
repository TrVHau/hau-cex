import { createContext, useContext } from 'react';

export type SupportedLanguage = 'en' | 'vi';

export const DICTIONARY = {
  en: {
    'nav.dashboard': 'Dashboard',
    'nav.markets': 'Markets',
    'nav.trade': 'Trade',
    'nav.wallet': 'Wallet',
    'nav.orders': 'Orders',
    'nav.trades': 'Trades',
    'nav.ledger': 'Ledger',
    'nav.profile': 'Profile',
    'nav.admin': 'Admin Panel',
    'nav.signOut': 'Sign Out',
    'nav.signIn': 'Sign In',
    'nav.register': 'Create Account',
    'common.loadMore': 'Load More',
    'common.cancelAll': 'Cancel All',
    'common.confirm': 'Confirm',
    'common.cancel': 'Cancel',
    'dashboard.title': 'Overview',
    'dashboard.totalBalance': 'ESTIMATED PORTFOLIO VALUE',
    'dashboard.exchangeStats': 'HAU-CEX EXCHANGE METRICS',
    'dashboard.portfolioMix': 'Portfolio Allocation',
    'order.confirmTitle': 'Confirm Order',
    'order.confirmDesc': 'Review order details before submitting to the matching engine.',
    'order.dontAskAgain': 'Do not show order confirmation again',
    'chart.noTrades': 'No settled trades yet for this market.',
  },
  vi: {
    'nav.dashboard': 'Tổng quan',
    'nav.markets': 'Thị trường',
    'nav.trade': 'Giao dịch',
    'nav.wallet': 'Ví tài sản',
    'nav.orders': 'Lệnh',
    'nav.trades': 'Lịch sử khớp',
    'nav.ledger': 'Sổ cái',
    'nav.profile': 'Tài khoản',
    'nav.admin': 'Quản trị',
    'nav.signOut': 'Đăng xuất',
    'nav.signIn': 'Đăng nhập',
    'nav.register': 'Đăng ký',
    'common.loadMore': 'Tải thêm',
    'common.cancelAll': 'Hủy tất cả',
    'common.confirm': 'Xác nhận',
    'common.cancel': 'Hủy',
    'dashboard.title': 'Tổng quan tài khoản',
    'dashboard.totalBalance': 'GIÁ TRỊ DANH MỤC ƯỚC TÍNH',
    'dashboard.exchangeStats': 'CHỈ SỐ SÀN HAU-CEX',
    'dashboard.portfolioMix': 'Tỷ trọng Danh mục',
    'order.confirmTitle': 'Xác nhận Đặt lệnh',
    'order.confirmDesc': 'Kiểm tra kỹ thông tin lệnh trước khi gửi vào sổ lệnh.',
    'order.dontAskAgain': 'Không hiển thị hộp thoại xác nhận lại',
    'chart.noTrades': 'Chưa có giao dịch khớp lệnh nào cho cặp này.',
  },
} as const;

export type TranslationKey = keyof typeof DICTIONARY.en;

export interface I18nContextValue {
  language: SupportedLanguage;
  t: (key: TranslationKey) => string;
}

export const I18nContext = createContext<I18nContextValue>({
  language: 'en',
  t: (key) => DICTIONARY.en[key],
});

export function useI18n() {
  return useContext(I18nContext);
}

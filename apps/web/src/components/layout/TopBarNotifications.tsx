import { useCallback, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '../../hooks/useAuth';
import { useDismissOnOutsideAndEscape } from '../../hooks/useUiHelpers';
import { useI18n } from '../../lib/i18nContext';
import { formatDateTime } from '../../lib/utils';

export function TopBarNotifications() {
  const { t } = useI18n();
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const dismiss = useCallback(() => setNotifOpen(false), []);
  useDismissOnOutsideAndEscape(notifRef, notifOpen, dismiss);

  const { data: notifData } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const notifications = notifData?.items ?? [];
  const unreadCount = notifData?.unreadCount ?? 0;

  return (
    <div className="relative" ref={notifRef}>
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => setNotifOpen((prev) => !prev)}
        className="w-8 h-8 rounded-lg bg-[#14171d] border border-[#232933] hover:border-[#363d4a] flex items-center justify-center text-[#848e9c] hover:text-[#eaecef] transition-colors relative cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#f5b642] text-black text-[10px] font-bold flex items-center justify-center absolute -top-1.5 -right-1.5">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {notifOpen && (
        <div className="absolute right-0 mt-2 w-80 bg-[#14171d] border border-[#232933] rounded-xl shadow-2xl z-50 overflow-hidden text-xs">
          <div className="px-3.5 py-2.5 border-b border-[#232933] flex items-center justify-between">
            <span className="font-bold text-white">
              {t('topbar.notificationsTitle', { count: unreadCount })}
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAllRead.mutate()}
                className="text-[11px] text-[#f5b642] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3 h-3" />
                {t('topbar.markAllRead')}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[#1c212a]">
            {notifications.length === 0 ? (
              <div className="py-8 text-center text-[#5e6673]">{t('topbar.noNotifications')}</div>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    if (!n.isRead) markRead.mutate(n.id);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 hover:bg-[#1a1e26] transition-colors cursor-pointer ${
                    n.isRead ? 'opacity-65' : 'bg-[#1b2028]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="font-semibold text-white truncate">{n.title}</span>
                    {!n.isRead && <span className="w-2 h-2 rounded-full bg-[#f5b642] shrink-0" />}
                  </div>
                  <div className="text-[11px] text-[#848e9c] leading-snug">{n.message}</div>
                  <div className="text-[10px] text-[#5e6673] mt-1">{formatDateTime(n.createdAt)}</div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { Clock, Laptop, Trash2 } from 'lucide-react';
import {
  useRevokeAllOtherSessions,
  useRevokeSession,
  useSessions,
} from '../../hooks/useAuth';
import { Badge } from '../ui';
import { useI18n } from '../../lib/i18nContext';

export function ActiveSessionsCard() {
  const { t } = useI18n();
  const { data: sessions = [], isLoading: isLoadingSessions } = useSessions();
  const revokeSessionMutation = useRevokeSession();
  const revokeAllOtherSessionsMutation = useRevokeAllOtherSessions();

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2.5 text-sm font-bold text-white">
          <Laptop className="w-4 h-4 text-[#f5b642]" />
          {t('profile.activeSessionsTitle', { count: sessions.length })}
        </div>
        {sessions.filter((s) => !s.isCurrent).length > 0 && (
          <button
            onClick={() => revokeAllOtherSessionsMutation.mutate()}
            disabled={revokeAllOtherSessionsMutation.isPending}
            className="text-xs font-bold text-[#f6465d] hover:underline cursor-pointer disabled:opacity-50"
          >
            {revokeAllOtherSessionsMutation.isPending
              ? t('profile.revoking')
              : t('profile.revokeAllOther')}
          </button>
        )}
      </div>
      <p className="text-xs text-[#848e9c] mb-4">{t('profile.sessionsDesc')}</p>

      {isLoadingSessions ? (
        <div className="p-4 text-center text-xs text-[#848e9c]">
          {t('profile.loadingSessions')}
        </div>
      ) : sessions.length === 0 ? (
        <div className="p-4 text-center text-xs text-[#848e9c]">{t('profile.noSessions')}</div>
      ) : (
        <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
          {[...sessions]
            .sort(
              (a, b) =>
                Number(b.isCurrent) - Number(a.isCurrent) ||
                new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
            )
            .map((sess) => (
              <div
                key={sess.id}
                className="p-3.5 bg-[#1b2028] rounded-lg border border-[#282f3c] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Laptop
                    className={`w-5 h-5 shrink-0 ${
                      sess.isCurrent ? 'text-[#0ecb81]' : 'text-[#848e9c]'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                      {sess.isCurrent ? t('profile.currentSession') : t('profile.activeSession')}
                      {sess.isCurrent && (
                        <Badge variant="green" size="sm">
                          {t('profile.currentDevice')}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[10px] text-[#848e9c] flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>
                        {t('profile.startedAt', { time: new Date(sess.createdAt).toLocaleString() })}
                      </span>
                      <span>•</span>
                      <span className="font-mono text-[#5e6673]">ID: {sess.id.slice(0, 8)}...</span>
                    </div>
                  </div>
                </div>

                {!sess.isCurrent && (
                  <button
                    onClick={() => revokeSessionMutation.mutate(sess.id)}
                    disabled={revokeSessionMutation.isPending}
                    className="text-xs font-semibold text-[#f6465d] hover:underline cursor-pointer flex items-center gap-1 p-1.5 rounded hover:bg-[#f6465d]/10 transition-colors shrink-0"
                    title={t('profile.revokeTitle')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('profile.revoke')}
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

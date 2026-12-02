import { useState, type FormEvent } from 'react';
import { Webhook, Plus, Trash2, Send, Copy, CheckCircle2 } from 'lucide-react';
import { Button, Badge, Input, Alert, Spinner } from '../ui';
import {
  useCreateWebhook,
  useDeleteWebhook,
  useTestWebhook,
  useUpdateWebhook,
  useWebhooks,
} from '../../hooks/useApi';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { WebhookEventType, WebhookSubscription } from '../../types';

const ALL_EVENTS: WebhookEventType[] = [
  'ORDER_FILLED',
  'ORDER_CANCELLED',
  'DEPOSIT_CREDITED',
  'WITHDRAWAL_COMPLETED',
  'WITHDRAWAL_FAILED',
];

export function WebhooksPanel() {
  const { t } = useI18n();
  const { data: webhooks = [], isLoading } = useWebhooks();
  const createWebhook = useCreateWebhook();
  const updateWebhook = useUpdateWebhook();
  const deleteWebhook = useDeleteWebhook();
  const testWebhook = useTestWebhook();

  const [showForm, setShowForm] = useState(false);
  const [url, setUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    'ORDER_FILLED',
    'WITHDRAWAL_COMPLETED',
  ]);
  const [newlyCreated, setNewlyCreated] = useState<WebhookSubscription | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [pingFeedback, setPingFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const toggleEvent = (ev: WebhookEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev],
    );
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim() || selectedEvents.length === 0) return;
    setPingFeedback(null);
    createWebhook.mutate(
      { url: url.trim(), events: selectedEvents },
      {
        onSuccess: (created) => {
          setNewlyCreated(created);
          setUrl('');
          setShowForm(false);
        },
      },
    );
  };

  const handleCopy = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleTestPing = (id: string) => {
    setPingFeedback(null);
    testWebhook.mutate(id, {
      onSuccess: (delivery) => {
        if (delivery.lastError || (delivery.statusCode !== null && delivery.statusCode >= 400)) {
          setPingFeedback({
            ok: false,
            message: `${t('profile.webhookPingErr')}: ${delivery.lastError ?? `HTTP ${delivery.statusCode}`}`,
          });
        } else {
          setPingFeedback({
            ok: true,
            message: `${t('profile.webhookPingOk')} (HTTP ${delivery.statusCode ?? 200})`,
          });
        }
      },
    });
  };

  return (
    <div className="bg-[#14171d] border border-[#232933] rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-[#232933] pb-3">
        <div>
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Webhook className="w-4 h-4 text-[#f5b642]" />
            {t('profile.webhooksTitle')}
          </div>
          <p className="text-xs text-[#848e9c] mt-0.5">
            {t('profile.webhooksDesc')}
          </p>
        </div>
        {!showForm && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => setShowForm(true)}
            className="shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('profile.webhookAddBtn')}
          </Button>
        )}
      </div>

      {newlyCreated?.secret && (
        <div className="p-3 bg-[#0ecb81]/10 border border-[#0ecb81]/30 rounded-lg space-y-1.5 text-xs">
          <div className="font-semibold text-[#0ecb81]">
            {t('profile.webhookSecretOnce')}
          </div>
          <div className="flex items-center justify-between gap-2 bg-[#0e1116] border border-[#232933] rounded px-2.5 py-1.5">
            <span className="font-mono text-[#eaecef] break-all">
              {newlyCreated.secret}
            </span>
            <button
              type="button"
              onClick={() => {
                void handleCopy(newlyCreated.secret!);
              }}
              className="shrink-0 text-[#848e9c] hover:text-white cursor-pointer"
            >
              {copiedSecret ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0ecb81]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      )}

      {pingFeedback && (
        <Alert
          type={pingFeedback.ok ? 'success' : 'error'}
          message={pingFeedback.message}
          onClose={() => setPingFeedback(null)}
        />
      )}
      {createWebhook.isError && (
        <Alert type="error" message={parseApiError(createWebhook.error)} />
      )}
      {updateWebhook.isError && (
        <Alert type="error" message={parseApiError(updateWebhook.error)} />
      )}
      {deleteWebhook.isError && (
        <Alert type="error" message={parseApiError(deleteWebhook.error)} />
      )}
      {testWebhook.isError && (
        <Alert type="error" message={parseApiError(testWebhook.error)} />
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="p-4 bg-[#1b2028] border border-[#282f3c] rounded-lg space-y-3 text-xs"
        >
          <Input
            label={t('profile.webhookUrlLabel')}
            type="url"
            placeholder="https://example.com/webhooks/haucex"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <div>
            <div className="text-[#848e9c] mb-1.5 font-medium">
              {t('profile.webhookEventsLabel')}
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_EVENTS.map((ev) => {
                const active = selectedEvents.includes(ev);
                return (
                  <button
                    key={ev}
                    type="button"
                    onClick={() => toggleEvent(ev)}
                    className={`px-2 py-1 rounded border font-mono text-[11px] cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                        : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {ev}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setShowForm(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="xs"
              isLoading={createWebhook.isPending}
              disabled={!url.trim() || selectedEvents.length === 0}
            >
              {t('profile.webhookSaveBtn')}
            </Button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="py-4 flex justify-center">
          <Spinner className="w-5 h-5" />
        </div>
      ) : webhooks.length === 0 ? (
        <div className="text-xs text-[#848e9c] py-3 text-center">
          {t('profile.webhookEmpty')}
        </div>
      ) : (
        <div className="space-y-2.5">
          {webhooks.map((wh) => (
            <div
              key={wh.id}
              className="p-3 bg-[#1b2028] border border-[#282f3c] rounded-lg space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-[#eaecef] break-all font-medium">
                  {wh.url}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={wh.isActive ? 'green' : 'gray'} size="sm">
                    {wh.isActive ? t('profile.enabled') : t('profile.disabled')}
                  </Badge>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() =>
                      updateWebhook.mutate({
                        id: wh.id,
                        data: { isActive: !wh.isActive },
                      })
                    }
                  >
                    {wh.isActive ? t('profile.disableBtn') : t('profile.enableBtn')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    isLoading={testWebhook.isPending && testWebhook.variables === wh.id}
                    onClick={() => handleTestPing(wh.id)}
                  >
                    <Send className="w-3 h-3" />
                    Ping
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-[#f6465d] hover:bg-[#f6465d]/10"
                    onClick={() => deleteWebhook.mutate(wh.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="text-[#848e9c] font-mono">{wh.secretMasked}</span>
                <span className="text-[#5e6673]">•</span>
                {wh.events.map((ev) => (
                  <span
                    key={ev}
                    className="px-1.5 py-0.5 rounded bg-[#0e1116] text-[#b7bdc6] font-mono border border-[#232933]"
                  >
                    {ev}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

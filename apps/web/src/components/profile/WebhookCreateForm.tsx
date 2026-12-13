import type { FormEvent } from 'react';
import { WEBHOOK_EVENT_TYPES } from '@hau-cex/shared-types';
import { Button, Input } from '../ui';
import { useI18n } from '../../lib/i18nContext';
import type { WebhookEventType } from '../../types';

const ALL_EVENTS = WEBHOOK_EVENT_TYPES;

interface WebhookCreateFormProps {
  url: string;
  selectedEvents: WebhookEventType[];
  isSubmitting: boolean;
  onChangeUrl: (url: string) => void;
  onToggleEvent: (event: WebhookEventType) => void;
  onCancel: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function WebhookCreateForm({
  url,
  selectedEvents,
  isSubmitting,
  onChangeUrl,
  onToggleEvent,
  onCancel,
  onSubmit,
}: WebhookCreateFormProps) {
  const { t } = useI18n();

  return (
    <form
      onSubmit={onSubmit}
      className="p-4 bg-[#1b2028] border border-[#282f3c] rounded-lg space-y-3 text-xs"
    >
      <Input
        label={t('profile.webhookUrlLabel')}
        type="url"
        placeholder="https://example.com/webhooks/haucex"
        value={url}
        onChange={(e) => onChangeUrl(e.target.value)}
        required
      />
      <div>
        <div className="text-[#848e9c] mb-1.5 font-medium">{t('profile.webhookEventsLabel')}</div>
        <div className="flex flex-wrap gap-2">
          {ALL_EVENTS.map((ev) => {
            const active = selectedEvents.includes(ev);
            return (
              <button
                key={ev}
                type="button"
                onClick={() => onToggleEvent(ev)}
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
        <Button type="button" variant="outline" size="xs" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="xs"
          isLoading={isSubmitting}
          disabled={!url.trim() || selectedEvents.length === 0}
        >
          {t('profile.webhookSaveBtn')}
        </Button>
      </div>
    </form>
  );
}

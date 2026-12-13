import { useI18n } from '../../lib/i18nContext';
import type { OrderFormOrderType } from '../../lib/realtimeOrderHelpers';
import type { TimeInForce } from '../../types';

const ORDER_TYPES: OrderFormOrderType[] = ['LIMIT', 'MARKET', 'STOP_LIMIT', 'TRAILING_STOP', 'OCO'];
const TIF_OPTIONS: TimeInForce[] = ['GTC', 'IOC', 'FOK', 'POST_ONLY'];
const OCO_TIF_OPTIONS: TimeInForce[] = ['GTC', 'POST_ONLY'];

interface OrderTypeToolbarProps {
  orderType: OrderFormOrderType;
  timeInForce: TimeInForce;
  onSelectOrderType: (type: OrderFormOrderType) => void;
  onSelectTif: (tif: TimeInForce) => void;
}

export function OrderTypeToolbar({
  orderType,
  timeInForce,
  onSelectOrderType,
  onSelectTif,
}: OrderTypeToolbarProps) {
  const { t } = useI18n();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232933] pb-2.5">
      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
        {ORDER_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => onSelectOrderType(type)}
            className={`pb-1 transition-colors cursor-pointer ${
              orderType === type
                ? 'text-[#f5b642] border-b-2 border-[#f5b642]'
                : 'text-[#848e9c] hover:text-[#eaecef]'
            }`}
          >
            {type === 'STOP_LIMIT'
              ? 'STOP-LIMIT'
              : type === 'TRAILING_STOP'
                ? 'TRAILING'
                : type}
          </button>
        ))}
      </div>

      {orderType === 'LIMIT' || orderType === 'STOP_LIMIT' ? (
        <div className="flex items-center gap-1 text-[11px]">
          {TIF_OPTIONS.map((tif) => (
            <button
              key={tif}
              type="button"
              onClick={() => onSelectTif(tif)}
              className={`px-2 py-0.5 rounded border font-medium transition-colors cursor-pointer ${
                timeInForce === tif
                  ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                  : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
              }`}
            >
              {tif}
            </button>
          ))}
        </div>
      ) : orderType === 'OCO' ? (
        <div className="flex items-center gap-1 text-[11px]">
          {OCO_TIF_OPTIONS.map((tif) => (
            <button
              key={tif}
              type="button"
              onClick={() => onSelectTif(tif)}
              className={`px-2 py-0.5 rounded border font-medium transition-colors cursor-pointer ${
                timeInForce === tif
                  ? 'bg-[#f5b642]/15 border-[#f5b642] text-[#f5b642]'
                  : 'bg-[#0e1116] border-[#232933] text-[#848e9c] hover:text-white'
              }`}
            >
              {tif}
            </button>
          ))}
        </div>
      ) : orderType === 'TRAILING_STOP' ? (
        <span className="text-[11px] text-[#f5b642]">{t('order.trailingHint')}</span>
      ) : (
        <span className="text-[11px] text-[#0ecb81]">{t('order.immediateIoc')}</span>
      )}
    </div>
  );
}

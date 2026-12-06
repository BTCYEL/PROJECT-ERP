import React from 'react';
import { AlertTriangle, Package, X } from 'lucide-react';

export interface PosLowStockItem {
  productId: string;
  productName: string;
  sku: string;
  onHandServings: number;
  remainingStockQty: number;
  remainingStockUom: string;
  stockItemName: string;
}

interface Props {
  locationName: string;
  items: PosLowStockItem[];
  onDismiss: () => void;
  onOpenInventory?: () => void;
}

export function LowStockToastStack({
  locationName,
  items,
  onDismiss,
  onOpenInventory,
}: Props) {
  if (!items || items.length === 0) return null;

  const hasOut = items.some((i) => i.onHandServings <= 0);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm no-print"
    >
      <div
        className={`rounded-xl border shadow-2xl overflow-hidden bg-white dark:bg-slate-900 ${
          hasOut
            ? 'border-red-300 dark:border-red-700/80'
            : 'border-amber-300 dark:border-amber-700/80'
        }`}
      >
        <div
          className={`flex items-start justify-between gap-2.5 px-3.5 py-2.5 border-b ${
            hasOut
              ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80'
              : 'bg-amber-50 dark:bg-amber-950/55 border-amber-200 dark:border-amber-800/80'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 animate-heartbeat ${
                hasOut
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            />
            <div className="min-w-0">
              <p
                className={`text-xs font-bold leading-tight ${
                  hasOut
                    ? 'text-red-900 dark:text-red-100'
                    : 'text-amber-950 dark:text-amber-100'
                }`}
              >
                Low Stock Alert — {locationName || 'Selected Location'}
              </p>
              <p
                className={`text-[11px] mt-0.5 ${
                  hasOut
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                Finished Goods below 6-unit threshold
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss low stock alert"
            title="Dismiss alert"
            className="rounded-md p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {items.map((item) => {
            const isOut = item.onHandServings <= 0;
            const qtyDisplay =
              item.remainingStockUom
                ? `${item.remainingStockQty} ${item.remainingStockUom}`
                : `${item.onHandServings} left`;
            return (
              <div
                key={item.productId}
                className="flex items-center justify-between gap-2.5 px-3.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {item.productName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.stockItemName &&
                    item.stockItemName.toLowerCase() !== item.productName.toLowerCase()
                      ? `Stock: ${item.stockItemName}`
                      : `SKU: ${item.sku}`}
                  </p>
                </div>
                <span
                  className={`font-mono tabular-nums text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                    isOut
                      ? 'border-red-200 dark:border-red-800/80 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                      : 'border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {qtyDisplay} left
                </span>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {items.length} item{items.length === 1 ? '' : 's'} require attention
          </span>
          <div className="flex items-center gap-1.5">
            {onOpenInventory && (
              <button
                type="button"
                onClick={onOpenInventory}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Package className="w-3 h-3" />
                Inventory
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-md bg-slate-900 dark:bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

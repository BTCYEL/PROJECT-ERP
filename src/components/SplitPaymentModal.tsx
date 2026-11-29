import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Plus, Split, Trash2, Wallet, X, AlertCircle } from 'lucide-react';
import { formatPHP } from '../lib/api.ts';
import {
  buildEqualSplitAmounts,
  computeSplitPaymentSummary,
  formatSplitMethodName,
  PAYMENT_METHOD_OPTIONS,
  PaymentMethodCode,
  SplitPaymentDraftRow,
} from '../lib/splitPayment.ts';

interface SplitPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderTotal: number;
  initialRows: SplitPaymentDraftRow[];
  submitting?: boolean;
  onApply: (rows: SplitPaymentDraftRow[]) => void;
  onChargeNow: (rows: SplitPaymentDraftRow[]) => void;
}

const MAX_SPLIT_ROWS = 10;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function seedInitialSplitRows(initialRows: SplitPaymentDraftRow[], orderTotal: number): SplitPaymentDraftRow[] {
  const cleanTotal = round2(Math.max(0, Number(orderTotal) || 0));
  if (Array.isArray(initialRows) && initialRows.length > 1) {
    return initialRows.slice(0, MAX_SPLIT_ROWS).map((r) => ({
      method: r.method || 'CASH',
      amount: r.amount ?? '',
      referenceNo: r.referenceNo ?? '',
    }));
  }

  const first = initialRows?.[0];
  const firstMethod = (first?.method || 'CASH').toUpperCase();
  const firstAmt = round2(Number(first?.amount || 0));
  const secondMethod: PaymentMethodCode = firstMethod === 'CASH' ? 'CARD' : 'CASH';

  if (first && firstAmt > 0 && firstAmt < cleanTotal) {
    const rem = round2(cleanTotal - firstAmt);
    return [
      { method: firstMethod, amount: firstAmt.toFixed(2), referenceNo: first.referenceNo || '' },
      { method: secondMethod, amount: rem.toFixed(2), referenceNo: '' },
    ];
  }

  const [halfA, halfB] = buildEqualSplitAmounts(cleanTotal, 2);
  return [
    { method: firstMethod, amount: cleanTotal > 0 ? halfA.toFixed(2) : '', referenceNo: first?.referenceNo || '' },
    { method: secondMethod, amount: cleanTotal > 0 ? halfB.toFixed(2) : '', referenceNo: '' },
  ];
}

function MethodIcon({ method }: { method: string }) {
  switch (String(method || '').toUpperCase()) {
    case 'CASH':
      return <Banknote className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'E_WALLET':
      return <Wallet className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />;
    default:
      return <CreditCard className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />;
  }
}

export function SplitPaymentModal({
  isOpen,
  onClose,
  orderTotal,
  initialRows,
  submitting = false,
  onApply,
  onChargeNow,
}: SplitPaymentModalProps) {
  const [draftRows, setDraftRows] = useState<SplitPaymentDraftRow[]>(() =>
    seedInitialSplitRows(initialRows, orderTotal),
  );

  useEffect(() => {
    if (isOpen) {
      setDraftRows(seedInitialSplitRows(initialRows, orderTotal));
    }
  }, [isOpen, orderTotal, initialRows]);

  const summary = useMemo(
    () => computeSplitPaymentSummary(draftRows, orderTotal, false),
    [draftRows, orderTotal],
  );

  if (!isOpen) return null;

  const applyPresetMethods = (methods: PaymentMethodCode[]) => {
    const amounts = buildEqualSplitAmounts(orderTotal, methods.length);
    setDraftRows(
      methods.map((method, idx) => ({
        method,
        amount: orderTotal > 0 ? amounts[idx].toFixed(2) : '',
        referenceNo: '',
      })),
    );
  };

  const handleAddRow = () => {
    if (draftRows.length >= MAX_SPLIT_ROWS) return;
    const used = new Set(draftRows.map((r) => String(r.method || '').toUpperCase()));
    const nextOption =
      PAYMENT_METHOD_OPTIONS.find((opt) => !used.has(opt.code)) ||
      PAYMENT_METHOD_OPTIONS[draftRows.length % PAYMENT_METHOD_OPTIONS.length];
    const prefill = summary.remainingBalance > 0 ? summary.remainingBalance.toFixed(2) : '';
    setDraftRows((prev) => [
      ...prev,
      { method: nextOption.code, amount: prefill, referenceNo: '' },
    ]);
  };

  const handleFillRemaining = (idx: number) => {
    const currentAmt = Math.max(0, round2(Number(draftRows[idx]?.amount || 0)));
    const nextAmt = round2(currentAmt + summary.remainingBalance);
    setDraftRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, amount: nextAmt.toFixed(2) } : row)),
    );
  };

  const handleSinglePaymentReset = () => {
    const primaryMethod = draftRows[0]?.method || 'CASH';
    onApply([{ method: primaryMethod, amount: '', referenceNo: '' }]);
    onClose();
  };

  const handleSaveDraft = () => {
    onApply(draftRows);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/10 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
              <Split className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                Split Payment Checkout
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Divide this receipt across Cash, Card, E-Wallet, or Bank Transfer
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Live Balance Summary Cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Order Total</p>
              <p className="font-mono text-base font-bold text-slate-900 dark:text-slate-50 mt-0.5 tabular-nums">
                {formatPHP(orderTotal)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Tendered ({summary.activeRows.length})
              </p>
              <p className="font-mono text-base font-bold text-slate-900 dark:text-slate-50 mt-0.5 tabular-nums">
                {formatPHP(summary.totalTendered)}
              </p>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                summary.nonCashExceedsTotal
                  ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40'
                  : summary.remainingBalance > 0
                    ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35'
                    : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/35'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                {summary.changeDue > 0 ? 'Cash Change Due' : 'Remaining Balance'}
              </p>
              <p
                className={`font-mono text-base font-bold mt-0.5 tabular-nums ${
                  summary.nonCashExceedsTotal
                    ? 'text-red-700 dark:text-red-300'
                    : summary.remainingBalance > 0
                      ? 'text-amber-800 dark:text-amber-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {summary.changeDue > 0 ? formatPHP(summary.changeDue) : formatPHP(summary.remainingBalance)}
              </p>
            </div>
          </div>

          {/* Quick Split Presets */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Quick Split Presets
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => applyPresetMethods(['CASH', 'CARD'])}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
              >
                Cash + Card (50/50)
              </button>
              <button
                type="button"
                onClick={() => applyPresetMethods(['CASH', 'E_WALLET'])}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
              >
                Cash + E-Wallet (50/50)
              </button>
              <button
                type="button"
                onClick={() => applyPresetMethods(['CARD', 'E_WALLET'])}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
              >
                Card + E-Wallet (50/50)
              </button>
              <button
                type="button"
                onClick={() => applyPresetMethods(['CASH', 'CARD', 'E_WALLET'])}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
              >
                3-Way Equal Split
              </button>
            </div>
          </div>

          {/* Payment Split Rows */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Payment Allocations ({draftRows.length}/{MAX_SPLIT_ROWS})
              </p>
              {draftRows.length < MAX_SPLIT_ROWS && (
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Payment Method
                </button>
              )}
            </div>

            <div className="space-y-2">
              {draftRows.map((row, idx) => {
                const methodMeta = PAYMENT_METHOD_OPTIONS.find((m) => m.code === row.method) || PAYMENT_METHOD_OPTIONS[0];
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2"
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-12 sm:col-span-5 flex items-center gap-2">
                        <MethodIcon method={row.method} />
                        <select
                          aria-label={`Split Payment ${idx + 1} Method`}
                          value={row.method}
                          onChange={(e) =>
                            setDraftRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, method: e.target.value } : r)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
                        >
                          {PAYMENT_METHOD_OPTIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-span-7 sm:col-span-4 flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          aria-label={`Split Payment ${idx + 1} Amount`}
                          placeholder="0.00"
                          value={row.amount}
                          onChange={(e) =>
                            setDraftRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono text-right text-slate-900 dark:text-slate-100"
                        />
                        {summary.remainingBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => handleFillRemaining(idx)}
                            title={`Add remaining ${formatPHP(summary.remainingBalance)} to this method`}
                            className="shrink-0 rounded-lg border border-emerald-200 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap"
                          >
                            Fill
                          </button>
                        )}
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <input
                          type="text"
                          maxLength={60}
                          aria-label={`Split Payment ${idx + 1} Reference`}
                          placeholder={methodMeta.supportsRef ? 'Ref / Auth #' : 'Ref (Opt.)'}
                          value={row.referenceNo}
                          onChange={(e) =>
                            setDraftRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, referenceNo: e.target.value } : r)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div className="col-span-1 flex justify-end">
                        {draftRows.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove split row ${idx + 1}`}
                            onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Allocation Preview & Validation Banner */}
          {summary.nonCashExceedsTotal ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                Non-cash tenders ({formatPHP(summary.nonCashTendered)}) cannot exceed the order total ({formatPHP(orderTotal)}). Reduce Card/E-Wallet/Bank amounts or apply over-tender on Cash for change.
              </p>
            </div>
          ) : summary.remainingBalance > 0 ? (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                Allocate the remaining <span className="font-mono font-semibold">{formatPHP(summary.remainingBalance)}</span> across one of your payment methods before charging.
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/35 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {summary.activeRows.map((r) => `${formatSplitMethodName(r.method)} ${formatPHP(r.amount)}`).join(' + ')}
                </span>
              </div>
              {summary.changeDue > 0 && (
                <span className="font-mono font-bold shrink-0">Change: {formatPHP(summary.changeDue)}</span>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
          <button
            type="button"
            disabled={submitting}
            onClick={handleSinglePaymentReset}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Single Payment
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleSaveDraft}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Apply to Register
            </button>
            <button
              type="button"
              disabled={submitting || !summary.isSettled}
              onClick={() => onChargeNow(draftRows)}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {submitting
                ? 'Processing Sale...'
                : `Charge Split Sale · ${formatPHP(orderTotal)}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

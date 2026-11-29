export type PaymentMethodCode = 'CASH' | 'E_WALLET' | 'CARD' | 'BANK_TRANSFER';

export interface PaymentMethodOption {
  code: PaymentMethodCode;
  label: string;
  shortLabel: string;
  supportsRef: boolean;
}

export const PAYMENT_METHOD_OPTIONS: PaymentMethodOption[] = [
  { code: 'CASH', label: 'Cash', shortLabel: 'Cash', supportsRef: false },
  { code: 'CARD', label: 'Credit/Debit Card', shortLabel: 'Card', supportsRef: true },
  { code: 'E_WALLET', label: 'E-Wallet (GCash/Maya)', shortLabel: 'E-Wallet', supportsRef: true },
  { code: 'BANK_TRANSFER', label: 'Bank Transfer', shortLabel: 'Bank', supportsRef: true },
];

export interface SplitPaymentDraftRow {
  method: string;
  amount: string;
  referenceNo: string;
}

export interface NormalizedSplitPayment {
  method: string;
  amount: number;
  referenceNo?: string;
}

export interface SplitPaymentSummary {
  normalized: NormalizedSplitPayment[];
  activeRows: NormalizedSplitPayment[];
  totalTendered: number;
  cashTendered: number;
  nonCashTendered: number;
  remainingBalance: number;
  changeDue: number;
  nonCashExceedsTotal: boolean;
  isSettled: boolean;
  isSplit: boolean;
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function formatSplitMethodName(method: string): string {
  const found = PAYMENT_METHOD_OPTIONS.find((m) => m.code === String(method || '').toUpperCase());
  return found ? found.shortLabel : String(method || 'Cash');
}

export function resolveEffectivePaymentRows(
  rows: SplitPaymentDraftRow[],
  orderTotal: number,
): SplitPaymentDraftRow[] {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [{ method: 'CASH', amount: orderTotal > 0 ? orderTotal.toFixed(2) : '', referenceNo: '' }];
  }
  if (rows.length === 1 && !String(rows[0].amount || '').trim()) {
    return [{ ...rows[0], amount: orderTotal > 0 ? orderTotal.toFixed(2) : '0' }];
  }
  return rows;
}

export function computeSplitPaymentSummary(
  rows: Array<{ method: string; amount: number | string; referenceNo?: string }>,
  orderTotal: number,
  treatSingleBlankAsExact = false,
): SplitPaymentSummary {
  const cleanTotal = round2(Math.max(0, Number(orderTotal) || 0));
  const effectiveRows =
    treatSingleBlankAsExact && rows.length === 1 && !String(rows[0]?.amount ?? '').trim()
      ? [{ ...rows[0], amount: cleanTotal }]
      : rows;

  const normalized: NormalizedSplitPayment[] = (effectiveRows || []).map((r) => {
    const num = Number(r?.amount);
    const amt = Number.isFinite(num) && num > 0 ? round2(num) : 0;
    const ref = String(r?.referenceNo || '').trim();
    return {
      method: String(r?.method || 'CASH').trim().toUpperCase(),
      amount: amt,
      ...(ref ? { referenceNo: ref } : {}),
    };
  });

  const activeRows = normalized.filter((r) => r.amount > 0);
  const totalTendered = round2(activeRows.reduce((s, r) => s + r.amount, 0));
  const cashTendered = round2(activeRows.filter((r) => r.method === 'CASH').reduce((s, r) => s + r.amount, 0));
  const nonCashTendered = round2(activeRows.filter((r) => r.method !== 'CASH').reduce((s, r) => s + r.amount, 0));
  const remainingBalance = round2(Math.max(0, cleanTotal - totalTendered));
  const changeDue = round2(Math.max(0, totalTendered - cleanTotal));
  const nonCashExceedsTotal = nonCashTendered > round2(cleanTotal + 0.01);
  const isSettled =
    totalTendered + 0.01 >= cleanTotal &&
    !nonCashExceedsTotal &&
    (cleanTotal === 0 || activeRows.length > 0);

  return {
    normalized,
    activeRows,
    totalTendered,
    cashTendered,
    nonCashTendered,
    remainingBalance,
    changeDue,
    nonCashExceedsTotal,
    isSettled,
    isSplit: activeRows.length > 1,
  };
}

export function buildEqualSplitAmounts(orderTotal: number, parts: number): number[] {
  const cleanTotal = round2(Math.max(0, Number(orderTotal) || 0));
  const count = Math.max(1, Math.floor(parts));
  const totalCents = Math.round(cleanTotal * 100);
  const baseCents = Math.floor(totalCents / count);
  let remainderCents = totalCents - baseCents * count;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const extra = remainderCents > 0 ? 1 : 0;
    if (remainderCents > 0) remainderCents -= 1;
    out.push((baseCents + extra) / 100);
  }
  return out;
}

/**
 * Allocates payment tenders onto General Ledger asset accounts so non-cash tenders
 * (Card, E-Wallet, Bank Transfer) settle their full exact amounts first and any
 * cash change due is deducted from the Cash tender.
 */
export function allocatePaymentsForLedger<T extends { method: string; amount: number; referenceNo?: string | null }>(
  payments: T[],
  orderTotal: number,
): Array<T & { settledAmount: number }> {
  const nonCash = payments.filter((p) => String(p.method || '').toUpperCase() !== 'CASH' && Number(p.amount) > 0);
  const cash = payments.filter((p) => String(p.method || '').toUpperCase() === 'CASH' && Number(p.amount) > 0);
  const ordered = [...nonCash, ...cash];

  let rem = round2(Math.max(0, Number(orderTotal) || 0));
  const result: Array<T & { settledAmount: number }> = [];
  for (const p of ordered) {
    if (rem <= 0) break;
    const settle = round2(Math.min(Number(p.amount || 0), rem));
    if (settle > 0) {
      result.push({ ...p, settledAmount: settle });
      rem = round2(rem - settle);
    }
  }
  return result;
}

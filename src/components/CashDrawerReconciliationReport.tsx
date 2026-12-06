import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Calculator,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Download,
  Eye,
  Filter,
  Lock,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, downloadCsv, formatNum, formatPHP } from '../lib/api.ts';
import { AuthUser, LocationRow, PERMISSIONS } from '../types/erp.ts';

export interface CashDrawerRecord {
  id: string;
  locationId: string;
  locationName: string;
  businessDate: string;
  isClosed: boolean;
  openingFloat: number;
  totalSales: number;
  cashSales: number;
  nonCashSales: number;
  cashRefunds: number;
  pettyCashPaidOut: number;
  expectedCash: number;
  actualCash: number | null;
  variance: number | null;
  varianceStatus: 'BALANCED' | 'SHORTAGE' | 'OVERAGE' | 'OPEN';
  discrepancyPercent: number;
  salesCount: number;
  closedBy?: string | null;
  closedByName?: string | null;
  closedAt?: string | null;
  notes?: string | null;
  transactionsSummary?: Array<{ method: string; amount: number; count: number }>;
  transactionsDetail?: Array<{
    id: string;
    receiptNumber: string;
    soldAt: string;
    cashierName: string;
    totalAmount: number;
    payments?: Array<{ method: string; amount: number; referenceNo?: string | null }>;
    itemCount?: number;
  }>;
}

export interface CashDrawerKpis {
  totalSales: number;
  totalCashSales: number;
  totalNonCashSales: number;
  totalExpectedCash: number;
  totalActualCash: number;
  netVariance: number;
  totalShortage: number;
  totalOverage: number;
  shortageCount: number;
  overageCount: number;
  balancedCount: number;
  openCount: number;
  totalDays: number;
  closedDays: number;
  accuracyRate: number;
}

export interface DenominationItem {
  label: string;
  value: number;
  type: 'BILL' | 'COIN';
}

interface Props {
  locations: LocationRow[];
  activeLocationId?: string;
  currentUser?: AuthUser | null;
  onNavigateToClosing?: (locationId?: string, date?: string) => void;
}

const DEFAULT_DENOMINATIONS: DenominationItem[] = [
  { label: '₱1,000 Bill', value: 1000, type: 'BILL' },
  { label: '₱500 Bill', value: 500, type: 'BILL' },
  { label: '₱200 Bill', value: 200, type: 'BILL' },
  { label: '₱100 Bill', value: 100, type: 'BILL' },
  { label: '₱50 Bill', value: 50, type: 'BILL' },
  { label: '₱20 Bill', value: 20, type: 'BILL' },
  { label: '₱20 Coin', value: 20, type: 'COIN' },
  { label: '₱10 Coin', value: 10, type: 'COIN' },
  { label: '₱5 Coin', value: 5, type: 'COIN' },
  { label: '₱1 Coin', value: 1, type: 'COIN' },
  { label: '₱0.25 Coin', value: 0.25, type: 'COIN' },
];

export function CashDrawerReconciliationReport({
  locations,
  activeLocationId = 'ALL',
  currentUser,
  onNavigateToClosing,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [records, setRecords] = useState<CashDrawerRecord[]>([]);
  const [kpis, setKpis] = useState<CashDrawerKpis | null>(null);
  const [todayDrawer, setTodayDrawer] = useState<CashDrawerRecord | null>(null);
  const [denominations, setDenominations] = useState<DenominationItem[]>(DEFAULT_DENOMINATIONS);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Filters state
  const [selectedLocation, setSelectedLocation] = useState<string>(activeLocationId);
  const [datePreset, setDatePreset] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'CUSTOM'>('ALL');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DISCREPANCIES' | 'SHORTAGE' | 'OVERAGE' | 'BALANCED' | 'OPEN'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Interactive Denomination Counter state
  const [showCalculator, setShowCalculator] = useState(false);
  const [calculatorCounts, setCalculatorCounts] = useState<Record<number, number>>({});
  const [calcFloat, setCalcFloat] = useState<string>('3000');
  const [calcNotes, setCalcNotes] = useState('');
  const [calcLocationId, setCalcLocationId] = useState<string>(() => {
    const truck = locations.find((l) => l.type === 'FOOD_TRUCK' && l.is_active);
    return truck?.id || locations[0]?.id || 'loc_truck_1';
  });
  const [submittingClose, setSubmittingClose] = useState(false);

  // Modals state
  const [detailRecord, setDetailRecord] = useState<CashDrawerRecord | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [printRecord, setPrintRecord] = useState<CashDrawerRecord | null>(null);

  // Keep location selection synced with parent filter
  useEffect(() => {
    setSelectedLocation(activeLocationId);
  }, [activeLocationId]);

  const computeDateRange = useCallback(() => {
    const today = new Date();
    const toIsoDate = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (datePreset === 'TODAY') {
      const d = toIsoDate(today);
      return { from: d, to: d };
    }
    if (datePreset === 'YESTERDAY') {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      const d = toIsoDate(y);
      return { from: d, to: d };
    }
    if (datePreset === '7D') {
      const past = new Date(today);
      past.setDate(past.getDate() - 7);
      return { from: toIsoDate(past), to: toIsoDate(today) };
    }
    if (datePreset === '30D') {
      const past = new Date(today);
      past.setDate(past.getDate() - 30);
      return { from: toIsoDate(past), to: toIsoDate(today) };
    }
    if (datePreset === 'CUSTOM') {
      return { from: customFrom, to: customTo };
    }
    return { from: '', to: '' };
  }, [datePreset, customFrom, customTo]);

  const loadData = useCallback(async () => {
    try {
      setErr('');
      const { from, to } = computeDateRange();
      const params = new URLSearchParams();
      if (selectedLocation && selectedLocation !== 'ALL') {
        params.set('locationId', selectedLocation);
      }
      if (from) params.set('from', from);
      if (to) params.set('to', to);

      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<{
        records: CashDrawerRecord[];
        kpis: CashDrawerKpis;
        todayDrawer: CashDrawerRecord | null;
        denominations: DenominationItem[];
      }>(`/finance/cash-reconciliation${qs}`);

      setRecords(res.records || []);
      setKpis(res.kpis || null);
      setTodayDrawer(res.todayDrawer || null);
      if (res.denominations?.length) {
        setDenominations(res.denominations);
      }
    } catch (e: any) {
      setErr(e.message || 'Unable to load cash drawer reconciliation report');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedLocation, computeDateRange]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  // Denomination counter math
  const countedCashFromCalculator = useMemo(() => {
    let sum = 0;
    for (const d of denominations) {
      const qty = calculatorCounts[d.value] || 0;
      sum += qty * d.value;
    }
    return Math.round((sum + Number.EPSILON) * 100) / 100;
  }, [denominations, calculatorCounts]);

  const activeCalcDrawer = useMemo(() => {
    return records.find(
      (r) =>
        r.locationId === calcLocationId &&
        r.businessDate === new Date().toISOString().slice(0, 10),
    ) || todayDrawer;
  }, [records, calcLocationId, todayDrawer]);

  const liveExpectedCash = useMemo(() => {
    const floatNum = Number(calcFloat || 0);
    const cashIn = activeCalcDrawer?.cashSales || 0;
    const paidOut = activeCalcDrawer?.pettyCashPaidOut || 0;
    const refunds = activeCalcDrawer?.cashRefunds || 0;
    return Math.round((floatNum + cashIn - refunds - paidOut + Number.EPSILON) * 100) / 100;
  }, [calcFloat, activeCalcDrawer]);

  const liveVariance = useMemo(() => {
    return Math.round((countedCashFromCalculator - liveExpectedCash + Number.EPSILON) * 100) / 100;
  }, [countedCashFromCalculator, liveExpectedCash]);

  const handleDenomQtyChange = (val: number, delta: number) => {
    setCalculatorCounts((prev) => {
      const current = prev[val] || 0;
      const next = Math.max(0, current + delta);
      return { ...prev, [val]: next };
    });
  };

  const handleDenomQtyInput = (val: number, str: string) => {
    const parsed = Math.max(0, parseInt(str, 10) || 0);
    setCalculatorCounts((prev) => ({ ...prev, [val]: parsed }));
  };

  const handleClearCalculator = () => {
    setCalculatorCounts({});
    setCalcNotes('');
  };

  // Submit closing directly from denomination counter
  const handleSubmitClosingFromCalc = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setSubmittingClose(true);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      await apiFetch('/finance/daily-closing', {
        method: 'POST',
        body: JSON.stringify({
          locationId: calcLocationId,
          businessDate: dateStr,
          openingFloat: Number(calcFloat || 0),
          actualCash: countedCashFromCalculator,
          notes: calcNotes || `Reconciled via Cash Drawer Denomination Counter (Count: ${formatPHP(countedCashFromCalculator)})`,
        }),
      });

      setMsg(`Successfully closed cash drawer for ${dateStr} with actual count of ${formatPHP(countedCashFromCalculator)}.`);
      setShowCalculator(false);
      setCalculatorCounts({});
      setCalcNotes('');
      await loadData();
    } catch (e: any) {
      setErr(e.message || 'Unable to submit cash drawer closing');
    } finally {
      setSubmittingClose(false);
    }
  };

  // Load deep detail for a record
  const handleOpenDetailModal = async (record: CashDrawerRecord) => {
    setDetailRecord(record);
    setLoadingDetail(true);
    try {
      const res = await apiFetch<{ records: CashDrawerRecord[] }>(
        `/finance/cash-reconciliation?locationId=${encodeURIComponent(record.locationId)}&date=${encodeURIComponent(record.businessDate)}&detailLocationId=${encodeURIComponent(record.locationId)}`,
      );
      const matched = res.records?.find(
        (r) => r.locationId === record.locationId && r.businessDate === record.businessDate,
      );
      if (matched && matched.transactionsDetail) {
        setDetailRecord(matched);
      }
    } catch {
      // Keep existing record state if detailed query fails
    } finally {
      setLoadingDetail(false);
    }
  };

  // Filtered records
  const filteredRecords = useMemo(() => {
    const list = Array.isArray(records) ? records : [];
    return list.filter((r) => {
      if (selectedLocation !== 'ALL' && r.locationId !== selectedLocation) {
        return false;
      }
      if (statusFilter === 'DISCREPANCIES') {
        if (r.varianceStatus !== 'SHORTAGE' && r.varianceStatus !== 'OVERAGE') return false;
      } else if (statusFilter === 'SHORTAGE') {
        if (r.varianceStatus !== 'SHORTAGE') return false;
      } else if (statusFilter === 'OVERAGE') {
        if (r.varianceStatus !== 'OVERAGE') return false;
      } else if (statusFilter === 'BALANCED') {
        if (r.varianceStatus !== 'BALANCED') return false;
      } else if (statusFilter === 'OPEN') {
        if (r.varianceStatus !== 'OPEN') return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchLoc = r.locationName.toLowerCase().includes(q);
        const matchDate = r.businessDate.includes(q);
        const matchClosed = (r.closedByName || '').toLowerCase().includes(q);
        const matchNotes = (r.notes || '').toLowerCase().includes(q);
        if (!matchLoc && !matchDate && !matchClosed && !matchNotes) return false;
      }

      return true;
    });
  }, [records, selectedLocation, statusFilter, searchQuery]);

  // Export CSV
  const handleExportCsv = () => {
    if (!filteredRecords.length) return;

    const exportRows = filteredRecords.map((r) => ({
      'Business Date': r.businessDate,
      'Location': r.locationName,
      'Status': r.varianceStatus,
      'POS Total Sales (PHP)': r.totalSales.toFixed(2),
      'Cash Sales (PHP)': r.cashSales.toFixed(2),
      'Non-Cash Sales (PHP)': r.nonCashSales.toFixed(2),
      'Opening Float (PHP)': r.openingFloat.toFixed(2),
      'Cash Refunds (PHP)': r.cashRefunds.toFixed(2),
      'Petty Cash Paid Out (PHP)': r.pettyCashPaidOut.toFixed(2),
      'Expected Cash (PHP)': r.expectedCash.toFixed(2),
      'Actual Cash Counted (PHP)': r.actualCash !== null ? r.actualCash.toFixed(2) : 'N/A',
      'Discrepancy Variance (PHP)': r.variance !== null ? r.variance.toFixed(2) : 'N/A',
      'Discrepancy %': r.discrepancyPercent ? `${r.discrepancyPercent.toFixed(1)}%` : '0%',
      'Sales Orders Count': r.salesCount,
      'Closed By': r.closedByName || 'N/A',
      'Closed At': r.closedAt ? r.closedAt : 'N/A',
      'Manager Notes': r.notes || '',
    }));

    downloadCsv(`maximus_cash_drawer_reconciliation_${new Date().toISOString().slice(0, 10)}.csv`, exportRows);
  };

  const handlePrintSlip = (record: CashDrawerRecord) => {
    setPrintRecord(record);
  };

  const executeBrowserPrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Header & Main Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-slate-700 dark:text-slate-200" />
              Cash Drawer Reconciliation Report
            </h2>
            <span className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              Daily POS Sales vs Actual Count
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Compare daily POS sales totals against physical cash counted in register drawers, highlighting shortages and overages for manager audit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCalculator((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              showCalculator
                ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Calculator className="w-4 h-4" />
            {showCalculator ? 'Hide Cash Calculator' : 'Cash Denomination Counter'}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!filteredRecords.length}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>

          <button
            type="button"
            onClick={() => {
              setRefreshing(true);
              void loadData();
            }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200 dark:border-emerald-700/80 text-xs text-emerald-800 dark:text-emerald-300 font-medium flex items-center justify-between">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg('')} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {err && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/80 text-xs text-red-700 dark:text-red-300 font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{err}</span>
          </div>
          <button type="button" onClick={() => setErr('')} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Discrepancy Highlight Alert Banner for Managers */}
      {kpis && (kpis.shortageCount > 0 || kpis.overageCount > 0) && (
        <div className="rounded-xl border border-red-200 dark:border-red-800/80 bg-red-50/70 dark:bg-red-950/40 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-200 shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-xs text-red-900 dark:text-red-200 flex items-center gap-1.5">
                Cash Drawer Discrepancies Detected ({kpis.shortageCount + kpis.overageCount} Flagged Sessions)
              </h3>
              <p className="mt-0.5 text-xs text-red-700 dark:text-red-300">
                {kpis.shortageCount > 0 && (
                  <span className="font-semibold">
                    {kpis.shortageCount} Shortage{kpis.shortageCount === 1 ? '' : 's'} totaling{' '}
                    <span className="font-mono">{formatPHP(kpis.totalShortage)}</span>
                  </span>
                )}
                {kpis.shortageCount > 0 && kpis.overageCount > 0 && ' and '}
                {kpis.overageCount > 0 && (
                  <span className="font-semibold">
                    {kpis.overageCount} Overage{kpis.overageCount === 1 ? '' : 's'} totaling{' '}
                    <span className="font-mono">{formatPHP(kpis.totalOverage)}</span>
                  </span>
                )}
                . Net cash variance is{' '}
                <span className={`font-mono font-bold ${kpis.netVariance < 0 ? 'text-red-800 dark:text-red-100' : 'text-amber-800 dark:text-amber-100'}`}>
                  {formatPHP(kpis.netVariance)}
                </span>
                .
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {statusFilter !== 'DISCREPANCIES' && (
              <button
                type="button"
                onClick={() => setStatusFilter('DISCREPANCIES')}
                className="rounded-lg bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
              >
                Filter Discrepancies Only
              </button>
            )}
            {statusFilter === 'DISCREPANCIES' && (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-300"
              >
                Show All Sessions
              </button>
            )}
          </div>
        </div>
      )}

      {/* Manager Summary KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total POS Daily Sales</p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-50">
            {formatPHP(kpis?.totalSales || 0)}
          </p>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            <span>Cash: {formatPHP(kpis?.totalCashSales || 0)}</span>
            <span>Digital: {formatPHP(kpis?.totalNonCashSales || 0)}</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Expected Cash in Drawer</p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-50">
            {formatPHP(kpis?.totalExpectedCash || 0)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Float + Cash Sales - Paid Out
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Actual Cash Counted</p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-50">
            {formatPHP(kpis?.totalActualCash || 0)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Across {kpis?.closedDays || 0} reconciled days
          </p>
        </div>

        <div
          className={`rounded-xl border p-4 ${
            (kpis?.netVariance || 0) < 0
              ? 'border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/20'
              : (kpis?.netVariance || 0) > 0
                ? 'border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20'
                : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Net Cash Discrepancy</p>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                (kpis?.netVariance || 0) < 0
                  ? 'bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300'
                  : (kpis?.netVariance || 0) > 0
                    ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {(kpis?.netVariance || 0) < 0 ? 'SHORTAGE' : (kpis?.netVariance || 0) > 0 ? 'OVERAGE' : 'BALANCED'}
            </span>
          </div>
          <p
            className={`mt-1 font-mono tabular-nums text-xl font-bold ${
              (kpis?.netVariance || 0) < 0
                ? 'text-red-700 dark:text-red-300'
                : (kpis?.netVariance || 0) > 0
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {(kpis?.netVariance || 0) > 0 ? '+' : ''}
            {formatPHP(kpis?.netVariance || 0)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Actual count vs Expected total
          </p>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Reconciliation Rate</p>
          <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-50">
            {kpis?.accuracyRate || 100}%
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {kpis?.balancedCount || 0} of {kpis?.closedDays || 0} sessions balanced
          </p>
        </div>
      </div>

      {/* Interactive Cash Denomination Counter & Live Reconciliation Box */}
      {showCalculator && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Coins className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                Physical Cash Denomination Counter (PHP)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Count bills and coins physically in drawer to verify live cash against today&apos;s POS sales before closing.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearCalculator}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 underline self-start sm:self-auto"
            >
              Reset Counts
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Denomination Counter Inputs */}
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Food Truck Register
                  </label>
                  <select
                    value={calcLocationId}
                    onChange={(e) => setCalcLocationId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  >
                    {locations.filter((l) => l.type === 'FOOD_TRUCK').map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Opening Drawer Float (PHP)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={calcFloat}
                    onChange={(e) => setCalcFloat(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {/* Bills & Coins Grid */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3 space-y-2">
                <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Banknotes &amp; Coins Breakdown
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {denominations.map((d) => {
                    const count = calculatorCounts[d.value] || 0;
                    const subtotal = Math.round((count * d.value + Number.EPSILON) * 100) / 100;
                    return (
                      <div
                        key={d.value}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="min-w-[80px]">
                          <span className="font-semibold text-slate-900 dark:text-slate-50 font-mono">
                            {d.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDenomQtyChange(d.value, -1)}
                            className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-300"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={0}
                            value={count || ''}
                            placeholder="0"
                            onChange={(e) => handleDenomQtyInput(d.value, e.target.value)}
                            className="w-12 text-center rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 py-1 text-xs font-mono font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => handleDenomQtyChange(d.value, 1)}
                            className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-300"
                          >
                            +
                          </button>
                        </div>

                        <span className="w-20 text-right font-mono font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                          {formatPHP(subtotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Live Comparison Box & Closing Handshake */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-4">
              <div className="border-b border-slate-200 dark:border-slate-700 pb-3">
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                  Live Shift Reconciliation
                </span>
                <p className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                  {locations.find((l) => l.id === calcLocationId)?.name || 'Food Truck'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Business Date: {new Date().toISOString().slice(0, 10)}
                </p>
              </div>

              {/* Math Breakdown List */}
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
                  <span>Opening Float</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-50">
                    {formatPHP(Number(calcFloat || 0))}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-1">
                    (+) Daily Cash Sales ({activeCalcDrawer?.salesCount || 0} orders)
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                    +{formatPHP(activeCalcDrawer?.cashSales || 0)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
                  <span>(-) Petty Cash Paid Out</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                    -{formatPHP(activeCalcDrawer?.pettyCashPaidOut || 0)}
                  </span>
                </div>
                {Number(activeCalcDrawer?.cashRefunds || 0) > 0 && (
                  <div className="flex justify-between py-1 border-b border-slate-200/60 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
                    <span>(-) Cash Refunds</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                      -{formatPHP(activeCalcDrawer?.cashRefunds || 0)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between py-1.5 font-bold text-slate-900 dark:text-slate-50 border-b-2 border-slate-300 dark:border-slate-600">
                  <span>System Expected Drawer Cash</span>
                  <span className="font-mono tabular-nums">{formatPHP(liveExpectedCash)}</span>
                </div>
                <div className="flex justify-between py-1.5 font-bold text-slate-900 dark:text-slate-50">
                  <span>Physical Cash Counted</span>
                  <span className="font-mono tabular-nums text-base text-slate-900 dark:text-slate-50">
                    {formatPHP(countedCashFromCalculator)}
                  </span>
                </div>
              </div>

              {/* Live Discrepancy Highlight Badge */}
              <div
                className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 ${
                  liveVariance === 0
                    ? 'border-emerald-200 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-900 dark:text-emerald-200'
                    : liveVariance < 0
                      ? 'border-red-200 dark:border-red-700/80 bg-red-50 dark:bg-red-950/45 text-red-900 dark:text-red-200'
                      : 'border-amber-200 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/45 text-amber-900 dark:text-amber-200'
                }`}
              >
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider block">
                    {liveVariance === 0 ? 'Drawer Balanced' : liveVariance < 0 ? 'Cash Shortage' : 'Cash Overage'}
                  </span>
                  <p className="text-xs">
                    {liveVariance === 0
                      ? 'Count matches expected cash perfectly.'
                      : liveVariance < 0
                        ? `Drawer is short by ${formatPHP(Math.abs(liveVariance))}`
                        : `Drawer has excess ${formatPHP(liveVariance)}`}
                  </p>
                </div>
                <span className="font-mono text-base font-bold tabular-nums shrink-0">
                  {liveVariance > 0 ? '+' : ''}
                  {formatPHP(liveVariance)}
                </span>
              </div>

              {/* Notes & Quick Close Action */}
              <div className="space-y-3 pt-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Manager Reconciliation Remarks
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Verified by shift lead; exact change handed to safe"
                    value={calcNotes}
                    onChange={(e) => setCalcNotes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                </div>

                <button
                  type="button"
                  disabled={submittingClose || activeCalcDrawer?.isClosed}
                  onClick={handleSubmitClosingFromCalc}
                  className="w-full rounded-lg bg-slate-900 dark:bg-slate-100 py-2.5 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  {activeCalcDrawer?.isClosed
                    ? 'Day Already Closed for this Location'
                    : submittingClose
                      ? 'Closing & Reconciling Drawer...'
                      : `Apply Count & Close Cash Drawer (${formatPHP(countedCashFromCalculator)})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Filters & Search Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" /> Filter View:
            </span>

            {/* Quick Status Chips */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === 'ALL'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                All ({records.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('DISCREPANCIES')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === 'DISCREPANCIES'
                    ? 'bg-red-600 text-white font-semibold shadow-xs'
                    : 'text-red-700 dark:text-red-300'
                }`}
              >
                Discrepancies ({(kpis?.shortageCount || 0) + (kpis?.overageCount || 0)})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('SHORTAGE')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === 'SHORTAGE'
                    ? 'bg-white dark:bg-slate-900 text-red-700 dark:text-red-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Shortages ({kpis?.shortageCount || 0})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('OVERAGE')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === 'OVERAGE'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Overages ({kpis?.overageCount || 0})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('BALANCED')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === 'BALANCED'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Balanced ({kpis?.balancedCount || 0})
              </button>
            </div>
          </div>

          {/* Search Box */}
          <div className="relative min-w-[200px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search truck, cashier, notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Location & Date Range Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">Truck:</span>
            <select
              value={selectedLocation}
              onChange={(e) => setSelectedLocation(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-100"
            >
              <option value="ALL">All Food Trucks &amp; Sites</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>

            <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">Date:</span>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-800 text-xs">
              {(['ALL', 'TODAY', 'YESTERDAY', '7D', '30D', 'CUSTOM'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDatePreset(preset)}
                  className={`rounded px-2 py-0.5 text-xs ${
                    datePreset === preset
                      ? 'bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-50 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {preset === 'ALL'
                    ? 'All'
                    : preset === 'TODAY'
                      ? 'Today'
                      : preset === 'YESTERDAY'
                        ? 'Yesterday'
                        : preset === '7D'
                          ? 'Last 7d'
                          : preset === '30D'
                            ? 'Last 30d'
                            : 'Custom'}
                </button>
              ))}
            </div>
          </div>

          {datePreset === 'CUSTOM' && (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded border border-slate-200 dark:border-slate-800 px-2 py-1 text-xs font-mono"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded border border-slate-200 dark:border-slate-800 px-2 py-1 text-xs font-mono"
              />
            </div>
          )}
        </div>
      </div>

      {/* Main Reconciliation Comparison Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto shadow-xs">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">
              Cash Drawer Comparison Ledger
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {filteredRecords.length} reconciled drawer session{filteredRecords.length === 1 ? '' : 's'}
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Formula: Opening Float + Cash Sales - Cash Out = Expected Cash vs Counted
          </span>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 font-medium">
            <tr>
              <th className="p-3">Date &amp; Location</th>
              <th className="p-3 text-right">POS Total Sales</th>
              <th className="p-3 text-right">Cash / Digital Tenders</th>
              <th className="p-3 text-right">Opening Float</th>
              <th className="p-3 text-right">Expected Drawer Cash</th>
              <th className="p-3 text-right">Actual Counted Cash</th>
              <th className="p-3 text-right">Discrepancy (Variance)</th>
              <th className="p-3">Status</th>
              <th className="p-3">Closed By / Notes</th>
              <th className="p-3 text-right w-24">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500 dark:text-slate-400">
                  Loading cash drawer reconciliation records...
                </td>
              </tr>
            ) : filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500 dark:text-slate-400">
                  No cash drawer records found matching the active filters.
                </td>
              </tr>
            ) : (
              filteredRecords.map((r) => {
                const isShortage = r.varianceStatus === 'SHORTAGE';
                const isOverage = r.varianceStatus === 'OVERAGE';
                const isBalanced = r.varianceStatus === 'BALANCED';
                const isOpen = r.varianceStatus === 'OPEN';

                return (
                  <tr
                    key={r.id}
                    className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/70 transition-colors ${
                      isShortage
                        ? 'bg-red-50/20 dark:bg-red-950/10'
                        : isOverage
                          ? 'bg-amber-50/20 dark:bg-amber-950/10'
                          : ''
                    }`}
                  >
                    {/* Date & Location */}
                    <td className="p-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-slate-50 font-mono">
                        {r.businessDate}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                        {r.locationName}
                      </div>
                    </td>

                    {/* POS Total Sales */}
                    <td className="p-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-bold text-slate-900 dark:text-slate-50">
                        {formatPHP(r.totalSales)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {r.salesCount} sale{r.salesCount === 1 ? '' : 's'}
                      </div>
                    </td>

                    {/* Tender Breakdown */}
                    <td className="p-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Cash: {formatPHP(r.cashSales)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Digital: {formatPHP(r.nonCashSales)}
                      </div>
                    </td>

                    {/* Opening Float */}
                    <td className="p-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatPHP(r.openingFloat)}
                      {r.pettyCashPaidOut > 0 && (
                        <div className="text-[10px] text-slate-400">
                          Paid out: -{formatPHP(r.pettyCashPaidOut)}
                        </div>
                      )}
                    </td>

                    {/* Expected Cash */}
                    <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-50 whitespace-nowrap">
                      {formatPHP(r.expectedCash)}
                    </td>

                    {/* Actual Counted Cash */}
                    <td className="p-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.actualCash !== null ? (
                        <span className="font-bold text-slate-900 dark:text-slate-50">
                          {formatPHP(r.actualCash)}
                        </span>
                      ) : (
                        <span className="italic text-slate-400">Not counted</span>
                      )}
                    </td>

                    {/* Discrepancy (Variance) */}
                    <td className="p-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {isOpen ? (
                        <span className="text-slate-400 text-xs">Awaiting Count</span>
                      ) : (
                        <div>
                          <span
                            className={`font-bold text-sm ${
                              isShortage
                                ? 'text-red-600 dark:text-red-400'
                                : isOverage
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {(r.variance || 0) > 0 ? '+' : ''}
                            {formatPHP(r.variance || 0)}
                          </span>
                          {r.variance !== 0 && (
                            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              {r.discrepancyPercent > 0 ? '+' : ''}
                              {r.discrepancyPercent.toFixed(1)}%
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Status Badge */}
                    <td className="p-3 whitespace-nowrap">
                      {isBalanced && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200 dark:border-emerald-700/80 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Balanced
                        </span>
                      )}
                      {isShortage && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/80 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:text-red-300">
                          <AlertTriangle className="w-3 h-3" /> Shortage
                        </span>
                      )}
                      {isOverage && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/45 border border-amber-200 dark:border-amber-700/80 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                          <AlertCircle className="w-3 h-3" /> Overage
                        </span>
                      )}
                      {isOpen && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 dark:bg-sky-950/45 border border-sky-200 dark:border-sky-700/80 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                          Live Drawer
                        </span>
                      )}
                    </td>

                    {/* Closed By / Notes */}
                    <td className="p-3 max-w-[200px] truncate text-slate-600 dark:text-slate-300">
                      <div className="font-medium text-slate-900 dark:text-slate-50">
                        {r.closedByName || (isOpen ? 'In Progress' : 'Manager')}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {r.notes || 'No closing remarks'}
                      </div>
                    </td>

                    {/* Actions */}
                    <td className="p-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenDetailModal(r)}
                          title="View Shift Transactions Audit"
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handlePrintSlip(r)}
                          title="Print Cash Drawer Slip"
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Audit Detail Modal */}
      {detailRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 p-6 space-y-4 border border-slate-200 dark:border-slate-800 shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 uppercase">
                  Cash Drawer Audit Breakdown
                </span>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                  {detailRecord.locationName} · {detailRecord.businessDate}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Reconciliation Formula Breakdown Card */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-2">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-50">
                Drawer Reconciliation Formula:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block">Opening Float</span>
                  <span className="font-bold">{formatPHP(detailRecord.openingFloat)}</span>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block">(+) Cash Sales</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    +{formatPHP(detailRecord.cashSales)}
                  </span>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block">(-) Paid Out</span>
                  <span className="font-bold text-rose-600 dark:text-rose-400">
                    -{formatPHP(detailRecord.pettyCashPaidOut + detailRecord.cashRefunds)}
                  </span>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block">(=) Expected Cash</span>
                  <span className="font-bold">{formatPHP(detailRecord.expectedCash)}</span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between font-mono text-xs font-bold border-t border-slate-200 dark:border-slate-700">
                <span>Actual Counted: {detailRecord.actualCash !== null ? formatPHP(detailRecord.actualCash) : 'N/A'}</span>
                <span
                  className={`${
                    detailRecord.varianceStatus === 'SHORTAGE'
                      ? 'text-red-600 dark:text-red-400'
                      : detailRecord.varianceStatus === 'OVERAGE'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  Variance: {detailRecord.variance !== null ? `${(detailRecord.variance || 0) > 0 ? '+' : ''}${formatPHP(detailRecord.variance)}` : 'N/A'} ({detailRecord.varianceStatus})
                </span>
              </div>
            </div>

            {/* Payment Tenders Breakdown */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-50">
                Daily Sales by Payment Tender
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(detailRecord.transactionsSummary || [
                  { method: 'CASH', amount: detailRecord.cashSales, count: detailRecord.salesCount },
                  { method: 'DIGITAL/OTHER', amount: detailRecord.nonCashSales, count: 0 },
                ]).map((t) => (
                  <div
                    key={t.method}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
                  >
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 block font-bold">
                      {t.method}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-50">
                      {formatPHP(t.amount)}
                    </span>
                    <span className="text-[10px] text-slate-400 block">{t.count} transaction{t.count === 1 ? '' : 's'}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Sales Orders List */}
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-50">
                  POS Sales Receipts ({detailRecord.transactionsDetail?.length || detailRecord.salesCount})
                </h4>
                {loadingDetail && <span className="text-[11px] text-slate-400">Loading transactions...</span>}
              </div>

              <div className="max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="p-2">Receipt #</th>
                      <th className="p-2">Time</th>
                      <th className="p-2">Cashier</th>
                      <th className="p-2 text-right">Amount</th>
                      <th className="p-2">Tenders</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detailRecord.transactionsDetail?.length ? (
                      detailRecord.transactionsDetail.map((tx) => (
                        <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="p-2 font-mono font-semibold">{tx.receiptNumber}</td>
                          <td className="p-2 font-mono text-slate-500">
                            {new Date(tx.soldAt).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="p-2 text-slate-600 dark:text-slate-300">{tx.cashierName}</td>
                          <td className="p-2 text-right font-mono font-bold">{formatPHP(tx.totalAmount)}</td>
                          <td className="p-2 font-mono text-[10px] text-slate-500">
                            {(tx.payments || []).map((p) => `${p.method}: ${formatPHP(p.amount)}`).join(' | ')}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-slate-500">
                          {detailRecord.salesCount} sale receipts totaling {formatPHP(detailRecord.totalSales)}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Manager Sign-off Information */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Closed By:</span>
                <span className="font-semibold text-slate-900 dark:text-slate-50">
                  {detailRecord.closedByName || 'Manager'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Closed At:</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {detailRecord.closedAt ? new Date(detailRecord.closedAt).toLocaleString('en-PH') : 'Active'}
                </span>
              </div>
              {detailRecord.notes && (
                <div className="pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span className="text-slate-500 block mb-0.5">Manager Notes:</span>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{detailRecord.notes}</p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handlePrintSlip(detailRecord)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <Printer className="w-3.5 h-3.5" /> Print Reconciliation Slip
              </button>
              <button
                type="button"
                onClick={() => setDetailRecord(null)}
                className="rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 px-4 py-1.5 text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Cash Drawer Slip Modal */}
      {printRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-slate-900 shadow-2xl border border-slate-300">
            <div className="flex items-center justify-between border-b pb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Official Cash Drawer Slip
              </span>
              <button
                type="button"
                onClick={() => setPrintRecord(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Thermal Print Slip View */}
            <div id="cash-drawer-print-slip" className="p-4 border border-dashed border-slate-300 rounded font-mono text-xs space-y-3 bg-slate-50/50">
              <div className="text-center space-y-0.5">
                <p className="font-bold text-sm">MAXIMUS BARBECUE ERP</p>
                <p className="text-[11px] text-slate-600">CASH DRAWER RECONCILIATION SLIP</p>
                <p className="text-[11px] text-slate-500">Location: {printRecord.locationName}</p>
                <p className="text-[11px] text-slate-500">Business Date: {printRecord.businessDate}</p>
                <p className="text-[11px] text-slate-400">
                  Closed: {printRecord.closedAt ? new Date(printRecord.closedAt).toLocaleString('en-PH') : 'In Progress'}
                </p>
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1">
                <div className="flex justify-between">
                  <span>Gross Sales Total:</span>
                  <span className="font-bold">{formatPHP(printRecord.totalSales)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>- Cash Sales:</span>
                  <span>{formatPHP(printRecord.cashSales)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>- Digital/Card Sales:</span>
                  <span>{formatPHP(printRecord.nonCashSales)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Orders Processed:</span>
                  <span>{printRecord.salesCount}</span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2 space-y-1">
                <div className="flex justify-between">
                  <span>Opening Float:</span>
                  <span>{formatPHP(printRecord.openingFloat)}</span>
                </div>
                <div className="flex justify-between">
                  <span>(+) Cash Collected:</span>
                  <span>+{formatPHP(printRecord.cashSales)}</span>
                </div>
                <div className="flex justify-between">
                  <span>(-) Petty Cash Paid Out:</span>
                  <span>-{formatPHP(printRecord.pettyCashPaidOut + printRecord.cashRefunds)}</span>
                </div>
                <div className="flex justify-between font-bold pt-1 border-t border-slate-200">
                  <span>EXPECTED DRAWER CASH:</span>
                  <span>{formatPHP(printRecord.expectedCash)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>ACTUAL CASH COUNTED:</span>
                  <span>{printRecord.actualCash !== null ? formatPHP(printRecord.actualCash) : 'N/A'}</span>
                </div>
              </div>

              <div className="border-t-2 border-slate-900 pt-2 flex justify-between font-bold text-sm">
                <span>CASH DISCREPANCY:</span>
                <span className={printRecord.varianceStatus === 'SHORTAGE' ? 'text-red-600' : printRecord.varianceStatus === 'OVERAGE' ? 'text-amber-600' : 'text-emerald-700'}>
                  {(printRecord.variance || 0) > 0 ? '+' : ''}
                  {printRecord.variance !== null ? formatPHP(printRecord.variance) : 'N/A'} ({printRecord.varianceStatus})
                </span>
              </div>

              {printRecord.notes && (
                <div className="border-t border-dashed border-slate-300 pt-1 text-[11px]">
                  <span className="text-slate-500">Remarks: </span>
                  <span>{printRecord.notes}</span>
                </div>
              )}

              {/* Signature Handover Lines */}
              <div className="border-t border-dashed border-slate-300 pt-6 grid grid-cols-2 gap-4 text-center text-[10px]">
                <div>
                  <div className="border-b border-slate-400 pb-1 mb-1">
                    {printRecord.closedByName || 'Cashier / Crew'}
                  </div>
                  <span className="text-slate-500 uppercase">Cashier Signature</span>
                </div>
                <div>
                  <div className="border-b border-slate-400 pb-1 mb-1">
                    {currentUser?.fullName || 'Shift Manager'}
                  </div>
                  <span className="text-slate-500 uppercase">Manager Signature</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setPrintRecord(null)}
                className="px-3 py-1.5 rounded-lg border text-xs font-medium"
              >
                Close
              </button>
              <button
                type="button"
                onClick={executeBrowserPrint}
                className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Print Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

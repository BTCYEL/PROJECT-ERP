export type PosItemDiscountType = 'NONE' | 'SENIOR' | 'PWD' | 'STUDENT';

export interface PosDiscountPreset {
  id: Exclude<PosItemDiscountType, 'NONE'>;
  label: string;
  shortLabel: string;
  badgeLabel: string;
  rate: number;
  pct: number;
  pctText: string;
  idLabel: string;
  idPlaceholder: string;
}

export const POS_DISCOUNT_PRESETS: PosDiscountPreset[] = [
  {
    id: 'SENIOR',
    label: 'Senior Citizen (20%)',
    shortLabel: 'Senior Citizen',
    badgeLabel: 'SC 20%',
    rate: 0.2,
    pct: 20,
    pctText: '20%',
    idLabel: 'OSCA / Senior Citizen ID #',
    idPlaceholder: 'OSCA / Senior ID #',
  },
  {
    id: 'PWD',
    label: 'PWD (20%)',
    shortLabel: 'PWD',
    badgeLabel: 'PWD 20%',
    rate: 0.2,
    pct: 20,
    pctText: '20%',
    idLabel: 'PWD ID #',
    idPlaceholder: 'PWD ID #',
  },
  {
    id: 'STUDENT',
    label: 'Student (10%)',
    shortLabel: 'Student',
    badgeLabel: 'Student 10%',
    rate: 0.1,
    pct: 10,
    pctText: '10%',
    idLabel: 'Student ID #',
    idPlaceholder: 'Student ID #',
  },
];

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function getDiscountPresetMeta(discountType?: string | null): PosDiscountPreset | null {
  const norm = String(discountType || '').trim().toUpperCase();
  return POS_DISCOUNT_PRESETS.find((p) => p.id === norm) || null;
}

export function normalizeCategoryName(name?: string | null): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDiscountEligibleCategory(categoryName?: string | null): boolean {
  const norm = normalizeCategoryName(categoryName);
  return (
    norm === 'value meals' ||
    norm === 'value meal' ||
    norm === 'ala carte' ||
    norm === 'a la carte' ||
    norm === 'alacarte'
  );
}

export interface ReceiptDiscountBreakdown {
  discountType: string;
  discountLabel: string;
  discountPct: number;
  discountIdNumber: string;
  baseAmount: number;
  discountAmount: number;
  itemCount: number;
}

export interface ReceiptComputationSummary {
  grossSales: number;
  totalDiscount: number;
  netSales: number;
  vatableSales: number;
  vatAmount: number;
  totalDue: number;
  breakdowns: ReceiptDiscountBreakdown[];
  hasItemLevelDiscounts: boolean;
}

export function computeReceiptComputationSummary(saleData: any): ReceiptComputationSummary {
  const items = Array.isArray(saleData?.items) ? saleData.items : [];
  const breakdownMap = new Map<string, ReceiptDiscountBreakdown>();
  let hasItemLevelDiscounts = false;

  for (const it of items) {
    const qty = Math.max(1, Number(it?.quantity ?? it?.qty ?? 1));
    const lineGross = round2(Math.max(0, Number(it?.line_total ?? it?.lineTotal ?? 0)));
    const rawType = String(it?.discount_type ?? it?.discountType ?? '').trim().toUpperCase();
    const preset = getDiscountPresetMeta(rawType);
    const discPct = Number(it?.discount_pct ?? it?.discountPct ?? preset?.pct ?? 0);
    const discId = String(it?.discount_id_number ?? it?.discountIdNumber ?? '').trim();
    const discAmt = round2(
      Math.max(
        0,
        Number(
          it?.discount_amount ??
            it?.discountAmount ??
            (preset ? round2(lineGross * preset.rate) : 0),
        ),
      ),
    );

    if (discAmt > 0 || (preset && rawType !== 'NONE')) {
      hasItemLevelDiscounts = true;
      const discountLabel =
        String(it?.discount_label ?? it?.discountLabel ?? '').trim() ||
        preset?.label ||
        (discPct > 0 ? `${rawType || 'Discount'} (${discPct}%)` : rawType || 'Discount');
      const key = `${rawType || discountLabel}|${discPct}|${discId.toLowerCase()}`;
      const existing = breakdownMap.get(key);
      if (existing) {
        existing.baseAmount = round2(existing.baseAmount + lineGross);
        existing.discountAmount = round2(existing.discountAmount + discAmt);
        existing.itemCount += qty;
      } else {
        breakdownMap.set(key, {
          discountType: rawType || 'DISCOUNT',
          discountLabel,
          discountPct: discPct,
          discountIdNumber: discId,
          baseAmount: lineGross,
          discountAmount: discAmt,
          itemCount: qty,
        });
      }
    }
  }

  const breakdowns = Array.from(breakdownMap.values());
  const grossFromItems = round2(
    items.reduce((sum: number, it: any) => sum + Math.max(0, Number(it?.line_total ?? it?.lineTotal ?? 0)), 0),
  );
  const totalDue = round2(Math.max(0, Number(saleData?.total_amount ?? saleData?.totalAmount ?? 0)));
  const storedDiscount = round2(Math.max(0, Number(saleData?.discount_amount ?? saleData?.discountAmount ?? 0)));
  const sumItemDiscount = round2(breakdowns.reduce((sum, b) => sum + b.discountAmount, 0));
  const totalDiscount = storedDiscount > 0 ? storedDiscount : sumItemDiscount;
  const grossSales = grossFromItems > 0 ? grossFromItems : round2(totalDue + totalDiscount);

  if (!hasItemLevelDiscounts && totalDiscount > 0) {
    const rawNote = String(saleData?.notes || '');
    const match = rawNote.match(/\[DISCOUNT:\s*([^\]]+)\]/i);
    if (match && match[1]) {
      const segments = match[1].split(';').map((s) => s.trim()).filter(Boolean);
      if (segments.length === 1) {
        const seg = segments[0];
        const idMatch = seg.match(/ID:\s*([^|;\]]+)/i);
        const labelOnly = seg.replace(/·\s*ID:\s*[^|;\]]+/i, '').trim();
        breakdowns.push({
          discountType: 'ORDER',
          discountLabel: labelOnly || 'Discount',
          discountPct: 0,
          discountIdNumber: idMatch ? idMatch[1].trim() : '',
          baseAmount: grossSales,
          discountAmount: totalDiscount,
          itemCount: items.reduce((s: number, it: any) => s + Math.max(1, Number(it?.quantity ?? it?.qty ?? 1)), 0),
        });
      } else if (segments.length > 1) {
        segments.forEach((seg, idx) => {
          const idMatch = seg.match(/ID:\s*([^|;\]]+)/i);
          const labelOnly = seg.replace(/·\s*ID:\s*[^|;\]]+/i, '').trim();
          breakdowns.push({
            discountType: 'ORDER',
            discountLabel: labelOnly || 'Discount',
            discountPct: 0,
            discountIdNumber: idMatch ? idMatch[1].trim() : '',
            baseAmount: idx === 0 ? grossSales : 0,
            discountAmount: idx === 0 ? totalDiscount : 0,
            itemCount: 0,
          });
        });
      }
    } else if (Array.isArray(saleData?.discountBreakdowns) && saleData.discountBreakdowns.length > 0) {
      for (const b of saleData.discountBreakdowns) {
        breakdowns.push({
          discountType: String(b.discountType || 'DISCOUNT'),
          discountLabel: String(b.discountLabel || 'Discount'),
          discountPct: Number(b.discountPct || 0),
          discountIdNumber: String(b.discountIdNumber || ''),
          baseAmount: round2(Number(b.baseAmount || 0)),
          discountAmount: round2(Number(b.discountAmount || 0)),
          itemCount: Number(b.itemCount || 0),
        });
      }
    } else {
      breakdowns.push({
        discountType: 'ORDER',
        discountLabel: 'Order Discount',
        discountPct: 0,
        discountIdNumber: '',
        baseAmount: grossSales,
        discountAmount: totalDiscount,
        itemCount: items.reduce((s: number, it: any) => s + Math.max(1, Number(it?.quantity ?? it?.qty ?? 1)), 0),
      });
    }
  } else if (hasItemLevelDiscounts && totalDiscount > sumItemDiscount + 0.01) {
    breakdowns.push({
      discountType: 'CUSTOM',
      discountLabel: 'Additional Discount',
      discountPct: 0,
      discountIdNumber: '',
      baseAmount: grossSales,
      discountAmount: round2(totalDiscount - sumItemDiscount),
      itemCount: 0,
    });
  }

  const netSales = round2(Math.max(0, grossSales - totalDiscount));
  const rawSub = saleData?.subtotal;
  const rawTax = saleData?.tax_amount ?? saleData?.taxAmount;
  const subNum = Number(rawSub);
  const taxNum = Number(rawTax);

  let vatableSales = 0;
  let vatAmount = 0;
  if (
    rawSub !== undefined &&
    rawSub !== null &&
    rawTax !== undefined &&
    rawTax !== null &&
    Number.isFinite(subNum) &&
    Number.isFinite(taxNum) &&
    Math.abs(subNum + taxNum - totalDue) <= 0.05
  ) {
    vatableSales = round2(subNum);
    vatAmount = round2(taxNum);
  } else {
    vatableSales = round2(totalDue / 1.12);
    vatAmount = round2(totalDue - vatableSales);
  }

  return {
    grossSales,
    totalDiscount,
    netSales,
    vatableSales,
    vatAmount,
    totalDue,
    breakdowns,
    hasItemLevelDiscounts,
  };
}

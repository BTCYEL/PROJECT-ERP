import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Wifi,
  WifiOff,
  RefreshCw,
  Printer,
  Trash2,
  Plus,
  Minus,
  RotateCcw,
  ChefHat,
  Utensils,
  SlidersHorizontal,
  QrCode,
  Copy,
  Check,
  ExternalLink,
  Bluetooth,
  Download,
  Percent,
  Lock,
  ShieldAlert,
  Split,
  AlertTriangle,
} from 'lucide-react';
import QRCode from 'qrcode';
import { apiFetch, downloadCsv, formatPHP } from '../lib/api.ts';
import { DailyHuddleItem } from '../lib/dailyHuddle.ts';
import { buildDigitalReceiptUrl, DigitalReceiptData, extractDigitalReceiptFromSale } from '../lib/digitalReceipt.ts';
import {
  clearTerminalPrinterConfig,
  getSavedTerminalPrinterConfig,
  printerMappingFromDeviceRow,
  reconnectBluetoothPrinter,
  saveTerminalPrinterConfig,
  sendBluetoothReceiptPrint,
  sendThermalReceiptPrint,
  TerminalPrinterMapping,
  ThermalReceiptPayload,
} from '../lib/printerDiscovery.ts';
import { getOrCreateHardwareUuid } from '../lib/terminalAuth.ts';
import { AuthUser, LocationRow, PERMISSIONS } from '../types/erp.ts';
import { DailyHuddleBanner } from './DailyHuddleBanner.tsx';
import { PublicDigitalReceiptView } from './PublicDigitalReceiptView.tsx';
import {
  POS_DISCOUNT_PRESETS,
  PosItemDiscountType,
  computeReceiptComputationSummary,
  getDiscountPresetMeta,
  isDiscountEligibleCategory,
  round2,
} from '../lib/posDiscount.ts';
import {
  buildEqualSplitAmounts,
  computeSplitPaymentSummary,
  formatSplitMethodName,
  PAYMENT_METHOD_OPTIONS,
  SplitPaymentDraftRow,
} from '../lib/splitPayment.ts';
import { isRefundAuthorizerRole, requiresRefundSupervisorPin } from '../lib/refundAuth.ts';
import { isItemApplicableToLocation } from '../lib/locationApplicability.ts';
import { ReceiptPrintPreviewModal } from './ReceiptPrintPreviewModal.tsx';
import { SplitPaymentModal } from './SplitPaymentModal.tsx';
import { PosLowStockItem } from './LowStockToastStack.tsx';

interface Props {
  mode: 'pos' | 'kds';
  user: AuthUser;
  locations: LocationRow[];
  activeLocationId: string;
  onLocationChange?: (locationId: string) => void;
  onLocationsChanged?: () => Promise<void> | void;
  huddles?: DailyHuddleItem[];
  onAcknowledgeHuddle?: (huddleId: string) => Promise<void> | void;
  onLowStockDetected?: (locationId: string, locationName: string, items: PosLowStockItem[]) => void;
}

interface CartLine {
  key: string;
  productId: string;
  categoryId?: string;
  categoryName: string;
  name: string;
  variantId?: string;
  variantName: string;
  unitPrice: number;
  quantity: number;
  modifiers: Array<{ id: string; name: string; priceDelta: number }>;
  kitchenNotes: string;
  discountType: PosItemDiscountType;
  discountIdNumber: string;
}

const OFFLINE_QUEUE_KEY = 'maximus_bbq_offline_pos_queue';

type DiscountPresetId = 'NONE' | 'SENIOR' | 'PWD' | 'STUDENT' | 'CUSTOM';

const isLocationKdsEnabled = (loc?: LocationRow | null): boolean => {
  if (!loc) return true;
  return loc.kds_enabled === undefined ? loc.type === 'FOOD_TRUCK' : loc.kds_enabled === 1;
};

export function PosAndKdsModule({
  mode,
  user,
  locations,
  activeLocationId,
  onLocationChange,
  onLocationsChanged,
  huddles,
  onAcknowledgeHuddle,
  onLowStockDetected,
}: Props) {
  const [localHuddles, setLocalHuddles] = useState<DailyHuddleItem[]>([]);

  useEffect(() => {
    if (huddles !== undefined) return;
    let cancelled = false;
    apiFetch<DailyHuddleItem[]>('/huddles')
      .then((rows) => {
        if (!cancelled) setLocalHuddles(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [huddles]);

  const resolvedHuddles = huddles ?? localHuddles;

  const handleHuddleAcknowledge = async (huddleId: string) => {
    if (onAcknowledgeHuddle) {
      await onAcknowledgeHuddle(huddleId);
      return;
    }
    const updated = await apiFetch<DailyHuddleItem>(`/huddles/${huddleId}/acknowledge`, { method: 'POST' });
    setLocalHuddles((prev) => prev.map((h) => (h.id === huddleId ? updated : h)));
  };

  const posSelectableLocations = useMemo(
    () => locations.filter((l) => l.type === 'FOOD_TRUCK' || isLocationKdsEnabled(l)),
    [locations],
  );
  const kdsSelectableLocations = useMemo(
    () => locations.filter((l) => isLocationKdsEnabled(l)),
    [locations],
  );
  const selectableLocations = mode === 'kds' ? kdsSelectableLocations : posSelectableLocations;

  const [posLocationId, setPosLocationId] = useState<string>(
    activeLocationId !== 'ALL' && locations.some((t) => t.id === activeLocationId)
      ? activeLocationId
      : mode === 'kds'
        ? ''
        : posSelectableLocations[0]?.id || '',
  );

  useEffect(() => {
    if (activeLocationId !== 'ALL' && locations.some((t) => t.id === activeLocationId)) {
      if (mode === 'kds' || posSelectableLocations.some((t) => t.id === activeLocationId)) {
        setPosLocationId(activeLocationId);
      } else {
        setPosLocationId((prev) => (posSelectableLocations.some((t) => t.id === prev) ? prev : posSelectableLocations[0]?.id || ''));
      }
    } else if (activeLocationId === 'ALL') {
      if (mode === 'kds') {
        setPosLocationId('');
      } else {
        setPosLocationId((prev) => (posSelectableLocations.some((t) => t.id === prev) ? prev : posSelectableLocations[0]?.id || ''));
      }
    }
  }, [activeLocationId, mode, locations, posSelectableLocations]);

  // Catalog & POS state
  const [categories, setCategories] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loadedCatalogLocId, setLoadedCatalogLocId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [activeCat, setActiveCat] = useState('ALL');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [channel, setChannel] = useState('WALK_IN');
  const [discountPreset, setDiscountPreset] = useState<DiscountPresetId>('NONE');
  const [customDiscountAmount, setCustomDiscountAmount] = useState(0);
  const [discountIdRef, setDiscountIdRef] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  // Split payment lines
  const [paymentRows, setPaymentRows] = useState<SplitPaymentDraftRow[]>([
    { method: 'CASH', amount: '', referenceNo: '' },
  ]);
  const [showSplitModal, setShowSplitModal] = useState(false);

  // Customize product modal
  const [customizingProduct, setCustomizingProduct] = useState<any>(null);
  const [selVariantId, setSelVariantId] = useState<string>('');
  const [selModIds, setSelModIds] = useState<string[]>([]);
  const [itemKitchenNote, setItemKitchenNote] = useState('');

  // Offline Queue & Sales History / Refunds
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<any[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [receiptModal, setReceiptModal] = useState<any>(null);
  const [receiptQrDataUrl, setReceiptQrDataUrl] = useState('');
  const [receiptShareUrl, setReceiptShareUrl] = useState('');
  const [copiedQrLink, setCopiedQrLink] = useState(false);
  const [previewDigitalReceipt, setPreviewDigitalReceipt] = useState<DigitalReceiptData | null>(null);
  const [salesHistory, setSalesHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [refundTarget, setRefundTarget] = useState<any>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundPin, setRefundPin] = useState('');
  const [refundAuthorizerId, setRefundAuthorizerId] = useState('');
  const [refundAuthorizers, setRefundAuthorizers] = useState<
    Array<{ id: string; full_name: string; role_code: string; role_name: string; has_pin: boolean; is_locked: boolean }>
  >([]);
  const [loadingAuthorizers, setLoadingAuthorizers] = useState(false);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState('');
  const [showKdsHistory, setShowKdsHistory] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [mappedPrinter, setMappedPrinter] = useState<TerminalPrinterMapping | null>(() => getSavedTerminalPrinterConfig());
  const [thermalPrintState, setThermalPrintState] = useState<{ busy: boolean; msg?: string; err?: string } | null>(null);

  // Void Reason state & handlers
  const [voidModal, setVoidModal] = useState<{
    isOpen: boolean;
    type: 'item' | 'order';
    targetItem?: CartLine | null;
    quantityToVoid?: number;
  } | null>(null);
  const [selectedVoidReason, setSelectedVoidReason] = useState('Customer mistake');
  const [customVoidReason, setCustomVoidReason] = useState('');
  const [voidHistory, setVoidHistory] = useState<Array<{ timestamp: string; type: 'item' | 'order'; itemName?: string; quantity?: number; reason: string; cashierName: string }>>([]);

  const openVoidModal = (type: 'item' | 'order', targetItem?: CartLine | null, quantityToVoid?: number) => {
    setVoidModal({
      isOpen: true,
      type,
      targetItem: targetItem || null,
      quantityToVoid: quantityToVoid ?? targetItem?.quantity ?? 1,
    });
    setSelectedVoidReason('Customer mistake');
    setCustomVoidReason('');
  };

  const handleConfirmVoid = () => {
    if (!voidModal) return;
    const reason = selectedVoidReason === 'Other' ? (customVoidReason.trim() || 'Other reason') : selectedVoidReason;
    const newVoidEntry = {
      timestamp: new Date().toISOString(),
      type: voidModal.type,
      itemName: voidModal.targetItem?.name,
      quantity: voidModal.quantityToVoid,
      reason,
      cashierName: user.fullName,
    };

    setVoidHistory((prev) => [...prev, newVoidEntry]);

    if (voidModal.type === 'item' && voidModal.targetItem) {
      const target = voidModal.targetItem;
      const qtyToVoid = voidModal.quantityToVoid || 1;
      setCart((prev) =>
        prev
          .map((x) => {
            if (x.key === target.key) {
              const nextQty = x.quantity - qtyToVoid;
              return nextQty > 0 ? { ...x, quantity: nextQty } : null;
            }
            return x;
          })
          .filter(Boolean) as CartLine[],
      );
    } else if (voidModal.type === 'order') {
      setCart([]);
      setDiscountPreset('NONE');
      setCustomDiscountAmount(0);
      setDiscountIdRef('');
      setOrderNotes('');
    }

    setVoidModal(null);
    setFeedback({ type: 'ok', msg: `Void logged successfully (${reason}). Saved in transaction audit trail.` });
  };

  // KDS state
  const [kdsOrders, setKdsOrders] = useState<any[]>([]);
  const [showKdsSettings, setShowKdsSettings] = useState(false);
  const [togglingKdsLocId, setTogglingKdsLocId] = useState<string | null>(null);

  const needsSupervisorPin = requiresRefundSupervisorPin(user);
  const canInitiateRefund =
    user.roleCode === 'SUPER_ADMIN' ||
    user.roleCode === 'BUSINESS_OWNER' ||
    user.permissions.includes(PERMISSIONS.POS_REFUND) ||
    user.permissions.includes(PERMISSIONS.POS_SELL) ||
    user.permissions.includes(PERMISSIONS.KDS_MANAGE);
  const canManageFleet = user.roleCode === 'SUPER_ADMIN' || user.roleCode === 'BUSINESS_OWNER' || user.permissions.includes(PERMISSIONS.FLEET_MANAGE);
  const selectedLocationObj = useMemo(() => locations.find((l) => l.id === posLocationId) || null, [locations, posLocationId]);
  const selectedLocKdsEnabled = selectedLocationObj ? isLocationKdsEnabled(selectedLocationObj) : kdsSelectableLocations.length > 0;

  useEffect(() => {
    if (mode !== 'pos') return;
    let cancelled = false;
    const hwUuid = getOrCreateHardwareUuid();
    apiFetch<{ device: any | null }>(`/settings/devices/current?hardwareUuid=${encodeURIComponent(hwUuid)}`)
      .then((res) => {
        if (cancelled) return;
        const dev = res?.device;
        const synced = printerMappingFromDeviceRow(dev, hwUuid);
        if (synced) {
          saveTerminalPrinterConfig(synced);
          setMappedPrinter(synced);
        } else if (dev && (dev.status === 'REVOKED' || (!dev.printer_ip && !dev.printer_bt_device_id))) {
          clearTerminalPrinterConfig();
          setMappedPrinter(null);
        } else {
          setMappedPrinter(getSavedTerminalPrinterConfig());
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMappedPrinter(getSavedTerminalPrinterConfig());
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const loadPosData = async () => {
    const targetLocId = posLocationId;
    try {
      const [catRes, histRes] = await Promise.all([
        apiFetch(`/pos/catalog${targetLocId ? `?locationId=${encodeURIComponent(targetLocId)}` : ''}`),
        apiFetch(`/pos/sales${targetLocId ? `?locationId=${encodeURIComponent(targetLocId)}` : ''}`),
      ]);
      setCategories(catRes.categories || []);
      setProducts(catRes.products || []);
      setCustomers(catRes.customers || []);
      setSalesHistory(histRes || []);
      setLoadedCatalogLocId(targetLocId || 'ALL');
    } catch (e: any) {
      setFeedback({ type: 'err', msg: e.message });
    }
  };

  const loadKdsOrders = async () => {
    try {
      const [ordersData, histData] = await Promise.all([
        apiFetch(`/kds/orders${posLocationId ? `?locationId=${posLocationId}` : ''}`),
        apiFetch(`/pos/sales${posLocationId ? `?locationId=${posLocationId}` : ''}`).catch(() => []),
      ]);
      setKdsOrders(ordersData || []);
      if (Array.isArray(histData)) setSalesHistory(histData);
    } catch {
      // ignore if user lacks kds permission
    }
  };

  useEffect(() => {
    if (mode === 'pos') loadPosData();
    else loadKdsOrders();
  }, [mode, posLocationId]);

  useEffect(() => {
    if (mode !== 'pos' || !onLowStockDetected) return;
    const expectedLocKey = posLocationId || 'ALL';
    if (loadedCatalogLocId !== expectedLocKey) return;
    const lowStockItems: PosLowStockItem[] = products
      .filter((p) => typeof p.on_hand_servings === 'number' && p.on_hand_servings < 6)
      .map((p) => ({
        productId: p.id,
        productName: p.name,
        sku: p.sku,
        onHandServings: p.on_hand_servings,
        remainingStockQty: typeof p.finished_good_qty === 'number' ? p.finished_good_qty : p.on_hand_servings,
        remainingStockUom: p.finished_good_uom || '',
        stockItemName: p.finished_good_name || p.name,
      }));
    const locName = selectedLocationObj?.name || (posLocationId ? 'Selected Location' : 'All Locations');
    onLowStockDetected(expectedLocKey, locName, lowStockItems);
  }, [mode, posLocationId, loadedCatalogLocId, products, selectedLocationObj?.name, onLowStockDetected]);

  useEffect(() => {
    if (mode !== 'kds') return;
    const t = setInterval(loadKdsOrders, 8000);
    return () => clearInterval(t);
  }, [mode, posLocationId]);

  const activeDigitalReceipt = useMemo<DigitalReceiptData | null>(() => {
    if (!receiptModal) return null;
    const receiptLoc = locations.find((l) => l.id === (receiptModal.location_id || posLocationId));
    return extractDigitalReceiptFromSale(receiptModal, receiptLoc);
  }, [receiptModal, locations, posLocationId]);

  useEffect(() => {
    if (!activeDigitalReceipt) {
      setReceiptQrDataUrl('');
      setReceiptShareUrl('');
      setCopiedQrLink(false);
      return;
    }
    let cancelled = false;
    const url = buildDigitalReceiptUrl(activeDigitalReceipt);
    setReceiptShareUrl(url);
    QRCode.toDataURL(url, {
      width: 200,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setReceiptQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setReceiptQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeDigitalReceipt]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const locOk = !posLocationId || isItemApplicableToLocation(p, posLocationId);
      const catOk = activeCat === 'ALL' || p.category_id === activeCat;
      const qOk = p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase());
      return locOk && catOk && qOk;
    });
  }, [products, activeCat, search, posLocationId]);

  const openProductCustomizer = (product: any) => {
    if (!product.variants?.length && !product.modifiers?.length) {
      addLineToCart(product, undefined, [], '');
      return;
    }
    setCustomizingProduct(product);
    setSelVariantId(product.variants?.[0]?.id || '');
    setSelModIds([]);
    setItemKitchenNote('');
  };

  const addLineToCart = (
    product: any,
    variant: any,
    mods: Array<{ id: string; name: string; price_delta: number }>,
    kitchenNotes: string,
  ) => {
    const baseKey = `${product.id}:${variant?.id || 'base'}:${mods.map((m) => m.id).sort().join(',')}:${kitchenNotes}`;
    const unitPrice =
      Number(product.base_price) +
      (variant ? Number(variant.price_delta) : 0) +
      mods.reduce((s, m) => s + Number(m.price_delta), 0);
    const catName = product.category_name || categories.find((c) => c.id === product.category_id)?.name || '';
    const eligible = isDiscountEligibleCategory(catName);

    setCart((prev) => {
      const activeNonNoneTypes = new Set(
        prev.filter((l) => l.discountType !== 'NONE').map((l) => l.discountType),
      );
      const isSingleBulkPreset =
        eligible &&
        (discountPreset === 'SENIOR' || discountPreset === 'PWD' || discountPreset === 'STUDENT') &&
        (activeNonNoneTypes.size === 0 || (activeNonNoneTypes.size === 1 && activeNonNoneTypes.has(discountPreset)));
      const defaultDiscType: PosItemDiscountType = isSingleBulkPreset ? discountPreset : 'NONE';
      const defaultIdRef = isSingleBulkPreset ? discountIdRef.trim() : '';

      const existing = prev.find(
        (i) =>
          (i.key === baseKey || i.key.startsWith(`${baseKey}::`)) &&
          i.discountType === defaultDiscType &&
          i.discountIdNumber.trim() === defaultIdRef,
      );
      if (existing) {
        return prev.map((i) => (i.key === existing.key ? { ...i, quantity: i.quantity + 1 } : i));
      }
      const uniqueKey = prev.some((i) => i.key === baseKey)
        ? `${baseKey}::${crypto.randomUUID().slice(0, 6)}`
        : baseKey;
      return [
        ...prev,
        {
          key: uniqueKey,
          productId: product.id,
          categoryId: product.category_id,
          categoryName: catName,
          name: product.name,
          variantId: variant?.id,
          variantName: variant?.name || 'Standard',
          unitPrice,
          quantity: 1,
          modifiers: mods.map((m) => ({ id: m.id, name: m.name, priceDelta: Number(m.price_delta) })),
          kitchenNotes,
          discountType: defaultDiscType,
          discountIdNumber: defaultIdRef,
        },
      ];
    });
  };

  const getCartLineCategoryName = (line: CartLine): string =>
    line.categoryName ||
    products.find((p) => p.id === line.productId)?.category_name ||
    categories.find((c) => c.id === line.categoryId)?.name ||
    '';

  const splitCartLineUnit = (lineKey: string) => {
    setCart((prev) => {
      const target = prev.find((l) => l.key === lineKey);
      if (!target || target.quantity <= 1) return prev;
      const baseKey = target.key.split('::')[0];
      const result: CartLine[] = [];
      for (const l of prev) {
        if (l.key === lineKey) {
          result.push({ ...l, quantity: l.quantity - 1 });
          result.push({
            ...l,
            key: `${baseKey}::${crypto.randomUUID().slice(0, 6)}`,
            quantity: 1,
            discountType: 'NONE',
            discountIdNumber: '',
          });
        } else {
          result.push(l);
        }
      }
      return result;
    });
  };

  const updateCartLineDiscount = (lineKey: string, discountType: PosItemDiscountType) => {
    setCart((prev) =>
      prev.map((l) => {
        if (l.key !== lineKey) return l;
        const existingSameType = prev.find(
          (other) => other.key !== lineKey && other.discountType === discountType && other.discountIdNumber.trim(),
        );
        const nextId =
          discountType === 'NONE'
            ? ''
            : l.discountType === discountType
              ? l.discountIdNumber
              : (discountPreset === discountType && discountIdRef.trim())
                ? discountIdRef.trim()
                : existingSameType?.discountIdNumber || '';
        return { ...l, discountType, discountIdNumber: nextId };
      }),
    );
    if (discountType !== 'NONE' && discountPreset === 'CUSTOM') {
      setDiscountPreset('NONE');
      setCustomDiscountAmount(0);
    }
  };

  const updateCartLineIdNumber = (lineKey: string, discountIdNumber: string) => {
    setCart((prev) => prev.map((l) => (l.key === lineKey ? { ...l, discountIdNumber } : l)));
  };

  const applyBulkDiscountPreset = (presetId: DiscountPresetId) => {
    if (presetId === 'NONE') {
      setDiscountPreset('NONE');
      setCustomDiscountAmount(0);
      setDiscountIdRef('');
      setCart((prev) => prev.map((l) => ({ ...l, discountType: 'NONE', discountIdNumber: '' })));
      return;
    }
    if (presetId === 'CUSTOM') {
      setDiscountPreset((prev) => (prev === 'CUSTOM' ? 'NONE' : 'CUSTOM'));
      setDiscountIdRef('');
      setCart((prev) => prev.map((l) => ({ ...l, discountType: 'NONE', discountIdNumber: '' })));
      return;
    }
    const nextPreset = discountPreset === presetId ? 'NONE' : presetId;
    if (nextPreset === 'NONE') {
      setDiscountPreset('NONE');
      setDiscountIdRef('');
      setCart((prev) => prev.map((l) => ({ ...l, discountType: 'NONE', discountIdNumber: '' })));
      return;
    }
    setDiscountPreset(nextPreset);
    setCustomDiscountAmount(0);
    const idToUse = discountPreset === nextPreset ? discountIdRef : '';
    if (discountPreset !== nextPreset) setDiscountIdRef('');
    setCart((prev) =>
      prev.map((l) => {
        const eligible = isDiscountEligibleCategory(getCartLineCategoryName(l));
        if (!eligible) return { ...l, discountType: 'NONE', discountIdNumber: '' };
        return { ...l, discountType: nextPreset, discountIdNumber: idToUse };
      }),
    );
  };

  const cartGross = useMemo(() => round2(cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0)), [cart]);
  const eligibleCartGross = useMemo(
    () =>
      round2(
        cart.reduce((s, item) => {
          const catName = getCartLineCategoryName(item);
          return isDiscountEligibleCategory(catName) ? s + item.unitPrice * item.quantity : s;
        }, 0),
      ),
    [cart, products, categories],
  );
  const activeDiscountPreset = useMemo(
    () => POS_DISCOUNT_PRESETS.find((d) => d.id === discountPreset) || null,
    [discountPreset],
  );

  const cartComputation = useMemo(() => {
    const breakdownMap = new Map<
      string,
      {
        discountType: string;
        discountLabel: string;
        discountPct: number;
        discountIdNumber: string;
        baseAmount: number;
        discountAmount: number;
        itemCount: number;
      }
    >();
    let itemDiscountTotal = 0;

    const lineDetails = cart.map((item) => {
      const catName = getCartLineCategoryName(item);
      const eligible = isDiscountEligibleCategory(catName);
      const lineGross = round2(item.unitPrice * item.quantity);
      const preset = eligible ? getDiscountPresetMeta(item.discountType) : null;
      const itemDisc = preset ? round2(lineGross * preset.rate) : 0;
      const netLine = round2(Math.max(0, lineGross - itemDisc));
      if (preset && itemDisc > 0) {
        itemDiscountTotal = round2(itemDiscountTotal + itemDisc);
        const trimmedId = item.discountIdNumber.trim();
        const key = `${preset.id}|${trimmedId.toLowerCase()}`;
        const existing = breakdownMap.get(key);
        if (existing) {
          existing.baseAmount = round2(existing.baseAmount + lineGross);
          existing.discountAmount = round2(existing.discountAmount + itemDisc);
          existing.itemCount += item.quantity;
        } else {
          breakdownMap.set(key, {
            discountType: preset.id,
            discountLabel: preset.label,
            discountPct: preset.pct,
            discountIdNumber: trimmedId,
            baseAmount: lineGross,
            discountAmount: itemDisc,
            itemCount: item.quantity,
          });
        }
      }
      return { item, catName, eligible, lineGross, preset, itemDisc, netLine };
    });

    const hasItemDiscounts = breakdownMap.size > 0;
    const customDisc =
      !hasItemDiscounts && discountPreset === 'CUSTOM' && eligibleCartGross > 0
        ? Math.min(eligibleCartGross, Math.max(0, round2(customDiscountAmount)))
        : 0;
    const totalDiscount = hasItemDiscounts ? itemDiscountTotal : customDisc;

    // Distribute custom discount if active for accurate VAT calculation
    const netLinesForTax = lineDetails.map((d) => d.netLine);
    if (!hasItemDiscounts && customDisc > 0 && cartGross > 0) {
      let rem = customDisc;
      lineDetails.forEach((d, idx) => {
        const share = idx === lineDetails.length - 1 ? rem : round2((d.lineGross / cartGross) * customDisc);
        rem = round2(rem - share);
        netLinesForTax[idx] = round2(Math.max(0, d.lineGross - share));
      });
    }

    let vatableSales = 0;
    let vatAmount = 0;
    lineDetails.forEach((d, idx) => {
      const prod = products.find((p) => p.id === d.item.productId);
      const rate = Number(prod?.rate_percent ?? 12);
      const isInc = prod?.is_inclusive !== 0;
      const taxableBase = netLinesForTax[idx];
      if (rate > 0) {
        const r = rate / 100;
        if (isInc) {
          const t = round2(taxableBase - taxableBase / (1 + r));
          vatAmount = round2(vatAmount + t);
          vatableSales = round2(vatableSales + (taxableBase - t));
        } else {
          const t = round2(taxableBase * r);
          vatAmount = round2(vatAmount + t);
          vatableSales = round2(vatableSales + taxableBase);
        }
      } else {
        vatableSales = round2(vatableSales + taxableBase);
      }
    });

    const totalDue = round2(Math.max(0, vatableSales + vatAmount));
    const missingIdLines = lineDetails.filter((d) => d.preset !== null && !d.item.discountIdNumber.trim());

    return {
      lineDetails,
      breakdowns: Array.from(breakdownMap.values()),
      hasItemDiscounts,
      totalDiscount,
      vatableSales,
      vatAmount,
      totalDue,
      missingIdLines,
    };
  }, [cart, products, categories, discountPreset, customDiscountAmount, eligibleCartGross, cartGross]);

  const discountAmount = cartComputation.totalDiscount;
  const cartTotal = cartComputation.totalDue;
  const paymentSummary = useMemo(
    () => computeSplitPaymentSummary(paymentRows, cartTotal, true),
    [paymentRows, cartTotal],
  );

  const formatSalePaymentsBadge = (paymentsList: any[]) => {
    if (!Array.isArray(paymentsList) || paymentsList.length === 0) return 'Cash';
    if (paymentsList.length === 1) return formatSplitMethodName(paymentsList[0].method);
    return paymentsList.map((p) => formatSplitMethodName(p.method)).join(' + ');
  };

  const syncOfflineOrders = async () => {
    if (simulateOffline || !navigator.onLine || offlineQueue.length === 0) return;
    setSubmitting(true);
    try {
      const res = await apiFetch('/pos/sales/sync-offline', {
        method: 'POST',
        body: JSON.stringify({ sales: offlineQueue }),
      });
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
      setOfflineQueue([]);
      setFeedback({ type: 'ok', msg: `Synced ${res.syncedCount} offline order(s) and updated FIFO inventory & GL.` });
      await loadPosData();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckout = async (overrideRows?: SplitPaymentDraftRow[]) => {
    if (!cart.length || !posLocationId) return;
    if (cartComputation.missingIdLines.length > 0) {
      const firstMissing = cartComputation.missingIdLines[0];
      setFeedback({
        type: 'err',
        msg: `Please enter the ${firstMissing.preset?.idLabel || 'ID Number'} for "${firstMissing.item.name}" to prove identification.`,
      });
      return;
    }

    const rowsToUse = overrideRows ?? paymentRows;
    const checkoutSummary = computeSplitPaymentSummary(rowsToUse, cartTotal, true);
    if (checkoutSummary.nonCashExceedsTotal) {
      setFeedback({
        type: 'err',
        msg: `Non-cash tenders (${formatPHP(checkoutSummary.nonCashTendered)}) cannot exceed the order total (${formatPHP(cartTotal)}).`,
      });
      return;
    }
    if (!checkoutSummary.isSettled) {
      setFeedback({
        type: 'err',
        msg: `Remaining balance of ${formatPHP(checkoutSummary.remainingBalance)} must be allocated before charging.`,
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    const effectivePayments =
      checkoutSummary.activeRows.length > 0
        ? checkoutSummary.activeRows
        : [{ method: rowsToUse[0]?.method || 'CASH', amount: 0 }];

    const discountNoteSummary =
      cartComputation.breakdowns.length > 0
        ? `[DISCOUNT: ${cartComputation.breakdowns
            .map((b) => `${b.discountLabel}${b.discountIdNumber ? ` · ID: ${b.discountIdNumber}` : ''}`)
            .join('; ')}]`
        : discountAmount > 0 && discountPreset === 'CUSTOM'
          ? `[DISCOUNT: Custom (${formatPHP(discountAmount)})]`
          : '';
    const voidNotesSummary = voidHistory.length > 0
      ? `[VOIDS LOGGED: ${voidHistory.map((v) => `${v.type === 'item' ? `${v.quantity}x ${v.itemName}` : 'Entire Order'} (${v.reason})`).join('; ')}]`
      : '';
    const combinedNotes = [orderNotes.trim(), discountNoteSummary, voidNotesSummary].filter(Boolean).join(' ').slice(0, 500);

    const payload = {
      clientTxnId: crypto.randomUUID(),
      locationId: posLocationId,
      customerId: selectedCustomerId || undefined,
      channel,
      discountAmount,
      notes: combinedNotes,
      soldAt: new Date().toISOString(),
      items: cartComputation.lineDetails.map((d) => ({
        productId: d.item.productId,
        variantId: d.item.variantId,
        quantity: d.item.quantity,
        modifiers: d.item.modifiers,
        kitchenNotes: d.item.kitchenNotes,
        ...(d.preset
          ? {
              discountType: d.preset.id,
              discountIdNumber: d.item.discountIdNumber.trim(),
            }
          : {}),
      })),
      payments: effectivePayments,
    };

    try {
      if (simulateOffline || !navigator.onLine) {
        const next = [...offlineQueue, payload];
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
        setOfflineQueue(next);
        const activeLoc = locations.find((l) => l.id === posLocationId);
        setReceiptModal({
          receipt_number: `OFFLINE-${payload.clientTxnId.slice(0, 6).toUpperCase()}`,
          location_id: posLocationId,
          location_name: activeLoc?.name || 'Food Truck',
          location_address: activeLoc?.address || '',
          sold_at: payload.soldAt,
          subtotal: cartComputation.vatableSales,
          discount_amount: discountAmount,
          tax_amount: cartComputation.vatAmount,
          total_amount: cartTotal,
          items: cartComputation.lineDetails.map((d) => ({
            product_name: d.item.name,
            variant_name: d.item.variantName,
            category_name: d.catName || null,
            quantity: d.item.quantity,
            unit_price: d.item.unitPrice,
            line_total: d.lineGross,
            discount_type: d.preset ? d.preset.id : null,
            discount_label: d.preset ? d.preset.label : null,
            discount_pct: d.preset ? d.preset.pct : 0,
            discount_id_number: d.preset ? d.item.discountIdNumber.trim() : null,
            discount_amount: d.itemDisc,
            net_line_total: d.netLine,
          })),
          payments: effectivePayments,
          notes: combinedNotes || null,
          offline: true,
        });
        setFeedback({ type: 'ok', msg: 'Order saved to offline queue. Will sync when connection restores.' });
      } else {
        const sale = await apiFetch('/pos/sales', { method: 'POST', body: JSON.stringify(payload) });
        setThermalPrintState(null);
        setReceiptModal(sale);
        setFeedback({ type: 'ok', msg: `Sale ${sale.receipt_number} completed · Inventory & General Ledger updated.` });
        if (mappedPrinter?.autoPrint && (mappedPrinter.printerIp || mappedPrinter.btDeviceId)) {
          void printSaleToMappedThermalPrinter(sale, mappedPrinter);
        }
        await loadPosData();
      }
      setCart([]);
      setDiscountPreset('NONE');
      setCustomDiscountAmount(0);
      setDiscountIdRef('');
      setOrderNotes('');
      setVoidHistory([]);
      setPaymentRows([{ method: 'CASH', amount: '', referenceNo: '' }]);
      setShowSplitModal(false);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const buildThermalReceiptPayload = (saleRow: any): ThermalReceiptPayload => {
    const loc = locations.find((l) => l.id === (saleRow.location_id || posLocationId));
    const digital = extractDigitalReceiptFromSale(saleRow, loc);
    const comp = computeReceiptComputationSummary(saleRow);
    return {
      businessName: 'MAXIMUS BARBECUE',
      locationName: saleRow.location_name || loc?.name || 'POS Terminal',
      locationAddress: saleRow.location_address || loc?.address || '',
      receiptNumber: String(saleRow.receipt_number || 'RECEIPT'),
      status: saleRow.status || 'COMPLETED',
      soldAt: saleRow.sold_at || new Date().toISOString(),
      cashierName: saleRow.cashier_name || user.fullName,
      customerName: saleRow.customer_name || null,
      orderChannel: saleRow.channel || 'WALK_IN',
      items: (saleRow.items || []).map((it: any) => {
        const qty = Number(it.quantity || 1);
        const lineTotal = Number(it.line_total ?? it.lineTotal ?? 0);
        const vName = it.variant_name ?? it.variantName;
        const baseName = String(it.product_name ?? it.productName ?? 'Item');
        const preset = getDiscountPresetMeta(it.discount_type ?? it.discountType);
        const discAmt = Number(it.discount_amount ?? it.discountAmount ?? 0);
        const discLabel = String(it.discount_label ?? it.discountLabel ?? preset?.label ?? '').trim();
        const discId = String(it.discount_id_number ?? it.discountIdNumber ?? '').trim();
        const netLine =
          it.net_line_total !== undefined && it.net_line_total !== null
            ? Number(it.net_line_total)
            : it.netLineTotal !== undefined && it.netLineTotal !== null
              ? Number(it.netLineTotal)
              : Math.max(0, lineTotal - discAmt);
        return {
          name: vName && vName !== 'Standard' ? `${baseName} (${vName})` : baseName,
          qty,
          price: qty > 0 ? lineTotal / qty : lineTotal,
          lineTotal,
          ...(discAmt > 0
            ? {
                discountLabel: discLabel || 'Discount',
                discountIdNumber: discId || undefined,
                discountAmount: discAmt,
                netLineTotal: netLine,
              }
            : {}),
        };
      }),
      grossSales: comp.grossSales,
      discountBreakdowns: comp.breakdowns.map((b) => ({
        discountLabel: b.discountLabel,
        discountIdNumber: b.discountIdNumber || undefined,
        baseAmount: b.baseAmount,
        discountAmount: b.discountAmount,
      })),
      subtotal: comp.vatableSales,
      taxAmount: comp.vatAmount,
      discountAmount: comp.totalDiscount,
      totalAmount: comp.totalDue,
      payments: (saleRow.payments || []).map((p: any) => ({
        method: String(p.method || 'CASH'),
        amount: Number(p.amount || 0),
        reference: p.reference_no || p.referenceNo || null,
      })),
      shareUrl: buildDigitalReceiptUrl(digital),
    };
  };

  const printSaleToMappedThermalPrinter = async (saleRow: any, printerCfg?: TerminalPrinterMapping | null) => {
    const targetPrinter = printerCfg ?? mappedPrinter;
    if (!targetPrinter) return;
    setThermalPrintState({ busy: true });
    try {
      if (targetPrinter.connectionType === 'BLUETOOTH') {
        const res = await sendBluetoothReceiptPrint({
          btDeviceId: targetPrinter.btDeviceId,
          btServiceUuid: targetPrinter.btServiceUuid,
          btCharacteristicUuid: targetPrinter.btCharacteristicUuid,
          printerName: targetPrinter.printerName,
          paperWidthMm: targetPrinter.paperWidthMm,
          receipt: buildThermalReceiptPayload(saleRow),
        });
        setThermalPrintState({
          busy: false,
          msg: res.message || `Printed receipt via Bluetooth to ${targetPrinter.printerName}.`,
        });
        return;
      }

      if (!targetPrinter.printerIp) return;
      const res = await sendThermalReceiptPrint({
        ip: targetPrinter.printerIp,
        port: targetPrinter.printerPort || 9100,
        paperWidthMm: targetPrinter.paperWidthMm,
        receipt: buildThermalReceiptPayload(saleRow),
      });
      setThermalPrintState({
        busy: false,
        msg: res.message || `Printed receipt to ${targetPrinter.printerName} (${targetPrinter.printerIp}).`,
      });
    } catch (e: any) {
      setThermalPrintState({
        busy: false,
        err:
          e.message ||
          (targetPrinter.connectionType === 'BLUETOOTH'
            ? `Could not reach Bluetooth printer "${targetPrinter.printerName}".`
            : `Could not reach thermal printer at ${targetPrinter.printerIp}:${targetPrinter.printerPort}.`),
      });
    }
  };

  const handleReconnectBluetoothAndPrint = async (saleRow: any) => {
    if (!mappedPrinter || mappedPrinter.connectionType !== 'BLUETOOTH') return;
    setThermalPrintState({ busy: true });
    try {
      const reconnected = await reconnectBluetoothPrinter({
        btDeviceId: mappedPrinter.btDeviceId,
        btServiceUuid: mappedPrinter.btServiceUuid,
        btCharacteristicUuid: mappedPrinter.btCharacteristicUuid,
      });
      const updatedCfg: TerminalPrinterMapping = {
        ...mappedPrinter,
        btDeviceId: reconnected.btDeviceId,
        btServiceUuid: reconnected.btServiceUuid || mappedPrinter.btServiceUuid,
        btCharacteristicUuid: reconnected.btCharacteristicUuid || mappedPrinter.btCharacteristicUuid,
      };
      setMappedPrinter(updatedCfg);
      saveTerminalPrinterConfig(updatedCfg);
      await printSaleToMappedThermalPrinter(saleRow, updatedCfg);
    } catch (e: any) {
      setThermalPrintState({
        busy: false,
        err: e.message || 'Unable to reconnect Bluetooth thermal printer.',
      });
    }
  };

  const openRefundModal = (saleRow: any) => {
    setRefundTarget(saleRow);
    setRefundReason('');
    setRefundPin('');
    setRefundAuthorizerId('');
    setRefundError('');
    if (requiresRefundSupervisorPin(user)) {
      setLoadingAuthorizers(true);
      apiFetch<any[]>('/auth/operators')
        .then((ops) => {
          const eligible = (Array.isArray(ops) ? ops : []).filter((op) =>
            isRefundAuthorizerRole(op.role_code, op.role_name),
          );
          setRefundAuthorizers(eligible);
        })
        .catch(() => {
          setRefundAuthorizers([]);
        })
        .finally(() => setLoadingAuthorizers(false));
    }
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    setRefundError('');
    const cleanPin = refundPin.trim();
    if (needsSupervisorPin && !/^\d{4,6}$/.test(cleanPin)) {
      setRefundError('Enter a valid 4–6 digit Manager, Supervisor, Owner, or System Admin Shift PIN.');
      return;
    }

    setRefundSubmitting(true);
    try {
      const updatedSale = await apiFetch<any>(`/pos/sales/${refundTarget.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          reason: refundReason.trim() || 'Customer refund',
          ...(needsSupervisorPin
            ? {
                authorizerPin: cleanPin,
                ...(refundAuthorizerId ? { authorizerId: refundAuthorizerId } : {}),
              }
            : {}),
        }),
      });
      setRefundTarget(null);
      setRefundReason('');
      setRefundPin('');
      setRefundAuthorizerId('');
      setRefundError('');
      setFeedback({ type: 'ok', msg: 'Refund processed and reversing Journal Entry posted.' });
      if (updatedSale) {
        setReceiptModal(updatedSale);
      }
      if (mode === 'kds') {
        await loadKdsOrders();
      } else {
        await loadPosData();
      }
    } catch (err: any) {
      setRefundError(err?.message || 'Unable to process refund.');
    } finally {
      setRefundSubmitting(false);
    }
  };

  const advanceKds = async (saleId: string, nextStatus: string) => {
    try {
      await apiFetch(`/kds/orders/${saleId}`, {
        method: 'PATCH',
        body: JSON.stringify({ kdsStatus: nextStatus }),
      });
      await loadKdsOrders();
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err.message });
    }
  };

  const toggleLocationKds = async (loc: LocationRow, nextEnabled: boolean) => {
    setTogglingKdsLocId(loc.id);
    setFeedback(null);
    try {
      await apiFetch(`/fleet/locations/${loc.id}/kds`, {
        method: 'PATCH',
        body: JSON.stringify({ kdsEnabled: nextEnabled }),
      });
      await Promise.all([onLocationsChanged?.(), loadKdsOrders()]);
      setFeedback({
        type: 'ok',
        msg: `KDS ${nextEnabled ? 'enabled' : 'disabled'} for ${loc.name}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err.message || 'Failed to update KDS setting' });
    } finally {
      setTogglingKdsLocId(null);
    }
  };

  // ==========================================
  // KITCHEN DISPLAY SYSTEM (KDS) VIEW
  // ==========================================
  if (mode === 'kds') {
    const lanes = [
      { key: 'PENDING', label: 'New Orders', next: 'PREPARING', btnLabel: 'Start Prep' },
      { key: 'PREPARING', label: 'On the Grill', next: 'READY', btnLabel: 'Mark Ready' },
      { key: 'READY', label: 'Ready for Pickup', next: 'COMPLETED', btnLabel: 'Handed Off' },
    ];
    const currentLocationKdsDisabled = Boolean(selectedLocationObj && !isLocationKdsEnabled(selectedLocationObj));
    const allLocationsKdsDisabled = !selectedLocationObj && kdsSelectableLocations.length === 0;

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <ChefHat className="w-6 h-6 text-slate-700 dark:text-slate-200" />
              Kitchen Display System (KDS)
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">Live preparation queue across KDS-enabled trucks &amp; locations</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={posLocationId}
              onChange={(e) => {
                const val = e.target.value;
                setPosLocationId(val);
                onLocationChange?.(val || 'ALL');
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium"
            >
              <option value="">All KDS-Enabled Locations ({kdsSelectableLocations.length})</option>
              {kdsSelectableLocations.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
              {selectedLocationObj && !isLocationKdsEnabled(selectedLocationObj) && (
                <option value={selectedLocationObj.id}>{selectedLocationObj.name} (KDS Disabled)</option>
              )}
            </select>
            {canManageFleet && (
              <button
                type="button"
                onClick={() => setShowKdsSettings((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                  showKdsSettings
                    ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                KDS Settings
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowKdsHistory((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                showKdsHistory
                  ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {showKdsHistory ? 'Back to Kitchen Queue' : `Orders & Refunds (${salesHistory.length})`}
            </button>
            <button
              onClick={loadKdsOrders}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Queue
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-lg border text-xs font-medium ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-200 dark:border-emerald-700/80 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800/80 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.msg}
          </div>
        )}

        <DailyHuddleBanner
          huddles={resolvedHuddles}
          user={user}
          channel="KDS"
          locationId={posLocationId || activeLocationId}
          onAcknowledge={handleHuddleAcknowledge}
        />

        {showKdsSettings && canManageFleet && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">KDS Availability per Truck &amp; Location</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Enable KDS to route POS orders into the prep queue, or disable KDS for direct POS order completion.
                </p>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {kdsSelectableLocations.length} / {locations.length} enabled
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {locations.map((loc) => {
                const enabled = isLocationKdsEnabled(loc);
                return (
                  <div
                    key={loc.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-50 truncate">{loc.name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {loc.code} · {loc.type === 'COMMISSARY' ? 'Commissary' : 'Food Truck'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={togglingKdsLocId === loc.id}
                      onClick={() => toggleLocationKds(loc, !enabled)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                        enabled
                          ? 'border-emerald-200 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {togglingKdsLocId === loc.id ? 'Saving...' : enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showKdsHistory ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Receipt #</th>
                  <th className="p-3 font-medium">Date / Time</th>
                  <th className="p-3 font-medium">Truck</th>
                  <th className="p-3 font-medium">Channel · Status</th>
                  <th className="p-3 font-medium">Payment</th>
                  <th className="p-3 font-medium text-right">Total</th>
                  <th className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {salesHistory.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
                    <td className="p-3 font-mono font-semibold text-slate-900 dark:text-slate-50">{s.receipt_number}</td>
                    <td className="p-3 font-mono text-slate-500 dark:text-slate-400">{String(s.sold_at).slice(0, 16).replace('T', ' ')}</td>
                    <td className="p-3 text-slate-700 dark:text-slate-200">{s.location_name}</td>
                    <td className="p-3">
                      <span className={s.status === 'REFUNDED' ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-emerald-700 dark:text-emerald-300 font-medium'}>
                        {s.channel} · {s.status}
                      </span>
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-200">
                      <span>{formatSalePaymentsBadge(s.payments)}</span>
                      {(s.payments || []).length > 1 && (
                        <span className="ml-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          ({s.payments.length} splits)
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums font-semibold">{formatPHP(s.total_amount)}</td>
                    <td className="p-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => setReceiptModal(s)}
                        className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white font-medium hover:underline"
                      >
                        <Printer className="w-3.5 h-3.5" /> Receipt
                      </button>
                      {s.status === 'COMPLETED' && canInitiateRefund && (
                        <button
                          type="button"
                          onClick={() => openRefundModal(s)}
                          className="inline-flex items-center gap-1 text-red-700 dark:text-red-300 hover:underline"
                        >
                          <RotateCcw className="w-3 h-3" /> Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : currentLocationKdsDisabled || allLocationsKdsDisabled ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
            <ChefHat className="w-8 h-8 text-slate-500 dark:text-slate-400 mx-auto" />
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                {currentLocationKdsDisabled
                  ? `KDS is Disabled for ${selectedLocationObj?.name}`
                  : 'KDS is Disabled Across All Locations'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Orders completed at POS for {currentLocationKdsDisabled ? 'this truck / location' : 'disabled locations'} are marked completed immediately without entering the kitchen queue.
              </p>
            </div>
            {canManageFleet && (
              <div className="pt-1 flex justify-center gap-2">
                {currentLocationKdsDisabled && selectedLocationObj ? (
                  <button
                    type="button"
                    disabled={togglingKdsLocId === selectedLocationObj.id}
                    onClick={() => toggleLocationKds(selectedLocationObj, true)}
                    className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50"
                  >
                    {togglingKdsLocId === selectedLocationObj.id ? 'Enabling...' : `Enable KDS for ${selectedLocationObj.name}`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowKdsSettings(true)}
                    className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                  >
                    Configure KDS Locations
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {lanes.map((lane) => {
              const laneOrders = kdsOrders.filter((o) => o.kds_status === lane.key);
              return (
                <div key={lane.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">{lane.label}</h2>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{laneOrders.length} tickets</span>
                  </div>
                  {laneOrders.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">No tickets in {lane.label.toLowerCase()}</p>
                  ) : (
                    laneOrders.map((ord) => (
                      <div key={ord.id} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-50">{ord.receipt_number}</span>
                          <span className="text-slate-500 dark:text-slate-400">{ord.channel} · {ord.location_name}</span>
                        </div>
                        <ul className="space-y-1.5 text-sm">
                          {ord.items.map((it: any) => (
                            <li key={it.id} className="text-slate-800 dark:text-slate-100">
                              <span className="font-mono font-semibold mr-1.5">{it.quantity}x</span>
                              <span className="font-medium">{it.product_name}</span>
                              {it.variant_name && it.variant_name !== 'Standard' && (
                                <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">({it.variant_name})</span>
                              )}
                              {it.kitchen_notes && (
                                <p className="text-xs text-amber-700 dark:text-amber-300 ml-6">Note: {it.kitchen_notes}</p>
                              )}
                            </li>
                          ))}
                        </ul>
                        {ord.notes && <p className="text-xs text-slate-600 dark:text-slate-300 italic">Order note: {ord.notes}</p>}
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => advanceKds(ord.id, lane.next)}
                            className="flex-1 rounded-lg bg-slate-900 dark:bg-slate-100 py-2 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                          >
                            {lane.btnLabel}
                          </button>
                          {canInitiateRefund && (
                            <button
                              type="button"
                              onClick={() => openRefundModal(ord)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-800/80 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <RotateCcw className="w-3 h-3" /> Refund
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        )}

        {receiptModal && (
          <ReceiptPrintPreviewModal
            isOpen={Boolean(receiptModal)}
            onClose={() => {
              setReceiptModal(null);
              setThermalPrintState(null);
            }}
            saleData={receiptModal}
            initialPrinter={mappedPrinter}
            locations={locations}
            currentLocationId={posLocationId}
            onPrinterChanged={(newPrinter) => {
              setMappedPrinter(newPrinter);
            }}
            onPrintSuccess={(msg) => {
              setFeedback({ type: 'ok', msg });
            }}
          />
        )}

        {refundTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 p-5 space-y-4 border border-slate-200 dark:border-slate-800">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                    Authorize Refund — {refundTarget.receipt_number}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                    Refunding {formatPHP(refundTarget.total_amount)} will mark the receipt REFUNDED and automatically post a reversing Journal Entry.
                  </p>
                </div>
              </div>

              {needsSupervisorPin && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/35 p-3 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                    <div className="text-[11px] text-amber-900 dark:text-amber-200">
                      <p className="font-semibold">Manager / Supervisor / Owner / System Admin PIN Required</p>
                      <p className="opacity-90">
                        Signed in as {user.fullName} ({user.roleName}). Enter an authorizing Shift PIN to confirm this refund.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Authorizing User
                    </label>
                    <select
                      value={refundAuthorizerId}
                      onChange={(e) => setRefundAuthorizerId(e.target.value)}
                      disabled={loadingAuthorizers}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Any Manager / Supervisor / Owner / Admin (Auto-Match PIN)</option>
                      {refundAuthorizers.map((op) => (
                        <option key={op.id} value={op.id} disabled={!op.has_pin || op.is_locked}>
                          {op.full_name} · {op.role_name}
                          {!op.has_pin ? ' (No PIN set)' : op.is_locked ? ' (Locked)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Authorizer Shift PIN (4–6 digits)
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="off"
                        placeholder="Enter 4–6 digit Shift PIN"
                        value={refundPin}
                        onChange={(e) => setRefundPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs font-mono tracking-widest text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {!loadingAuthorizers && refundAuthorizers.length > 0 && refundAuthorizers.every((op) => !op.has_pin) && (
                    <p className="text-[11px] text-red-700 dark:text-red-300 font-medium">
                      No Manager, Supervisor, Owner, or System Admin has a Shift PIN set yet. Configure one in Settings &amp; Devices → User Control.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Refund Reason (for audit log)</label>
                <input
                  type="text"
                  placeholder="Reason for refund (required for audit log)"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              {refundError && (
                <div className="rounded-lg border border-red-200 dark:border-red-800/80 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
                  {refundError}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={refundSubmitting}
                  onClick={() => {
                    setRefundTarget(null);
                    setRefundPin('');
                    setRefundAuthorizerId('');
                    setRefundError('');
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={refundSubmitting || (needsSupervisorPin && !/^\d{4,6}$/.test(refundPin.trim()))}
                  onClick={handleRefund}
                  className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                >
                  {refundSubmitting ? 'Verifying & Refunding...' : 'Confirm Refund'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==========================================
  // POINT OF SALE (POS) TERMINAL VIEW
  // ==========================================
  return (
    <div className="space-y-4">
      {/* POS Top Controls */}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${receiptModal ? 'no-print' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={posLocationId}
            onChange={(e) => {
              const val = e.target.value;
              setPosLocationId(val);
              onLocationChange?.(val);
            }}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
          >
            {selectableLocations.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>

          <span
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap ${
              selectedLocKdsEnabled
                ? 'border-emerald-200 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
            title={
              selectedLocKdsEnabled
                ? 'Orders sent to Kitchen Display System (KDS)'
                : 'KDS disabled for this location; orders complete directly'
            }
          >
            <ChefHat className="w-3.5 h-3.5" />
            {selectedLocKdsEnabled ? 'KDS Active' : 'KDS Off · Direct'}
          </span>

          <button
            onClick={() => setSimulateOffline((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
              simulateOffline
                ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/45 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            {simulateOffline ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
            {simulateOffline ? 'Offline Mode Active' : 'Online · Auto-Sync'}
          </button>

          {offlineQueue.length > 0 && (
            <button
              onClick={syncOfflineOrders}
              disabled={simulateOffline || submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync {offlineQueue.length} Queued
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const locName = selectedLocationObj ? selectedLocationObj.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') : 'all_locations';
              const ts = new Date().toISOString().slice(0, 10);
              const csvRows = salesHistory.map((s: any) => ({
                'Receipt Number': s.receipt_number,
                'Status': s.status,
                'Sold At': s.sold_at,
                'Location': s.location_name || selectedLocationObj?.name || 'Food Truck',
                'Channel': s.channel || 'WALK_IN',
                'Items Summary': (s.items || []).map((i: any) => `${i.quantity}x ${i.product_name}`).join('; '),
                'Subtotal (PHP)': s.subtotal,
                'Discount (PHP)': s.discount_amount || 0,
                'Tax (PHP)': s.tax_amount || 0,
                'Total Amount (PHP)': s.total_amount,
                'Payment Method':
                  Array.isArray(s.payments) && s.payments.length > 0
                    ? s.payments
                        .map((p: any) => `${formatSplitMethodName(p.method)}: ${Number(p.amount || 0).toFixed(2)}`)
                        .join(' + ')
                    : 'Cash',
                'Notes': s.notes || '',
              }));
              downloadCsv(`pos_transactions_${locName}_${ts}.csv`, csvRows);
            }}
            disabled={salesHistory.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            onClick={() => setShowHistory((h) => !h)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {showHistory ? 'Back to Register' : `Sales History & Refunds (${salesHistory.length})`}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium ${receiptModal ? 'no-print' : ''} ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-200 dark:border-emerald-700/80 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800/80 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <DailyHuddleBanner
        huddles={resolvedHuddles}
        user={user}
        channel="POS"
        locationId={posLocationId || activeLocationId}
        onAcknowledge={handleHuddleAcknowledge}
        className={receiptModal ? 'no-print' : ''}
      />

      {showHistory ? (
        <div className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto ${receiptModal ? 'no-print' : ''}`}>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-3 font-medium">Receipt #</th>
                <th className="p-3 font-medium">Date / Time</th>
                <th className="p-3 font-medium">Truck</th>
                <th className="p-3 font-medium">Channel · Status</th>
                <th className="p-3 font-medium">Payment</th>
                <th className="p-3 font-medium text-right">Total</th>
                <th className="p-3 font-medium text-right">COGS</th>
                <th className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {salesHistory.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
                  <td className="p-3 font-mono font-semibold text-slate-900 dark:text-slate-50">{s.receipt_number}</td>
                  <td className="p-3 font-mono text-slate-500 dark:text-slate-400">{String(s.sold_at).slice(0, 16).replace('T', ' ')}</td>
                  <td className="p-3 text-slate-700 dark:text-slate-200">{s.location_name}</td>
                  <td className="p-3">
                    <span className={s.status === 'REFUNDED' ? 'text-red-700 dark:text-red-300 font-semibold' : 'text-emerald-700 dark:text-emerald-300 font-medium'}>
                      {s.channel} · {s.status}
                    </span>
                  </td>
                  <td className="p-3 text-slate-700 dark:text-slate-200">
                    <span>{formatSalePaymentsBadge(s.payments)}</span>
                    {(s.payments || []).length > 1 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        ({s.payments.length})
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-right font-mono tabular-nums font-semibold">{formatPHP(s.total_amount)}</td>
                  <td className="p-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">{formatPHP(s.total_cogs)}</td>
                  <td className="p-3 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => setReceiptModal(s)}
                      className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white font-medium hover:underline"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print Preview &amp; QR
                    </button>
                    {s.status === 'COMPLETED' && canInitiateRefund && (
                      <button
                        type="button"
                        onClick={() => openRefundModal(s)}
                        className="inline-flex items-center gap-1 text-red-700 dark:text-red-300 hover:underline"
                      >
                        <RotateCcw className="w-3 h-3" /> Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={`grid grid-cols-1 lg:grid-cols-12 gap-5 items-start ${receiptModal ? 'no-print' : ''}`}>
          {/* Left 7 cols: Menu Catalog */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder="Search dishes or SKU..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <button
                  onClick={() => setActiveCat('ALL')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                    activeCat === 'ALL' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  All
                </button>
                {categories.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setActiveCat(c.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                      activeCat === c.id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
              {filteredProducts.map((p) => (
                <button
                  key={p.id}
                  onClick={() => openProductCustomizer(p)}
                  className="group text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden hover:border-slate-900 transition-colors flex flex-col"
                >
                  <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden relative">
                    {p.image_url ? (
                      <img
                        src={p.image_url}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-500 dark:text-slate-400">
                        <Utensils className="w-7 h-7" />
                      </div>
                    )}
                  </div>
                  <div className="p-3 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.category_name} · {p.sku}</p>
                      <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-50 line-clamp-2">{p.name}</p>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <p className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-slate-50">
                        {formatPHP(p.base_price)}
                      </p>
                      {typeof p.on_hand_servings === 'number' && p.on_hand_servings < 6 && (() => {
                        const remQty = typeof p.finished_good_qty === 'number' ? p.finished_good_qty : p.on_hand_servings;
                        const remUnit = p.finished_good_uom ? ` ${p.finished_good_uom}` : ' left';
                        const stockTitle = `${p.finished_good_name || p.name}: ${remQty}${remUnit} remaining at ${selectedLocationObj?.name || 'this location'}`;
                        return (
                          <span
                            title={stockTitle}
                            className={`animate-heartbeat inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold shrink-0 ${
                              p.on_hand_servings <= 0
                                ? 'border-red-300 dark:border-red-700/80 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                : 'border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            <AlertTriangle
                              className={`w-3.5 h-3.5 shrink-0 ${
                                p.on_hand_servings <= 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            />
                            <span>Low Stock · {remQty}{remUnit}</span>
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Right 5 cols: Cart & Split Payments */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-3">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">Active Order Ticket</h2>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="rounded-md border border-slate-200 dark:border-slate-800 px-2 py-1 text-xs font-medium"
              >
                <option value="WALK_IN">Walk-in</option>
                <option value="TAKEOUT">Takeout</option>
                <option value="ONLINE">Online</option>
                <option value="PRE_ORDER">Pre-Order</option>
                <option value="CATERING">Catering</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Customer / Loyalty Member</label>
              <select
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="">Walk-in Guest (No Loyalty Profile)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} · {c.tier} ({c.loyalty_points} pts)
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {cart.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">Select dishes on the left to build order</p>
              ) : (
                cartComputation.lineDetails.map(({ item: line, catName, eligible, lineGross, preset, itemDisc, netLine }) => {
                  const needsId = preset !== null && !line.discountIdNumber.trim();
                  return (
                    <div key={line.key} className="py-2.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-50">{line.name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {line.variantName}
                            {line.modifiers.length > 0 && ` · +${line.modifiers.map((m) => m.name).join(', ')}`}
                          </p>
                          {line.kitchenNotes && <p className="text-xs text-amber-700 dark:text-amber-300">Note: {line.kitchenNotes}</p>}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev
                                  .map((x) => (x.key === line.key ? { ...x, quantity: x.quantity - 1 } : x))
                                  .filter((x) => x.quantity > 0),
                              )
                            }
                            className="w-7 h-7 rounded border border-slate-200 dark:border-slate-800 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-5 text-center font-mono text-xs font-semibold">{line.quantity}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, quantity: x.quantity + 1 } : x)))
                            }
                            className="w-7 h-7 rounded border border-slate-200 dark:border-slate-800 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <div className="w-20 text-right font-mono tabular-nums text-xs">
                            <p className={`font-semibold ${itemDisc > 0 ? 'line-through text-slate-400 text-[11px]' : 'text-slate-900 dark:text-slate-50'}`}>
                              {formatPHP(lineGross)}
                            </p>
                            {itemDisc > 0 && (
                              <p className="font-bold text-emerald-700 dark:text-emerald-300">
                                {formatPHP(netLine)}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {eligible ? (
                        <div className="space-y-1.5 pl-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateCartLineDiscount(line.key, 'NONE')}
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                                line.discountType === 'NONE'
                                  ? 'border-slate-700 bg-slate-800 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-950'
                                  : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              Reg
                            </button>
                            {POS_DISCOUNT_PRESETS.map((p) => {
                              const active = line.discountType === p.id;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => updateCartLineDiscount(line.key, active ? 'NONE' : p.id)}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                                    active
                                      ? 'border-emerald-700 bg-emerald-600 text-white'
                                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {p.badgeLabel}
                                </button>
                              );
                            })}
                            {line.quantity > 1 && (
                              <button
                                type="button"
                                onClick={() => splitCartLineUnit(line.key)}
                                title="Split 1 unit into a separate line for individual discount / ID"
                                className="ml-auto px-1.5 py-0.5 rounded border border-dashed border-slate-300 dark:border-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                Split 1
                              </button>
                            )}
                          </div>

                          {preset && (
                            <div
                              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 ${
                                needsId
                                  ? 'border-amber-400 dark:border-amber-600 bg-amber-50/70 dark:bg-amber-950/35'
                                  : 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/60 dark:bg-emerald-950/30'
                              }`}
                            >
                              <input
                                type="text"
                                maxLength={60}
                                placeholder={`${preset.idPlaceholder} (Required)`}
                                value={line.discountIdNumber}
                                onChange={(e) => updateCartLineIdNumber(line.key, e.target.value)}
                                className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
                              />
                              <span
                                className={`text-[10px] font-mono font-semibold shrink-0 ${
                                  needsId ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {needsId ? 'ID # Required' : `-${formatPHP(itemDisc)}`}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        (discountPreset !== 'NONE' || cartComputation.hasItemDiscounts) && (
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 pl-1">
                            {catName || 'Other Category'} · Not eligible (Value Meals &amp; Ala Carte only)
                          </p>
                        )
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="space-y-2.5 border-t border-slate-100 dark:border-slate-800/80 pt-3 text-xs">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200">
                      <Percent className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      Quick Apply Discount
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      (Value Meals &amp; Ala Carte)
                    </span>
                  </div>
                  {cartComputation.breakdowns.length > 1 && (
                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Mixed ({cartComputation.breakdowns.length} IDs)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyBulkDiscountPreset('NONE')}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium text-left transition-colors ${
                      !cartComputation.hasItemDiscounts && discountPreset === 'NONE'
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    None (0%)
                  </button>
                  {POS_DISCOUNT_PRESETS.map((preset) => {
                    const selected =
                      cartComputation.breakdowns.length === 1 &&
                      cartComputation.breakdowns[0].discountType === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyBulkDiscountPreset(preset.id)}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium text-left flex items-center justify-between gap-1 transition-colors ${
                          selected
                            ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-600 text-white'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{preset.shortLabel}</span>
                        <span className={`font-mono font-semibold shrink-0 ${selected ? 'text-white' : 'text-emerald-700 dark:text-emerald-300'}`}>
                          {preset.pctText}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => applyBulkDiscountPreset('CUSTOM')}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium text-left transition-colors ${
                      discountPreset === 'CUSTOM' && !cartComputation.hasItemDiscounts
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Custom (PHP)
                  </button>
                </div>

                {activeDiscountPreset && cartComputation.breakdowns.length <= 1 && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/35 px-2.5 py-1.5">
                    <input
                      type="text"
                      maxLength={60}
                      placeholder={`Apply ${activeDiscountPreset.idPlaceholder} to all eligible`}
                      value={discountIdRef}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDiscountIdRef(val);
                        setCart((prev) =>
                          prev.map((l) =>
                            l.discountType === activeDiscountPreset.id ? { ...l, discountIdNumber: val } : l,
                          ),
                        );
                      }}
                      className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-slate-800 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
                    />
                    <span className="text-[11px] font-mono font-semibold text-emerald-800 dark:text-emerald-300 shrink-0">
                      {activeDiscountPreset.pctText} off
                    </span>
                  </div>
                )}

                {discountPreset === 'CUSTOM' && !cartComputation.hasItemDiscounts && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600 dark:text-slate-300 text-[11px]">Custom Discount (max {formatPHP(eligibleCartGross)})</span>
                    <input
                      type="number"
                      min={0}
                      max={eligibleCartGross}
                      step="0.01"
                      value={customDiscountAmount}
                      onChange={(e) => setCustomDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-28 rounded border border-slate-200 dark:border-slate-800 px-2 py-1 text-right font-mono"
                    />
                  </div>
                )}

                {(discountPreset !== 'NONE' || cartComputation.hasItemDiscounts) && cart.length > 0 && eligibleCartGross === 0 && (
                  <p className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                    No Value Meals or Ala Carte items in cart — ₱0.00 discount applied.
                  </p>
                )}

                {cartComputation.missingIdLines.length > 0 && (
                  <p className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 dark:text-amber-200">
                    Enter ID Number for {cartComputation.missingIdLines.map((m) => m.item.name).join(', ')} to verify discount before checkout.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Order Notes / Table Buzzer #</label>
                <input
                  type="text"
                  placeholder="Order notes / table buzzer #..."
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  className="w-full rounded border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="space-y-1 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
                {discountAmount > 0 && (
                  <>
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Gross Sales</span>
                      <span className="font-mono tabular-nums">{formatPHP(cartGross)}</span>
                    </div>
                    {cartComputation.breakdowns.map((b, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                        <span className="truncate">
                          {b.discountLabel}
                          {b.discountIdNumber ? ` · ID: ${b.discountIdNumber}` : ' · ID needed'}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">-{formatPHP(b.discountAmount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                      <span>Total Discount</span>
                      <span className="font-mono tabular-nums">-{formatPHP(discountAmount)}</span>
                    </div>
                  </>
                )}
                {cart.length > 0 && (
                  <>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>VATable Sales</span>
                      <span className="font-mono tabular-nums">{formatPHP(cartComputation.vatableSales)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>VAT (12%)</span>
                      <span className="font-mono tabular-nums">{formatPHP(cartComputation.vatAmount)}</span>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between text-base font-bold text-slate-900 dark:text-slate-50 pt-0.5">
                  <span>Total Due (VAT Incl.)</span>
                  <span className="font-mono tabular-nums text-lg">{formatPHP(cartTotal)}</span>
                </div>
              </div>
            </div>

            {/* Split Payments */}
            <div className="space-y-2 border-t border-slate-100 dark:border-slate-800/80 pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Payment Tender {paymentSummary.isSplit ? `(${paymentSummary.activeRows.length} Splits)` : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!cart.length || submitting}
                    onClick={() => setShowSplitModal(true)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Split className="w-3 h-3" /> Split Payment
                  </button>
                  {paymentRows.length < 10 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentRows((prev) => {
                          const used = new Set(prev.map((r) => String(r.method || '').toUpperCase()));
                          const nextMethod =
                            PAYMENT_METHOD_OPTIONS.find((opt) => !used.has(opt.code))?.code || 'CARD';
                          if (prev.length === 1 && !String(prev[0].amount || '').trim() && cartTotal > 0) {
                            const [halfA, halfB] = buildEqualSplitAmounts(cartTotal, 2);
                            return [
                              { ...prev[0], amount: halfA.toFixed(2) },
                              { method: nextMethod, amount: halfB.toFixed(2), referenceNo: '' },
                            ];
                          }
                          const prefill =
                            paymentSummary.remainingBalance > 0
                              ? paymentSummary.remainingBalance.toFixed(2)
                              : '';
                          return [...prev, { method: nextMethod, amount: prefill, referenceNo: '' }];
                        });
                      }}
                      className="text-xs font-medium text-slate-700 dark:text-slate-200 hover:underline"
                    >
                      + Add Split
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-12 gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="col-span-5">Method</span>
                <span className="col-span-4 text-right">Amount (PHP)</span>
                <span className="col-span-2">Ref #</span>
                <span className="col-span-1" />
              </div>
              {paymentRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <select
                    aria-label="Payment Method"
                    value={row.method}
                    onChange={(e) =>
                      setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, method: e.target.value } : r)))
                    }
                    className="col-span-5 rounded border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-xs bg-white dark:bg-slate-950"
                  >
                    {PAYMENT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <div className="col-span-4 flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label="Payment Amount"
                      placeholder={idx === 0 && paymentRows.length === 1 ? cartTotal.toFixed(2) : '0.00'}
                      value={row.amount}
                      onChange={(e) =>
                        setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))
                      }
                      className="w-full min-w-0 rounded border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-xs font-mono text-right bg-white dark:bg-slate-950"
                    />
                    {paymentRows.length > 1 && paymentSummary.remainingBalance > 0 && (
                      <button
                        type="button"
                        title={`Fill remaining ${formatPHP(paymentSummary.remainingBalance)}`}
                        onClick={() => {
                          const cur = Math.max(0, round2(Number(row.amount || 0)));
                          const nextAmt = round2(cur + paymentSummary.remainingBalance);
                          setPaymentRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, amount: nextAmt.toFixed(2) } : r)),
                          );
                        }}
                        className="shrink-0 rounded border border-emerald-200 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        Fill
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    aria-label="Reference Number"
                    placeholder="Ref #"
                    value={row.referenceNo}
                    onChange={(e) =>
                      setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, referenceNo: e.target.value } : r)))
                    }
                    className="col-span-2 rounded border border-slate-200 dark:border-slate-800 px-1.5 py-1.5 text-xs bg-white dark:bg-slate-950"
                  />
                  {paymentRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPaymentRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}

              {cart.length > 0 && paymentSummary.nonCashExceedsTotal && (
                <p className="text-[11px] font-medium text-red-700 dark:text-red-300">
                  Non-cash tenders ({formatPHP(paymentSummary.nonCashTendered)}) exceed order total ({formatPHP(cartTotal)}).
                </p>
              )}

              {cart.length > 0 && !paymentSummary.nonCashExceedsTotal && paymentSummary.remainingBalance > 0 && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 rounded-lg px-2.5 py-1.5">
                  <span>
                    Remaining: <strong className="font-mono">{formatPHP(paymentSummary.remainingBalance)}</strong>
                  </span>
                  {paymentRows.length === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextMethod = paymentRows[0]?.method === 'CASH' ? 'CARD' : 'CASH';
                        setPaymentRows((prev) => [
                          ...prev,
                          { method: nextMethod, amount: paymentSummary.remainingBalance.toFixed(2), referenceNo: '' },
                        ]);
                      }}
                      className="font-semibold underline hover:no-underline"
                    >
                      Split Remaining via {paymentRows[0]?.method === 'CASH' ? 'Card' : 'Cash'}
                    </button>
                  )}
                </div>
              )}

              {cart.length > 0 && paymentSummary.isSettled && (paymentSummary.changeDue > 0 || paymentSummary.isSplit) && (
                <div className="flex items-center justify-between text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                  <span>
                    {paymentSummary.isSplit
                      ? `Split: ${paymentSummary.activeRows.map((r) => `${formatSplitMethodName(r.method)} ${formatPHP(r.amount)}`).join(' + ')}`
                      : 'Settled'}
                  </span>
                  {paymentSummary.changeDue > 0 && (
                    <span className="font-bold shrink-0">Change: {formatPHP(paymentSummary.changeDue)}</span>
                  )}
                </div>
              )}
            </div>

            <button
              disabled={!cart.length || submitting || cartComputation.missingIdLines.length > 0 || !paymentSummary.isSettled}
              onClick={() => handleCheckout()}
              className="w-full rounded-lg bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {submitting
                ? 'Recording Sale & Deducting FIFO Stock...'
                : cartComputation.missingIdLines.length > 0
                  ? 'Enter Discount ID # to Charge'
                  : paymentSummary.nonCashExceedsTotal
                    ? 'Check Non-Cash Split Amounts'
                    : cart.length > 0 && paymentSummary.remainingBalance > 0
                      ? `Allocate Remaining ${formatPHP(paymentSummary.remainingBalance)}`
                      : paymentSummary.isSplit
                        ? `Charge Split (${paymentSummary.activeRows.length} Methods) · ${formatPHP(cartTotal)}`
                        : `Charge ${formatPHP(cartTotal)}`}
            </button>
          </div>
        </div>
      )}

      {/* Product Variant & Modifier Modal */}
      {customizingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 p-5 space-y-4 border border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">{customizingProduct.name}</h3>
            {customizingProduct.variants?.length > 0 && (
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">Size / Variant</p>
                <div className="grid grid-cols-2 gap-2">
                  {customizingProduct.variants.map((v: any) => (
                    <button
                      key={v.id}
                      onClick={() => setSelVariantId(v.id)}
                      className={`p-2.5 rounded-lg border text-left text-xs ${
                        selVariantId === v.id ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950' : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <p className="font-semibold">{v.name}</p>
                      <p className="font-mono opacity-80">+{formatPHP(v.price_delta)}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {customizingProduct.modifiers?.length > 0 && (
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">Add-ons &amp; Modifiers</p>
                <div className="space-y-1.5">
                  {customizingProduct.modifiers.map((m: any) => {
                    const checked = selModIds.includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center justify-between p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelModIds((prev) =>
                                checked ? prev.filter((x) => x !== m.id) : [...prev, m.id],
                              )
                            }
                          />
                          {m.name}
                        </span>
                        <span className="font-mono">+{formatPHP(m.price_delta)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Kitchen Instruction</label>
              <input
                type="text"
                placeholder="e.g. No chili, extra calamansi..."
                value={itemKitchenNote}
                onChange={(e) => setItemKitchenNote(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setCustomizingProduct(null)} className="px-4 py-2 rounded-lg border text-xs font-medium">
                Cancel
              </button>
              <button
                onClick={() => {
                  const variant = customizingProduct.variants?.find((v: any) => v.id === selVariantId);
                  const mods = (customizingProduct.modifiers || []).filter((m: any) => selModIds.includes(m.id));
                  addLineToCart(customizingProduct, variant, mods, itemKitchenNote);
                  setCustomizingProduct(null);
                }}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold"
              >
                Add to Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Centralized Thermal Print Preview & Printer Routing Modal */}
      {receiptModal && (
        <ReceiptPrintPreviewModal
          isOpen={Boolean(receiptModal)}
          onClose={() => {
            setReceiptModal(null);
            setThermalPrintState(null);
          }}
          saleData={receiptModal}
          initialPrinter={mappedPrinter}
          locations={locations}
          currentLocationId={posLocationId}
          onPrinterChanged={(newPrinter) => {
            setMappedPrinter(newPrinter);
          }}
          onPrintSuccess={(msg) => {
            setFeedback({ type: 'ok', msg });
          }}
        />
      )}

      {/* Split Payment Checkout Modal */}
      {showSplitModal && (
        <SplitPaymentModal
          isOpen={showSplitModal}
          onClose={() => setShowSplitModal(false)}
          orderTotal={cartTotal}
          initialRows={paymentRows}
          submitting={submitting}
          onApply={(rows) => setPaymentRows(rows)}
          onChargeNow={(rows) => {
            setPaymentRows(rows);
            void handleCheckout(rows);
          }}
        />
      )}

      {/* Customer Mobile Digital Receipt Preview Overlay */}
      {previewDigitalReceipt && (
        <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-100 dark:bg-slate-950">
          <PublicDigitalReceiptView
            receiptData={previewDigitalReceipt}
            onClosePreview={() => setPreviewDigitalReceipt(null)}
          />
        </div>
      )}

      {/* Refund Authorization Modal */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 p-5 space-y-4 border border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              Authorize Refund — {refundTarget.receipt_number}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Refunding {formatPHP(refundTarget.total_amount)} will preserve the audit trail, watermark the receipt as REFUNDED, and automatically post a reversing Journal Entry.
            </p>

            {needsSupervisorPin && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/35 p-3 space-y-2.5">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-amber-900 dark:text-amber-200">
                    <p className="font-semibold">Manager / Supervisor / Owner / System Admin PIN Required</p>
                    <p className="opacity-90">
                      Signed in as {user.fullName} ({user.roleName}). Enter an authorizing Shift PIN to confirm this refund.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Authorizing User
                  </label>
                  <select
                    value={refundAuthorizerId}
                    onChange={(e) => setRefundAuthorizerId(e.target.value)}
                    disabled={loadingAuthorizers}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Any Manager / Supervisor / Owner / Admin (Auto-Match PIN)</option>
                    {refundAuthorizers.map((op) => (
                      <option key={op.id} value={op.id} disabled={!op.has_pin || op.is_locked}>
                        {op.full_name} · {op.role_name}
                        {!op.has_pin ? ' (No PIN set)' : op.is_locked ? ' (Locked)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Authorizer Shift PIN (4–6 digits)
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      autoComplete="off"
                      placeholder="Enter 4–6 digit Shift PIN"
                      value={refundPin}
                      onChange={(e) => setRefundPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs font-mono tracking-widest text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {!loadingAuthorizers && refundAuthorizers.length > 0 && refundAuthorizers.every((op) => !op.has_pin) && (
                  <p className="text-[11px] text-red-700 dark:text-red-300 font-medium">
                    No Manager, Supervisor, Owner, or System Admin has a Shift PIN set yet. Configure one in Settings &amp; Devices → User Control.
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Refund Reason (for audit log)</label>
              <input
                type="text"
                placeholder="Reason for refund (required for audit log)"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            {refundError && (
              <div className="rounded-lg border border-red-200 dark:border-red-800/80 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
                {refundError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={refundSubmitting}
                onClick={() => {
                  setRefundTarget(null);
                  setRefundPin('');
                  setRefundAuthorizerId('');
                  setRefundError('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={refundSubmitting || (needsSupervisorPin && !/^\d{4,6}$/.test(refundPin.trim()))}
                onClick={handleRefund}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {refundSubmitting ? 'Verifying & Refunding...' : 'Confirm Refund'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

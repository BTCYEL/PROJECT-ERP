import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  MapPin,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Store,
  Truck,
  Utensils,
  Boxes,
  Wrench,
} from 'lucide-react';
import { apiFetch, formatPHP } from '../lib/api.ts';
import {
  findBomLocationConflicts,
  formatLocationScopeSummary,
  isItemApplicableToLocation,
  LocationScope,
  normalizeLocationApplicability,
  SimpleLocationLike,
} from '../lib/locationApplicability.ts';
import { AuthUser, PERMISSIONS } from '../types/erp.ts';

interface ApplicabilityDraft {
  locationScope: LocationScope;
  applicableLocationIds: string[];
}

interface Props {
  currentUser: AuthUser;
  onSaved?: () => Promise<void> | void;
}

export function CatalogLocationSettingsPanel({ currentUser, onSaved }: Props) {
  const canEditProducts =
    currentUser.roleCode === 'SUPER_ADMIN' ||
    currentUser.roleCode === 'BUSINESS_OWNER' ||
    currentUser.roleCode === 'OPERATIONS_MANAGER' ||
    currentUser.roleCode === 'FOOD_TRUCK_MANAGER' ||
    currentUser.permissions.includes(PERMISSIONS.PRODUCT_MANAGE);

  const canEditIngredients =
    currentUser.roleCode === 'SUPER_ADMIN' ||
    currentUser.roleCode === 'BUSINESS_OWNER' ||
    currentUser.roleCode === 'OPERATIONS_MANAGER' ||
    currentUser.roleCode === 'FOOD_TRUCK_MANAGER' ||
    currentUser.permissions.includes(PERMISSIONS.INVENTORY_ADJUST) ||
    currentUser.permissions.includes(PERMISSIONS.PRODUCT_MANAGE);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [locations, setLocations] = useState<SimpleLocationLike[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [inventoryItems, setInventoryItems] = useState<any[]>([]);

  const [activeCatalogTab, setActiveCatalogTab] = useState<'PRODUCTS' | 'INGREDIENTS'>(() =>
    canEditProducts ? 'PRODUCTS' : 'INGREDIENTS',
  );
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [itemTypeFilter, setItemTypeFilter] = useState('ALL');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'ALL_LOCS' | 'CUSTOM' | 'PAUSED'>('ALL');

  const [productDrafts, setProductDrafts] = useState<Record<string, ApplicabilityDraft>>({});
  const [ingredientDrafts, setIngredientDrafts] = useState<Record<string, ApplicabilityDraft>>({});
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, boolean>>({});

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setErr('');
      const res = await apiFetch<{
        locations: SimpleLocationLike[];
        products: any[];
        inventoryItems: any[];
      }>('/settings/location-applicability');
      const locs = Array.isArray(res.locations) ? res.locations : [];
      const sortedLocs = [...locs].sort((a, b) => {
        const aType = String(a.type || '').toUpperCase();
        const bType = String(b.type || '').toUpperCase();
        const aTruck = aType === 'FOOD_TRUCK' || aType === 'TRUCK' ? 0 : 1;
        const bTruck = bType === 'FOOD_TRUCK' || bType === 'TRUCK' ? 0 : 1;
        if (aTruck !== bTruck) return aTruck - bTruck;
        return String(a.name).localeCompare(String(b.name));
      });
      setLocations(sortedLocs);
      setProducts(Array.isArray(res.products) ? res.products : []);
      setInventoryItems(Array.isArray(res.inventoryItems) ? res.inventoryItems : []);
      setProductDrafts({});
      setIngredientDrafts({});
      setSelectedRowIds({});
    } catch (e: any) {
      setErr(e?.message || 'Unable to load product and ingredient location rules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const allLocationIds = useMemo(() => locations.map((l) => l.id), [locations]);
  const truckLocationIds = useMemo(
    () =>
      locations
        .filter((l) => {
          const t = String(l.type || '').toUpperCase();
          return t === 'FOOD_TRUCK' || t === 'TRUCK';
        })
        .map((l) => l.id),
    [locations],
  );
  const commissaryLocationIds = useMemo(
    () =>
      locations
        .filter((l) => {
          const t = String(l.type || '').toUpperCase();
          return t !== 'FOOD_TRUCK' && t !== 'TRUCK';
        })
        .map((l) => l.id),
    [locations],
  );

  const getProductRule = useCallback(
    (p: any): ApplicabilityDraft => {
      if (productDrafts[p.id]) return productDrafts[p.id];
      return normalizeLocationApplicability(p);
    },
    [productDrafts],
  );

  const getIngredientRule = useCallback(
    (item: any): ApplicabilityDraft => {
      if (ingredientDrafts[item.id]) return ingredientDrafts[item.id];
      return normalizeLocationApplicability(item);
    },
    [ingredientDrafts],
  );

  const effectiveProducts = useMemo(
    () =>
      products.map((p) => {
        const rule = getProductRule(p);
        return {
          ...p,
          location_scope: rule.locationScope,
          applicable_location_ids: rule.applicableLocationIds,
        };
      }),
    [products, getProductRule],
  );

  const effectiveIngredients = useMemo(
    () =>
      inventoryItems.map((it) => {
        const rule = getIngredientRule(it);
        return {
          ...it,
          location_scope: rule.locationScope,
          applicable_location_ids: rule.applicableLocationIds,
        };
      }),
    [inventoryItems, getIngredientRule],
  );

  const bomConflicts = useMemo(
    () => findBomLocationConflicts(effectiveProducts, effectiveIngredients, locations),
    [effectiveProducts, effectiveIngredients, locations],
  );

  const productCategories = useMemo(() => {
    const names = Array.from(new Set(products.map((p) => String(p.category_name || 'Uncategorized')))).sort();
    return names;
  }, [products]);

  const customProductsCount = useMemo(
    () => effectiveProducts.filter((p) => p.location_scope === 'SPECIFIC').length,
    [effectiveProducts],
  );

  const customIngredientsCount = useMemo(
    () => effectiveIngredients.filter((it) => it.location_scope === 'SPECIFIC').length,
    [effectiveIngredients],
  );

  const pendingProductUpdates = useMemo(() => {
    const list: Array<{ targetType: 'PRODUCT'; id: string; locationScope: LocationScope; applicableLocationIds: string[] }> = [];
    for (const p of products) {
      const draft = productDrafts[p.id];
      if (!draft) continue;
      const orig = normalizeLocationApplicability(p);
      const sameScope = draft.locationScope === orig.locationScope;
      const origSet = new Set(orig.applicableLocationIds);
      const sameIds =
        draft.applicableLocationIds.length === orig.applicableLocationIds.length &&
        draft.applicableLocationIds.every((id) => origSet.has(id));
      if (!sameScope || !sameIds) {
        list.push({
          targetType: 'PRODUCT',
          id: p.id,
          locationScope: draft.locationScope,
          applicableLocationIds: draft.applicableLocationIds,
        });
      }
    }
    return list;
  }, [products, productDrafts]);

  const pendingIngredientUpdates = useMemo(() => {
    const list: Array<{ targetType: 'INGREDIENT'; id: string; locationScope: LocationScope; applicableLocationIds: string[] }> = [];
    for (const it of inventoryItems) {
      const draft = ingredientDrafts[it.id];
      if (!draft) continue;
      const orig = normalizeLocationApplicability(it);
      const sameScope = draft.locationScope === orig.locationScope;
      const origSet = new Set(orig.applicableLocationIds);
      const sameIds =
        draft.applicableLocationIds.length === orig.applicableLocationIds.length &&
        draft.applicableLocationIds.every((id) => origSet.has(id));
      if (!sameScope || !sameIds) {
        list.push({
          targetType: 'INGREDIENT',
          id: it.id,
          locationScope: draft.locationScope,
          applicableLocationIds: draft.applicableLocationIds,
        });
      }
    }
    return list;
  }, [inventoryItems, ingredientDrafts]);

  const totalPendingChanges = pendingProductUpdates.length + pendingIngredientUpdates.length;

  const setItemRule = (
    targetType: 'PRODUCT' | 'INGREDIENT',
    id: string,
    nextRule: ApplicabilityDraft,
  ) => {
    const cleanIds =
      nextRule.locationScope === 'ALL'
        ? []
        : Array.from(new Set(nextRule.applicableLocationIds.filter((lid) => allLocationIds.includes(lid))));
    const normalized: ApplicabilityDraft = {
      locationScope: nextRule.locationScope,
      applicableLocationIds: cleanIds,
    };
    if (targetType === 'PRODUCT') {
      setProductDrafts((prev) => ({ ...prev, [id]: normalized }));
    } else {
      setIngredientDrafts((prev) => ({ ...prev, [id]: normalized }));
    }
  };

  const toggleLocationForItem = (
    targetType: 'PRODUCT' | 'INGREDIENT',
    item: any,
    locationId: string,
  ) => {
    const canEdit = targetType === 'PRODUCT' ? canEditProducts : canEditIngredients;
    if (!canEdit) return;
    const current = targetType === 'PRODUCT' ? getProductRule(item) : getIngredientRule(item);

    if (current.locationScope === 'ALL') {
      // Switching from ALL -> SPECIFIC with every location EXCEPT the clicked one checked
      const remaining = allLocationIds.filter((lid) => lid !== locationId);
      setItemRule(targetType, item.id, {
        locationScope: 'SPECIFIC',
        applicableLocationIds: remaining,
      });
      return;
    }

    const exists = current.applicableLocationIds.includes(locationId);
    const nextIds = exists
      ? current.applicableLocationIds.filter((lid) => lid !== locationId)
      : [...current.applicableLocationIds, locationId];
    setItemRule(targetType, item.id, {
      locationScope: 'SPECIFIC',
      applicableLocationIds: nextIds,
    });
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = activeCatalogTab === 'PRODUCTS' ? effectiveProducts : effectiveIngredients;
    return list.filter((row) => {
      if (q) {
        const hay = `${row.name || ''} ${row.sku || ''} ${row.category_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (activeCatalogTab === 'PRODUCTS' && categoryFilter !== 'ALL') {
        if (String(row.category_name || 'Uncategorized') !== categoryFilter) return false;
      }
      if (activeCatalogTab === 'INGREDIENTS' && itemTypeFilter !== 'ALL') {
        if (String(row.item_type || 'RAW_MATERIAL') !== itemTypeFilter) return false;
      }
      if (scopeFilter === 'ALL_LOCS' && row.location_scope !== 'ALL') return false;
      if (scopeFilter === 'CUSTOM' && row.location_scope !== 'SPECIFIC') return false;
      if (
        scopeFilter === 'PAUSED' &&
        !(row.location_scope === 'SPECIFIC' && (!row.applicable_location_ids || row.applicable_location_ids.length === 0))
      ) {
        return false;
      }
      return true;
    });
  }, [activeCatalogTab, effectiveProducts, effectiveIngredients, search, categoryFilter, itemTypeFilter, scopeFilter]);

  const activeSelectionIds = useMemo(
    () => filteredRows.filter((r) => selectedRowIds[`${activeCatalogTab}:${r.id}`]).map((r) => r.id),
    [filteredRows, selectedRowIds, activeCatalogTab],
  );

  const allVisibleSelected =
    filteredRows.length > 0 && filteredRows.every((r) => Boolean(selectedRowIds[`${activeCatalogTab}:${r.id}`]));

  const toggleSelectAllVisible = () => {
    setSelectedRowIds((prev) => {
      const next = { ...prev };
      for (const r of filteredRows) {
        const key = `${activeCatalogTab}:${r.id}`;
        if (allVisibleSelected) delete next[key];
        else next[key] = true;
      }
      return next;
    });
  };

  const applyBulkPreset = (preset: 'ALL_LOCS' | 'TRUCKS_ONLY' | 'COMMISSARY_ONLY' | 'PAUSE_ALL') => {
    const targetType = activeCatalogTab === 'PRODUCTS' ? 'PRODUCT' : 'INGREDIENT';
    const targetIds = activeSelectionIds.length > 0 ? activeSelectionIds : filteredRows.map((r) => r.id);
    if (targetIds.length === 0) return;

    for (const id of targetIds) {
      if (preset === 'ALL_LOCS') {
        setItemRule(targetType, id, { locationScope: 'ALL', applicableLocationIds: [] });
      } else if (preset === 'TRUCKS_ONLY') {
        setItemRule(targetType, id, { locationScope: 'SPECIFIC', applicableLocationIds: truckLocationIds });
      } else if (preset === 'COMMISSARY_ONLY') {
        setItemRule(targetType, id, { locationScope: 'SPECIFIC', applicableLocationIds: commissaryLocationIds });
      } else {
        setItemRule(targetType, id, { locationScope: 'SPECIFIC', applicableLocationIds: [] });
      }
    }
    setMsg(
      `Staged "${preset === 'ALL_LOCS' ? 'All Locations' : preset === 'TRUCKS_ONLY' ? 'Trucks Only' : preset === 'COMMISSARY_ONLY' ? 'Commissary Only' : 'Paused Everywhere'}" for ${targetIds.length} ${activeCatalogTab === 'PRODUCTS' ? 'product(s)' : 'ingredient(s)'}. Click Save Location Rules to apply.`,
    );
  };

  const fixAllBomConflicts = () => {
    if (!canEditIngredients || bomConflicts.length === 0) return;
    const ingMap = new Map(effectiveIngredients.map((it) => [it.id, it]));
    const requiredAddByIng = new Map<string, Set<string>>();

    for (const conflict of bomConflicts) {
      for (const miss of conflict.missingIngredients) {
        if (!requiredAddByIng.has(miss.id)) requiredAddByIng.set(miss.id, new Set());
        requiredAddByIng.get(miss.id)!.add(conflict.locationId);
      }
    }

    let stagedCount = 0;
    for (const [ingId, locIdsToAdd] of requiredAddByIng.entries()) {
      const item = ingMap.get(ingId);
      if (!item) continue;
      const cur = getIngredientRule(item);
      if (cur.locationScope === 'ALL') continue;
      const merged = Array.from(new Set([...cur.applicableLocationIds, ...Array.from(locIdsToAdd)]));
      setItemRule('INGREDIENT', ingId, {
        locationScope: merged.length >= allLocationIds.length ? 'ALL' : 'SPECIFIC',
        applicableLocationIds: merged.length >= allLocationIds.length ? [] : merged,
      });
      stagedCount += 1;
    }

    if (stagedCount > 0) {
      setMsg(`Auto-enabled ${stagedCount} missing recipe ingredient(s) to match active truck menus. Click Save Location Rules to confirm.`);
    }
  };

  const handleSaveChanges = async () => {
    const allUpdates = [...pendingProductUpdates, ...pendingIngredientUpdates];
    if (allUpdates.length === 0) return;

    setErr('');
    setMsg('');
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; updatedProducts: number; updatedIngredients: number }>(
        '/settings/location-applicability',
        {
          method: 'PUT',
          body: JSON.stringify({ updates: allUpdates }),
        },
      );
      setMsg(
        `Saved location rules for ${res.updatedProducts || 0} product(s) and ${res.updatedIngredients || 0} ingredient(s). POS & Inventory views updated immediately.`,
      );
      await loadData();
      await onSaved?.();
    } catch (e: any) {
      setErr(e?.message || 'Unable to save product and ingredient location rules');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200 dark:border-emerald-700/80 text-xs text-emerald-800 dark:text-emerald-300 font-medium flex items-center justify-between gap-3">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg('')} className="text-[11px] underline shrink-0">
            Dismiss
          </button>
        </div>
      )}
      {err && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/80 text-xs text-red-700 dark:text-red-300 font-medium">
          {err}
        </div>
      )}

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Menu Products</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-50">
            {products.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {customProductsCount} with truck-specific rules
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Ingredients &amp; Supplies</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-50">
            {inventoryItems.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {customIngredientsCount} with site-specific rules
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Fleet &amp; Sites</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-50">
            {locations.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {truckLocationIds.length} Truck(s) · {commissaryLocationIds.length} Commissary
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Recipe Integrity Check</p>
          <p
            className={`mt-1 font-mono tabular-nums text-2xl font-semibold ${
              bomConflicts.length > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {bomConflicts.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {bomConflicts.length > 0 ? 'Product/ingredient mismatches' : 'All BOM recipes aligned'}
          </p>
        </div>
      </div>

      {/* BOM Recipe Integrity Guardrail Alert */}
      {bomConflicts.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                  BOM Recipe Dependency Warning ({bomConflicts.length} location mismatch{bomConflicts.length === 1 ? '' : 'es'})
                </h3>
                <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                  The following menu items are enabled on a truck where one or more of their BOM recipe ingredients are marked not applicable. POS deductions and restock alerts need those ingredients enabled at that location.
                </p>
              </div>
            </div>
            {canEditIngredients && (
              <button
                type="button"
                onClick={fixAllBomConflicts}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Wrench className="w-3.5 h-3.5" /> Auto-Enable Missing Ingredients
              </button>
            )}
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {bomConflicts.slice(0, 6).map((c) => (
              <div
                key={`${c.productId}:${c.locationId}`}
                className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-white dark:bg-slate-900 px-3 py-2 text-[11px]"
              >
                <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {c.productName} · <span className="text-amber-700 dark:text-amber-300">{c.locationName}</span>
                </p>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                  Missing: {c.missingIngredients.map((m) => m.name).join(', ')}
                </p>
              </div>
            ))}
          </div>
          {bomConflicts.length > 6 && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              + {bomConflicts.length - 6} more recipe dependency mismatch(es).
            </p>
          )}
        </div>
      )}

      {/* Unsaved Changes Action Bar */}
      {totalPendingChanges > 0 && (
        <div className="rounded-xl border border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <SlidersHorizontal className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-mono">{totalPendingChanges}</strong> unsaved location rule change
              {totalPendingChanges === 1 ? '' : 's'} ({pendingProductUpdates.length} product
              {pendingProductUpdates.length === 1 ? '' : 's'}, {pendingIngredientUpdates.length} ingredient
              {pendingIngredientUpdates.length === 1 ? '' : 's'})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setProductDrafts({});
                setIngredientDrafts({});
                setMsg('Reverted unsaved location rule edits.');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 dark:border-slate-400 px-3 py-1.5 text-xs font-medium hover:bg-white/10 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Discard
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveChanges}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Saving Rules...' : 'Save Location Rules'}
            </button>
          </div>
        </div>
      )}

      {/* Matrix Card */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {/* Top Control Bar */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setActiveCatalogTab('PRODUCTS');
                  setSelectedRowIds({});
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeCatalogTab === 'PRODUCTS'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Utensils className="w-3.5 h-3.5" /> Menu Products ({products.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveCatalogTab('INGREDIENTS');
                  setSelectedRowIds({});
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeCatalogTab === 'INGREDIENTS'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Boxes className="w-3.5 h-3.5" /> Ingredients &amp; Stock ({inventoryItems.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeSelectionIds.length > 0
                  ? `Bulk apply to ${activeSelectionIds.length} selected:`
                  : `Bulk apply to ${filteredRows.length} shown:`}
              </span>
              <button
                type="button"
                disabled={activeCatalogTab === 'PRODUCTS' ? !canEditProducts : !canEditIngredients}
                onClick={() => applyBulkPreset('ALL_LOCS')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                All Locations
              </button>
              {truckLocationIds.length > 0 && (
                <button
                  type="button"
                  disabled={activeCatalogTab === 'PRODUCTS' ? !canEditProducts : !canEditIngredients}
                  onClick={() => applyBulkPreset('TRUCKS_ONLY')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Trucks Only
                </button>
              )}
              {commissaryLocationIds.length > 0 && (
                <button
                  type="button"
                  disabled={activeCatalogTab === 'PRODUCTS' ? !canEditProducts : !canEditIngredients}
                  onClick={() => applyBulkPreset('COMMISSARY_ONLY')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Commissary Only
                </button>
              )}
              <button
                type="button"
                disabled={activeCatalogTab === 'PRODUCTS' ? !canEditProducts : !canEditIngredients}
                onClick={() => applyBulkPreset('PAUSE_ALL')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Pause Selected
              </button>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeCatalogTab === 'PRODUCTS'
                    ? 'Search products by name, SKU, or category...'
                    : 'Search ingredients by name or SKU...'
                }
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            {activeCatalogTab === 'PRODUCTS' ? (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value="ALL">All Categories</option>
                {productCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={itemTypeFilter}
                onChange={(e) => setItemTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value="ALL">All Item Types</option>
                <option value="RAW_MATERIAL">Raw Materials</option>
                <option value="PACKAGING">Packaging</option>
                <option value="FINISHED_GOOD">Finished Goods</option>
              </select>
            )}

            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as any)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
            >
              <option value="ALL">All Rule Modes</option>
              <option value="ALL_LOCS">All Locations (Default)</option>
              <option value="CUSTOM">Custom Truck Rules</option>
              <option value="PAUSED">Paused (No Locations)</option>
            </select>

            {totalPendingChanges > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveChanges}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : `Save (${totalPendingChanges})`}
              </button>
            )}
          </div>
        </div>

        {/* Matrix Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-3 w-9">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    aria-label="Select all visible rows"
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                </th>
                <th className="p-3 font-medium min-w-[210px]">
                  {activeCatalogTab === 'PRODUCTS' ? 'Product & Category' : 'Ingredient / Supply SKU'}
                </th>
                <th className="p-3 font-medium min-w-[160px]">Rule Mode</th>
                {locations.map((loc) => {
                  const t = String(loc.type || '').toUpperCase();
                  const isTruck = t === 'FOOD_TRUCK' || t === 'TRUCK';
                  return (
                    <th key={loc.id} className="p-3 font-medium text-center min-w-[125px]">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1 text-slate-800 dark:text-slate-100 font-semibold">
                          {isTruck ? <Truck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> : <Store className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />}
                          {loc.name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {loc.code || (isTruck ? 'TRUCK' : 'SITE')}
                        </span>
                      </div>
                    </th>
                  );
                })}
                <th className="p-3 font-medium min-w-[140px]">Coverage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={4 + locations.length} className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No matching {activeCatalogTab === 'PRODUCTS' ? 'products' : 'ingredients'} found.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const targetType = activeCatalogTab === 'PRODUCTS' ? 'PRODUCT' : 'INGREDIENT';
                  const isEditable = targetType === 'PRODUCT' ? canEditProducts : canEditIngredients;
                  const isDraftModified =
                    targetType === 'PRODUCT' ? Boolean(productDrafts[row.id]) : Boolean(ingredientDrafts[row.id]);
                  const selKey = `${activeCatalogTab}:${row.id}`;
                  const scope: LocationScope = row.location_scope === 'SPECIFIC' ? 'SPECIFIC' : 'ALL';

                  return (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                        isDraftModified ? 'bg-amber-50/40 dark:bg-amber-950/15' : ''
                      }`}
                    >
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedRowIds[selKey])}
                          onChange={() =>
                            setSelectedRowIds((prev) => ({
                              ...prev,
                              [selKey]: !prev[selKey],
                            }))
                          }
                          aria-label={`Select ${row.name}`}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-slate-50 truncate">{row.name}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                              {row.sku} ·{' '}
                              {activeCatalogTab === 'PRODUCTS'
                                ? `${row.category_name || 'Menu'} · ${formatPHP(row.base_price)}`
                                : `${String(row.item_type || 'RAW_MATERIAL').replace('_', ' ')} (${row.uom_code || 'unit'})`}
                            </p>
                          </div>
                          {isDraftModified && (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                              Edited
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <select
                          disabled={!isEditable}
                          value={scope}
                          onChange={(e) => {
                            const nextScope = e.target.value === 'SPECIFIC' ? 'SPECIFIC' : 'ALL';
                            if (nextScope === 'ALL') {
                              setItemRule(targetType, row.id, { locationScope: 'ALL', applicableLocationIds: [] });
                            } else {
                              setItemRule(targetType, row.id, {
                                locationScope: 'SPECIFIC',
                                applicableLocationIds:
                                  row.location_scope === 'SPECIFIC' ? row.applicable_location_ids || [] : allLocationIds,
                              });
                            }
                          }}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50"
                        >
                          <option value="ALL">All Locations (Default)</option>
                          <option value="SPECIFIC">Selected Locations Only</option>
                        </select>
                      </td>
                      {locations.map((loc) => {
                        const enabled = isItemApplicableToLocation(row, loc.id);
                        return (
                          <td key={loc.id} className="p-3 text-center">
                            <button
                              type="button"
                              disabled={!isEditable}
                              onClick={() => toggleLocationForItem(targetType, row, loc.id)}
                              title={
                                enabled
                                  ? `${row.name} is applicable at ${loc.name}. Click to disable.`
                                  : `${row.name} is NOT applicable at ${loc.name}. Click to enable.`
                              }
                              className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                enabled
                                  ? 'border-emerald-200 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                              } disabled:opacity-50`}
                            >
                              {enabled ? <Check className="w-3 h-3" /> : <span className="w-3 h-3 inline-block text-center">–</span>}
                              {enabled ? 'Active' : 'Off'}
                            </button>
                          </td>
                        );
                      })}
                      <td className="p-3 text-[11px]">
                        <span
                          className={`font-medium ${
                            row.location_scope === 'ALL'
                              ? 'text-slate-700 dark:text-slate-200'
                              : (row.applicable_location_ids || []).length === 0
                                ? 'text-red-600 dark:text-red-300'
                                : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {formatLocationScopeSummary(row, locations)}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Operational Suggestions Footer */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 grid md:grid-cols-3 gap-4 text-xs">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-50">Default = All Locations</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              Items on &ldquo;All Locations&rdquo; automatically appear on newly launched food trucks. Only switch to &ldquo;Selected Locations Only&rdquo; for truck-exclusive specials or commissary-only bulk ingredients.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <MapPin className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-50">Commissary vs. Truck Split</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              Set raw bulk spices or prep-only marinades to <strong>Commissary Only</strong> so truck cashiers only count truck-ready stock during physical shift counts.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <Wrench className="w-4 h-4 text-slate-700 dark:text-slate-200 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-50">BOM Dependency Guardrail</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              If a burger or skewer is active on Truck 01, all its recipe ingredients stay flagged until enabled for Truck 01, preventing silent inventory deduction mismatches.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

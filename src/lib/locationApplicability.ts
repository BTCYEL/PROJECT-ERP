export type LocationScope = 'ALL' | 'SPECIFIC';

export interface LocationApplicabilityRecord {
  locationScope: LocationScope;
  applicableLocationIds: string[];
}

export interface SimpleLocationLike {
  id: string;
  name: string;
  code?: string;
  type?: string;
}

export interface BomLocationConflict {
  productId: string;
  productName: string;
  productSku: string;
  locationId: string;
  locationName: string;
  missingIngredients: Array<{
    id: string;
    name: string;
    sku: string;
  }>;
}

function parseLocationIdList(rawList: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(rawList)) {
    list = rawList;
  } else if (typeof rawList === 'string' && rawList.trim()) {
    try {
      const parsed = JSON.parse(rawList);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const entry of list) {
    const id = String(entry || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
    if (clean.length >= 25) break;
  }
  return clean;
}

export function normalizeLocationApplicability(
  raw: any,
  validLocationIds?: Set<string>,
): LocationApplicabilityRecord {
  const rawScope = String(raw?.locationScope ?? raw?.location_scope ?? 'ALL')
    .trim()
    .toUpperCase();
  const locationScope: LocationScope = rawScope === 'SPECIFIC' ? 'SPECIFIC' : 'ALL';
  if (locationScope === 'ALL') {
    return { locationScope: 'ALL', applicableLocationIds: [] };
  }
  const rawIds =
    raw?.applicableLocationIds ??
    raw?.applicable_location_ids ??
    raw?.applicable_location_ids_json ??
    [];
  let ids = parseLocationIdList(rawIds);
  if (validLocationIds && validLocationIds.size > 0) {
    ids = ids.filter((id) => validLocationIds.has(id));
  }
  return {
    locationScope: 'SPECIFIC',
    applicableLocationIds: ids,
  };
}

export function isItemApplicableToLocation(item: any, locationId?: string | null): boolean {
  const cleanLoc = String(locationId || '').trim();
  if (!cleanLoc || cleanLoc === 'ALL') return true;
  const { locationScope, applicableLocationIds } = normalizeLocationApplicability(item);
  if (locationScope !== 'SPECIFIC') return true;
  return applicableLocationIds.includes(cleanLoc);
}

export function formatLocationScopeSummary(
  item: any,
  locations: SimpleLocationLike[],
): string {
  const { locationScope, applicableLocationIds } = normalizeLocationApplicability(item);
  if (locationScope !== 'SPECIFIC') {
    return `All Locations (${locations.length})`;
  }
  if (applicableLocationIds.length === 0) {
    return 'Paused (No Locations)';
  }
  const locMap = new Map(locations.map((l) => [l.id, l.name]));
  const names = applicableLocationIds.map((id) => locMap.get(id)).filter(Boolean) as string[];
  if (names.length === 0) {
    return `${applicableLocationIds.length} Selected`;
  }
  if (names.length <= 2) {
    return names.join(', ');
  }
  return `${names.length} of ${locations.length} Locations`;
}

export function findBomLocationConflicts(
  products: any[],
  inventoryItems: any[],
  locations: SimpleLocationLike[],
): BomLocationConflict[] {
  const itemMap = new Map<string, any>(inventoryItems.map((it) => [it.id, it]));
  const conflicts: BomLocationConflict[] = [];

  for (const prod of products || []) {
    const reqIngIds = new Set<string>();
    for (const ri of prod?.recipe?.ingredients || []) {
      const id = String(ri?.inventory_item_id || ri?.inventoryItemId || '').trim();
      if (id) reqIngIds.add(id);
    }
    for (const mod of prod?.modifiers || []) {
      const id = String(mod?.inventory_item_id || mod?.inventoryItemId || '').trim();
      if (id) reqIngIds.add(id);
    }
    if (reqIngIds.size === 0) continue;

    for (const loc of locations) {
      if (!isItemApplicableToLocation(prod, loc.id)) continue;
      const missingIngredients: Array<{ id: string; name: string; sku: string }> = [];
      for (const ingId of reqIngIds) {
        const ing = itemMap.get(ingId);
        if (!ing) continue;
        if (!isItemApplicableToLocation(ing, loc.id)) {
          missingIngredients.push({
            id: ing.id,
            name: ing.name || 'Ingredient',
            sku: ing.sku || '',
          });
        }
      }
      if (missingIngredients.length > 0) {
        conflicts.push({
          productId: prod.id,
          productName: prod.name || 'Product',
          productSku: prod.sku || '',
          locationId: loc.id,
          locationName: loc.name,
          missingIngredients,
        });
      }
    }
  }

  return conflicts;
}

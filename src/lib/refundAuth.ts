export const REFUND_AUTHORIZER_ROLE_CODES = new Set([
  'SUPER_ADMIN',
  'BUSINESS_OWNER',
  'OPERATIONS_MANAGER',
  'FOOD_TRUCK_MANAGER',
  'FINANCE_MANAGER',
  'INVENTORY_MANAGER',
  'HR_MANAGER',
  'SUPERVISOR',
]);

export function isRefundAuthorizerRole(roleCode?: string | null, roleName?: string | null): boolean {
  const code = String(roleCode || '').trim().toUpperCase();
  const name = String(roleName || '').trim();
  if (code === 'CASHIER' || code === 'KITCHEN_STAFF') return false;
  if (REFUND_AUTHORIZER_ROLE_CODES.has(code)) return true;
  return /(manager|supervisor|owner|admin)/i.test(`${code} ${name}`);
}

export function requiresRefundSupervisorPin(
  user?: {
    roleCode?: string | null;
    roleName?: string | null;
    permissions?: string[];
  } | null,
): boolean {
  if (!user) return true;
  const code = String(user.roleCode || '').trim().toUpperCase();
  if (code === 'CASHIER' || code === 'KITCHEN_STAFF') return true;
  return !isRefundAuthorizerRole(user.roleCode, user.roleName);
}

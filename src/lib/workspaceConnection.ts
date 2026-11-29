import { AuthUser } from '../types/erp.ts';

export type WorkspaceConnectionMode = 'PAIRED_ONLY' | 'AUTO_CONNECT';

export interface WorkspaceConnectionConfigPayload {
  connectionMode: WorkspaceConnectionMode;
  defaultStationEmail?: string;
  defaultLocationId?: string;
  newAccessKey?: string;
}

export function normalizeWorkspaceConnectionMode(raw: unknown): WorkspaceConnectionMode {
  return String(raw || '').trim().toUpperCase() === 'AUTO_CONNECT' ? 'AUTO_CONNECT' : 'PAIRED_ONLY';
}

export function isSuperAdminRole(roleCode?: string | null): boolean {
  return String(roleCode || '').trim().toUpperCase() === 'SUPER_ADMIN';
}

export function canModifyWorkspaceConnectionConfig(user?: Pick<AuthUser, 'roleCode'> | null): boolean {
  return isSuperAdminRole(user?.roleCode);
}

export function shouldEnableTerminalModeForConnection(params: {
  connectionMode?: WorkspaceConnectionMode | null;
  localDevicePaired?: boolean;
  envForced?: boolean;
  urlParamOverride?: 'true' | 'false' | null;
}): boolean {
  if (params.envForced) return true;
  if (params.connectionMode === 'AUTO_CONNECT') return true;
  if (params.urlParamOverride === 'true') return true;
  if (params.urlParamOverride === 'false') return false;
  return Boolean(params.localDevicePaired);
}

import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export const APP_ICON_IDS = ['classic', 'nebula', 'minimal', 'layer', 'orbit', 'infinity'] as const;
export type AppIconId = typeof APP_ICON_IDS[number];

export function isAppIconId(value: unknown): value is AppIconId {
  return APP_ICON_IDS.some(id => id === value);
}

const operationStatuses = {
  readState: ['ready', 'unsupported', 'unavailable', 'policyBlocked', 'recoveryRequired'],
  applyIcon: ['applied', 'unchanged', 'invalidIdentity', 'persistenceFailed', 'verificationFailed',
    'recoveryRequired', 'unavailable', 'policyBlocked', 'unsupported'],
  reconcile: ['ready', 'reconciled', 'repaired', 'recoveryBlocked', 'persistenceFailed',
    'verificationFailed', 'unavailable', 'policyBlocked', 'unsupported'],
} as const;

type Operation = keyof typeof operationStatuses;
type Status<T extends Operation> = typeof operationStatuses[T][number];
export type AppIconResult<T extends Operation> = {
  status: Status<T>;
  activeId: AppIconId | null;
  canSwitch: boolean;
};

export type AppIconNative = {
  readState: () => Promise<AppIconResult<'readState'>>;
  applyIcon: (id: AppIconId) => Promise<AppIconResult<'applyIcon'>>;
  reconcile: () => Promise<AppIconResult<'reconcile'>>;
};

type RawAppIconNative = {
  readState: () => Promise<unknown>;
  applyIcon: (id: AppIconId) => Promise<unknown>;
  reconcile: () => Promise<unknown>;
};

function validate<T extends Operation>(method: T, value: unknown): AppIconResult<T> {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid launcher response');
  const { status, activeId, canSwitch } = value as Record<string, unknown>;
  const ready = status === 'ready' || status === 'unchanged' || status === 'reconciled';
  const verified = ready || status === 'applied' || status === 'repaired';
  if (!(operationStatuses[method] as readonly unknown[]).includes(status)
      || (activeId !== null && !isAppIconId(activeId))
      || typeof canSwitch !== 'boolean'
      || (verified && activeId === null)
      || (ready && !canSwitch)
      || (!verified && canSwitch)) {
    throw new Error('Invalid launcher response');
  }
  return { status: status as Status<T>, activeId, canSwitch };
}

export function adaptAppIconNative(raw: RawAppIconNative | null): AppIconNative | null {
  if (!raw || typeof raw.readState !== 'function'
      || typeof raw.applyIcon !== 'function' || typeof raw.reconcile !== 'function') return null;
  return {
    readState: async () => validate('readState', await raw.readState()),
    applyIcon: async id => validate('applyIcon', await raw.applyIcon(id)),
    reconcile: async () => validate('reconcile', await raw.reconcile()),
  };
}

export type AppIconCapability =
  | { kind: 'unsupported' | 'unavailable' }
  | { kind: 'supported'; native: AppIconNative };

export function resolveAppIconCapability(
  platform = Platform.OS as string,
  version = Platform.Version,
  load = () => requireOptionalNativeModule<RawAppIconNative>('OrionAppIcon'),
): AppIconCapability {
  if (platform !== 'android') return { kind: 'unavailable' };
  const api = Number(version);
  if (!Number.isInteger(api) || api < 24) return { kind: 'unavailable' };
  if (api < 33) return { kind: 'unsupported' };
  try {
    const native = adaptAppIconNative(load());
    return native ? { kind: 'supported', native } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

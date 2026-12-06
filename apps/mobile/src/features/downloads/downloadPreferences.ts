import type {
  MobileDownloadDestinationModeV1,
  MobileDownloadPreferencesV1,
  MobileDownloadQualityV1,
  MobileDownloadStorageTargetV1,
  MobileDownloadSubtitleLimitV1,
  MobileDownloadSubtitlePreferenceV1,
} from '@orion/shared/types';
import { mmkvStorageAdapter } from '../../services/storageAdapter';
import { normalizeMobileDownloadStorageTargetV1 } from './contracts';

export const MOBILE_DOWNLOAD_PREFERENCES_KEY_V1 = 'orion.mobile.downloads.preferences.v1';

type PreferenceListener = (preferences: MobileDownloadPreferencesV1) => void;
const listeners = new Set<PreferenceListener>();

export const DEFAULT_MOBILE_DOWNLOAD_PREFERENCES_V1: MobileDownloadPreferencesV1 = Object.freeze({
  schemaVersion: 1,
  defaultDestination: 'orion-library',
  libraryStorageTarget: null,
  deviceStorageTarget: null,
  preferredQuality: 'best',
  subtitlePreference: 'preferred',
  maximumSubtitlesPerDownload: 2,
});

function defaults(): MobileDownloadPreferencesV1 {
  return { ...DEFAULT_MOBILE_DOWNLOAD_PREFERENCES_V1, libraryStorageTarget: null, deviceStorageTarget: null };
}

const qualities = new Set<MobileDownloadQualityV1>(['best', '1080p', '720p', '480p']);

export function normalizeMobileDownloadPreferencesV1(value: unknown): MobileDownloadPreferencesV1 {
  if (!value || typeof value !== 'object' || (value as { schemaVersion?: unknown }).schemaVersion !== 1) {
    return defaults();
  }
  const input = value as Partial<MobileDownloadPreferencesV1>;
  const normalizedDeviceStorageTarget = normalizeMobileDownloadStorageTargetV1(input.deviceStorageTarget);
  const deviceStorageTarget = normalizedDeviceStorageTarget?.mode === 'device-storage' &&
    normalizedDeviceStorageTarget.writable && normalizedDeviceStorageTarget.persistedPermission && normalizedDeviceStorageTarget.targetId
    ? normalizedDeviceStorageTarget
    : null;
  const normalizedLibraryStorageTarget = normalizeMobileDownloadStorageTargetV1(input.libraryStorageTarget);
  const explicitLibraryStorageTarget = normalizedLibraryStorageTarget?.mode === 'user-folder' &&
    normalizedLibraryStorageTarget.writable && normalizedLibraryStorageTarget.persistedPermission && normalizedLibraryStorageTarget.targetId
    ? normalizedLibraryStorageTarget
    : null;
  // P10.4 stored the same opaque SAF registry handle under Device Storage.
  // Rewrap it for the logical-library model; native validates the handle before use.
  const libraryStorageTarget = explicitLibraryStorageTarget || (deviceStorageTarget ? {
    ...deviceStorageTarget,
    mode: 'user-folder' as const,
  } : null);
  const defaultDestination: MobileDownloadDestinationModeV1 =
    input.defaultDestination === 'device-storage' && deviceStorageTarget
      ? 'device-storage'
      : 'orion-library';
  return {
    schemaVersion: 1,
    defaultDestination,
    libraryStorageTarget,
    deviceStorageTarget,
    preferredQuality: qualities.has(input.preferredQuality as MobileDownloadQualityV1)
      ? input.preferredQuality as MobileDownloadQualityV1
      : 'best',
    subtitlePreference: input.subtitlePreference === 'none' ? 'none' : 'preferred',
    maximumSubtitlesPerDownload: input.maximumSubtitlesPerDownload === 0 || input.maximumSubtitlesPerDownload === 1
      ? input.maximumSubtitlesPerDownload
      : DEFAULT_MOBILE_DOWNLOAD_PREFERENCES_V1.maximumSubtitlesPerDownload,
  };
}

export function getMobileDownloadPreferencesV1(): MobileDownloadPreferencesV1 {
  try {
    const raw = mmkvStorageAdapter.get(MOBILE_DOWNLOAD_PREFERENCES_KEY_V1);
    const parsed = raw ? JSON.parse(raw) : null;
    return normalizeMobileDownloadPreferencesV1(parsed);
  } catch {
    return defaults();
  }
}

function persist(preferences: MobileDownloadPreferencesV1): MobileDownloadPreferencesV1 {
  const normalized = normalizeMobileDownloadPreferencesV1(preferences);
  mmkvStorageAdapter.set(MOBILE_DOWNLOAD_PREFERENCES_KEY_V1, JSON.stringify(normalized));
  for (const listener of listeners) listener(normalized);
  return normalized;
}

export function setMobileDownloadDefaultDestinationV1(
  defaultDestination: MobileDownloadDestinationModeV1,
): MobileDownloadPreferencesV1 {
  return persist({ ...getMobileDownloadPreferencesV1(), defaultDestination });
}

export function setMobileDownloadPreferredQualityV1(
  preferredQuality: MobileDownloadQualityV1,
): MobileDownloadPreferencesV1 {
  return persist({ ...getMobileDownloadPreferencesV1(), preferredQuality });
}

export function setMobileDownloadSubtitlePreferenceV1(
  subtitlePreference: MobileDownloadSubtitlePreferenceV1,
): MobileDownloadPreferencesV1 {
  return persist({ ...getMobileDownloadPreferencesV1(), subtitlePreference });
}

export function setMobileDownloadMaximumSubtitlesPerDownloadV1(
  maximumSubtitlesPerDownload: MobileDownloadSubtitleLimitV1,
): MobileDownloadPreferencesV1 {
  return persist({ ...getMobileDownloadPreferencesV1(), maximumSubtitlesPerDownload });
}

export function setMobileDownloadDeviceStorageTargetV1(
  deviceStorageTarget: MobileDownloadStorageTargetV1 | null,
): MobileDownloadPreferencesV1 {
  const current = getMobileDownloadPreferencesV1();
  return persist({
    ...current,
    defaultDestination: deviceStorageTarget ? current.defaultDestination : 'orion-library',
    deviceStorageTarget,
  });
}

export function setMobileDownloadLibraryStorageTargetV1(
  libraryStorageTarget: MobileDownloadStorageTargetV1 | null,
): MobileDownloadPreferencesV1 {
  const current = getMobileDownloadPreferencesV1();
  return persist({
    ...current,
    defaultDestination: 'orion-library',
    libraryStorageTarget,
  });
}

export function subscribeMobileDownloadPreferencesV1(listener: PreferenceListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

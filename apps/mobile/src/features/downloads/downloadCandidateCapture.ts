import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { getRegisteredSource } from '@orion/shared/sources';
import type {
  MobileDownloadCandidatePreflightV1,
  MobileDownloadCandidateV1,
  MobileDownloadExpiryV1,
  MobileDownloadHlsAudioV1,
  MobileDownloadHlsEvidenceV1,
  MobileDownloadHlsVariantV1,
  MobileDownloadManifestKindV1,
  MobileDownloadMediaIdentityV1,
  MobileDownloadPreflightStateV1,
  MobileDownloadProtectionV1,
  MobileDownloadQualityV1,
  MobileDownloadReachabilityV1,
  MobileDownloadStorageRequirementV1,
} from '@orion/shared/types';

const EVENT_NAME = 'OrionDownloadCandidate';
const MAX_REASON_LENGTH = 180;
const SOURCE_RESOLUTION_RETENTION_MS = 4 * 60_000;

/** Preparation capture never grants descriptor download eligibility. */
export function isMobileDownloadSourceAllowedV1(sourceId: string): boolean {
  const source = getRegisteredSource(sourceId);
  return source?.supportsDownloads === true && source.releaseStatus !== 'disabled' && !source.quarantined;
}

const MANIFEST_KINDS = new Set<MobileDownloadManifestKindV1>(['direct', 'hls', 'dash', 'extensionless', 'unknown']);
const RESOLVED_MANIFEST_KINDS = new Set<MobileDownloadCandidatePreflightV1['resolvedManifestKind']>(['direct', 'hls', 'dash', 'unknown']);
const EXPIRY_STATES = new Set<MobileDownloadExpiryV1>(['stable', 'session', 'time-bounded', 'expired', 'unknown']);
const PROTECTION_STATES = new Set<MobileDownloadProtectionV1>(['clear', 'unknown', 'protected']);
const PREFLIGHT_STATES = new Set<MobileDownloadPreflightStateV1>([
  'checking',
  'ready',
  'unsupported',
  'protected',
  'expired',
  'unreachable',
  'action-required',
]);
const REACHABILITY_STATES = new Set<MobileDownloadReachabilityV1>(['reachable', 'unreachable', 'unknown']);
const STORAGE_REQUIREMENT_STATES = new Set<MobileDownloadStorageRequirementV1>(['known', 'unknown']);
const QUALITY_STATES = new Set<MobileDownloadQualityV1>(['best', '1080p', '720p', '480p']);
const HLS_DISCOVERY_GRACE_MS = 1_500;
const HLS_DISCOVERY_MAX_MS = 4_000;
export const HLS_DOWNLOAD_AUDIO_MISSING_MESSAGE = 'Orion could not verify audio and video together for this source and quality. Choose another quality or source.';

interface NativeDownloadCaptureModule {
  bindRequestContext(candidateId: string, jobId: string): Promise<{ ok: boolean; requestContextId?: string | null; expiresAt?: number | null }>;
  releaseSession(sessionId: string): void;
  releaseJobContext(jobId: string): void;
}

interface ActiveCaptureSessionV1 {
  diagnosticOnly?: boolean;
  playbackSessionId: string;
  sourceId: string;
  providerClass: string | null;
  itemKey: string;
  media: MobileDownloadMediaIdentityV1;
}

export interface BeginMobileDownloadCaptureSessionInputV1 extends ActiveCaptureSessionV1 {}

export interface MobileDownloadCandidateSnapshotV1 {
  candidate: MobileDownloadCandidateV1;
  itemKey: string;
}

export interface MobileDownloadRecoveryIntentV1 {
  jobId: string;
  candidateId: string;
  sourceId: string;
  transferKind: 'hls' | 'dash';
  destination: 'orion-library' | 'device-storage';
  media: MobileDownloadMediaIdentityV1;
}

type Listener = (snapshots: readonly MobileDownloadCandidateSnapshotV1[]) => void;

let activeSession: ActiveCaptureSessionV1 | null = null;
let eventSubscription: { remove(): void } | null = null;
let snapshots: MobileDownloadCandidateSnapshotV1[] = [];
interface SourceResolutionIntent {
  method: MobileDownloadTransferMethodV1;
  sourceId: string | null;
  recovery: MobileDownloadRecoveryIntentV1 | null;
  expiresAt: number;
  autoReturnIssued: boolean;
  purpose: 'new-download' | 'context-refresh';
}

let pendingSourceResolution: (SourceResolutionIntent & { itemKey: string; failure: string | null }) | null = null;
const retainedSourceSessions = new Map<string, Set<string>>();
const listeners = new Set<Listener>();
const HLS_AUDIO_QUALIFICATION_FAILURES = new Set([
  'hls-audio-track-missing',
  'hls-primary-media-audio-only',
  'hls-audio-rendition-invalid',
]);
const unsafeDirectFallbackSources = new Set<string>();

function sourcePreparationKey(itemKey: string, sourceId: string): string {
  return `${itemKey}\u0000${sourceId}`;
}

function clearUnsafeDirectFallbacksForItem(itemKey: string): void {
  const prefix = `${itemKey}\u0000`;
  for (const key of Array.from(unsafeDirectFallbackSources)) {
    if (key.startsWith(prefix)) unsafeDirectFallbackSources.delete(key);
  }
}

function nativeModule(): NativeDownloadCaptureModule | null {
  if (Platform.OS !== 'android') return null;
  return NativeModules.OrionDownloadCapture as NativeDownloadCaptureModule | undefined || null;
}

function text(value: unknown, max = 120): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
  return normalized || null;
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function integerNonNegative(value: unknown): number | null {
  const normalized = finiteNonNegative(value);
  return normalized === null ? null : Math.trunc(normalized);
}

function opaqueHlsId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? value : undefined;
}

function hlsHeight(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 16_384 ? value : undefined;
}

function hlsAudio(value: unknown): MobileDownloadHlsAudioV1 {
  return value === 'separate-probed' || value === 'multiplexed' || value === 'audio-only' || value === 'missing'
    ? value : 'unknown';
}

function normalizeHlsEvidence(value: unknown): MobileDownloadHlsEvidenceV1 | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const input = value as Record<string, unknown>;
  const playlistId = opaqueHlsId(input.playlistId);
  if (!playlistId) return undefined;
  if (input.kind === 'media') {
    const audio = hlsAudio(input.audio);
    return {
      kind: 'media',
      playlistId,
      capturedPlaylistId: opaqueHlsId(input.capturedPlaylistId),
      audio: audio === 'separate-probed' ? 'unknown' : audio,
    };
  }
  if (input.kind !== 'master') return undefined;
  const variants = (Array.isArray(input.variants) ? input.variants.slice(0, 24) : []).flatMap((variant: unknown) => {
    const entry = variant && typeof variant === 'object' ? variant as Record<string, unknown> : {};
    const id = opaqueHlsId(entry.playlistId);
    return id ? [{
      playlistId: id,
      variantId: opaqueHlsId(entry.variantId),
      height: hlsHeight(entry.height),
      audioGroupId: opaqueHlsId(entry.audioGroupId),
      requiresAudioCompanion: typeof entry.requiresAudioCompanion === 'boolean' ? entry.requiresAudioCompanion : undefined,
    }] : [];
  });
  const audioRenditions = Array.isArray(input.audioRenditions) ? input.audioRenditions.slice(0, 48).flatMap((rendition: unknown) => {
    const entry = rendition && typeof rendition === 'object' ? rendition as Record<string, unknown> : {};
    const id = opaqueHlsId(entry.playlistId);
    const renditionId = opaqueHlsId(entry.renditionId);
    const audioGroupId = opaqueHlsId(entry.audioGroupId);
    return id && renditionId && audioGroupId ? [{ playlistId: id, renditionId, audioGroupId }] : [];
  }) : undefined;
  const qualities: Partial<Record<MobileDownloadQualityV1, MobileDownloadHlsVariantV1>> = {};
  if (input.qualities && typeof input.qualities === 'object') {
    const paths = input.qualities as Record<string, unknown>;
    for (const quality of QUALITY_STATES) {
      const path = paths[quality];
      if (!path || typeof path !== 'object') continue;
      const entry = path as Record<string, unknown>;
      const id = opaqueHlsId(entry.playlistId);
      const variantId = opaqueHlsId(entry.variantId);
      const audioGroupId = opaqueHlsId(entry.audioGroupId);
      const audioRenditionId = opaqueHlsId(entry.audioRenditionId);
      const audioDeclarationId = opaqueHlsId(entry.audioDeclarationId);
      const variant = variants.find((candidate) => candidate.playlistId === id
        && (audioRenditions === undefined || (variantId && candidate.variantId === variantId
          && candidate.audioGroupId === audioGroupId)));
      if (!id || !variant) continue;
      const companionMatches = audioRenditions?.some((rendition) => rendition.renditionId === audioDeclarationId
        && rendition.playlistId === audioRenditionId && rendition.audioGroupId === audioGroupId);
      const audioCompanion = entry.audioCompanion === 'reachable' && companionMatches ? 'reachable'
        : entry.audioCompanion === 'none' && variant.requiresAudioCompanion === false ? 'none'
          : entry.audioCompanion === 'unverified' ? 'unverified'
            : audioRenditions !== undefined || entry.audioCompanion !== undefined ? 'unavailable' : undefined;
      const audio = hlsAudio(entry.audio);
      qualities[quality] = {
        ...variant,
        height: audioRenditions === undefined ? hlsHeight(entry.height) : variant.height,
        audio: audio === 'separate-probed' && (!audioGroupId || !audioRenditionId) ? 'unknown' : audio,
        audioGroupId,
        audioRenditionId,
        audioDeclarationId,
        audioCompanion,
        defaultAudio: typeof entry.defaultAudio === 'boolean' ? entry.defaultAudio : undefined,
      };
    }
  }
  return { kind: 'master', playlistId, variants, audioRenditions, qualities };
}

function normalizePreflight(value: unknown, candidateId: string): MobileDownloadCandidatePreflightV1 | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  const state = input.state;
  const reachability = input.reachability;
  const resolvedManifestKind = input.resolvedManifestKind;
  const expiry = input.expiry;
  const protection = input.protection;
  const storageRequirement = input.storageRequirement;
  if (!PREFLIGHT_STATES.has(state as MobileDownloadPreflightStateV1)) return null;
  if (!REACHABILITY_STATES.has(reachability as MobileDownloadReachabilityV1)) return null;
  if (!RESOLVED_MANIFEST_KINDS.has(resolvedManifestKind as MobileDownloadCandidatePreflightV1['resolvedManifestKind'])) return null;
  if (!EXPIRY_STATES.has(expiry as MobileDownloadExpiryV1)) return null;
  if (!PROTECTION_STATES.has(protection as MobileDownloadProtectionV1)) return null;
  if (!STORAGE_REQUIREMENT_STATES.has(storageRequirement as MobileDownloadStorageRequirementV1)) return null;

  const payloadCandidateId = text(input.candidateId);
  if (payloadCandidateId !== candidateId) return null;
  const evidence = normalizeHlsEvidence(input.hlsEvidence);
  // An unsuccessful master can still explain why its related leaves are incomplete.
  const hlsEvidence = resolvedManifestKind === 'hls'
    || (resolvedManifestKind === 'unknown' && evidence?.kind === 'master') ? evidence : undefined;

  return {
    schemaVersion: 1,
    candidateId,
    state: state as MobileDownloadPreflightStateV1,
    reachability: reachability as MobileDownloadReachabilityV1,
    resolvedManifestKind: resolvedManifestKind as MobileDownloadCandidatePreflightV1['resolvedManifestKind'],
    expiry: expiry as MobileDownloadExpiryV1,
    protection: protection as MobileDownloadProtectionV1,
    requestContextReady: input.requestContextReady === true,
    descendantCount: integerNonNegative(input.descendantCount) ?? 0,
    requiredBytes: integerNonNegative(input.requiredBytes),
    storageRequirement: storageRequirement as MobileDownloadStorageRequirementV1,
    orionLibraryFreeBytes: integerNonNegative(input.orionLibraryFreeBytes),
    reasonCode: text(input.reasonCode, 80),
    reason: text(input.reason, MAX_REASON_LENGTH),
    checkedAt: integerNonNegative(input.checkedAt) ?? Date.now(),
    ...(hlsEvidence ? { hlsEvidence } : {}),
  };
}

/**
 * Rebuilds native capture output field-by-field. Unknown native fields are
 * discarded so a future broker change cannot accidentally expose URL/header/
 * cookie material to React presentation state.
 */
export function normalizeMobileDownloadCandidateEventV1(
  value: unknown,
  session: ActiveCaptureSessionV1 | null = activeSession,
): MobileDownloadCandidateSnapshotV1 | null {
  if (!session || session.diagnosticOnly === true || !value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (input.schemaVersion !== 1) return null;
  if (text(input.playbackSessionId) !== session.playbackSessionId) return null;
  if (text(input.sourceId) !== session.sourceId) return null;

  const candidateId = text(input.candidateId);
  const requestContextId = text(input.requestContextId);
  const manifestKind = input.manifestKind;
  const expiry = input.expiry;
  const protection = input.protection;
  if (!candidateId || !requestContextId) return null;
  if (!MANIFEST_KINDS.has(manifestKind as MobileDownloadManifestKindV1)) return null;
  if (!EXPIRY_STATES.has(expiry as MobileDownloadExpiryV1)) return null;
  if (!PROTECTION_STATES.has(protection as MobileDownloadProtectionV1)) return null;

  const preflight = normalizePreflight(input.preflight, candidateId);
  if (!preflight) return null;

  const nativeCapabilities = input.capabilities && typeof input.capabilities === 'object'
    ? input.capabilities as Record<string, unknown>
    : {};
  const downloadAllowed = isMobileDownloadSourceAllowedV1(session.sourceId);
  const qualities = Array.isArray(input.availableQualities)
    ? input.availableQualities.filter((quality): quality is MobileDownloadQualityV1 => QUALITY_STATES.has(quality as MobileDownloadQualityV1))
    : [];

  const candidate: MobileDownloadCandidateV1 = {
    schemaVersion: 1,
    candidateId,
    playbackSessionId: session.playbackSessionId,
    requestContextId,
    media: { ...session.media },
    sourceId: session.sourceId,
    providerClass: text(input.providerClass, 40) || session.providerClass,
    manifestKind: manifestKind as MobileDownloadManifestKindV1,
    capabilities: {
      orionLibrary: downloadAllowed && nativeCapabilities.orionLibrary === true,
      deviceStorage: downloadAllowed && nativeCapabilities.deviceStorage === true,
      resumable: downloadAllowed && nativeCapabilities.resumable === true,
      subtitles: nativeCapabilities.subtitles === true,
      audioSelection: nativeCapabilities.audioSelection === true,
      deviceStorageBlockedReason: text(nativeCapabilities.deviceStorageBlockedReason, MAX_REASON_LENGTH),
    },
    expiry: expiry as MobileDownloadExpiryV1,
    protection: protection as MobileDownloadProtectionV1,
    availableQualities: qualities.length ? qualities : ['best'],
    preflight,
    capturedAt: integerNonNegative(input.capturedAt) ?? preflight.checkedAt,
  };

  return { candidate, itemKey: session.itemKey };
}

function publish(): void {
  const current = snapshots.slice();
  listeners.forEach((listener) => listener(current));
}


function releaseRetainedSessions(itemKey: string): void {
  const sessions = retainedSourceSessions.get(itemKey);
  if (sessions) {
    for (const sessionId of sessions) nativeModule()?.releaseSession(sessionId);
  }
  retainedSourceSessions.delete(itemKey);
}

function pendingSourceResolutionActive(itemKey?: string): boolean {
  if (!pendingSourceResolution) return false;
  if (pendingSourceResolution.expiresAt <= Date.now()) {
    const expiredItemKey = pendingSourceResolution.itemKey;
    pendingSourceResolution = null;
    releaseRetainedSessions(expiredItemKey);
    snapshots = snapshots.filter((entry) => entry.itemKey !== expiredItemKey);
    clearUnsafeDirectFallbacksForItem(expiredItemKey);
    publish();
    return false;
  }
  return itemKey === undefined || pendingSourceResolution.itemKey === itemKey;
}

/**
 * Explicitly retains only the selected title's short-lived playback candidate
 * while the user returns from Player to the Download sheet. Native request
 * material remains opaque and bounded by the broker's own expiry rules.
 */
export function requestMobileDownloadSourceResolutionV1(
  itemKey: string,
  method: MobileDownloadTransferMethodV1 = 'auto',
  sourceId?: string,
  recovery?: MobileDownloadRecoveryIntentV1,
  purpose: SourceResolutionIntent['purpose'] = 'new-download',
): void {
  const clean = text(itemKey, 180);
  const cleanSourceId = text(sourceId, 80);
  if (!clean) return;
  if (recovery && (recovery.sourceId !== cleanSourceId || !recovery.jobId || !recovery.candidateId ||
    !['hls', 'dash'].includes(recovery.transferKind))) return;
  if (pendingSourceResolution && pendingSourceResolution.itemKey !== clean) {
    releaseRetainedSessions(pendingSourceResolution.itemKey);
    snapshots = snapshots.filter((entry) => entry.itemKey !== pendingSourceResolution?.itemKey);
  }
  // Keep still-valid prepared providers for this same item. Source-specific
  // capture replacement happens in beginMobileDownloadCaptureSessionV1.
  pendingSourceResolution = {
    itemKey: clean,
    method,
    sourceId: cleanSourceId,
    recovery: recovery ? { ...recovery, media: { ...recovery.media } } : null,
    expiresAt: Date.now() + SOURCE_RESOLUTION_RETENTION_MS,
    autoReturnIssued: false,
    purpose,
    failure: null,
  };
  ensureEventSubscription();
  publish();
}


export function getMobileDownloadSourceResolutionIntentV1(
  itemKey: string,
): SourceResolutionIntent | null {
  if (!pendingSourceResolutionActive(itemKey) || !pendingSourceResolution) return null;
  return {
    method: pendingSourceResolution.method,
    sourceId: pendingSourceResolution.sourceId,
    autoReturnIssued: pendingSourceResolution.autoReturnIssued,
    recovery: pendingSourceResolution.recovery,
    expiresAt: pendingSourceResolution.expiresAt,
    purpose: pendingSourceResolution.purpose,
  };
}

export function markMobileDownloadSourceAutoReturnIssuedV1(itemKey: string): boolean {
  if (!pendingSourceResolutionActive(itemKey) || !pendingSourceResolution || pendingSourceResolution.autoReturnIssued) return false;
  pendingSourceResolution.autoReturnIssued = true;
  return true;
}

export function failMobileDownloadSourceResolutionV1(itemKey: string, message: string): boolean {
  if (!pendingSourceResolutionActive(itemKey) || !pendingSourceResolution) return false;
  pendingSourceResolution.failure = text(message, MAX_REASON_LENGTH) || 'No downloadable stream was found. Choose another source.';
  pendingSourceResolution.autoReturnIssued = true;
  return true;
}

export function getMobileDownloadSourceResolutionFailureV1(itemKey: string): string | null {
  return pendingSourceResolution?.itemKey === itemKey ? pendingSourceResolution.failure : null;
}

export function completeMobileDownloadSourceResolutionV1(itemKey: string): void {
  if (pendingSourceResolution?.itemKey === itemKey) pendingSourceResolution = null;
  releaseRetainedSessions(itemKey);
  snapshots = snapshots.filter((entry) => entry.itemKey !== itemKey);
  clearUnsafeDirectFallbacksForItem(itemKey);
  publish();
}

export function cancelMobileDownloadSourceResolutionV1(itemKey: string): void {
  completeMobileDownloadSourceResolutionV1(itemKey);
}

function ensureEventSubscription(): void {
  if (eventSubscription || Platform.OS !== 'android') return;
  eventSubscription = DeviceEventEmitter.addListener(EVENT_NAME, (payload) => {
    const normalized = normalizeMobileDownloadCandidateEventV1(payload);
    if (!normalized) return;
    if (HLS_AUDIO_QUALIFICATION_FAILURES.has(normalized.candidate.preflight.reasonCode || '')) {
      unsafeDirectFallbackSources.add(sourcePreparationKey(normalized.itemKey, normalized.candidate.sourceId));
    }
    const updated = [normalized, ...snapshots.filter((entry) => entry.candidate.candidateId !== normalized.candidate.candidateId)];
    // Keep a few overflow masters so a burst of child events cannot erase their relationships.
    const overflowMasters = updated.slice(12).filter((entry) => {
      const evidence = entry.candidate.preflight.hlsEvidence;
      return evidence?.kind === 'master' && evidence.audioRenditions !== undefined;
    }).slice(0, 4);
    snapshots = [...updated.slice(0, 12), ...overflowMasters];
    publish();
  });
}

export function beginMobileDownloadCaptureSessionV1(input: BeginMobileDownloadCaptureSessionInputV1): () => void {
  if (input.diagnosticOnly === true) {
    activeSession = { ...input, media: { ...input.media } };
    ensureEventSubscription();
    return () => {
      nativeModule()?.releaseSession(input.playbackSessionId);
      if (activeSession?.playbackSessionId === input.playbackSessionId) activeSession = null;
    };
  }
  pendingSourceResolutionActive();
  unsafeDirectFallbackSources.delete(sourcePreparationKey(input.itemKey, input.sourceId));
  if (activeSession?.itemKey === input.itemKey && activeSession.playbackSessionId !== input.playbackSessionId) {
    nativeModule()?.releaseSession(activeSession.playbackSessionId);
  }
  // Replacing one provider must not destroy another still-valid prepared
  // provider for the same title. Only the provider being freshly prepared is
  // replaced; all request material stays opaque inside the native broker.
  const retained = retainedSourceSessions.get(input.itemKey);
  if (retained) {
    for (const sessionId of Array.from(retained)) {
      const retainedSnapshot = snapshots.find((entry) => entry.candidate.playbackSessionId === sessionId);
      if (retainedSnapshot?.candidate.sourceId === input.sourceId) {
        nativeModule()?.releaseSession(sessionId);
        retained.delete(sessionId);
      }
    }
    if (!retained.size) retainedSourceSessions.delete(input.itemKey);
  }
  activeSession = {
    playbackSessionId: input.playbackSessionId,
    sourceId: input.sourceId,
    providerClass: input.providerClass,
    itemKey: input.itemKey,
    media: { ...input.media },
  };
  // A fresh preparation replaces only snapshots from that provider.
  // Other retained providers stay available for explicit user reuse.
  snapshots = snapshots.filter((entry) => !(
    entry.itemKey === input.itemKey && entry.candidate.sourceId === input.sourceId
  ));
  ensureEventSubscription();
  publish();

  return () => {
    if (activeSession?.playbackSessionId !== input.playbackSessionId) return;
    if (pendingSourceResolutionActive(input.itemKey)) {
      const sessions = retainedSourceSessions.get(input.itemKey) || new Set<string>();
      sessions.add(input.playbackSessionId);
      retainedSourceSessions.set(input.itemKey, sessions);
    } else {
      nativeModule()?.releaseSession(input.playbackSessionId);
      snapshots = snapshots.filter((entry) => entry.itemKey !== input.itemKey);
    }
    activeSession = null;
    publish();
  };
}

export function getMobileDownloadCandidateSnapshotsV1(): readonly MobileDownloadCandidateSnapshotV1[] {
  return snapshots.slice();
}

export type MobileDownloadTransferMethodV1 = 'auto' | 'fragments';

export interface MobileDownloadCandidateSelectionV1 {
  method: MobileDownloadTransferMethodV1;
  resolvedMethod: 'fragments' | 'direct';
  candidate: MobileDownloadCandidateV1;
}

function isReadyDownloadCandidate(
  candidate: MobileDownloadCandidateV1,
  destination: 'orion-library' | 'device-storage',
): boolean {
  if (!isMobileDownloadSourceAllowedV1(candidate.sourceId)) return false;
  const destinationReady = destination === 'device-storage'
    ? candidate.capabilities.deviceStorage === true
    : candidate.capabilities.orionLibrary === true;
  return candidate.preflight.state === 'ready' &&
    candidate.preflight.requestContextReady === true &&
    destinationReady;
}

function blocksUnsafeDirectFallback(
  candidate: MobileDownloadCandidateV1,
  itemKey: string,
  values: readonly MobileDownloadCandidateSnapshotV1[],
): boolean {
  if (candidate.preflight.resolvedManifestKind !== 'direct') return false;
  if (unsafeDirectFallbackSources.has(sourcePreparationKey(itemKey, candidate.sourceId))) return true;
  return values.some((entry) => (
    entry.itemKey === itemKey &&
    entry.candidate.sourceId === candidate.sourceId &&
    HLS_AUDIO_QUALIFICATION_FAILURES.has(entry.candidate.preflight.reasonCode || '')
  ));
}

export type MobileDownloadSourceResolutionStateV1 = 'empty' | 'checking' | 'ready';

/**
 * Source-level resolution truth for the temporary download-only Player session.
 * Candidate failure is not provider failure: one extensionless request can be a
 * metadata/control endpoint while the same visibly playing source is still about
 * to expose the real HLS, DASH, or Direct media request. Orion therefore keeps the
 * source in checking state until a ready candidate wins or PlayerScreen's bounded
 * source watchdog expires.
 */
export function getMobileDownloadSourceResolutionStateV1(
  itemKey: string,
  sourceId: string,
  values: readonly MobileDownloadCandidateSnapshotV1[] = snapshots,
): MobileDownloadSourceResolutionStateV1 {
  const candidates = values
    .filter((entry) => entry.itemKey === itemKey && entry.candidate.sourceId === sourceId)
    .map((entry) => entry.candidate);
  if (!candidates.length) return 'empty';
  if (selectMobileDownloadCandidateForItemV1(
    itemKey,
    'auto',
    values,
    'orion-library',
    sourceId,
  )) return 'ready';
  return 'checking';
}


export function scoreMobileDownloadCandidateV1(candidate: MobileDownloadCandidateV1): number {
  const kind = candidate.preflight.resolvedManifestKind;
  let score = kind === 'hls' ? 300 : kind === 'dash' ? 250 : kind === 'direct' ? 200 : 0;
  if (candidate.preflight.protection === 'clear') score += 20;
  if (candidate.capabilities.resumable) score += 10;
  if (candidate.expiry === 'stable') score += 8;
  else if (candidate.expiry === 'session') score += 4;
  score += Math.min(20, Math.floor(candidate.preflight.descendantCount / 25));
  return score;
}

function sameHlsCapture(left: MobileDownloadCandidateV1, right: MobileDownloadCandidateV1): boolean {
  return left.sourceId === right.sourceId && Boolean(left.playbackSessionId)
    && left.playbackSessionId === right.playbackSessionId;
}

function candidateHlsPath(candidate: MobileDownloadCandidateV1, quality: MobileDownloadQualityV1) {
  const evidence = candidate.preflight.hlsEvidence;
  return evidence?.kind === 'master' ? evidence.qualities[quality] : evidence;
}

function hlsPlaylistIds(candidate: MobileDownloadCandidateV1, quality: MobileDownloadQualityV1): string[] {
  const evidence = candidate.preflight.hlsEvidence;
  const path = candidateHlsPath(candidate, quality);
  if (!path) return [];
  return evidence?.kind === 'media' && evidence.capturedPlaylistId
    ? [path.playlistId, evidence.capturedPlaylistId] : [path.playlistId];
}

function hlsAudioRank(candidate: MobileDownloadCandidateV1, quality: MobileDownloadQualityV1): number {
  const evidence = candidate.preflight.hlsEvidence;
  const path = candidateHlsPath(candidate, quality);
  const companion = evidence?.kind === 'master' ? evidence.qualities[quality]?.audioCompanion : undefined;
  if (path?.audio === 'missing' || path?.audio === 'audio-only' || companion === 'unavailable' || companion === 'unverified'
    || (evidence?.kind === 'master' && evidence.audioRenditions !== undefined && companion === undefined)) return 0;
  if (path?.audio === 'separate-probed' || path?.audio === 'multiplexed') return evidence?.kind === 'master' ? 4 : 3;
  return companion === 'reachable' ? 2 : 1;
}

function preferHlsAudio(
  baseline: MobileDownloadCandidateV1,
  candidates: readonly MobileDownloadCandidateV1[],
  observed: readonly MobileDownloadCandidateV1[],
  quality: MobileDownloadQualityV1,
): MobileDownloadCandidateV1 | null {
  const peers = candidates.filter((candidate) => candidate.preflight.resolvedManifestKind === 'hls'
    && sameHlsCapture(baseline, candidate));
  if (!peers.length) return hlsAudioRank(baseline, quality) > 0 ? baseline : null;

  const masters = observed.flatMap((candidate) => {
    const evidence = candidate.preflight.hlsEvidence;
    if (!sameHlsCapture(baseline, candidate) || evidence?.kind !== 'master') return [];
    return evidence.audioRenditions !== undefined || peers.includes(candidate) ? [{ candidate, evidence }] : [];
  });

  const heights = new Map<string, number | null>();
  for (const { evidence } of masters) {
    for (const variant of evidence.variants) {
      if (variant.height === undefined && evidence.audioRenditions === undefined) continue;
      const height = variant.height ?? null;
      const previous = heights.get(variant.playlistId);
      heights.set(variant.playlistId, previous === undefined || previous === height ? height : null);
    }
  }

  const baselineIds = hlsPlaylistIds(baseline, quality);
  const baselineHeight = hlsHeightForPath(baseline, quality, baselineIds, heights);
  const requestedHeight = quality === 'best' ? undefined : Number.parseInt(quality, 10);
  const baselineIsVideoVariant = masters.some(({ evidence }) =>
    evidence.variants.some((variant) => baselineIds.includes(variant.playlistId)),
  );

  const comparable = peers.flatMap((candidate) => {
    const path = candidateHlsPath(candidate, quality);
    const ids = hlsPlaylistIds(candidate, quality);
    const height = hlsHeightForPath(candidate, quality, ids, heights);
    const exactQuality = requestedHeight !== undefined && height === requestedHeight;
    const selectedEvidence = candidate.preflight.hlsEvidence;
    const standalone = selectedEvidence?.kind === 'media';
    const matchesVariant = masters.some(({ evidence }) => evidence.variants.some((variant) => ids.includes(variant.playlistId)));
    const relatedAudio = masters.some(({ evidence }) =>
      evidence.audioRenditions?.some((rendition) => ids.includes(rendition.playlistId)),
    );
    const knownRelationship = masters.some(({ candidate: parent, evidence }) =>
      evidence.audioRenditions !== undefined && (
        evidence.audioRenditions.some((rendition) => ids.includes(rendition.playlistId))
        || evidence.variants.some((variant) => (
          (standalone && ids.includes(variant.playlistId))
          || (variant.requiresAudioCompanion && (parent === candidate || ids.includes(variant.playlistId)))
        ))
      ),
    );
    const needsCompanion = standalone && path?.audio !== 'multiplexed' && (
      (relatedAudio && !matchesVariant)
      || masters.some(({ evidence }) => evidence.audioRenditions !== undefined
        && evidence.variants.some((variant) => variant.requiresAudioCompanion && ids.includes(variant.playlistId)))
    );

    const sameVariant = ids.some((id) => baselineIds.includes(id));
    const siblingVariant = masters.some(({ evidence }) =>
      evidence.variants.some((variant) => ids.includes(variant.playlistId))
      && evidence.variants.some((variant) => baselineIds.includes(variant.playlistId)),
    );
    const parentOfAudioLeaf = baseline.preflight.hlsEvidence?.kind === 'media'
      && (!baselineIsVideoVariant || candidateHlsPath(baseline, quality)?.audio === 'audio-only')
      && masters.some(({ candidate: parent, evidence }) => parent === candidate
        && evidence.audioRenditions?.some((rendition) => baselineIds.includes(rendition.playlistId)));
    const canReplace = sameVariant || parentOfAudioLeaf || (siblingVariant && (exactQuality
      || (height != null && baselineHeight != null && height >= baselineHeight
        && (requestedHeight === undefined || height <= requestedHeight))));
    if (candidate !== baseline && !canReplace) return [];

    // For a linked path, multiplexed tracks do not establish the requested video resolution.
    const wrongQuality = knownRelationship && requestedHeight !== undefined && !exactQuality;
    return [{ candidate, exactQuality, rank: needsCompanion || wrongQuality ? 0 : hlsAudioRank(candidate, quality) }];
  });
  // Filter exact paths before discarding unusable audio so a related lower variant cannot replace them.
  const exact = comparable.filter((entry) => entry.exactQuality);
  return (exact.length ? exact : comparable)
    .filter((entry) => entry.rank > 0)
    .sort((left, right) => right.rank - left.rank)[0]?.candidate ?? null;
}

function hlsHeightForPath(
  candidate: MobileDownloadCandidateV1,
  quality: MobileDownloadQualityV1,
  ids: readonly string[],
  heights: ReadonlyMap<string, number | null>,
): number | null | undefined {
  const evidence = candidate.preflight.hlsEvidence;
  if (evidence?.kind === 'master' && evidence.audioRenditions !== undefined) return evidence.qualities[quality]?.height;
  let establishedHeight: number | undefined;
  for (const id of ids) {
    const height = heights.get(id);
    if (height === undefined) continue;
    if (height === null || (establishedHeight !== undefined && establishedHeight !== height)) return null;
    establishedHeight = height;
  }
  return establishedHeight;
}

function admitsVixSrcHls(
  candidate: MobileDownloadCandidateV1,
  quality: MobileDownloadQualityV1,
  observed: readonly MobileDownloadCandidateV1[],
): boolean {
  const evidence = candidate.preflight.hlsEvidence;
  if (!evidence) return false;
  const masters = observed.flatMap((peer) => {
    const topology = peer.preflight.hlsEvidence;
    return sameHlsCapture(candidate, peer) && topology?.kind === 'master' && topology.audioRenditions !== undefined
      ? [topology] : [];
  });
  const ids = hlsPlaylistIds(candidate, quality);
  if (evidence.kind === 'master') {
    const variant = evidence.qualities[quality];
    if (!variant || variant.audioCompanion !== 'reachable' || hlsAudioRank(candidate, quality) < 2) return false;
  } else {
    if (evidence.audio !== 'multiplexed') return false;
    if (masters.some((master) => master.audioRenditions?.some((rendition) => ids.includes(rendition.playlistId)))) return false;
  }
  const heights = new Set(masters.flatMap((master) => master.variants
    .filter((variant) => ids.includes(variant.playlistId))
    .map((variant) => variant.height)));
  const [height] = heights;
  return heights.size === 1 && height !== undefined && (quality === 'best' || height === Number.parseInt(quality, 10));
}

export function getHlsDownloadCandidateWaitMsV1(
  itemKey: string,
  selection: MobileDownloadCandidateSelectionV1,
  quality: MobileDownloadQualityV1,
  values: readonly MobileDownloadCandidateSnapshotV1[],
): number {
  const candidate = selection.candidate;
  if (!candidate.preflight.hlsEvidence || hlsAudioRank(candidate, quality) > 1) return 0;
  const peers = values.filter((entry) => entry.itemKey === itemKey && sameHlsCapture(candidate, entry.candidate))
    .map((entry) => entry.candidate);
  const now = Date.now();
  const firstReady = Math.min(now, candidate.preflight.checkedAt, ...peers
    .filter((peer) => peer.preflight.state === 'ready' && peer.preflight.hlsEvidence
      && hlsAudioRank(peer, quality) <= 1)
    .map((peer) => peer.preflight.checkedAt));
  const checking = peers.some((peer) => peer.preflight.state === 'checking'
    && (peer.manifestKind === 'hls' || peer.manifestKind === 'extensionless'));
  return Math.max(0, firstReady + (checking ? HLS_DISCOVERY_MAX_MS : HLS_DISCOVERY_GRACE_MS) - now);
}

export function selectMobileDownloadCandidateForItemV1(
  itemKey: string,
  method: MobileDownloadTransferMethodV1 = 'auto',
  values: readonly MobileDownloadCandidateSnapshotV1[] = snapshots,
  destination: 'orion-library' | 'device-storage' = 'orion-library',
  sourceId?: string | null,
  requestedQuality?: MobileDownloadQualityV1,
): MobileDownloadCandidateSelectionV1 | null {
  const observed = values
    .filter((entry) => entry.itemKey === itemKey)
    .filter((entry) => !sourceId || entry.candidate.sourceId === sourceId)
    .map((entry) => entry.candidate);
  const candidates = observed
    .filter((candidate) => isReadyDownloadCandidate(candidate, destination))
    .filter((candidate) => !blocksUnsafeDirectFallback(candidate, itemKey, values))
    .filter((candidate) => {
      const kind = candidate.preflight.resolvedManifestKind;
      return method === 'fragments' ? kind === 'hls' || kind === 'dash' : kind === 'hls' || kind === 'dash' || kind === 'direct';
    })
    .filter((candidate) => requestedQuality === undefined
      || candidate.preflight.resolvedManifestKind !== 'hls'
      || getRegisteredSource(candidate.sourceId)?.id !== 'vixsrc'
      || admitsVixSrcHls(candidate, requestedQuality, observed))
    .sort((left, right) => scoreMobileDownloadCandidateV1(right) - scoreMobileDownloadCandidateV1(left) || right.capturedAt - left.capturedAt);
  const [baseline] = candidates;
  if (!baseline) return null;
  // Existing recovery callers omit quality and keep their original ranking.
  const selected = requestedQuality !== undefined && baseline.preflight.resolvedManifestKind === 'hls'
    ? preferHlsAudio(baseline, candidates, observed, requestedQuality)
    : baseline;
  if (!selected) return null;
  return {
    method,
    resolvedMethod: selected.preflight.resolvedManifestKind === 'direct' ? 'direct' : 'fragments',
    candidate: selected,
  };
}

export function getLatestMobileDownloadCandidateForItemV1(itemKey: string): MobileDownloadCandidateV1 | null {
  return snapshots.find((entry) => entry.itemKey === itemKey)?.candidate ?? null;
}

export function subscribeMobileDownloadCandidatesV1(listener: Listener): () => void {
  listeners.add(listener);
  listener(snapshots.slice());
  return () => listeners.delete(listener);
}

/**
 * Binds only an already-preflighted opaque candidate to a durable job id.
 * No arbitrary URL or request headers can be supplied from JavaScript.
 */
export async function bindMobileDownloadRequestContextV1(
  candidateId: string,
  jobId: string,
): Promise<{ requestContextId: string; expiresAt: number | null }> {
  const snapshot = snapshots.find((entry) => entry.candidate.candidateId === candidateId);
  if (!snapshot || !isReadyDownloadCandidate(snapshot.candidate, 'orion-library')) {
    throw new Error('This provider is not authorized for Mobile downloads.');
  }
  const module = nativeModule();
  if (!module) throw new Error('Android download request context is unavailable.');
  const result = await module.bindRequestContext(candidateId, jobId);
  const requestContextId = text(result?.requestContextId);
  if (!result?.ok || !requestContextId) throw new Error('The captured download request context is no longer available.');
  return {
    requestContextId,
    expiresAt: integerNonNegative(result.expiresAt),
  };
}

export function releaseMobileDownloadJobContextV1(jobId: string): void {
  nativeModule()?.releaseJobContext(jobId);
}

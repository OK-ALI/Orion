import { publishLibraryOperationStage, type ReportLibraryOperation } from '../account/accountRetirementDiagnostics';
/** Phase 5D.2B: local reconciliation and persistent recovery adapter.
 * No runtime wiring. The caller must hold a real exclusive account transition
 * and a raw-library/checkpoint writer fence for the full async operation.
 * Private journal data is never a diagnostics/export payload. */
import { readDeviceRemovalEvidenceV1, verifiedDeviceMyListRemovalsV1, settleDeviceRemovalEvidenceV1 } from './deviceLibraryRemovalIntent';
import type { IStorageAdapter } from '@orion/shared/api';
import {
  PORTABLE_PROFILE_PRIMARY_KEY, normalizePortableProfileV3, createPortableProfileV3,
  type PortableRecordNamespaceV3, type PortableJsonValue,
  buildPortableMyListPreviewV1, buildPortableMyListPreviewFromProfileV1,
  portableMyListActiveMatchesPreviewV1, portableMyListPreviewSignatureV1, portableMyListNamespaceSignatureV1,
  buildPortableWatchedPreviewFromProfileV1, portableWatchedTruthMatchesPreviewV1,
  portableWatchedTruthSignatureV1, portableWatchedNamespaceSignatureV1,
  buildPortableViewingActivityStateFromProfileV1, portableViewingActivityTruthSignatureV1,
  portableViewingActivityNamespaceSignatureV1, type PortableProfileV3,
} from '@orion/shared/types';
import type { CloudProfileStore } from '@orion/shared/api/cloudProfileStore';
import {
  prepareReconciliationCloudCandidateV1, executeReconciliationCloudStepV1,
  inspectReconciliationCloudRecoveryV1, type ReconciliationApprovalV1,
  type ReconciliationCloudCandidateV1,
} from '@orion/shared/api/portableLibraryReconciliationExecution';
import { planPortableLibraryReconciliationV1, type ReconciliationInputV1 } from '../../../../../packages/shared/src/types/portableLibraryReconciliation';
import { runExclusivePortableProfileCloudTransition, isPortableProfileTransitionReservedError, runPortableProfileCloudTransaction, isPortableProfileCloudTransitionReserved } from '../account/portableProfileCloudTransactionCoordinator';
import { isLibraryRuntimeTransitionActiveV1, type DurablePlaybackTransitionV1 } from './libraryRuntimeTransitionCoordinator';
import { hasPendingLocalLibraryTransferV1, observeLocalLibraryTransferV1, recoverLocalLibraryBeforeProfileBindingV1 } from './libraryContinuityTransfer';
import { LEGACY_LIBRARY_KEYS, openReadyLibraryProfileV1, type LibraryProfileDataKey } from './libraryProfileStorage';
import { buildLocalMyListSnapshotV1 } from './myListPortableAdapter';
import { historyEntryKey, playbackProgressKey, normalizePlaybackProgress, markProgressRecordWatched, withoutProgressRecord } from './playbackLibrary';
import { canPersistVerifiedPlayback } from '../playback/playbackEvidence';
import { validateSourcePreference, MAX_SOURCE_AFFINITIES } from './sourceAffinity';
import { buildLocalMobileWatchedSnapshotV1 } from './watchedSyncAdapter';
import {
  buildMobilePortableWatchedPreviewV1, buildMobilePortableViewingActivityPreviewV1,
  buildMobilePortableViewingStatePreview, buildLocalMobileViewingActivitySnapshotV1,
} from './viewingStatePortableAdapter';

export type RawReconciliationLibraryV1 = Record<LibraryProfileDataKey, string | null>;
const CHECKPOINT_PREFIXES = ['p8.myListSyncCheckpoint.v1:', 'p8.watchedSyncCheckpoint.v1:', 'p8.viewingActivitySyncCheckpoint.v1:'] as const;
type Checkpoints = [string | null, string | null, string | null];
export interface RawReconciliationEvidenceV1 {
  targetProfileId: string;
  independent: RawReconciliationLibraryV1;
  cached: RawReconciliationLibraryV1;
  checkpoints: Checkpoints;
}
export interface LocalReconciliationPortV1 {
  root: IStorageAdapter;
  targetProfileId: string;
  store: CloudProfileStore;
  /** Must throw unless this exact target identity, sync reservation and raw
   * storage writer fence are still held. The adapter cannot acquire them. */
  assertFence(): void;
  /** Fresh portable snapshots, including known deletion lineage. This must
   * not synthesize tombstones from absence or read a stale React snapshot. */
  readLocalSources(): Pick<ReconciliationInputV1, 'local' | 'cached' | 'deviceRemovals'>;
  report?: ReportLibraryOperation;
}
const SLOT = 'phase5.libraryReconciliation.v1:journal';
const RETIRED_PREFIX = 'phase5.libraryReconciliation.v1:retired:';
// Root-global, deliberately scope-agnostic: both independent and account
// libraries may be affected. Legacy v1 contains no payload or identity.
// The v2 payload foundation below uses the same private slot; existing guards
// reject either version until a separately verified resolution.
export const DEFERRED_EVIDENCE_SLOT = 'phase5.libraryReconciliation.v1:deferred-unresolved';
export const DEFERRED_EVIDENCE_BYTES = '{"schemaVersion":1,"state":"unresolved-deferred-write"}';
function assertNoDeferredEvidence(root: Pick<IStorageAdapter, 'get'>): void {
  if (root.get(DEFERRED_EVIDENCE_SLOT) !== null || startupDeferredReplayFailedV1) return fail('DEFERRED_WRITE_FAILED');
}
export function assertRetirementReconciliationClearV1(root: Pick<IStorageAdapter, 'get'>): void {
  assertNoDeferredEvidence(root);
  if (root.get(SLOT) !== null) return fail('RETIREMENT_RECONCILIATION_PRESENT');
}
const fail = (code: string): never => { throw Object.assign(new Error(`LIBRARY_RECONCILIATION_${code}`), { reconciliationCode: code }); };
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
function id(value: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value) return fail('INVALID_TARGET');
  return value;
}
function operationId(value: string): void {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(value)) fail('INVALID_OPERATION');
}
function safeJson(value: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(v => safeJson(v, depth + 1));
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).every(([k,v]) => !['__proto__', 'constructor', 'prototype'].includes(k) && safeJson(v, depth + 1));
}
function parse(raw: string | null, array: boolean): any {
  if (raw === null) return array ? [] : {};
  if (typeof raw !== 'string') return fail('INVALID_RAW');
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return fail('INVALID_RAW'); }
  if (!safeJson(v) || !v || typeof v !== 'object' || Array.isArray(v) !== array) return fail('INVALID_RAW');
  return v;
}
function decode(raw: RawReconciliationLibraryV1) {
  if (!raw || Object.keys(raw).length !== LEGACY_LIBRARY_KEYS.length) return fail('INVALID_RAW');
  const saved = parse(raw.saved, false), savedOrder = parse(raw.savedOrder, true);
  if (savedOrder.some((v: unknown) => typeof v !== 'string')) fail('INVALID_RAW');
  return { saved, savedOrder, watched: parse(raw.watched, false), history: parse(raw.history, true), progress: parse(raw.progress, false) };
}
function capture(s: IStorageAdapter, validate = true): RawReconciliationLibraryV1 {
  const raw = {} as RawReconciliationLibraryV1;
  for (const k of LEGACY_LIBRARY_KEYS) raw[k] = s.get(k);
  if (validate) decode(raw);
  return raw;
}
function checkpointKeys(target: string): string[] { return CHECKPOINT_PREFIXES.map(p => p + encodeURIComponent(id(target))); }
function readCheckpoints(root: IStorageAdapter, target: string): Checkpoints { return checkpointKeys(target).map(k => root.get(k)) as Checkpoints; }
/** Read-only, never creates a profile or changes its manifest. A target with
 * no ready cache needs a separately authorized profile preparation step. */
export function captureRawReconciliationEvidenceV1(root: IStorageAdapter, targetProfileId: string, validate = true): RawReconciliationEvidenceV1 {
  id(targetProfileId);
  return { targetProfileId, independent: capture(openReadyLibraryProfileV1(root, null).storage, validate),
    cached: capture(openReadyLibraryProfileV1(root, targetProfileId).storage, validate), checkpoints: readCheckpoints(root, targetProfileId) };
}
function validateEvidence(e: RawReconciliationEvidenceV1): void {
  if (!e || typeof e !== 'object') fail('INVALID_EVIDENCE');
  id(e.targetProfileId); decode(e.independent); decode(e.cached);
  if (!Array.isArray(e.checkpoints) || e.checkpoints.length !== 3 || e.checkpoints.some(x => x !== null && typeof x !== 'string')) fail('INVALID_CHECKPOINT_EVIDENCE');
}
function previews(raw: RawReconciliationLibraryV1) {
  const r = decode(raw);
  return { myList: buildPortableMyListPreviewV1(r.saved, r.savedOrder), watched: buildMobilePortableWatchedPreviewV1(r.watched),
    activity: buildMobilePortableViewingActivityPreviewV1(r), allActivity: buildMobilePortableViewingStatePreview(r) };
}
function verifyProjection(raw: RawReconciliationLibraryV1, profile: PortableProfileV3): ReturnType<typeof previews> {
  const p = previews(raw), activity = buildPortableViewingActivityStateFromProfileV1(profile);
  if (!portableMyListActiveMatchesPreviewV1(profile, p.myList) || !portableWatchedTruthMatchesPreviewV1(profile, p.watched)
      || !activity || p.activity.rejected.history.length || p.activity.rejected.progress.length
      || portableViewingActivityTruthSignatureV1(activity) !== portableViewingActivityTruthSignatureV1(p.activity)) fail('PORTABLE_RAW_MISMATCH');
  return p;
}
function hasNonPortableActivity(raw: RawReconciliationLibraryV1): boolean {
  const r = decode(raw), p = previews(raw);
  const superseded=p.allActivity.rejected.progress;
  // Watched is already authoritative in the portable viewing adapter. Admit
  // only unique, fully accounted-for superseded positions, not other losses.
  const accounted=superseded.every(v=>v.reason==='watched-truth-supersedes-progress' && Object.prototype.hasOwnProperty.call(p.watched.records,v.key))
    && new Set(superseded.map(v=>v.key)).size===superseded.length;
  return p.allActivity.rejected.history.length > 0 || !accounted
    || Object.keys(p.activity.history).length !== r.history.length
    || Object.keys(p.activity.progress).length+superseded.length !== Object.keys(r.progress).length;
}
interface LocalCandidateV1 { after: RawReconciliationLibraryV1; checkpoints: Checkpoints; }
/** Pure materialization. Target account metadata wins for retained titles;
 * independent metadata is only a fallback. Viewing Activity is rehydrated by
 * the existing portable adapter, not given fabricated local source evidence.
 * Strict round-trip checks catch unsupported history caps/normalization. */
export function prepareLocalReconciliationCandidateV1(input: ReconciliationInputV1, approval: ReconciliationApprovalV1,
  evidence: RawReconciliationEvidenceV1, candidate: ReconciliationCloudCandidateV1, now: number): LocalCandidateV1 {
  validateEvidence(evidence);
  if (input.targetProfileId !== evidence.targetProfileId || approval.targetProfileId !== evidence.targetProfileId || candidate.desired.profileId !== evidence.targetProfileId
      || input.local.state !== 'found' || input.cached.state !== 'found') return fail('TARGET_OR_CACHE_MISMATCH');
  const local = normalizePortableProfileV3(input.local.profile), cached = normalizePortableProfileV3(input.cached.profile);
  if (!local || !cached) return fail('INVALID_PORTABLE_SOURCE');
  verifyProjection(evidence.independent, local); const targetPreview = verifyProjection(evidence.cached, cached);
  // A merge must not silently discard local-only activity. Such cases require
  // explicit review in the future UI, while raw snapshots remain intact.
  if ((approval.choice === 'merge' || approval.choice === 'merge-with-device-removals') && (hasNonPortableActivity(evidence.independent) || hasNonPortableActivity(evidence.cached))) fail('NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED');
  const independent = decode(evidence.independent), target = decode(evidence.cached);
  const myList = buildPortableMyListPreviewFromProfileV1(candidate.desired);
  const watched = buildPortableWatchedPreviewFromProfileV1(candidate.desired);
  const activity = buildPortableViewingActivityStateFromProfileV1(candidate.desired);
  if (!myList || !watched || !activity) return fail('INVALID_DESIRED_PROFILE');
  const preferred = approval.choice === 'replace-cloud-with-local' ? independent : target;
  const fallback = approval.choice === 'replace-local-with-cloud' ? {saved:{},watched:{}} : approval.choice === 'replace-cloud-with-local' ? target : independent;
  const saved = buildLocalMyListSnapshotV1(myList, { ...fallback.saved, ...preferred.saved });
  const nextWatched = buildLocalMobileWatchedSnapshotV1(watched, { ...fallback.watched, ...preferred.watched });
  // Pass no unrelated entries: a replacement must not retain excluded active
  // portable records. The durable raw snapshot retains all original bytes.
  const nextActivity = buildLocalMobileViewingActivitySnapshotV1(activity);
  if(approval.choice==='merge'||approval.choice==='merge-with-device-removals') {
    const independentSuperseded=previews(evidence.independent).allActivity.rejected.progress;
    const accountSuperseded=targetPreview.allActivity.rejected.progress;
    const wanted=new Set([...independentSuperseded,...accountSuperseded].map(v=>v.key));
    // The independent scope is never copied into account-private playback
    // telemetry. Both source scopes remain intact; preserve account raw rows.
    for(const key of wanted)if(!Object.prototype.hasOwnProperty.call(watched.records,key)||activity.progress[key])return fail('NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED');
    const accountKeys=new Set(accountSuperseded.map(v=>v.key));
    for(const [localKey,entry] of Object.entries(target.progress)){
      const normalized=normalizePlaybackProgress(localKey,entry);
      if(!normalized)continue;
      const m=normalized.mediaIdentity,key=playbackProgressKey(m.mediaType,m.id,m.season,m.episode);
      if(!accountKeys.has(key))continue;
      if(Object.prototype.hasOwnProperty.call(nextActivity.progress,localKey))return fail('NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED');
      nextActivity.progress[localKey]=entry as typeof nextActivity.progress[string];
      accountKeys.delete(key);
    }
    if(accountKeys.size)return fail('NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED');
  }
  // When the existing target account already contains the exact portable
  // record, retain its local source/session metadata instead of needlessly
  // rehydrating it. Never import another account's playback telemetry.
  const retainedHistory = new Map<string, any>();
  for (const entry of target.history) {
    const p = buildMobilePortableViewingActivityPreviewV1({watched:nextWatched,history:[entry],progress:{}});
    const key = historyEntryKey(entry);
    if (key && activity.history[key] && equal(p.history[key],activity.history[key])) retainedHistory.set(key,entry);
  }
  nextActivity.history = nextActivity.history.map(entry => {
    const key = historyEntryKey(entry); return key && retainedHistory.has(key) ? retainedHistory.get(key) : entry;
  });
  for (const [key,entry] of Object.entries(target.progress)) {
    if (!activity.progress[key]) continue;
    const p = buildMobilePortableViewingActivityPreviewV1({watched:nextWatched,history:[],progress:{[key]:entry}});
    if (equal(p.progress[key],activity.progress[key])) nextActivity.progress[key] = entry as typeof nextActivity.progress[string];
  }
  const after: RawReconciliationLibraryV1 = { saved: JSON.stringify(saved.saved), savedOrder: JSON.stringify(saved.savedOrder),
    watched: JSON.stringify(nextWatched), history: JSON.stringify(nextActivity.history), progress: JSON.stringify(nextActivity.progress) };
  // Do not rewrite unchanged account domains (including their local-only metadata).
  if (portableMyListActiveMatchesPreviewV1(candidate.desired,targetPreview.myList)) {
    after.saved=evidence.cached.saved; after.savedOrder=evidence.cached.savedOrder;
  }
  if (portableWatchedTruthMatchesPreviewV1(candidate.desired,targetPreview.watched)) after.watched=evidence.cached.watched;
  if (!hasNonPortableActivity(evidence.cached) && (targetPreview.allActivity.rejected.progress.length===0 || portableWatchedTruthMatchesPreviewV1(candidate.desired,targetPreview.watched)) && portableViewingActivityTruthSignatureV1(activity)===portableViewingActivityTruthSignatureV1(targetPreview.activity)) {
    after.history=evidence.cached.history; after.progress=evidence.cached.progress;
  }
  const projected = verifyProjection(after, candidate.desired);
  const m = portableMyListNamespaceSignatureV1(candidate.desired), w = portableWatchedNamespaceSignatureV1(candidate.desired), a = portableViewingActivityNamespaceSignatureV1(candidate.desired);
  if (!m || !w || !a || !Number.isSafeInteger(now) || now < 0) return fail('INVALID_CHECKPOINT_SIGNATURE');
  // These exact key/record contracts are shared with existing checkpoint
  // loaders. The start timestamp is conservative, never a future verification.
  const base = {schemaVersion:1, profileId:evidence.targetProfileId, verifiedAt:now};
  return { after, checkpoints: [JSON.stringify({...base,localSignature:portableMyListPreviewSignatureV1(projected.myList),cloudNamespaceSignature:m}),
    JSON.stringify({...base,localTruthSignature:portableWatchedTruthSignatureV1(projected.watched),cloudNamespaceSignature:w}),
    JSON.stringify({...base,localTruthSignature:portableViewingActivityTruthSignatureV1(projected.activity),cloudNamespaceSignature:a})] };
}

type Phase = 'cloud-pending' | 'local-pending' | 'checkpoints-pending' | 'completed';
interface JournalV1 {
  schemaVersion: 1; operationId: string; phase: Phase; targetProfileId: string;
  input: ReconciliationInputV1; approval: ReconciliationApprovalV1; updatedBy: string; now: number;
  before: RawReconciliationEvidenceV1; desired: LocalCandidateV1; cloudJournal: string;
}
function writeSlot(root: IStorageAdapter, previous: string | null, journal: JournalV1): string {
  if (root.get(SLOT) !== previous) return fail('JOURNAL_CHANGED');
  // A retired operation may not create or advance an active journal, even
  // if storage was partially restored or an archive appeared during inspection.
  if (root.get(retiredJournalKey(journal.operationId)) !== null) return fail('JOURNAL_ARCHIVE_CONFLICT');
  const raw = JSON.stringify(journal); root.set(SLOT, raw);
  if (root.get(SLOT) !== raw) return fail('JOURNAL_VERIFY_FAILED');
  return raw;
}
function validateSlot(raw: string, target: string): {raw:string; journal:JournalV1} {
  try {
    const j = JSON.parse(raw) as JournalV1;
    if (j.schemaVersion !== 1 || j.targetProfileId !== target || j.input.targetProfileId !== target || j.before.targetProfileId !== target
        || !['cloud-pending','local-pending','checkpoints-pending','completed'].includes(j.phase)) throw new Error('identity/state');
    operationId(j.operationId);
    const candidate = prepareReconciliationCloudCandidateV1(j.input,j.approval,j.updatedBy,j.now);
    const expectedInner = {schemaVersion:1,operationId:j.operationId,targetProfileId:target,input:j.input,approval:j.approval,updatedBy:j.updatedBy,now:j.now,candidate};
    if (!equal(JSON.parse(j.cloudJournal),expectedInner) || !equal(j.desired,prepareLocalReconciliationCandidateV1(j.input,j.approval,j.before,candidate,j.now))) throw new Error('evidence');
    return {raw,journal:j};
  } catch { return fail('INVALID_JOURNAL'); }
}
function readSlot(root: IStorageAdapter, target: string): {raw:string; journal:JournalV1} | null {
  const raw = root.get(SLOT);
  if (raw === null) return null;
  const entry = validateSlot(raw, target);
  assertActiveArchiveCompatible(root, entry);
  return entry;
}

/** Phase 5D.3A.3A: private completed-journal retirement foundation.
 * Operation IDs are globally unique within this storage root, including retired
 * operations. Archives retain exact journal bytes; they are not sync/export
 * payloads and are never a source for automatic recovery or Cloud writes.
 */
function retiredJournalKey(operation: string): string {
  operationId(operation);
  return RETIRED_PREFIX + operation;
}
// An exact completed archive may coexist with its active journal after a
// retirement interruption. Every other same-operation collision is ambiguous
// evidence, not permission to replay a retired operation.
function activeArchiveCompatible(raw: string, journal: JournalV1, archived: string | null): boolean {
  return archived === null || (journal.phase === 'completed' && archived === raw);
}
function assertActiveArchiveCompatible(root: Pick<IStorageAdapter, 'get'>, entry: {raw:string; journal:JournalV1}): void {
  if (!activeArchiveCompatible(entry.raw, entry.journal, root.get(retiredJournalKey(entry.journal.operationId)))) {
    return fail('JOURNAL_ARCHIVE_CONFLICT');
  }
}
export interface ReconciliationJournalRetirementPortV1 {
  root: IStorageAdapter;
  /** Independently verified live account, never derived from journal contents. */
  targetProfileId: string;
  /** Must assert the same live authenticated session, exclusive transition and
   * both local and target writer scopes (including sync queue reservations).
   * Caller owns these protections for the entire retirement operation. */
  assertFence(): void;
}
export interface ReconciliationJournalRetirementApprovalV1 {
  targetProfileId: string;
  operationId: string;
  retirementConfirmed: true;
}
export type ReconciliationJournalRetirementOutcomeV1 = 'retired' | 'already-retired';

function validateCompletedRetirement(raw: string, target: string, operation: string): void {
  try {
    if (!safeJson(JSON.parse(raw))) return fail('INVALID_JOURNAL');
  } catch { return fail('INVALID_JOURNAL'); }
  const {journal} = validateSlot(raw, target);
  if (journal.operationId !== operation) return fail('RETIREMENT_OPERATION_MISMATCH');
  if (journal.phase !== 'completed') return fail('RETIREMENT_PENDING_JOURNAL');
}

/** Explicit retirement only. Never reapply archived library data, compare the
 * old snapshot to newer live data, or touch Cloud/checkpoints. Store and verify
 * the exact completed journal in a private, operation-keyed archive BEFORE
 * removing the active slot. A lost acknowledgement is retryable with the same
 * approval; a conflicting archive is never overwritten. No archive purge API.
 * This is a synchronous storage protocol, not an atomic multi-key transaction.
 * Unresolved deferred evidence blocks retirement; actual playback recovery
 * and caller wiring are separate responsibilities.
 */
export function retireCompletedReconciliationJournalV1(port: ReconciliationJournalRetirementPortV1,
  approval: ReconciliationJournalRetirementApprovalV1): ReconciliationJournalRetirementOutcomeV1 {
  const target = id(port.targetProfileId);
  if (!approval || approval.retirementConfirmed !== true || approval.targetProfileId !== target) return fail('RETIREMENT_APPROVAL_REQUIRED');
  const operation = approval.operationId;
  const archiveKey = retiredJournalKey(operation);
  const guard = () => {
    port.assertFence();
    if (port.targetProfileId !== target) return fail('RETIREMENT_TARGET_CHANGED');
    if (startupRecoveryInFlightV1) return fail('RETIREMENT_RECOVERY_IN_FLIGHT');
    if (startupDeferredReplayFailedV1 || port.root.get(DEFERRED_EVIDENCE_SLOT) !== null) return fail('RETIREMENT_DEFERRED_WRITE_FAILED');
  };
  guard();
  const raw = port.root.get(SLOT);
  if (raw === null) {
    const archived = port.root.get(archiveKey);
    if (archived === null) return fail('RETIREMENT_JOURNAL_MISSING');
    validateCompletedRetirement(archived, target, operation);
    guard();
    if (port.root.get(SLOT) !== null || port.root.get(archiveKey) !== archived) return fail('RETIREMENT_EVIDENCE_CHANGED');
    guard();
    return 'already-retired';
  }
  validateCompletedRetirement(raw, target, operation);
  const archived = port.root.get(archiveKey);
  if (archived !== null && archived !== raw) return fail('RETIREMENT_ARCHIVE_CONFLICT');
  guard();
  if (port.root.get(SLOT) !== raw || port.root.get(archiveKey) !== archived) return fail('RETIREMENT_EVIDENCE_CHANGED');
  if (archived === null) {
    guard();
    port.root.set(archiveKey, raw);
  }
  guard();
  if (port.root.get(archiveKey) !== raw) return fail('RETIREMENT_ARCHIVE_VERIFY_FAILED');
  if (port.root.get(SLOT) !== raw) return fail('RETIREMENT_EVIDENCE_CHANGED');
  guard();
  port.root.remove(SLOT);
  guard();
  if (port.root.get(SLOT) !== null || port.root.get(archiveKey) !== raw) return fail('RETIREMENT_READBACK_FAILED');
  guard();
  return 'retired';
}

/** Phase 5D.3A.2A: advisory startup classification only. No Cloud port, no
 * writes, no automatic authorization to resume or bind a profile. The next
 * stage must acquire the affected fences and revalidate before acting. */
export type StartupReconciliationClassificationV1 =
  | { state: 'none' }
  | { state: 'blocked'; reason: 'storage-unavailable' | 'invalid-journal' | 'identity-required' | 'wrong-account' | 'local-evidence-unavailable' | 'local-conflict' | 'journal-changed' | 'deferred-write-failed' }
  | { state: 'completed-retained' }
  | { state: 'cloud-verification-required'; phase: Exclude<Phase, 'completed'> };

export function classifyStartupReconciliationV1(root: Pick<IStorageAdapter, 'get'>,
  verifiedTargetProfileId: string | null): StartupReconciliationClassificationV1 {
  try {
    if (startupDeferredReplayFailedV1 || root.get(DEFERRED_EVIDENCE_SLOT) !== null) return {state:'blocked',reason:'deferred-write-failed'};
    const result = classifyStartupJournalV1(root, verifiedTargetProfileId);
    if (root.get(DEFERRED_EVIDENCE_SLOT) !== null) return {state:'blocked',reason:'deferred-write-failed'};
    return result;
  } catch { return {state:'blocked',reason:'storage-unavailable'}; }
}

// Internal journal-only classification. The guarded startup attempt separately
// verifies ownership of any marker created by its own deferred admission hook.
function classifyStartupJournalV1(root: Pick<IStorageAdapter, 'get'>,
  verifiedTargetProfileId: string | null): StartupReconciliationClassificationV1 {
  let raw: string | null;
  try { raw = root.get(SLOT); } catch { return { state: 'blocked', reason: 'storage-unavailable' }; }
  let archiveObservation: {key:string; raw:string|null} | null = null;
  const stable = (result: StartupReconciliationClassificationV1): StartupReconciliationClassificationV1 => {
    try {
      if (root.get(SLOT) !== raw) return { state: 'blocked', reason: 'journal-changed' };
      if (archiveObservation && root.get(archiveObservation.key) !== archiveObservation.raw) return {state:'blocked',reason:'invalid-journal'};
      return result;
    } catch { return { state: 'blocked', reason: 'storage-unavailable' }; }
  };
  if (raw === null) return stable({ state: 'none' });
  let j: JournalV1;
  try {
    if (typeof raw !== 'string') return stable({ state: 'blocked', reason: 'invalid-journal' });
    const decoded = JSON.parse(raw);
    if (!safeJson(decoded)) return stable({ state: 'blocked', reason: 'invalid-journal' });
    j = validateSlot(raw, id(decoded?.targetProfileId)).journal;
  } catch { return stable({ state: 'blocked', reason: 'invalid-journal' }); }
  if (typeof verifiedTargetProfileId !== 'string' || !verifiedTargetProfileId.trim()
      || verifiedTargetProfileId.trim() !== verifiedTargetProfileId) {
    return stable({ state: 'blocked', reason: 'identity-required' });
  }
  if (j.targetProfileId !== verifiedTargetProfileId) return stable({ state: 'blocked', reason: 'wrong-account' });
  try {
    const key = retiredJournalKey(j.operationId);
    archiveObservation = {key, raw:root.get(key)};
    if (!activeArchiveCompatible(raw,j,archiveObservation.raw)) return stable({state:'blocked',reason:'invalid-journal'});
  } catch { return stable({state:'blocked',reason:'storage-unavailable'}); }
  // A completed journal is retained evidence, not an instruction to replay.
  // Ordinary later library changes must not be compared to the old snapshot.
  if (j.phase === 'completed') return stable({ state: 'completed-retained' });
  const readOnly: IStorageAdapter = {
    get: key => root.get(key),
    set: () => fail('STARTUP_CLASSIFICATION_WRITE_FORBIDDEN'),
    remove: () => fail('STARTUP_CLASSIFICATION_WRITE_FORBIDDEN'),
  };
  let current: RawReconciliationEvidenceV1;
  try { current = captureRawReconciliationEvidenceV1(readOnly, verifiedTargetProfileId); }
  catch { return stable({ state: 'blocked', reason: 'local-evidence-unavailable' }); }
  const before = LEGACY_LIBRARY_KEYS.map(k => j.before.cached[k]);
  const after = LEGACY_LIBRARY_KEYS.map(k => j.desired.after[k]);
  const actual = LEGACY_LIBRARY_KEYS.map(k => current.cached[k]);
  const compatible = equal(current.independent, j.before.independent) && (
    j.phase === 'cloud-pending' ? equal(current, j.before)
    : j.phase === 'local-pending' ? possible(actual, before, after) && equal(current.checkpoints, j.before.checkpoints)
    : equal(current.cached, j.desired.after) && possible(current.checkpoints, j.before.checkpoints, j.desired.checkpoints));
  return stable(compatible ? { state: 'cloud-verification-required', phase: j.phase }
    : { state: 'blocked', reason: 'local-conflict' });
}

function assertOriginal(port: LocalReconciliationPortV1, before: RawReconciliationEvidenceV1): void {
  port.assertFence();
  assertNoDeferredEvidence(port.root);
  if (!equal(captureRawReconciliationEvidenceV1(port.root, port.targetProfileId), before)) fail('STALE_RAW_EVIDENCE');
}
function guardStore(port: LocalReconciliationPortV1, before?: RawReconciliationEvidenceV1): CloudProfileStore {
  const check = () => { port.assertFence(); if (before) assertOriginal(port,before); };
  return { async read(key) { check(); const r = await port.store.read(key); check(); return r; },
    async write(key,request) { check(); if (!before || key !== PORTABLE_PROFILE_PRIMARY_KEY) return fail('UNAUTHORIZED_WRITE');
      const r = await port.store.write(key,request); check(); return r; } };
}
function possible(actual: readonly (string|null)[], before: readonly (string|null)[], after: readonly (string|null)[]): boolean {
  return actual.every((v,i) => v === before[i] || v === after[i]);
}
function writeVerified(s: IStorageAdapter, k: string, raw: string|null): void {
  if (s.get(k) !== raw) { if (raw === null) s.remove(k); else s.set(k,raw); }
  if (s.get(k) !== raw) fail('LOCAL_READBACK_FAILED');
}
export type LocalReconciliationOutcomeV1 = 'completed' | 'already-completed' | 'cloud-conflict' | 'recovery-required' | 'none';
/** Explicit recovery entry point. Never submits another Cloud write. A journal
 * from a different account blocks access rather than rebinding it. */
export async function resumeLocalReconciliationV1(port: LocalReconciliationPortV1): Promise<LocalReconciliationOutcomeV1> {
  // Ordinary explicit resume must not bypass unresolved deferred evidence.
  const guarded = {...port, assertFence() { port.assertFence(); assertNoDeferredEvidence(port.root); }};
  return resumeLocalReconciliationCoreV1(guarded);
}
async function resumeLocalReconciliationCoreV1(port: LocalReconciliationPortV1): Promise<LocalReconciliationOutcomeV1> {
  port.assertFence(); const entry = readSlot(port.root,id(port.targetProfileId)); if (!entry) return 'none';
  let {raw,journal:j} = entry; if (j.phase === 'completed') return 'already-completed';
  publishLibraryOperationStage(port.report,'verifying');
  const observed = await inspectReconciliationCloudRecoveryV1({targetProfileId:port.targetProfileId,store:guardStore(port),journal:{read:()=>j.cloudJournal,write:()=>fail('UNAUTHORIZED_WRITE')}});
  port.assertFence(); if (port.root.get(SLOT) !== raw) return fail('JOURNAL_CHANGED');
  assertActiveArchiveCompatible(port.root,{raw,journal:j});
  if (observed !== 'desired-observed') return 'recovery-required';
  const current = captureRawReconciliationEvidenceV1(port.root,port.targetProfileId);
  if (!equal(current.independent,j.before.independent)) return fail('INDEPENDENT_CHANGED');
  const before = LEGACY_LIBRARY_KEYS.map(k=>j.before.cached[k]), after = LEGACY_LIBRARY_KEYS.map(k=>j.desired.after[k]), actual = LEGACY_LIBRARY_KEYS.map(k=>current.cached[k]);
  if (j.phase === 'cloud-pending' && !equal(current,j.before)) return fail('STALE_RAW_EVIDENCE');
  if (j.phase === 'local-pending' && (!possible(actual,before,after) || !equal(current.checkpoints,j.before.checkpoints))) return fail('RECOVERY_CONFLICT');
  if (j.phase === 'checkpoints-pending' && (!equal(current.cached,j.desired.after) || !possible(current.checkpoints,j.before.checkpoints,j.desired.checkpoints))) return fail('RECOVERY_CONFLICT');
  const mark = (phase:Phase) => { j = {...j,phase}; raw = writeSlot(port.root,raw,j); };
  if (j.phase === 'cloud-pending') mark('local-pending');
  const storage = openReadyLibraryProfileV1(port.root,port.targetProfileId).storage;
  if (j.phase === 'local-pending') {
    publishLibraryOperationStage(port.report,'applying');
    for (const k of LEGACY_LIBRARY_KEYS) { port.assertFence(); assertActiveArchiveCompatible(port.root,{raw,journal:j}); const v=storage.get(k); if(v!==j.before.cached[k]&&v!==j.desired.after[k])return fail('RECOVERY_CONFLICT'); writeVerified(storage,k,j.desired.after[k]); }
    if (!equal(capture(storage),j.desired.after)) return fail('LOCAL_READBACK_FAILED');
    mark('checkpoints-pending');
  }
  publishLibraryOperationStage(port.report,'verifying');
  // Checkpoints must never claim convergence before all five local keys and
  // the desired Cloud result have been verified. A partial checkpoint commit
  // remains journaled and runtime must keep all automatic sync fenced.
  const keys = checkpointKeys(port.targetProfileId);
  for (let i=0;i<keys.length;i++) { port.assertFence();assertActiveArchiveCompatible(port.root,{raw,journal:j});const v=port.root.get(keys[i]!);if(v!==j.before.checkpoints[i]&&v!==j.desired.checkpoints[i])return fail('RECOVERY_CONFLICT');writeVerified(port.root,keys[i]!,j.desired.checkpoints[i]!); }
  if (!equal(captureRawReconciliationEvidenceV1(port.root,port.targetProfileId),{targetProfileId:port.targetProfileId,independent:j.before.independent,cached:j.desired.after,checkpoints:j.desired.checkpoints})) return fail('FINAL_READBACK_FAILED');
  if (j.approval.choice === 'merge-with-device-removals') {
    port.assertFence();
    settleDeviceRemovalEvidenceV1(port.root,port.targetProfileId,j.input.deviceRemovals?.map(item=>item.key) ?? []);
  }
  mark('completed'); return 'completed';
}
/** Execute only an approved exact preview; persist raw backup and the shared
 * engine journal together before the first conditional write. No automatic
 * replay, clearing, remote restoration or authentication changes. */
function portableLocalSources(input: ReconciliationInputV1) {
  return {local:input.local,cached:input.cached,...(input.deviceRemovals?.length ? {deviceRemovals:input.deviceRemovals} : {})};
}
export async function executeLocalReconciliationV1(port: LocalReconciliationPortV1,input:ReconciliationInputV1,approval:ReconciliationApprovalV1,
  evidence:RawReconciliationEvidenceV1,opId:string,updatedBy:string,now:number):Promise<LocalReconciliationOutcomeV1> {
  port.assertFence(); assertNoDeferredEvidence(port.root); operationId(opId); input=clone(input);approval=clone(approval);evidence=clone(evidence);
  if (port.targetProfileId!==input.targetProfileId || evidence.targetProfileId!==port.targetProfileId) return fail('TARGET_MISMATCH');
  if (port.root.get(SLOT)!==null) return fail('JOURNAL_RETAINED');
  const assertOperationUnused = () => {
    port.assertFence();
    if (port.root.get(retiredJournalKey(opId)) !== null) return fail('OPERATION_ALREADY_RETIRED');
  };
  assertOperationUnused();
  assertOriginal(port,evidence);
  const candidate=prepareReconciliationCloudCandidateV1(input,approval,updatedBy,now);
  const desired=prepareLocalReconciliationCandidateV1(input,approval,evidence,candidate,now);
  const expectedInner={schemaVersion:1,operationId:opId,targetProfileId:port.targetProfileId,input,approval,updatedBy,now,candidate};
  const outcome=await executeReconciliationCloudStepV1({targetProfileId:port.targetProfileId,store:guardStore(port,evidence),
    readLocalSources:()=>{assertOriginal(port,evidence);const fresh=port.readLocalSources();if(!equal(fresh,portableLocalSources(input)))return fail('STALE_PORTABLE_SOURCE');return fresh;},
    journal:{read:()=>{const r=readSlot(port.root,port.targetProfileId);return r?.journal.cloudJournal??null;},write:(inner)=>{
      assertOriginal(port,evidence);assertOperationUnused();if(!equal(JSON.parse(inner),expectedInner))return fail('CLOUD_JOURNAL_MISMATCH');
      writeSlot(port.root,null,{schemaVersion:1,operationId:opId,phase:'cloud-pending',targetProfileId:port.targetProfileId,input,approval,updatedBy,now,before:evidence,desired,cloudJournal:inner});
    }}},approval,opId,updatedBy,now);
  if(outcome==='cloud-conflict')return 'cloud-conflict';if(outcome==='recovery-required')return 'recovery-required';
  return resumeLocalReconciliationV1(port);
}


/** Phase 5D.3A.2B: guarded recovery execution, not provider initialization.
 * The future startup caller MUST keep profile binding, playback writers and
 * automatic/manual synchronization closed from before this call until it
 * consumes a ready result for the same live authenticated session. A blocked
 * result MUST leave that admission gate closed. This module neither owns that
 * persistent admission gate nor mounts any runtime provider. The exclusive
 * transition below protects the actual attempt, including queue drainage;
 * its lease is always released on return. No Cloud write capability is accepted.
 */
export interface StartupReconciliationRecoveryPortV1 {
  root: IStorageAdapter;
  /** Root-owned startup opts in to durable admission even before a queue exists. */
  durableAdmission?: boolean;
  /** Throw unless the startup caller's admission barrier is still closed. */
  assertStartupAdmissionClosed(): void;
  /** Fresh, authenticated account identity, not the journal's claimed identity.
   * Throw if the original session is no longer authoritative (even if the
   * replacement session has the same profile ID). Null is valid with no journal. */
  getVerifiedTargetProfileId(): string | null;
  /** Must use only the bound, verified session for this exact profile. */
  readCloudForTarget(profileId: string, key: string): ReturnType<CloudProfileStore['read']>;
}

type StartupClassificationBlockReasonV1 = Extract<StartupReconciliationClassificationV1, {state:'blocked'}>['reason'];
type StartupRecoveryBlockReasonV1 = StartupClassificationBlockReasonV1
  | 'startup-admission-not-closed' | 'identity-changed' | 'transition-unavailable'
  | 'cloud-unconfirmed' | 'recovery-failed' | 'deferred-write-failed';
export type StartupReconciliationRecoveryResultV1 =
  | { state: 'ready'; reason: 'no-journal' | 'completed-retained' | 'recovered' }
  | { state: 'blocked'; reason: StartupRecoveryBlockReasonV1 };

class StartupRecoveryGuardErrorV1 extends Error {
  constructor(readonly reason: StartupRecoveryBlockReasonV1) { super('LIBRARY_STARTUP_RECOVERY_' + reason); }
}
const startupBlocked = (reason: StartupRecoveryBlockReasonV1): StartupReconciliationRecoveryResultV1 => ({state:'blocked',reason});

/** Resume only an already-approved, validated journal and only if the exact
 * desired Cloud state is observed by the existing recovery engine. Inability
 * to confirm Cloud truth is not permission to replay the original request.
 * Results contain no journal data, account IDs or provider error strings. */
let startupRecoveryInFlightV1 = false;
// There is one canonical reconciliation journal and startup admission gate per
// JS runtime. A failed deferred callback cannot be reconstructed from a
// completed journal. Do not let a new port, session or attempt silently clear
// that failure. The durable marker is written before deferred acceptance;
// this latch is the conservative fallback if marker persistence itself fails.
let startupDeferredReplayFailedV1 = false;
export async function recoverStartupReconciliationV1(port: StartupReconciliationRecoveryPortV1): Promise<StartupReconciliationRecoveryResultV1> {
  // The journal is a single global slot. Even a concurrent completed-journal
  // observer must not declare readiness while the first attempt is releasing.
  if (startupRecoveryInFlightV1) return startupBlocked('transition-unavailable');
  if (startupDeferredReplayFailedV1) return startupBlocked('deferred-write-failed');
  startupRecoveryInFlightV1 = true;
  try { return await recoverStartupReconciliationAttemptV1(port); }
  finally { startupRecoveryInFlightV1 = false; }
}

let startupPlaybackSequenceV1 = 0;
/** Recover a persisted payload or own fresh startup admission before the
 * first fence publication. Never reconstruct historical markers or resubmit
 * a Cloud write. A journal-free startup uses a distinct operation ID. */
async function recoverPersistedPlaybackAtStartupV1(port: StartupReconciliationRecoveryPortV1,
  target: string, initialRaw: string | null, assertSession: () => void): Promise<StartupReconciliationRecoveryResultV1> {
  let raw: string | null = initialRaw;
  let queue: DeferredActivityJournalV1 | null = null;
  try { if (initialRaw !== null) queue = parseDeferredActivity(initialRaw); }
  catch { return startupBlocked('deferred-write-failed'); }
  if (queue && queue.targetProfileId !== target) return startupBlocked('wrong-account');
  let op: string;
  let original: string | null;
  let archive: string | null;
  let archiveKey: string;
  let failed = false, recording = false, entered = false;
  let heldGuard: (()=>void) | null = null;
  const retain = () => {
    try {
      assertSession();
      // Restore only this previously verified evidence, under our own lease.
      if (!heldGuard) return;
      heldGuard();
      if (isLibraryRuntimeTransitionActiveV1(null) && isLibraryRuntimeTransitionActiveV1(target)
          && port.root.get(DEFERRED_EVIDENCE_SLOT) === null) port.root.set(DEFERRED_EVIDENCE_SLOT,raw??DEFERRED_EVIDENCE_BYTES);
    } catch { /* The process latch remains closed. Never overwrite unknown bytes. */ }
  };
  const latch = () => { failed = startupDeferredReplayFailedV1 = true; retain(); };
  const verifyPayload = () => {
    assertSession();
    if (startupDeferredReplayFailedV1 || port.root.get(DEFERRED_EVIDENCE_SLOT) !== raw) { latch(); throw new StartupRecoveryGuardErrorV1('deferred-write-failed'); }
    assertSession();
  };
  try {
    verifyPayload(); original = port.root.get(SLOT);
    if (!queue) {
      const initial = classifyStartupJournalV1(port.root,target);
      if (initial.state==='blocked') return startupBlocked(initial.reason);
      if (port.root.get(SLOT)!==original) return startupBlocked('journal-changed');
    }
    const active = original===null ? null : validateSlot(original,target).journal;
    op = queue?.operationId ?? active?.operationId ?? `startup-${Date.now()}-${++startupPlaybackSequenceV1}-${Math.random().toString(36).slice(2)}`;
    archiveKey = retiredJournalKey(op); archive = port.root.get(archiveKey);
    if (archive !== null) {
      if (!queue && active===null) return startupBlocked('invalid-journal');
      validateCompletedRetirement(archive,target,op);
    }
    if (active && (active.operationId !== op || (active.phase !== 'completed' && queue?.sealed))) return startupBlocked('deferred-write-failed');
    verifyPayload();
  } catch (e) { return startupBlocked(e instanceof StartupRecoveryGuardErrorV1 ? e.reason : 'invalid-journal'); }
  let ready: Extract<StartupReconciliationRecoveryResultV1,{state:'ready'}> | null = null;
  let settledSlot: string | null = original;
  const assertArchive = () => {
    assertSession();
    if (port.root.get(archiveKey) !== archive) throw new StartupRecoveryGuardErrorV1('journal-changed');
  };
  const assertOriginal = () => {
    verifyPayload(); assertArchive();
    if (port.root.get(SLOT) !== original) throw new StartupRecoveryGuardErrorV1('journal-changed');
  };
  const activityPort = (assertHeld:()=>void, root:IStorageAdapter=port.root): DeferredActivityPortV1 => ({
    root,targetProfileId:target,operationId:op,assertFence(){assertHeld();assertSession();assertArchive();if(failed || startupDeferredReplayFailedV1)throw Error('STARTUP_PAYLOAD_FAILED');},
  });
  const durable: DurablePlaybackTransitionV1 = {
    admit(profileId,event,assertHeld) {
      if(recording){latch();return fail('STARTUP_PAYLOAD_REENTRANT');}
      recording=true;
      try {
        heldGuard=assertHeld;assertHeld();verifyPayload();assertArchive();
        if(!entered)assertOriginal();
        const snapshot=event();assertHeld();verifyPayload();
        if(!entered)assertOriginal();
        if(snapshot.profileId!==profileId)return fail('STARTUP_PAYLOAD_SCOPE');
        raw=appendDeferredPlaybackEventV1(activityPort(assertHeld),snapshot);
        verifyPayload();assertHeld();
      } catch {latch();return fail('STARTUP_PAYLOAD_ADMISSION');}
      finally{recording=false;}
    },
    finalize(assertHeld) {
      if (!ready) return; // Unconfirmed reconciliation: keep all bytes.
      try {
        assertHeld();verifyPayload();assertArchive();
        if(port.root.get(SLOT)!==settledSlot)return fail('STARTUP_PAYLOAD_JOURNAL_CHANGED');
        if(raw===null)return; // No admitted activity: never create a queue merely to drain.
        // Track the most recent verified cursor even if final removal loses its acknowledgement.
        const transfer = observeLocalLibraryTransferV1(port.root);
        if(transfer.pending)return fail('STARTUP_PAYLOAD_TRANSFER_PENDING');
        const assertReplay=()=>{assertHeld();assertSession();assertArchive();if(failed||port.root.get(SLOT)!==settledSlot||observeLocalLibraryTransferV1(port.root).raw!==transfer.raw)return fail('STARTUP_PAYLOAD_JOURNAL_CHANGED');};
        const replayRoot:IStorageAdapter={get(key){assertReplay();const value=port.root.get(key);assertReplay();return value;},set(key,value){assertReplay();port.root.set(key,value);assertReplay();if(key===DEFERRED_EVIDENCE_SLOT){if(port.root.get(key)!==value)return fail('STARTUP_PAYLOAD_VERIFY');raw=value;assertReplay();}},remove(key){assertReplay();port.root.remove(key);assertReplay();}};
        if(replayDeferredPlaybackEventsV1(activityPort(assertHeld,replayRoot))!=='replayed')return fail('STARTUP_PAYLOAD_VERIFY');
        assertHeld();assertSession();assertArchive();
        if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null || port.root.get(SLOT)!==settledSlot)return fail('STARTUP_PAYLOAD_VERIFY');
        raw=null;
      }catch{latch();return fail('STARTUP_PAYLOAD_REPLAY');}
    },
  };
  const blockedError = (e:unknown) => startupBlocked(e instanceof StartupRecoveryGuardErrorV1 ? e.reason : isPortableProfileTransitionReservedError(e)?'transition-unavailable':'recovery-failed');
  try {
    return await runExclusivePortableProfileCloudTransition<StartupReconciliationRecoveryResultV1>(target,async lease=>{
      try {
        heldGuard=lease.assertHeld;
        const assertFence=()=>{lease.assertHeld();verifyPayload();assertArchive();if(!lease.scopes.includes('local')||!lease.scopes.includes('profile:'+target))throw new StartupRecoveryGuardErrorV1('transition-unavailable');};
        assertFence();assertOriginal();entered=true;lease.setPhase('recovering');assertOriginal();
        const initial=classifyStartupJournalV1(port.root,target);assertOriginal();
        if(initial.state==='blocked')return startupBlocked(initial.reason);
        if(hasPendingLocalLibraryTransferV1(port.root)) {
          if(initial.state==='cloud-verification-required' || (raw!==null && parseDeferredActivity(raw).sealed)) return startupBlocked('deferred-write-failed');
          // No reconciliation application may overlap a pending independent
          // transfer. Settle the existing transfer under both fences before
          // calculating any new playback plan; never alter a sealed plan.
          const check=()=>{assertFence();assertOriginal();};
          const transferRoot:IStorageAdapter={get(key){check();const value=port.root.get(key);check();return value;},set(key,value){check();port.root.set(key,value);check();},remove(key){check();port.root.remove(key);check();}};
          recoverLocalLibraryBeforeProfileBindingV1(transferRoot);check();
          if(hasPendingLocalLibraryTransferV1(transferRoot))return startupBlocked('deferred-write-failed');
        }
        if(initial.state==='cloud-verification-required') {
          if(original===null)return startupBlocked('journal-changed');
          const expected=JSON.stringify({...validateSlot(original,target).journal,phase:'completed'});
          const root:IStorageAdapter={get(key){assertFence();return port.root.get(key);},set(key,value){assertFence();if(key===DEFERRED_EVIDENCE_SLOT)return fail('STARTUP_PAYLOAD_WRITE');port.root.set(key,value);assertFence();},remove(key){assertFence();if(key===SLOT||key===DEFERRED_EVIDENCE_SLOT)return fail('STARTUP_PAYLOAD_REMOVE');port.root.remove(key);assertFence();}};
          const result=await resumeLocalReconciliationCoreV1({root,targetProfileId:target,assertFence,store:{async read(key){assertFence();assertOriginal();if(key!==PORTABLE_PROFILE_PRIMARY_KEY)return fail('UNAUTHORIZED_READ');const response=await port.readCloudForTarget(target,key);assertFence();assertOriginal();return response;},async write(){return fail('UNAUTHORIZED_WRITE');}},readLocalSources(){return fail('STARTUP_SOURCE_READ_FORBIDDEN');}});
          assertFence();
          if(result!=='completed'){assertOriginal();return startupBlocked('cloud-unconfirmed');}
          if(port.root.get(SLOT)!==expected||classifyStartupJournalV1(port.root,target).state!=='completed-retained')return startupBlocked('journal-changed');
          settledSlot=expected;ready={state:'ready',reason:'recovered'};
        } else {assertOriginal();ready={state:'ready',reason:initial.state==='none'?'no-journal':'completed-retained'};}
        return ready;
      } catch(e) {return blockedError(e);}
    },[null,target],(result,replayed)=>{
      if(!replayed||failed){latch();return startupBlocked('deferred-write-failed');}
      try {
        assertSession();assertArchive();
        if(result.state==='ready'){
          if(raw!==null||port.root.get(DEFERRED_EVIDENCE_SLOT)!==null)return startupBlocked('deferred-write-failed');
          if(port.root.get(SLOT)!==settledSlot)return startupBlocked('journal-changed');
        }else verifyPayload();
        return result;
      }catch(e){return blockedError(e);}
    },()=>{latch();return fail('STARTUP_PAYLOAD_LEGACY_CALLBACK');},durable);
  }catch(e){if(failed)latch();return blockedError(e);}
}

async function recoverStartupReconciliationAttemptV1(port: StartupReconciliationRecoveryPortV1): Promise<StartupReconciliationRecoveryResultV1> {
  const assertAdmission = () => {
    try { port.assertStartupAdmissionClosed(); }
    catch { throw new StartupRecoveryGuardErrorV1('startup-admission-not-closed'); }
  };
  let target: string | null;
  try {
    assertAdmission();
    try { target = port.getVerifiedTargetProfileId(); }
    catch { return startupBlocked('identity-required'); }
  } catch { return startupBlocked('startup-admission-not-closed'); }
  const assertSession = () => {
    assertAdmission();
    let current: string | null;
    try { current = port.getVerifiedTargetProfileId(); }
    catch { throw new StartupRecoveryGuardErrorV1('identity-changed'); }
    if (current !== target) throw new StartupRecoveryGuardErrorV1('identity-changed');
  };
  // A durable payload is recoverable only through its own verified operation.
  // Legacy evidence retains the original fail-closed behavior below.
  try {
    assertSession();
    const payload = port.root.get(DEFERRED_EVIDENCE_SLOT);
    assertSession();
    if (payload !== null && payload !== DEFERRED_EVIDENCE_BYTES) {
      if (target === null) return startupBlocked('deferred-write-failed');
      return await recoverPersistedPlaybackAtStartupV1(port,target,payload,assertSession);
    }
    if (payload===null && target!==null && port.durableAdmission===true) {
      return await recoverPersistedPlaybackAtStartupV1(port,target,null,assertSession);
    }
  } catch(e) { return startupBlocked(e instanceof StartupRecoveryGuardErrorV1?e.reason:'storage-unavailable'); }
  const readSlotGuarded = () => {
    assertSession();
    try { return port.root.get(SLOT); }
    catch { throw new StartupRecoveryGuardErrorV1('storage-unavailable'); }
  };
  const assertSlot = (expected: string | null) => {
    if (readSlotGuarded() !== expected) throw new StartupRecoveryGuardErrorV1('journal-changed');
  };
  // Only this invocation can remove a marker it successfully created. A
  // pre-existing (including malformed) marker must never be cleared here.
  let ownsDeferredMarker = false;
  let deferredEvidenceFailed = false;
  const assertDeferredMarker = () => {
    let observed: string | null;
    try { observed = port.root.get(DEFERRED_EVIDENCE_SLOT); }
    catch {
      if (ownsDeferredMarker) startupDeferredReplayFailedV1 = deferredEvidenceFailed = true;
      throw new StartupRecoveryGuardErrorV1('storage-unavailable');
    }
    if (observed !== (ownsDeferredMarker ? DEFERRED_EVIDENCE_BYTES : null)) {
      if (ownsDeferredMarker) {
        startupDeferredReplayFailedV1 = deferredEvidenceFailed = true;
        // Preserve unexpected bytes. If our marker disappeared, make a best
        // effort to restore evidence, but never report readiness this runtime.
        if (observed === null) {
          try {
            port.root.set(DEFERRED_EVIDENCE_SLOT, DEFERRED_EVIDENCE_BYTES);
            if (port.root.get(DEFERRED_EVIDENCE_SLOT) !== DEFERRED_EVIDENCE_BYTES) return fail('DEFERRED_EVIDENCE_VERIFY_FAILED');
          } catch { /* The process latch is already closed. */ }
        }
      }
      throw new StartupRecoveryGuardErrorV1('deferred-write-failed');
    }
  };
  let recordingDeferredEvidence = false;
  const beforeDeferredWrite = () => {
    if (recordingDeferredEvidence) {
      deferredEvidenceFailed = startupDeferredReplayFailedV1 = true;
      return fail('DEFERRED_EVIDENCE_REENTRANT');
    }
    recordingDeferredEvidence = true;
    try {
      assertSession();
      assertDeferredMarker();
      if (!ownsDeferredMarker) {
        port.root.set(DEFERRED_EVIDENCE_SLOT, DEFERRED_EVIDENCE_BYTES);
        if (port.root.get(DEFERRED_EVIDENCE_SLOT) !== DEFERRED_EVIDENCE_BYTES) return fail('DEFERRED_EVIDENCE_VERIFY_FAILED');
        ownsDeferredMarker = true;
      }
      assertSession();
    } catch {
      deferredEvidenceFailed = true;
      startupDeferredReplayFailedV1 = true;
      return fail('DEFERRED_EVIDENCE_PERSIST_FAILED');
    } finally { recordingDeferredEvidence = false; }
  };
  const classify = (expected: string | null) => {
    assertSlot(expected); assertDeferredMarker();
    const decision = classifyStartupJournalV1({get(key) { assertSession(); return port.root.get(key); }}, target);
    assertSlot(expected); assertDeferredMarker();
    return decision;
  };
  const blockedError = (error: unknown): StartupReconciliationRecoveryResultV1 => startupBlocked(
    error instanceof StartupRecoveryGuardErrorV1 ? error.reason : isPortableProfileTransitionReservedError(error) ? 'transition-unavailable' : 'recovery-failed');
  try {
    const original = readSlotGuarded();
    const initial = classify(original);
    if (initial.state === 'blocked') return startupBlocked(initial.reason);
    if (initial.state === 'none') return {state:'ready',reason:'no-journal'};
    if (initial.state === 'completed-retained') return {state:'ready',reason:'completed-retained'};
    // Classifier has verified this identity against the original journal.
    if (target === null) return startupBlocked('identity-required');
    const verifiedTarget = target;
    if (original === null) return startupBlocked('journal-changed');
    const completedExpected = JSON.stringify({...validateSlot(original,verifiedTarget).journal,phase:'completed'});
    let finishedSlot: string | null = null;
    return await runExclusivePortableProfileCloudTransition<StartupReconciliationRecoveryResultV1>(verifiedTarget, async lease => {
      // Return a blocked result for an attempt failure so the coordinator still
      // invokes afterRelease and reports any failed deferred callbacks.
      try {
        const assertFence = () => {
          lease.assertHeld();
          if (!lease.scopes.includes('local') || !lease.scopes.includes('profile:' + verifiedTarget)) {
            throw new StartupRecoveryGuardErrorV1('transition-unavailable');
          }
          assertSession(); assertDeferredMarker();
        };
        assertFence();
        lease.setPhase('recovering');
        // All previously admitted account transactions have now drained. Reject
        // any journal change, rather than resuming a different approved operation.
        const current = classify(original);
        if (current.state === 'blocked') return startupBlocked(current.reason);
        if (current.state !== 'cloud-verification-required') return startupBlocked('journal-changed');
        assertFence();
        let firstJournalRead = true;
        const root: IStorageAdapter = {
          get(key) {
            assertFence();
            const value = port.root.get(key);
            if (key === SLOT && firstJournalRead) {
              firstJournalRead = false;
              if (value !== original) throw new StartupRecoveryGuardErrorV1('journal-changed');
            }
            return value;
          },
          set(key, value) { assertFence(); port.root.set(key,value); },
          remove(key) { assertFence(); if (key === SLOT) return fail('STARTUP_JOURNAL_REMOVAL_FORBIDDEN'); port.root.remove(key); },
        };
        const result = await resumeLocalReconciliationCoreV1({
          root, targetProfileId: verifiedTarget, assertFence,
          store: {
            async read(key) {
              assertFence(); assertSlot(original);
              if (key !== PORTABLE_PROFILE_PRIMARY_KEY) return fail('UNAUTHORIZED_READ');
              const observed = await port.readCloudForTarget(verifiedTarget,key);
              assertFence(); assertSlot(original);
              return observed;
            },
            async write() { return fail('UNAUTHORIZED_WRITE'); },
          },
          readLocalSources() { return fail('STARTUP_SOURCE_READ_FORBIDDEN'); },
        });
        assertFence();
        if (result !== 'completed') {
          assertSlot(original);
          return startupBlocked('cloud-unconfirmed');
        }
        // Verify completion and keep its exact bytes for post-release validation.
        finishedSlot = readSlotGuarded();
        if (finishedSlot !== completedExpected) return startupBlocked('journal-changed');
        if (classify(finishedSlot).state !== 'completed-retained') return startupBlocked('recovery-failed');
        return {state:'ready',reason:'recovered'};
      } catch (error) { return blockedError(error); }
    }, [null, verifiedTarget], (result, replaySucceeded) => {
      // Record replay failure before checking session identity: both can fail
      // during final release, and later attempts must not lose the failure.
      if (!replaySucceeded || deferredEvidenceFailed) {
        startupDeferredReplayFailedV1 = true;
        return startupBlocked('deferred-write-failed');
      }
      assertSession();
      assertDeferredMarker();
      if (ownsDeferredMarker) {
        // All accepted callbacks returned normally; clear only our exact
        // marker after final replay and live-session validation. No clearing
        // of unresolved evidence from an earlier attempt, even after reboot.
        try {
          port.root.remove(DEFERRED_EVIDENCE_SLOT);
          if (port.root.get(DEFERRED_EVIDENCE_SLOT) !== null) return fail('DEFERRED_EVIDENCE_CLEAR_FAILED');
          ownsDeferredMarker = false;
        } catch {
          startupDeferredReplayFailedV1 = true;
          return startupBlocked('deferred-write-failed');
        }
      }
      assertSession();
      if (result.state === 'ready') {
        if (finishedSlot === null || classify(finishedSlot).state !== 'completed-retained') return startupBlocked('recovery-failed');
      }
      return result;
    }, beforeDeferredWrite);
  } catch (error) { return blockedError(error); }
}

// Phase 5D.3A.4A: caller-owned startup admission state machine. The provider
// must mount exactly one controller, close it before identity transitions,
// and publish prepared storage / admit sync only after the current session is
// ready. A session is a stable object for ONE verified authentication epoch,
// not a profile ID or an object reconstructed on each render.
export interface LibraryStartupSessionV1 {
  readonly profileId: string | null;
}
export type LibraryStartupAdmissionStateV1 =
  | { phase: 'closed' | 'recovering' | 'binding' }
  | { phase: 'blocked'; reason: StartupRecoveryBlockReasonV1 | 'profile-binding-failed' | 'copy-consent-required' }
  | { phase: 'ready'; reason: Extract<StartupReconciliationRecoveryResultV1, {state:'ready'}>['reason'] };
export interface LibraryStartupAdmissionPortV1 {
  root: IStorageAdapter;
  durableAdmission?: boolean;
  /** Throw while restoring, unverified or retired. Null profileId denotes a
   * verified signed-out epoch, not an unknown authentication state. */
  getVerifiedSession(): LibraryStartupSessionV1;
  /** The next integration stage must bind this read to the exact live session. */
  readCloudForSession(session: LibraryStartupSessionV1, profileId: string, key: string): ReturnType<CloudProfileStore['read']>;
  /** Synchronous preparation only; never publish storage, mount writers or
   * start sync here. Recheck the guard before storage/checkpoint mutations.
   * Returning true confirms preparation succeeded, not admission. */
  prepareProfile(session: LibraryStartupSessionV1, assertAdmissionClosed: () => void): true | 'copy-consent-required';
}
export interface LibraryStartupAdmissionControllerV1 {
  initialize(session: LibraryStartupSessionV1): Promise<LibraryStartupAdmissionStateV1>;
  close(): void;
  getState(): LibraryStartupAdmissionStateV1;
  isAdmissionOpen(session: LibraryStartupSessionV1): boolean;
}
export function createLibraryStartupAdmissionControllerV1(port: LibraryStartupAdmissionPortV1): LibraryStartupAdmissionControllerV1 {
  type Attempt = { session: LibraryStartupSessionV1; target: string | null };
  let active: Attempt | null = null;
  let flight: Promise<LibraryStartupAdmissionStateV1> | null = null;
  let state: LibraryStartupAdmissionStateV1 = {phase:'closed'};
  const blocked = (reason: Extract<LibraryStartupAdmissionStateV1,{phase:'blocked'}>['reason']): LibraryStartupAdmissionStateV1 => ({phase:'blocked',reason});
  const snapshot = (): LibraryStartupAdmissionStateV1 => ({...state});
  const valid = (attempt: Attempt): boolean => {
    if (active !== attempt) return false;
    try {
      return port.getVerifiedSession() === attempt.session && attempt.session.profileId === attempt.target && active === attempt;
    } catch { return false; }
  };
  const getState = (): LibraryStartupAdmissionStateV1 => {
    const observed = active;
    if (observed && !valid(observed) && active === observed) {
      active = null; state = blocked('identity-changed');
    }
    return snapshot();
  };
  const close = () => { active = null; state = {phase:'closed'}; };
  const initialize = (session: LibraryStartupSessionV1): Promise<LibraryStartupAdmissionStateV1> => {
    const current = getState();
    if (active?.session === session && flight) return flight;
    if (active?.session === session && current.phase === 'ready') return Promise.resolve(current);
    // Invalidating a flight does not cancel its underlying Cloud read or
    // release its lease. A replacement epoch must wait for actual settlement.
    if (flight) {
      close(); state = blocked('transition-unavailable');
      return Promise.resolve(snapshot());
    }
    let target: string | null;
    try {
      target = session.profileId;
      if (target !== null && (typeof target !== 'string' || !target.trim() || target.trim() !== target)) throw Error();
    } catch {
      close(); state = blocked('identity-required'); return Promise.resolve(snapshot());
    }
    const attempt: Attempt = {session,target};
    active = attempt; state = {phase:'recovering'};
    const stop = (reason: Extract<LibraryStartupAdmissionStateV1,{phase:'blocked'}>['reason']): LibraryStartupAdmissionStateV1 => {
      const result = blocked(reason);
      // A superseded attempt must never publish its outcome into a newer epoch.
      if (active === attempt) { active = null; state = result; }
      return {...result};
    };
    const assertClosed = () => {
      if (!valid(attempt) || (state.phase !== 'recovering' && state.phase !== 'binding')) {
        throw new StartupRecoveryGuardErrorV1('identity-changed');
      }
    };
    const root: IStorageAdapter = {
      get(key) { assertClosed(); const value = port.root.get(key); assertClosed(); return value; },
      set(key,value) { assertClosed(); port.root.set(key,value); assertClosed(); },
      remove(key) { assertClosed(); port.root.remove(key); assertClosed(); },
    };
    // Schedule only after installing the single-flight token. No recovery or
    // preparation callback can reenter initialization before it is installed.
    flight = Promise.resolve().then(async (): Promise<LibraryStartupAdmissionStateV1> => {
      try {
        assertClosed();
        let initialSlot: string | null;
        try { initialSlot = root.get(SLOT); }
        catch (error) { throw error instanceof StartupRecoveryGuardErrorV1 ? error : new StartupRecoveryGuardErrorV1('storage-unavailable'); }
        const recovered = await recoverStartupReconciliationV1({
          root, durableAdmission: port.durableAdmission, assertStartupAdmissionClosed: assertClosed,
          getVerifiedTargetProfileId() { assertClosed(); return target; },
          async readCloudForTarget(id,key) {
            assertClosed();
            if (id !== target || key !== PORTABLE_PROFILE_PRIMARY_KEY) throw new StartupRecoveryGuardErrorV1('identity-changed');
            const response = await port.readCloudForSession(session,id,key);
            assertClosed(); return response;
          },
        });
        assertClosed();
        if (recovered.state === 'blocked') return stop(recovered.reason);
        // Re-observe exact journal bytes around profile preparation. No new
        // pending journal or unresolved marker may become a ready binding.
        const retained = root.get(SLOT);
        // The engine's ready decision must describe the very same journal we
        // observed before invoking it, not another completed operation that
        // appeared while the async continuation was pending.
        const expectedSlot = recovered.reason === 'recovered' && initialSlot !== null && target !== null
          ? JSON.stringify({...validateSlot(initialSlot,target).journal,phase:'completed'}) : initialSlot;
        if (retained !== expectedSlot) return stop('journal-changed');
        const expected = recovered.reason === 'no-journal' ? 'none' : 'completed-retained';
        const verifyBindingEvidence = () => {
          assertClosed();
          if (root.get(SLOT) !== retained) throw new StartupRecoveryGuardErrorV1('journal-changed');
          const decision = classifyStartupReconciliationV1(root,target);
          if (decision.state === 'blocked') throw new StartupRecoveryGuardErrorV1(decision.reason);
          if (decision.state !== expected || root.get(SLOT) !== retained) throw new StartupRecoveryGuardErrorV1('journal-changed');
          assertClosed();
        };
        verifyBindingEvidence();
        state = {phase:'binding'};
        try {
          const prepared = port.prepareProfile(session,verifyBindingEvidence);
          if (prepared !== true) return stop(prepared === 'copy-consent-required' ? prepared : 'profile-binding-failed');
        } catch (error) {
          if (!valid(attempt)) return stop('identity-changed');
          return stop(error instanceof StartupRecoveryGuardErrorV1 ? error.reason : 'profile-binding-failed');
        }
        verifyBindingEvidence();
        state = {phase:'ready',reason:recovered.reason};
        return snapshot();
      } catch (error) {
        return stop(!valid(attempt) ? 'identity-changed' : error instanceof StartupRecoveryGuardErrorV1 ? error.reason : 'recovery-failed');
      }
    }).finally(() => { flight = null; });
    return flight;
  };
  return {initialize,close,getState,isAdmissionOpen(session) { return !startupDeferredReplayFailedV1 && getState().phase === 'ready' && active?.session === session; }};
}


// Phase 5D.3C.1: advisory live comparison, never an execution approval.
// The read runs in the existing account Cloud queue, without a writer fence:
// ordinary activity must not be deferred just to inspect a comparison. Exact
// raw/checkpoint/journal observations are compared around the async read and
// again at review. Actual execution MUST reacquire fences and fresh Cloud truth.
export interface LocalOnlyActivityCountsV1 {
  history: number;
  progress: number;
  // Only fixed diagnostic categories and aggregate counts leave the private evidence boundary.
  reasons: Partial<Record<'H-ID'|'H-UNVERIFIED'|'H-DUPLICATE'|'P-ID'|'P-UNVERIFIED'|'P-WATCHED'|'P-DUPLICATE'|'OTHER',number>>;
}
function excludedActivityCounts(raw:RawReconciliationLibraryV1):LocalOnlyActivityCountsV1 {
  const r=decode(raw),p=previews(raw);
  const reasons:LocalOnlyActivityCountsV1['reasons']={};
  const add=(code:keyof LocalOnlyActivityCountsV1['reasons'],count=1)=>{if(count>0)reasons[code]=(reasons[code]??0)+count;};
  const h=p.allActivity.rejected.history,prog=p.allActivity.rejected.progress;
  for(const entry of h)add(entry.reason==='non-portable-history-identity'?'H-ID':entry.reason==='unverified-history'?'H-UNVERIFIED':'OTHER');
  for(const entry of prog)add(entry.reason==='non-portable-progress-identity'?'P-ID':entry.reason==='unverified-progress'?'P-UNVERIFIED':entry.reason==='watched-truth-supersedes-progress'?'P-WATCHED':'OTHER');
  const history=Math.max(0,r.history.length-Object.keys(p.activity.history).length),progress=Math.max(0,Object.keys(r.progress).length-Object.keys(p.activity.progress).length);
  add('H-DUPLICATE',Math.max(0,history-h.length));add('P-DUPLICATE',Math.max(0,progress-prog.length));
  return {history,progress,reasons};
}
export interface LiveLibraryComparisonV1 {
  readonly input: ReconciliationInputV1;
  readonly evidence: RawReconciliationEvidenceV1;
  readonly journal: string | null;
  readonly deviceRemovalEvidence?: string | null;
  readonly limitedPreview?: 'LC-ACCOUNT'|'LC-INDEPENDENT'|'LC-BOTH';
  readonly localOnlyActivityCounts?: { independent: LocalOnlyActivityCountsV1; account: LocalOnlyActivityCountsV1 };
}
export interface LiveLibraryComparisonPortV1 {
  root: IStorageAdapter;
  targetProfileId: string;
  isCurrent(): boolean;
  readCloud(key: string): ReturnType<CloudProfileStore['read']>;
}
function assertComparisonCurrent(port: LiveLibraryComparisonPortV1): void {
  if (port.isCurrent() !== true || isLibraryRuntimeTransitionActiveV1(null) || isPortableProfileCloudTransitionReserved(port.targetProfileId)) return fail('COMPARISON_STALE');
  assertNoDeferredEvidence(port.root);
}
function captureComparison(port: LiveLibraryComparisonPortV1, validate = true) {
  assertComparisonCurrent(port);
  const journal = port.root.get(SLOT);
  const classification = classifyStartupReconciliationV1(port.root, port.targetProfileId);
  if (classification.state !== 'none' && classification.state !== 'completed-retained') return fail('COMPARISON_RECOVERY_REQUIRED');
  const evidence = captureRawReconciliationEvidenceV1(port.root, port.targetProfileId, validate);
  assertComparisonCurrent(port);
  if (port.root.get(SLOT) !== journal) return fail('COMPARISON_STALE');
  return {evidence, journal, deviceRemovalEvidence:readDeviceRemovalEvidenceV1(port.root,port.targetProfileId)};
}
function observedProfile(raw: RawReconciliationLibraryV1, profileId: string, scope: 'INDEPENDENT'|'ACCOUNT', allowLimitedPreview = false): PortableProfileV3 {
  const p = previews(raw);
  if (p.myList.rejectedKeys.length || p.watched.rejectedKeys.length || (!allowLimitedPreview && hasNonPortableActivity(raw)) || p.activity.rejected.history.length || p.activity.rejected.progress.length) return fail('COMPARISON_NONPORTABLE_'+scope);
  const profile = createPortableProfileV3(profileId, 0);
  // These are deterministic observation envelopes, not historical write times
  // or synthesized tombstones. Playback event times stay in their real values.
  for (const [name, records] of Object.entries({myList:p.myList.records,watched:p.watched.records,history:p.activity.history,progress:p.activity.progress})) {
    const namespace = profile.namespaces[name] as PortableRecordNamespaceV3;
    for (const [key,value] of Object.entries(records)) namespace.records[key] = {revision:1,updatedAt:0,updatedBy:'device-observation',deletedAt:null,value:clone(value) as unknown as PortableJsonValue};
  }
  verifyProjection(raw, profile);
  return profile;
}
/** Reconstruct only previously verified cached namespace evidence. The old
 * checkpoint signatures include complete record envelopes. Activity signatures
 * omit namespace updatedAt, so use a deterministic envelope timestamp, never
 * a fabricated record timestamp. Round-trip the exact signature and verify
 * active truth against current raw storage before offering a comparison. */
function restoreCheckpointNamespace(value: unknown, activity: boolean): PortableRecordNamespaceV3 {
  if (!safeJson(value) || !value || typeof value !== 'object' || Array.isArray(value)) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
  const v = value as {schemaVersion?: number;revision:number;updatedAt?:number;records:unknown[]};
  if (!Array.isArray(v.records) || (!activity && v.schemaVersion !== 1)) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
  const records: PortableRecordNamespaceV3['records'] = {};
  for (const row of v.records) {
    if (!Array.isArray(row) || row.length !== (activity?2:6) || typeof row[0] !== 'string' || !row[0] || ['__proto__','constructor','prototype'].includes(row[0]) || Object.prototype.hasOwnProperty.call(records,row[0])) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
    records[row[0]] = activity ? row[1] : {revision:row[1],updatedAt:row[2],updatedBy:row[3],deletedAt:row[4],value:row[5]};
  }
  return {schemaVersion:1,revision:v.revision,updatedAt:activity?Math.max(0,...Object.values(records).map(r=>r.updatedAt)):v.updatedAt!,records};
}
/** A valid unchanged local checkpoint may reconstruct known cached lineage
 * even when the current remote revision differs. Changed local truth remains
 * blocked: raw absence is not proof of a deletion. */
function buildObservedComparison(evidence: RawReconciliationEvidenceV1, remote: Awaited<ReturnType<CloudProfileStore['read']>>, allowLimitedPreview = false, removalEvidence: string | null = null): ReconciliationInputV1 {
  const target = evidence.targetProfileId;
  const localId = target === 'local-library-observation' ? 'independent-library-observation' : 'local-library-observation';
  const local = observedProfile(evidence.independent,localId,'INDEPENDENT',allowLimitedPreview), cached = observedProfile(evidence.cached,target,'ACCOUNT',allowLimitedPreview);
  const cloud = remote.state === 'found' && safeJson(remote.profile) ? normalizePortableProfileV3(remote.profile) : null;
  if (remote.state === 'found' && (!cloud || cloud.profileId !== target || typeof remote.revisionTag !== 'string' || !remote.revisionTag.trim())) return fail('COMPARISON_CLOUD_INVALID');
  if (remote.state !== 'found' && (remote.state !== 'missing' || remote.revisionTag !== null)) return fail('COMPARISON_CLOUD_INVALID');
  const p = previews(evidence.cached);
  const localSignatures = [portableMyListPreviewSignatureV1(p.myList),portableWatchedTruthSignatureV1(p.watched),portableViewingActivityTruthSignatureV1(p.activity)];
  const cloudSignatures = cloud ? [portableMyListNamespaceSignatureV1(cloud),portableWatchedNamespaceSignatureV1(cloud),portableViewingActivityNamespaceSignatureV1(cloud)] : [];
  const domains = [['myList'],['watched'],['history','progress']];
  for (let i=0;i<3;i++) {
    const bytes = evidence.checkpoints[i];
    if (bytes === null) continue;
    let c;try{c=JSON.parse(bytes);}catch{return fail('COMPARISON_LINEAGE_UNCONFIRMED');}
    if (!safeJson(c) || !c || c.schemaVersion !== 1 || c.profileId !== target || !Number.isFinite(c.verifiedAt) || c.verifiedAt < 0
        || (i===0 ? c.localSignature : c.localTruthSignature) !== localSignatures[i]
        || !cloud || typeof c.cloudNamespaceSignature !== 'string') return fail('COMPARISON_LINEAGE_UNCONFIRMED');
    if (c.cloudNamespaceSignature === cloudSignatures[i]) {
      for (const name of domains[i]!) {
        if (!Object.prototype.hasOwnProperty.call(cloud.namespaces,name)) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
        cached.namespaces[name] = clone(cloud.namespaces[name]!);
      }
    } else {
      let historical;try{historical=JSON.parse(c.cloudNamespaceSignature);}catch{return fail('COMPARISON_LINEAGE_UNCONFIRMED');}
      for (const name of domains[i]!) cached.namespaces[name] = restoreCheckpointNamespace(i===2?historical[name]:historical,i===2);
      const normalized = normalizePortableProfileV3(cached);
      if (!normalized || !equal(normalized,cached)) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
      const signature = i===0?portableMyListNamespaceSignatureV1(cached):i===1?portableWatchedNamespaceSignatureV1(cached):portableViewingActivityNamespaceSignatureV1(cached);
      if (signature !== c.cloudNamespaceSignature) return fail('COMPARISON_LINEAGE_UNCONFIRMED');
    }
  }
  verifyProjection(evidence.cached,cached);
  const deviceRemovals = verifiedDeviceMyListRemovalsV1(removalEvidence,target,evidence.independent);
  const input: ReconciliationInputV1 = {targetProfileId:target,...(deviceRemovals.length ? {deviceRemovals} : {}),local:{state:'found',profile:local},cached:{state:'found',profile:cached},cloud:remote.state==='found' ? {state:'found',profile:cloud,revisionTag:remote.revisionTag} : {state:'missing',revisionTag:null}};
  const plan = planPortableLibraryReconciliationV1(input,'merge');
  if (plan.state !== 'planned' && plan.state !== 'needs-review') return fail('COMPARISON_INVALID');
  return input;
}
function freezeComparison<T>(value: T): T {
  if (value && typeof value === 'object') { for (const entry of Object.values(value)) freezeComparison(entry); Object.freeze(value); }
  return value;
}
function checkpointMetadataOnly(before: string | null, after: string | null): boolean {
  if (before === after) return true;
  if (before === null || after === null) return false;
  try {
    const a: unknown = JSON.parse(before);
    const b: unknown = JSON.parse(after);
    if (!safeJson(a) || !safeJson(b) || !a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return false;
    const { verifiedAt: previous, ...previousTruth } = a as Record<string, unknown>;
    const { verifiedAt: current, ...currentTruth } = b as Record<string, unknown>;
    return typeof previous === 'number' && Number.isFinite(previous) && previous >= 0
      && typeof current === 'number' && Number.isFinite(current) && current >= 0
      && equal(previousTruth, currentTruth);
  } catch { return false; }
}

/** An unchanged captured comparison can use the latest exact checkpoint bytes
 * only after proving that no field except its verification time changed. */
export function refreshLiveLibraryComparisonEvidenceV1(port: LiveLibraryComparisonPortV1, comparison: LiveLibraryComparisonV1): LiveLibraryComparisonV1 | null {
  try {
    if (comparison.input.targetProfileId !== port.targetProfileId) return null;
    const current = captureComparison(port, false), previous = comparison.evidence;
    if (current.journal !== comparison.journal || current.deviceRemovalEvidence !== (comparison.deviceRemovalEvidence ?? null)
      || LEGACY_LIBRARY_KEYS.some(key => current.evidence.independent[key] !== previous.independent[key]
        || current.evidence.cached[key] !== previous.cached[key])
      || previous.checkpoints.some((checkpoint, i) => !checkpointMetadataOnly(checkpoint, current.evidence.checkpoints[i]!))) return null;
    return { ...comparison, evidence: current.evidence };
  } catch { return null; }
}

export function isLiveLibraryComparisonCurrentV1(port: LiveLibraryComparisonPortV1, comparison: LiveLibraryComparisonV1): boolean {
  return refreshLiveLibraryComparisonEvidenceV1(port, comparison) !== null;
}
export async function acquireLiveLibraryComparisonV1(port: LiveLibraryComparisonPortV1, allowLimitedPreview = false): Promise<LiveLibraryComparisonV1> {
  try {
    assertComparisonCurrent(port);
    return await runPortableProfileCloudTransaction(port.targetProfileId,async () => {
      const original = captureComparison(port);
      const cloud = await port.readCloud(PORTABLE_PROFILE_PRIMARY_KEY);
      const current = captureComparison(port);
      if (!equal(original,current)) return fail('COMPARISON_STALE');
      const localLimited=allowLimitedPreview && hasNonPortableActivity(original.evidence.independent);
      const accountLimited=allowLimitedPreview && hasNonPortableActivity(original.evidence.cached);
      const limitedPreview:LiveLibraryComparisonV1['limitedPreview']=localLimited&&accountLimited?'LC-BOTH':localLimited?'LC-INDEPENDENT':accountLimited?'LC-ACCOUNT':undefined;
      const counts={independent:excludedActivityCounts(original.evidence.independent),account:excludedActivityCounts(original.evidence.cached)};
      const hasExcluded=counts.independent.history+counts.independent.progress+counts.account.history+counts.account.progress>0;
      const comparison = freezeComparison({...original,input:buildObservedComparison(original.evidence,cloud,allowLimitedPreview,original.deviceRemovalEvidence),...(limitedPreview?{limitedPreview}:{}),...(hasExcluded?{localOnlyActivityCounts:counts}:{})});
      if (!isLiveLibraryComparisonCurrentV1(port,comparison)) return fail('COMPARISON_STALE');
      return comparison;
    });
  } catch (error) {
    const code = error instanceof Error ? (error as Error & {reconciliationCode?:string}).reconciliationCode : undefined;
    const known:Record<string,string>={COMPARISON_STALE:'LC-STALE',COMPARISON_RECOVERY_REQUIRED:'LC-RECOVERY',DEFERRED_WRITE_FAILED:'LC-RECOVERY',COMPARISON_NONPORTABLE_INDEPENDENT:'LC-INDEPENDENT',COMPARISON_NONPORTABLE_ACCOUNT:'LC-ACCOUNT',COMPARISON_LINEAGE_UNCONFIRMED:'LC-LINEAGE',COMPARISON_CLOUD_INVALID:'LC-CLOUD',COMPARISON_INVALID:'LC-PLAN',INVALID_RAW:'LC-RAW',PORTABLE_RAW_MISMATCH:'LC-PROJECTION'};
    throw Object.assign(new Error('LIBRARY_RECONCILIATION_COMPARISON_UNCONFIRMED'),{comparisonReference:code&&Object.prototype.hasOwnProperty.call(known,code)?known[code]:'LC-UNCONFIRMED'});
  }
}


/** Phase 5D.3C.2A: fenced confirmed execution foundation. The owner MUST
 * close and retain ordinary admission before calling this function, keep
 * the exact authentication epoch current, and bind the store to that epoch.
 * Not called by the presentation layer yet. No auto-retirement or retry. */
export interface ConfirmedLiveReconciliationPortV1 {
  root: IStorageAdapter;
  targetProfileId: string;
  assertAdmissionClosed(): void;
  isSessionCurrent(): boolean;
  store: CloudProfileStore;
  report?: ReportLibraryOperation;
}
export type ConfirmedLiveReconciliationResultV1 =
  | {state:'completed';preservationVerified:true;completionVerified:true;deferredWritesSucceeded:true}
  | {state:'blocked'|'recovery-required'};
export async function executeConfirmedLiveReconciliationV1(port: ConfirmedLiveReconciliationPortV1,
  comparison: LiveLibraryComparisonV1, approval: ReconciliationApprovalV1, opId:string, updatedBy:string, now:number):Promise<ConfirmedLiveReconciliationResultV1> {
  const blocked:ConfirmedLiveReconciliationResultV1={state:'blocked'};
  const recovery:ConfirmedLiveReconciliationResultV1={state:'recovery-required'};
  const target=port.targetProfileId;
  let ownsMarker=false, recording=false, evidenceFailed=false, executionStarted=false;
  let completedSlot:string|null=null;
  let durableRaw:string|null=null;
  const retainOwnedMarker=()=>{if(ownsMarker||durableRaw!==null||evidenceFailed){try{if(port.root.get(DEFERRED_EVIDENCE_SLOT)===null)port.root.set(DEFERRED_EVIDENCE_SLOT,durableRaw??DEFERRED_EVIDENCE_BYTES);}catch{/* latch stays closed */}}};
  const assertSession=()=>{port.assertAdmissionClosed();if(port.isSessionCurrent()!==true||port.targetProfileId!==target)return fail('EXECUTION_SESSION_STALE');};
  const assertMarker=()=>{
    try {
      if (evidenceFailed || startupDeferredReplayFailedV1 || port.root.get(DEFERRED_EVIDENCE_SLOT)!==(durableRaw??(ownsMarker?DEFERRED_EVIDENCE_BYTES:null))) return fail('EXECUTION_DEFERRED_EVIDENCE');
    } catch(e) {
      if(ownsMarker||durableRaw!==null) {
        evidenceFailed=startupDeferredReplayFailedV1=true;
        retainOwnedMarker();
      }
      throw e;
    }
  };
  const beforeDeferred=()=>{
    if(recording) {evidenceFailed=startupDeferredReplayFailedV1=true;return fail('EXECUTION_DEFERRED_REENTRANT');}
    recording=true;
    try {assertSession();assertMarker();if(durableRaw!==null)return fail('EXECUTION_DEFERRED_MIXED');if(!ownsMarker){port.root.set(DEFERRED_EVIDENCE_SLOT,DEFERRED_EVIDENCE_BYTES);if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==DEFERRED_EVIDENCE_BYTES)return fail('EXECUTION_DEFERRED_VERIFY');ownsMarker=true;}assertSession();}
    catch {evidenceFailed=startupDeferredReplayFailedV1=true;return fail('EXECUTION_DEFERRED_FAILED');}
    finally {recording=false;}
  };
  const durablePort=(assertHeld:()=>void,root:IStorageAdapter=port.root):DeferredActivityPortV1=>({root,targetProfileId:target,operationId:opId,assertFence(){assertHeld();assertSession();if(evidenceFailed)return fail('EXECUTION_DEFERRED_FAILED');}});
  const durablePlayback:DurablePlaybackTransitionV1={
    admit(profileId,event,assertHeld){
      if(recording){evidenceFailed=startupDeferredReplayFailedV1=true;return fail('EXECUTION_DEFERRED_REENTRANT');}
      recording=true;
      try{
        assertHeld();assertSession();assertMarker();if(ownsMarker)return fail('EXECUTION_DEFERRED_MIXED');
        const snapshot=event();assertHeld();assertSession();assertMarker();if(snapshot.profileId!==profileId)return fail('EXECUTION_DEFERRED_SCOPE');
        const activityPort=durablePort(assertHeld);
        durableRaw=appendDeferredPlaybackEventV1(activityPort,snapshot);
        assertMarker();assertHeld();assertSession();
      }catch{evidenceFailed=startupDeferredReplayFailedV1=true;retainOwnedMarker();return fail('EXECUTION_DEFERRED_FAILED');}
      finally{recording=false;}
    },
    finalize(assertHeld){
      if(durableRaw===null)return;
      assertHeld();assertSession();assertMarker();
      // Never replay over an uncertain reconciliation. A pre-execution
      // rejection with no active journal is also safe to settle locally.
      if(executionStarted?(completedSlot===null||port.root.get(SLOT)!==completedSlot||classifyStartupJournalV1(port.root,target).state!=='completed-retained'):port.root.get(SLOT)!==null)return fail('EXECUTION_DEFERRED_PENDING');
      // Remember each verified journal advance. If removal is acknowledged
      // ambiguously, retain the last verified cursor, never the initial queue.
      const replayRoot:IStorageAdapter={get:key=>port.root.get(key),set(key,value){port.root.set(key,value);if(key===DEFERRED_EVIDENCE_SLOT){if(port.root.get(key)!==value)return fail('EXECUTION_DEFERRED_VERIFY');durableRaw=value;}},remove:key=>port.root.remove(key)};
      if(replayDeferredPlaybackEventsV1(durablePort(assertHeld,replayRoot))!=='replayed')return fail('EXECUTION_DEFERRED_VERIFY');
      if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null)return fail('EXECUTION_DEFERRED_VERIFY');
      durableRaw=null;assertHeld();assertSession();
    },
  };
  try {
    // Copy private approval and evidence before the first await. Verify the
    // exact planner token, rather than trusting a caller's proposed records.
    comparison=clone(comparison);approval=clone(approval);
    if(comparison.limitedPreview)return blocked;
    assertSession();assertNoDeferredEvidence(port.root);operationId(opId);
    if(comparison.input.targetProfileId!==target||comparison.evidence.targetProfileId!==target||comparison.journal!==null||port.root.get(SLOT)!==null||port.root.get(retiredJournalKey(opId))!==null)return blocked;
    prepareReconciliationCloudCandidateV1(comparison.input,approval,updatedBy,now);
    return await runExclusivePortableProfileCloudTransition<ConfirmedLiveReconciliationResultV1>(target,async lease=>{
      try {
        const assertFence=()=>{lease.assertHeld();assertSession();assertMarker();if(!lease.scopes.includes('local')||!lease.scopes.includes('profile:'+target))return fail('EXECUTION_FENCE_LOST');};
        assertFence();lease.setPhase('reconciling');assertFence();
        const evidence=captureRawReconciliationEvidenceV1(port.root,target);
        if(port.root.get(SLOT)!==null||!equal(evidence,comparison.evidence))return blocked;
        publishLibraryOperationStage(port.report,'checking');
        const remote=await port.store.read(PORTABLE_PROFILE_PRIMARY_KEY);assertFence();
        if(port.root.get(SLOT)!==null||!equal(captureRawReconciliationEvidenceV1(port.root,target),evidence))return blocked;
        const removalEvidence = readDeviceRemovalEvidenceV1(port.root,target);
        if(removalEvidence!==(comparison.deviceRemovalEvidence??null))return blocked;
        const input=buildObservedComparison(evidence,remote,false,removalEvidence);
        if(!equal(input,comparison.input))return blocked;
        // The engine's global marker guard is intentionally strict. Hide only
        // our exact in-flight marker from this private engine port, after
        // verifying it on every access. Other callers still see it and block.
        const root:IStorageAdapter={get(key){assertFence();return key===DEFERRED_EVIDENCE_SLOT&&(ownsMarker||durableRaw!==null)?null:port.root.get(key);},set(key,value){assertFence();if(key===DEFERRED_EVIDENCE_SLOT)return fail('EXECUTION_MARKER_WRITE');port.root.set(key,value);},remove(key){assertFence();if(key===DEFERRED_EVIDENCE_SLOT)return fail('EXECUTION_MARKER_REMOVE');port.root.remove(key);}};
        const guardedStore:CloudProfileStore={async read(key){assertFence();if(key!==PORTABLE_PROFILE_PRIMARY_KEY)return fail('EXECUTION_KEY');const v=await port.store.read(key);assertFence();return v;},async write(key,request){assertFence();if(key!==PORTABLE_PROFILE_PRIMARY_KEY)return fail('EXECUTION_KEY');const v=await port.store.write(key,request);assertFence();return v;}};
        publishLibraryOperationStage(port.report,'preserving');
        executionStarted=true;
        const result=await executeLocalReconciliationV1({root,targetProfileId:target,store:guardedStore,assertFence,report:port.report,readLocalSources:()=>{assertFence();return portableLocalSources(input);}},input,approval,evidence,opId,updatedBy,now);
        publishLibraryOperationStage(port.report,'verifying');
        assertFence();if(result!=='completed')return recovery;
        completedSlot=port.root.get(SLOT);
        if(!completedSlot||validateSlot(completedSlot,target).journal.operationId!==opId||classifyStartupJournalV1(port.root,target).state!=='completed-retained')return recovery;
        return {state:'completed',preservationVerified:true,completionVerified:true,deferredWritesSucceeded:true};
      }catch {return executionStarted?recovery:blocked;}
    },[null,target],(result,replayed)=>{
      if(!replayed||evidenceFailed){evidenceFailed=startupDeferredReplayFailedV1=true;retainOwnedMarker();return recovery;}
      try {
        assertSession();assertMarker();
        if(result.state==='completed' && (port.root.get(SLOT)!==completedSlot||classifyStartupJournalV1(port.root,target).state!=='completed-retained'))return recovery;
        // Retain evidence on uncertain execution, even when callbacks returned
        // normally. Clearing is only safe for a verified completed operation,
        // or a pre-execution rejection with no journal.
        if(ownsMarker&&(result.state==='completed'||(!executionStarted&&port.root.get(SLOT)===null))){
          port.root.remove(DEFERRED_EVIDENCE_SLOT);if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null)return fail('EXECUTION_MARKER_CLEAR');ownsMarker=false;
        }
        assertSession();assertMarker();
        if(result.state==='completed' && (port.root.get(SLOT)!==completedSlot||classifyStartupJournalV1(port.root,target).state!=='completed-retained'))return recovery;
        return result;
      }catch {if(ownsMarker||durableRaw!==null||evidenceFailed){startupDeferredReplayFailedV1=true;retainOwnedMarker();}return executionStarted||ownsMarker||durableRaw!==null||evidenceFailed?recovery:blocked;}
    },beforeDeferred,durablePlayback);
  }catch {return executionStarted||ownsMarker||durableRaw!==null||evidenceFailed?recovery:blocked;}
}

/** Private advisory evidence for an explicit archive action. Never render or log. */
export function observeCompletedReconciliationJournalV1(root: Pick<IStorageAdapter,'get'>, target: string): string | null {
  try {
    const raw = root.get(SLOT);
    if (raw === null || classifyStartupReconciliationV1(root,target).state !== 'completed-retained' || root.get(SLOT) !== raw) return null;
    return raw;
  } catch { return null; }
}
/** Check the exact archived bytes again before the root owner reopens admission. */
export function isRetiredReconciliationJournalCurrentV1(root: Pick<IStorageAdapter,'get'>, target: string, expected: string): boolean {
  try {
    const operation=validateSlot(expected,target).journal.operationId;
    validateCompletedRetirement(expected,target,operation);
    const key=retiredJournalKey(operation);
    return root.get(key)===expected && classifyStartupReconciliationV1(root,target).state==='none' && root.get(key)===expected;
  }catch{return false;}
}
export type LiveJournalRetirementResultV1 = {state:'retired'|'blocked'|'recovery-required'};
export interface LiveJournalRetirementPortV1 {
  root: IStorageAdapter;
  targetProfileId: string;
  assertAdmissionClosed(): void;
  isSessionCurrent(): boolean;
}
/** Explicit owner-approved retirement. No Cloud port or library mutation. */
export async function retireLiveCompletedReconciliationV1(port: LiveJournalRetirementPortV1,
  expected: string, retirementConfirmed: true): Promise<LiveJournalRetirementResultV1> {
  const blocked = {state:'blocked'} as const, recovery = {state:'recovery-required'} as const;
  const target = port.targetProfileId;
  let ownsMarker = false, recording = false, failed = false, started = false;
  let durableRaw: string | null = null;
  let archiveVerified = false;
  const assertSession = () => {port.assertAdmissionClosed();if(!port.isSessionCurrent() || port.targetProfileId !== target) return fail('RETIREMENT_SESSION_STALE');};
  const retain = () => {if(ownsMarker||durableRaw!==null||failed) {try {if(port.root.get(DEFERRED_EVIDENCE_SLOT)===null)port.root.set(DEFERRED_EVIDENCE_SLOT,durableRaw??DEFERRED_EVIDENCE_BYTES);}catch{/* latch remains closed */}}};
  const assertMarker = () => {
    if(failed || startupDeferredReplayFailedV1 || port.root.get(DEFERRED_EVIDENCE_SLOT)!==(durableRaw??(ownsMarker?DEFERRED_EVIDENCE_BYTES:null))) return fail('RETIREMENT_DEFERRED_EVIDENCE');
  };
  const beforeDeferred = () => {
    if(recording){failed=startupDeferredReplayFailedV1=true;return fail('RETIREMENT_DEFERRED_REENTRANT');}
    recording=true;
    try {assertSession();assertMarker();if(durableRaw!==null)return fail('RETIREMENT_DEFERRED_MIXED');if(!ownsMarker){port.root.set(DEFERRED_EVIDENCE_SLOT,DEFERRED_EVIDENCE_BYTES);if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==DEFERRED_EVIDENCE_BYTES)return fail('RETIREMENT_MARKER_VERIFY');ownsMarker=true;}assertSession();}
    catch {failed=startupDeferredReplayFailedV1=true;return fail('RETIREMENT_DEFERRED_FAILED');}
    finally {recording=false;}
  };
  try {
    assertSession();assertMarker();
    if(retirementConfirmed!==true || typeof expected!=='string' || observeCompletedReconciliationJournalV1(port.root,target)!==expected)return blocked;
    const operation=validateSlot(expected,target).journal.operationId, archiveKey=retiredJournalKey(operation);
    const verifyArchive=()=>{if(port.root.get(SLOT)!==null || port.root.get(archiveKey)!==expected)return fail('RETIREMENT_FINAL_EVIDENCE');};
    const durablePort=(assertHeld:()=>void,root:IStorageAdapter=port.root):DeferredActivityPortV1=>({root,targetProfileId:target,operationId:operation,assertFence(){assertHeld();assertSession();if(failed)return fail('RETIREMENT_DEFERRED_FAILED');if(archiveVerified)verifyArchive();}});
    const durable:DurablePlaybackTransitionV1={
      admit(profileId,event,assertHeld){
        if(recording){failed=startupDeferredReplayFailedV1=true;retain();return fail('RETIREMENT_DEFERRED_REENTRANT');}
        recording=true;
        try{
          assertHeld();assertSession();assertMarker();if(ownsMarker)return fail('RETIREMENT_DEFERRED_MIXED');
          const snapshot=event();assertHeld();assertSession();assertMarker();if(snapshot.profileId!==profileId)return fail('RETIREMENT_DEFERRED_SCOPE');
          durableRaw=appendDeferredPlaybackEventV1(durablePort(assertHeld),snapshot);assertMarker();assertHeld();assertSession();
        }catch{failed=startupDeferredReplayFailedV1=true;retain();return fail('RETIREMENT_DEFERRED_FAILED');}
        finally{recording=false;}
      },
      finalize(assertHeld){
        if(durableRaw===null)return;
        try{
          assertHeld();assertSession();assertMarker();if(!archiveVerified)return fail('RETIREMENT_DEFERRED_PENDING');verifyArchive();
          const assertReplay=()=>{assertHeld();assertSession();if(failed)return fail('RETIREMENT_DEFERRED_FAILED');verifyArchive();};
          const replayRoot:IStorageAdapter={get(key){assertReplay();const value=port.root.get(key);assertReplay();return value;},set(key,value){assertReplay();port.root.set(key,value);assertReplay();if(key===DEFERRED_EVIDENCE_SLOT){if(port.root.get(key)!==value)return fail('RETIREMENT_DEFERRED_VERIFY');durableRaw=value;assertReplay();}},remove(key){assertReplay();port.root.remove(key);assertReplay();}};
          if(replayDeferredPlaybackEventsV1(durablePort(assertHeld,replayRoot))!=='replayed')return fail('RETIREMENT_DEFERRED_VERIFY');
          verifyArchive();assertHeld();assertSession();if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null)return fail('RETIREMENT_DEFERRED_VERIFY');durableRaw=null;
        }catch{failed=startupDeferredReplayFailedV1=true;retain();return fail('RETIREMENT_DEFERRED_FAILED');}
      },
    };
    return await runExclusivePortableProfileCloudTransition<LiveJournalRetirementResultV1>(target,lease=>{
      try {
        const assertFence=()=>{lease.assertHeld();assertSession();assertMarker();if(!lease.scopes.includes('local')||!lease.scopes.includes('profile:'+target))return fail('RETIREMENT_FENCE_LOST');};
        assertFence();if(port.root.get(SLOT)!==expected||classifyStartupJournalV1(port.root,target).state!=='completed-retained')return blocked;
        started=true;
        // Only the exact queue admitted by this owner is hidden from the
        // private retirement guard. Historical/legacy markers still block.
        const root:IStorageAdapter={get(key){assertFence();return key===DEFERRED_EVIDENCE_SLOT&&durableRaw!==null?null:port.root.get(key);},set(key,value){assertFence();if(key===DEFERRED_EVIDENCE_SLOT)return fail('RETIREMENT_MARKER_WRITE');port.root.set(key,value);assertFence();},remove(key){assertFence();if(key===DEFERRED_EVIDENCE_SLOT)return fail('RETIREMENT_MARKER_REMOVE');port.root.remove(key);assertFence();}};
        retireCompletedReconciliationJournalV1({root,targetProfileId:target,assertFence}, {targetProfileId:target,operationId:operation,retirementConfirmed:true});
        assertFence();verifyArchive();archiveVerified=true;return {state:'retired'};
      }catch{return started?recovery:blocked;}
    },[null,target],(result,replayed)=>{
      if(!replayed||failed){startupDeferredReplayFailedV1=true;retain();return recovery;}
      try {
        assertSession();assertMarker();
        if(result.state!=='retired'){if(ownsMarker||durableRaw!==null){startupDeferredReplayFailedV1=true;retain();return recovery;}return result;}
        verifyArchive();
        if(ownsMarker){port.root.remove(DEFERRED_EVIDENCE_SLOT);if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null)return fail('RETIREMENT_MARKER_CLEAR');}
        assertSession();verifyArchive();
        if(!isRetiredReconciliationJournalCurrentV1(port.root,target,expected))return fail('RETIREMENT_FINAL_CLASSIFICATION');
        ownsMarker=false;return result;
      }catch{if(ownsMarker||durableRaw!==null||failed){startupDeferredReplayFailedV1=true;retain();}return recovery;}
    },beforeDeferred,durable);
  }catch{if(ownsMarker||durableRaw!==null||failed){startupDeferredReplayFailedV1=true;retain();}return started||ownsMarker||durableRaw!==null||failed?recovery:blocked;}
}

// Phase 5D.3C.3B.1: private payload journal foundation. The existing root-global
// marker slot remains the admission barrier for both old and new evidence.
// Confirmed reconciliation now supplies a synchronous live playback owner.
// Startup can recover valid persisted payloads; explicit archival now owns
// its durable queue. Historical evidence requires explicit archival.
type DeferredActivityKeyV1 = 'watched' | 'history' | 'progress';
const LEGACY_DEFERRED_KEYS = ['watched','progress','history'] as const;
const AFFINITY_KEY = 'sourceAffinityV1' as const;
type DeferredSchema = 2 | 3;
const deferredKeys = (schema: DeferredSchema): readonly (DeferredActivityKeyV1 | typeof AFFINITY_KEY)[] =>
  schema === 2 ? LEGACY_DEFERRED_KEYS : [...LEGACY_DEFERRED_KEYS,AFFINITY_KEY];
export interface DeferredPlaybackMetadataV1 {
  releaseDate?: string;
  firstAirDate?: string;
  voteAverage?: number;
  genreIds?: number[];
  originalLanguage?: string;
}
const MAX_DEFERRED_EVENTS = 128;
const MAX_DEFERRED_BYTES = 8_000_000; // bounded UTF-16 length; fail closed, never evict
export interface DeferredPlaybackEventV1 {
  eventId: string;
  profileId: string | null;
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  seriesTitle: string | null;
  episodeTitle: string | null;
  currentTime: number;
  duration: number;
  evidence: 'native-video-event' | 'provider-video-event' | 'provider-message';
  sessionId: string;
  sourceId: string | null;
  sourceVariant: 'sub' | 'dub' | 'raw' | null;
  completionVerified: boolean;
  observedAt: number;
  metadata?: DeferredPlaybackMetadataV1;
}
type DeferredActivityRawV1 = Record<DeferredActivityKeyV1,string|null> & { sourceAffinityV1?:string|null };
interface DeferredActivityPlanV1 { before: DeferredActivityRawV1; after: DeferredActivityRawV1 }
interface DeferredActivityJournalV1 {
  schemaVersion: DeferredSchema;
  state: 'deferred-playback';
  targetProfileId: string;
  operationId: string;
  events: DeferredPlaybackEventV1[];
  cursor: number;
  sealed: boolean;
  plan: DeferredActivityPlanV1 | null;
  committed: Array<{profileId:string|null;raw:DeferredActivityRawV1}>;
}
export interface DeferredActivityPortV1 {
  root: IStorageAdapter;
  targetProfileId: string;
  operationId: string;
  /** Caller must own the closed admission barrier, exact verified live session,
   * drained account queue and both writer scopes. Must throw on any loss. */
  assertFence(): void;
}
const deferredText = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value;
const deferredPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const deferredNullableText = (value: unknown, limit: number) => value === null || deferredText(value,limit);
const deferredSeconds = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
function deferredDate(value: unknown): value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function validateDeferredMetadata(value:DeferredPlaybackMetadataV1):void {
  if(!value||typeof value!=='object'||Array.isArray(value)||!Object.keys(value).length
    ||Object.keys(value).some(k=>!['releaseDate','firstAirDate','voteAverage','genreIds','originalLanguage'].includes(k))
    ||('releaseDate' in value&&!deferredDate(value.releaseDate))||('firstAirDate' in value&&!deferredDate(value.firstAirDate))
    ||('voteAverage' in value&&!(typeof value.voteAverage==='number'&&Number.isFinite(value.voteAverage)&&value.voteAverage>=0&&value.voteAverage<=10))
    ||('genreIds' in value&&!(Array.isArray(value.genreIds)&&value.genreIds.length<=32&&value.genreIds.every(deferredPositive)&&new Set(value.genreIds).size===value.genreIds.length))
    ||('originalLanguage' in value&&!(typeof value.originalLanguage==='string'&&/^[a-z]{2,3}$/.test(value.originalLanguage))))return fail('INVALID_DEFERRED_METADATA');
}
function validateDeferredEvent(event: DeferredPlaybackEventV1, target: string, schema:DeferredSchema=3): void {
  if (!event || !safeJson(event) || Object.keys(event).length !== (Object.prototype.hasOwnProperty.call(event,'metadata')&&schema===3?21:20)
      || (schema===2&&Object.prototype.hasOwnProperty.call(event,'metadata'))
      || !deferredText(event.eventId,128) || !/^[A-Za-z0-9_-]{8,128}$/.test(event.eventId)
      || (event.profileId !== null && event.profileId !== target) || !deferredPositive(event.id)
      || !['movie','tv'].includes(event.mediaType) || !deferredText(event.title,512)
      || (event.year !== null && !deferredPositive(event.year))
      || !((event.season === null && event.episode === null) || (event.mediaType === 'tv' && deferredPositive(event.season) && deferredPositive(event.episode)))
      || ![event.posterPath,event.backdropPath].every(v=>v===null || (deferredText(v,512) && /^\/[A-Za-z0-9_./-]+$/.test(v) && !v.startsWith('//') && !v.includes('..')))
      || !deferredNullableText(event.seriesTitle,512) || !deferredNullableText(event.episodeTitle,512)
      || !deferredSeconds(event.currentTime) || !deferredSeconds(event.duration)
      || !['native-video-event','provider-video-event','provider-message'].includes(event.evidence)
      || !deferredText(event.sessionId,256) || !canPersistVerifiedPlayback(event.evidence,event.sessionId)
      || !(event.sourceId === null || (deferredText(event.sourceId,128) && /^[A-Za-z0-9_-]+$/.test(event.sourceId)))
      || !(event.sourceVariant === null || ['sub','dub','raw'].includes(event.sourceVariant))
      || typeof event.completionVerified !== 'boolean' || !deferredPositive(event.observedAt)) return fail('INVALID_DEFERRED_EVENT');
  if(Object.prototype.hasOwnProperty.call(event,'metadata'))validateDeferredMetadata(event.metadata!);
}
function deferredRaw(storage: Pick<IStorageAdapter,'get'>,schema:DeferredSchema): DeferredActivityRawV1 {
  return {watched:storage.get('watched'),progress:storage.get('progress'),history:storage.get('history'),
    ...(schema===3?{sourceAffinityV1:storage.get(AFFINITY_KEY)}:{})};
}
interface DeferredAffinityEntry {key:string;sourceId:string;variant?:'sub'|'dub'|'raw';updatedAt:number}
/** Do not normalize away malformed, disabled or foreign records during recovery.
 * The ordinary preference resolver still decides which entries are eligible. */
function decodeDeferredAffinity(raw:string|null):DeferredAffinityEntry[] {
  if(raw!==null&&raw.length>40_000)return fail('INVALID_DEFERRED_AFFINITY');
  const values=parse(raw,true) as DeferredAffinityEntry[];
  if(values.length>MAX_SOURCE_AFFINITIES)return fail('INVALID_DEFERRED_AFFINITY');
  const keys=new Set<string>();
  for(const entry of values){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['key','sourceId','variant','updatedAt'].includes(k))
      ||typeof entry.key!=='string'||!(/^(movie|tv):[1-9]\d*$/.test(entry.key))||!deferredPositive(Number(entry.key.split(':')[1]))
      ||keys.has(entry.key)||!deferredText(entry.sourceId,128)||!(/^[A-Za-z0-9_-]+$/.test(entry.sourceId))
      ||('variant' in entry&&!['sub','dub','raw'].includes(entry.variant!))||!Number.isFinite(entry.updatedAt)||entry.updatedAt<=0)return fail('INVALID_DEFERRED_AFFINITY');
    keys.add(entry.key);
  }
  return values;
}
function planDeferredAffinity(event:DeferredPlaybackEventV1,raw:string|null):string|null {
  const entries=decodeDeferredAffinity(raw);
  const preference=validateSourcePreference({sourceId:event.sourceId,variant:event.sourceVariant??undefined},event.mediaType);
  if(!preference)return raw;
  const key=`${event.mediaType}:${event.id}`;
  const prior=entries.find(e=>e.key===key);
  if(prior&&prior.updatedAt>=event.observedAt)return raw; // equal timestamp cannot prove newer preference
  const candidate={key,...preference,updatedAt:event.observedAt};
  const others=entries.filter(e=>e.key!==key);
  if(others.length>=MAX_SOURCE_AFFINITIES){
    // Never evict newer evidence to insert a stale event. Preserve original order otherwise.
    let oldest=0;
    for(let i=1;i<others.length;i++)if(others[i].updatedAt<=others[oldest].updatedAt)oldest=i;
    if(others[oldest].updatedAt>=event.observedAt)return raw;
    others.splice(oldest,1);
  }
  const next=JSON.stringify([candidate,...others]);
  decodeDeferredAffinity(next);return next;
}
function validateDeferredRaw(raw: DeferredActivityRawV1,schema:DeferredSchema): void {
  const keys=deferredKeys(schema);
  if (!raw || Object.keys(raw).length !== keys.length || keys.some(k=>raw[k]!==null&&typeof raw[k]!=='string')) return fail('INVALID_DEFERRED_RAW');
  for (const k of LEGACY_DEFERRED_KEYS) parse(raw[k],k==='history');
  if(schema===3)decodeDeferredAffinity(raw.sourceAffinityV1!);
}
/** Schema 2 remains byte-compatible for already sealed legacy plans. Schema 3
 * includes the profile-owned affinity key in each before/after/cursor commit. */
function planDeferredActivity(event: DeferredPlaybackEventV1,before: DeferredActivityRawV1,schema:DeferredSchema): DeferredActivityPlanV1 {
  validateDeferredRaw(before,schema);
  let watched = parse(before.watched,false), progress = parse(before.progress,false);
  const history = parse(before.history,true) as any[];
  const key = playbackProgressKey(event.mediaType,event.id,event.season,event.episode);
  const old = normalizePlaybackProgress(key,progress[key]);
  if (Object.prototype.hasOwnProperty.call(progress,key) && !old) return fail('DEFERRED_ACTIVITY_CONFLICT');
  if (old && (String(old.mediaIdentity.id)!==String(event.id) || old.mediaIdentity.mediaType!==event.mediaType
      || old.mediaIdentity.season!==event.season || old.mediaIdentity.episode!==event.episode || old.lastPlayedAt>event.observedAt)) return fail('DEFERRED_ACTIVITY_CONFLICT');
  for (const entry of history.filter(x=>historyEntryKey(x)===key)) {
    const time = entry.lastPlayedAt ?? entry.updatedAt ?? entry.timestamp;
    if (!deferredPositive(time) || time>event.observedAt) return fail('DEFERRED_ACTIVITY_CONFLICT');
  }
  const presentation = {posterPath:event.posterPath ?? old?.presentation.posterPath ?? null,
    backdropPath:event.backdropPath ?? old?.presentation.backdropPath ?? null,
    seriesTitle:event.seriesTitle ?? old?.presentation.seriesTitle ?? null,
    episodeTitle:event.episodeTitle ?? old?.presentation.episodeTitle ?? null};
  const percent = event.duration>0?Math.min(100,event.currentTime/event.duration*100):null;
  const activity = {currentTime:event.currentTime,duration:event.duration,sourceId:event.sourceId,
    ...(event.sourceVariant?{sourceVariant:event.sourceVariant}:{}),evidence:event.evidence,sessionId:event.sessionId,lastPlayedAt:event.observedAt};
  progress={...progress,[key]:{schemaVersion:3,key,mediaIdentity:{id:event.id,mediaType:event.mediaType,title:event.title,year:event.year,season:event.season,episode:event.episode},
    presentation,...activity,percent,completed:percent!==null&&percent>=90,startedAt:old?.startedAt||event.observedAt}};
  if(event.completionVerified) {
    if(watched[key]) progress=withoutProgressRecord(progress,key);
    else {const completed=markProgressRecordWatched(progress,watched,key,event.observedAt);if(!completed)return fail('DEFERRED_ACTIVITY_CONFLICT');watched=completed.watched;progress=completed.progress;}
  }
  // Later playback samples may omit presentation fields. Reuse only the same
  // History identity's validated metadata, with the captured fields taking priority.
  const previousHistory=schema===3?history.find(x=>historyEntryKey(x)===key):undefined;
  const metadata:DeferredPlaybackMetadataV1|undefined=schema===3?{
    ...(deferredDate(previousHistory?.release_date)?{releaseDate:previousHistory.release_date}:{}),
    ...(deferredDate(previousHistory?.first_air_date)?{firstAirDate:previousHistory.first_air_date}:{}),
    ...(typeof previousHistory?.vote_average==='number'&&Number.isFinite(previousHistory.vote_average)&&previousHistory.vote_average>=0&&previousHistory.vote_average<=10?{voteAverage:previousHistory.vote_average}:{}),
    ...(Array.isArray(previousHistory?.genre_ids)&&previousHistory.genre_ids.length<=32&&previousHistory.genre_ids.every(deferredPositive)&&new Set(previousHistory.genre_ids).size===previousHistory.genre_ids.length?{genreIds:previousHistory.genre_ids}:{}),
    ...(typeof previousHistory?.original_language==='string'&&/^[a-z]{2,3}$/.test(previousHistory.original_language)?{originalLanguage:previousHistory.original_language}:{}),
    ...event.metadata,
  }:undefined;
  const record={...(metadata?.releaseDate!==undefined?{release_date:metadata.releaseDate}:{}),
    ...(metadata?.firstAirDate!==undefined?{first_air_date:metadata.firstAirDate}:{}),
    ...(metadata?.voteAverage!==undefined?{vote_average:metadata.voteAverage}:{}),
    ...(metadata?.genreIds!==undefined?{genre_ids:metadata.genreIds}:{}),
    ...(metadata?.originalLanguage!==undefined?{original_language:metadata.originalLanguage}:{}),id:event.id,media_type:event.mediaType,title:event.title,...(event.mediaType==='tv'?{name:event.title}:{}),
    year:event.year===null?'':String(event.year),poster_path:presentation.posterPath,backdrop_path:presentation.backdropPath,
    series_title:presentation.seriesTitle,episode_title:presentation.episodeTitle,season:event.season,episode:event.episode,...activity,updatedAt:event.observedAt};
  const nextHistory=[record,...history.filter(x=>historyEntryKey(x)!==key)].slice(0,250);
  return {before,after:{watched:equal(watched,parse(before.watched,false))?before.watched:JSON.stringify(watched),
    progress:JSON.stringify(progress),history:JSON.stringify(nextHistory),
    ...(schema===3?{sourceAffinityV1:planDeferredAffinity(event,before.sourceAffinityV1!)}:{})}};
}
function parseDeferredActivity(raw: string): DeferredActivityJournalV1 {
  if(typeof raw!=='string'||raw.length>MAX_DEFERRED_BYTES) return fail('INVALID_DEFERRED_JOURNAL');
  let j: DeferredActivityJournalV1;
  try{j=JSON.parse(raw);}catch{return fail('INVALID_DEFERRED_JOURNAL');}
  if(!j||!safeJson(j)||Object.keys(j).length!==9||(j.schemaVersion!==2&&j.schemaVersion!==3)||j.state!=='deferred-playback'||!Array.isArray(j.events)
    ||j.events.length<1||j.events.length>MAX_DEFERRED_EVENTS||!Number.isSafeInteger(j.cursor)||j.cursor<0||j.cursor>j.events.length
    ||!Array.isArray(j.committed)||typeof j.sealed!=='boolean'||(!j.sealed&&(j.cursor!==0||j.plan!==null))||(j.cursor===j.events.length&&j.plan!==null))return fail('INVALID_DEFERRED_JOURNAL');
  id(j.targetProfileId);operationId(j.operationId);
  for(const e of j.events)validateDeferredEvent(e,j.targetProfileId,j.schemaVersion);
  if(new Set(j.events.map(e=>e.eventId)).size!==j.events.length)return fail('INVALID_DEFERRED_JOURNAL');
  const scopes=[...new Set(j.events.slice(0,j.cursor).map(e=>e.profileId))];
  if(j.committed.length!==scopes.length||new Set(j.committed.map(x=>x?.profileId)).size!==scopes.length)return fail('INVALID_DEFERRED_JOURNAL');
  for(const entry of j.committed){if(!entry||Object.keys(entry).length!==2||!scopes.includes(entry.profileId))return fail('INVALID_DEFERRED_JOURNAL');validateDeferredRaw(entry.raw,j.schemaVersion);}
  if(j.plan!==null){
    if(!j.plan||!j.sealed||!equal(j.plan,planDeferredActivity(j.events[j.cursor],j.plan.before,j.schemaVersion)))return fail('INVALID_DEFERRED_PLAN');
    const prior=j.committed.find(x=>x.profileId===j.events[j.cursor].profileId);
    if(prior&&!equal(prior.raw,j.plan.before))return fail('INVALID_DEFERRED_PLAN');
  }
  return j;
}
export type DeferredActivityEvidenceV1 = 'none'|'historical-payload-unavailable'|'recoverable-payload'|'wrong-account'|'invalid-evidence'|'storage-unavailable';
/** Redacted inspection: legacy evidence has no known original account or payload. */
export function inspectDeferredActivityEvidenceV1(root:Pick<IStorageAdapter,'get'>,target:string|null):DeferredActivityEvidenceV1 {
  let raw:string|null;
  try{raw=root.get(DEFERRED_EVIDENCE_SLOT);}catch{return 'storage-unavailable';}
  if(raw===null)return 'none';
  if(raw===DEFERRED_EVIDENCE_BYTES)return 'historical-payload-unavailable';
  try{const j=parseDeferredActivity(raw);return target===j.targetProfileId?'recoverable-payload':'wrong-account';}catch{return 'invalid-evidence';}
}
function assertDeferredActivityPort(port:DeferredActivityPortV1):void {
  port.assertFence();id(port.targetProfileId);operationId(port.operationId);
  if(!isLibraryRuntimeTransitionActiveV1(null)||!isLibraryRuntimeTransitionActiveV1(port.targetProfileId))return fail('DEFERRED_ACTIVITY_FENCE_REQUIRED');
}
function readOwnedDeferredActivity(port:DeferredActivityPortV1,raw:string):DeferredActivityJournalV1 {
  const j=parseDeferredActivity(raw);
  if(j.targetProfileId!==port.targetProfileId||j.operationId!==port.operationId)return fail('DEFERRED_ACTIVITY_OWNER_MISMATCH');
  return j;
}
function writeDeferredActivity(port:DeferredActivityPortV1,previous:string|null,j:DeferredActivityJournalV1):string {
  const next=JSON.stringify(j);parseDeferredActivity(next);assertDeferredActivityPort(port);
  if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==previous)return fail('DEFERRED_ACTIVITY_CHANGED');
  port.root.set(DEFERRED_EVIDENCE_SLOT,next);assertDeferredActivityPort(port);
  if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==next)return fail('DEFERRED_ACTIVITY_VERIFY');
  return next;
}
/** Synchronous persistence and readback precede admission. An exact event-ID
 * duplicate is idempotent; a conflicting duplicate or legacy marker is blocked. */
export function appendDeferredPlaybackEventV1(port:DeferredActivityPortV1,event:DeferredPlaybackEventV1):string {
  assertDeferredActivityPort(port);validateDeferredEvent(event,port.targetProfileId);
  const snapshot=clone(event);validateDeferredEvent(snapshot,port.targetProfileId);const raw=port.root.get(DEFERRED_EVIDENCE_SLOT);
  const j:DeferredActivityJournalV1=raw===null?{schemaVersion:3,state:'deferred-playback',targetProfileId:port.targetProfileId,operationId:port.operationId,events:[],cursor:0,sealed:false,plan:null,committed:[]}:readOwnedDeferredActivity(port,raw);
  if(j.sealed)return fail('DEFERRED_ACTIVITY_SEALED');
  const prior=j.events.find(e=>e.eventId===snapshot.eventId);
  if(prior){if(!equal(prior,snapshot))return fail('DEFERRED_ACTIVITY_DUPLICATE');assertDeferredActivityPort(port);if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==raw)return fail('DEFERRED_ACTIVITY_CHANGED');return raw!;}
  // An unsealed v2 queue has no planned or committed writes; upgrade atomically.
  j.schemaVersion=3;j.events.push(snapshot);return writeDeferredActivity(port,raw,j);
}
/** Explicit guarded replay, including the confirmed reconciliation owner. The reconciliation journal must
 * first be safely settled. Exact before/after bytes are persisted before any
 * collection write; a restart can resume partial application without replaying
 * already committed events or guessing missing historical payloads. */
export function replayDeferredPlaybackEventsV1(port:DeferredActivityPortV1):'replayed'|'none' {
  assertDeferredActivityPort(port);
  if(startupDeferredReplayFailedV1)return fail('DEFERRED_ACTIVITY_PROCESS_LATCH');
  const active=port.root.get(SLOT);
  const state=classifyStartupJournalV1(port.root,port.targetProfileId).state;
  if(state!=='none'&&state!=='completed-retained')return fail('DEFERRED_ACTIVITY_RECONCILIATION_PENDING');
  let raw=port.root.get(DEFERRED_EVIDENCE_SLOT);
  if(raw===null)return 'none';
  let j=readOwnedDeferredActivity(port,raw);
  const assertCurrent=()=>{assertDeferredActivityPort(port);if(port.root.get(SLOT)!==active||port.root.get(DEFERRED_EVIDENCE_SLOT)!==raw)return fail('DEFERRED_ACTIVITY_CHANGED');};
  const advance=(next:DeferredActivityJournalV1)=>{assertCurrent();raw=writeDeferredActivity(port,raw,next);j=next;};
  const verifyCommitted=()=>{assertCurrent();for(const entry of j.committed){
    if(j.plan!==null&&j.events[j.cursor].profileId===entry.profileId)continue;
    if(!equal(deferredRaw(openReadyLibraryProfileV1(port.root,entry.profileId).storage,j.schemaVersion),entry.raw))return fail('DEFERRED_ACTIVITY_CONFLICT');
  }};
  verifyCommitted();
  if(!j.sealed)advance({...j,schemaVersion:3,sealed:true});
  while(j.cursor<j.events.length){
    verifyCommitted();
    const storage=openReadyLibraryProfileV1(port.root,j.events[j.cursor].profileId).storage;
    if(j.plan===null)advance({...j,plan:planDeferredActivity(j.events[j.cursor],deferredRaw(storage,j.schemaVersion),j.schemaVersion)});
    const plan=j.plan!;
    const compatible=()=>{assertCurrent();const current=deferredRaw(storage,j.schemaVersion);if(deferredKeys(j.schemaVersion).some(k=>current[k]!==plan.before[k]&&current[k]!==plan.after[k]))return fail('DEFERRED_ACTIVITY_CONFLICT');};
    for(const key of deferredKeys(j.schemaVersion)){compatible();if(storage.get(key)!==plan.after[key])writeVerified(storage,key,plan.after[key] as string|null);}
    compatible();if(!equal(deferredRaw(storage,j.schemaVersion),plan.after))return fail('DEFERRED_ACTIVITY_VERIFY');
    const profileId=j.events[j.cursor].profileId;
    advance({...j,cursor:j.cursor+1,plan:null,committed:[...j.committed.filter(x=>x.profileId!==profileId),{profileId,raw:plan.after}]});
  }
  verifyCommitted();port.root.remove(DEFERRED_EVIDENCE_SLOT);assertDeferredActivityPort(port);
  if(port.root.get(DEFERRED_EVIDENCE_SLOT)!==null||port.root.get(SLOT)!==active)return fail('DEFERRED_ACTIVITY_VERIFY');
  return 'replayed';
}

/** Cloud disconnection retains the verified Google identity. Unlike sign-out,
 * its interrupted queue may be recovered by the existing same-account startup
 * owner. The local transfer journal must settle before playback replay. */
export interface CloudDisconnectionPlaybackOwnerV1 {
  readonly durable: DurablePlaybackTransitionV1;
  assertReady(assertHeld: () => void): void;
  assertPlaybackSeal(assertHeld: () => void): void;
  rejectLegacy(assertHeld: () => void): never;
  reportFailure(): void;
}
let cloudDisconnectionSequenceV1 = 0;
export function createCloudDisconnectionPlaybackOwnerV1(root: IStorageAdapter, target: string,
  isCurrent: () => boolean, onRecoveryRequired: () => void): CloudDisconnectionPlaybackOwnerV1 {
  id(target);
  if (!isCurrent()) return fail('DISCONNECT_IDENTITY');
  assertNoDeferredEvidence(root);
  const original = root.get(SLOT);
  const decision = classifyStartupJournalV1(root,target);
  if (decision.state !== 'none' && decision.state !== 'completed-retained') return fail('DISCONNECT_JOURNAL');
  if (root.get(SLOT) !== original || hasPendingLocalLibraryTransferV1(root)) return fail('DISCONNECT_JOURNAL');
  const active = original === null ? null : validateSlot(original,target).journal;
  const operation = active?.operationId ?? `disconnect-${Date.now()}-${++cloudDisconnectionSequenceV1}-${Math.random().toString(36).slice(2)}`;
  const archiveKey = retiredJournalKey(operation), archive = root.get(archiveKey);
  if (archive !== null && (!active || !activeArchiveCompatible(original!,active,archive))) return fail('DISCONNECT_ARCHIVE');
  let raw: string | null = null, failed = false, recording = false, notified = false;
  let held: (() => void) | null = null;
  const notify = () => {
    if (notified) return;
    notified = true;
    try { onRecoveryRequired(); } catch { /* process latch still blocks */ }
  };
  const latch = (unaccepted = false) => {
    failed = startupDeferredReplayFailedV1 = true;
    // Restore only our last verified cursor, or a marker for an unaccepted
    // sample, never replace unknown storage or cross a stale writer fence.
    try {
      if (held && isCurrent()) {
        held();
        if (isLibraryRuntimeTransitionActiveV1(null) && isLibraryRuntimeTransitionActiveV1(target)
          && root.get(DEFERRED_EVIDENCE_SLOT) === null && (raw !== null || unaccepted)) {
          root.set(DEFERRED_EVIDENCE_SLOT,raw ?? DEFERRED_EVIDENCE_BYTES);
        }
      }
    } catch { /* do not claim physical persistence */ }
    notify();
  };
  const guard = (assertHeld: () => void) => {
    held = assertHeld; assertHeld();
    if (failed || startupDeferredReplayFailedV1 || !isCurrent() ||
        !isLibraryRuntimeTransitionActiveV1(null) || !isLibraryRuntimeTransitionActiveV1(target) ||
        root.get(SLOT) !== original || root.get(archiveKey) !== archive) return fail('DISCONNECT_EVIDENCE');
    assertHeld(); if (!isCurrent()) return fail('DISCONNECT_IDENTITY');
  };
  const exact = (assertHeld: () => void) => {
    guard(assertHeld);
    if (root.get(DEFERRED_EVIDENCE_SLOT) !== raw) return fail('DISCONNECT_EVIDENCE');
    guard(assertHeld);
  };
  const assertReady = (assertHeld: () => void) => {
    try {
      exact(assertHeld);
      if (hasPendingLocalLibraryTransferV1(root)) return fail('DISCONNECT_TRANSFER_PENDING');
      exact(assertHeld);
    } catch { latch(); return fail('DISCONNECT_RECOVERY_REQUIRED'); }
  };
  const activityPort = (assertHeld: () => void, adapter: IStorageAdapter = root): DeferredActivityPortV1 => ({
    root:adapter,targetProfileId:target,operationId:operation,assertFence(){guard(assertHeld);},
  });
  const durable: DurablePlaybackTransitionV1 = {
    admit(profileId,event,assertHeld) {
      if (recording) { latch(true); return fail('DISCONNECT_REENTRANT'); }
      recording = true;
      try {
        exact(assertHeld);
        const snapshot = event(); exact(assertHeld);
        if (snapshot.profileId !== profileId) return fail('DISCONNECT_SCOPE');
        raw = appendDeferredPlaybackEventV1(activityPort(assertHeld),snapshot);
        exact(assertHeld);
      } catch { latch(true); return fail('DISCONNECT_ADMISSION'); }
      finally { recording = false; }
    },
    finalize(assertHeld) {
      try {
        assertReady(assertHeld);
        if (raw === null) return;
        const transfer = observeLocalLibraryTransferV1(root);
        if (transfer.pending) return fail('DISCONNECT_TRANSFER_PENDING');
        const check = () => { guard(assertHeld); if (observeLocalLibraryTransferV1(root).raw !== transfer.raw) return fail('DISCONNECT_TRANSFER_CHANGED'); guard(assertHeld); };
        const adapter: IStorageAdapter = {
          get(key) { check(); const value = root.get(key); check(); return value; },
          set(key,value) { check(); root.set(key,value); check();
            if (key === DEFERRED_EVIDENCE_SLOT) { if (root.get(key) !== value) return fail('DISCONNECT_VERIFY'); raw = value; } },
          remove(key) { check(); root.remove(key); check(); },
        };
        if (replayDeferredPlaybackEventsV1(activityPort(assertHeld,adapter)) !== 'replayed') return fail('DISCONNECT_VERIFY');
        check();
        if (root.get(DEFERRED_EVIDENCE_SLOT) !== null) return fail('DISCONNECT_VERIFY');
        raw = null; exact(assertHeld);
      } catch { latch(); return fail('DISCONNECT_REPLAY'); }
    },
  };
  return {durable,assertReady,assertPlaybackSeal: exact,rejectLegacy(assertHeld){held=assertHeld;latch(true);return fail('DISCONNECT_LEGACY_CALLBACK');},reportFailure(){latch();}};
}

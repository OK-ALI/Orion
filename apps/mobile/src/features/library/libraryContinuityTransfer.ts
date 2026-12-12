import type { IStorageAdapter } from '@orion/shared/api';
import { LEGACY_LIBRARY_KEYS, openReadyLibraryProfileV1, createLibraryProfileStorageAdapterV1, localLibraryProfileScopeV1, type LibraryProfileDataKey } from './libraryProfileStorage';

// Local-only Phase 5B foundation. Callers must quiesce library writers and sync,
// fence account changes and recover pending transactions before mounting a library.
// No live caller is wired in this stage.
export const LIBRARY_TRANSFER_DOMAINS = ['myList', 'watched', 'viewingActivity'] as const;
export type LibraryTransferDomain = typeof LIBRARY_TRANSFER_DOMAINS[number];
export type LibraryTransferSnapshot = Record<LibraryProfileDataKey, string | null>;
const KEYS: Record<LibraryTransferDomain, readonly LibraryProfileDataKey[]> = {
  myList: ['saved', 'savedOrder'], watched: ['watched'], viewingActivity: ['history', 'progress'],
};
const JOURNAL = 'phase5.libraryContinuity.v1:journal';
const ARCHIVE = 'phase5.libraryContinuity.v1:archive:';
const ARCHIVE_INDEX = 'phase5.libraryContinuity.v1:archiveIndex';
// A bounded set of recovery slots; never silently discard a recovery copy.
// The later Library Management UI must provide an explicit recovery lifecycle
// before destructive transfers are enabled in a production release.
export const LIBRARY_TRANSFER_ARCHIVE_LIMIT = 16;
const fail = (code: string): never => { throw new Error(`LIBRARY_TRANSFER_${code}`); };

function domains(input: readonly LibraryTransferDomain[]): LibraryTransferDomain[] {
  if (!Array.isArray(input) || input.some(d => !LIBRARY_TRANSFER_DOMAINS.includes(d)) || new Set(input).size !== input.length) fail('INVALID_SELECTION');
  return LIBRARY_TRANSFER_DOMAINS.filter(d => input.includes(d));
}
function value(raw: string | null, key: LibraryProfileDataKey): unknown[] | Record<string, unknown> {
  const array = key === 'savedOrder' || key === 'history';
  if (raw === null) return array ? [] : {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fail('INVALID_SNAPSHOT'); }
  if (array) {
    if (!Array.isArray(parsed) || (key === 'savedOrder' && parsed.some(v => typeof v !== 'string')) || (key === 'history' && parsed.some(v => !v || typeof v !== 'object' || Array.isArray(v)))) return fail('INVALID_SNAPSHOT');
    return parsed;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('INVALID_SNAPSHOT');
  return parsed as Record<string, unknown>;
}
function capture(storage: IStorageAdapter): LibraryTransferSnapshot {
  const result = {} as LibraryTransferSnapshot;
  for (const k of LEGACY_LIBRARY_KEYS) result[k] = storage.get(k);
  return result;
}
function validate(snapshot: LibraryTransferSnapshot): void {
  if (!snapshot || Object.keys(snapshot).length !== LEGACY_LIBRARY_KEYS.length) fail('INVALID_SNAPSHOT');
  for (const k of LEGACY_LIBRARY_KEYS) {
    if (snapshot[k] !== null && typeof snapshot[k] !== 'string') fail('INVALID_SNAPSHOT');
    value(snapshot[k], k);
  }
}
function equal(a: LibraryTransferSnapshot, b: LibraryTransferSnapshot): boolean {
  return LEGACY_LIBRARY_KEYS.every(k => a[k] === b[k]);
}
function nonempty(s: LibraryTransferSnapshot, d: LibraryTransferDomain): boolean {
  return KEYS[d].some(k => Object.keys(value(s[k], k)).length > 0);
}
function differences(a: LibraryTransferSnapshot, b: LibraryTransferSnapshot, d: LibraryTransferDomain): boolean {
  return KEYS[d].some(k => a[k] !== b[k]);
}
function selectedKeys(ds: readonly LibraryTransferDomain[]): LibraryProfileDataKey[] {
  return LEGACY_LIBRARY_KEYS.filter(k => ds.some(d => KEYS[d].includes(k)));
}
export interface LibraryTransferPlanV1 {
  sourceProfileId: string;
  selected: LibraryTransferDomain[];
  conflicts: LibraryTransferDomain[];
  source: LibraryTransferSnapshot;
  destination: LibraryTransferSnapshot;
}
interface JournalV1 {
  schemaVersion: 1;
  operationId: string;
  state: 'pending' | 'committed' | 'rolled-back';
  selected: LibraryTransferDomain[];
  before: LibraryTransferSnapshot;
  after: LibraryTransferSnapshot;
}
function operationId(id: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(id)) return fail('INVALID_OPERATION_ID');
  return id;
}
function readJournal(storage: IStorageAdapter): JournalV1 | null {
  const raw = storage.get(JOURNAL);
  if (raw === null) return null;
  return decodeJournal(raw);
}
function decodeJournal(raw: string): JournalV1 {
  let j: JournalV1;
  try { j = JSON.parse(raw); } catch { return fail('INVALID_JOURNAL'); }
  if (!j || j.schemaVersion !== 1 || !['pending', 'committed', 'rolled-back'].includes(j.state)) return fail('INVALID_JOURNAL');
  operationId(j.operationId);
  const ds = domains(j.selected);
  if (!ds.length || ds.join() !== j.selected.join()) fail('INVALID_JOURNAL');
  validate(j.before); validate(j.after);
  if (LEGACY_LIBRARY_KEYS.some(k => !selectedKeys(ds).includes(k) && j.before[k] !== j.after[k])) fail('INVALID_JOURNAL');
  return j;
}
function verifiedSet(storage: IStorageAdapter, key: string, raw: string): void {
  storage.set(key, raw);
  if (storage.get(key) !== raw) fail('JOURNAL_VERIFY_FAILED');
}
function readArchiveIndex(storage: IStorageAdapter): string[] {
  const raw = storage.get(ARCHIVE_INDEX);
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fail('INVALID_ARCHIVE_INDEX'); }
  if (!Array.isArray(parsed) || parsed.length > LIBRARY_TRANSFER_ARCHIVE_LIMIT
      || new Set(parsed).size !== parsed.length) return fail('INVALID_ARCHIVE_INDEX');
  for (const id of parsed) operationId(id);
  return parsed as string[];
}
function preservePriorJournal(storage: IStorageAdapter, prior: JournalV1): void {
  const ids = readArchiveIndex(storage);
  const archived = JSON.stringify(prior);
  const key = ARCHIVE + prior.operationId;
  const existing = storage.get(key);
  if (existing !== null && existing !== archived) fail('ARCHIVE_CONFLICT');
  // Reserve and verify the slot before writing the archive. If interrupted,
  // the unchanged active journal makes a retry of this slot safe.
  if (!ids.includes(prior.operationId)) {
    if (ids.length >= LIBRARY_TRANSFER_ARCHIVE_LIMIT) fail('RECOVERY_CAPACITY_REACHED');
    verifiedSet(storage, ARCHIVE_INDEX, JSON.stringify([...ids, prior.operationId]));
  }
  if (existing === null) verifiedSet(storage, key, archived);
  if (storage.get(key) !== archived) fail('ARCHIVE_VERIFY_FAILED');
}
function writeJournal(storage: IStorageAdapter, j: JournalV1): void {
  verifiedSet(storage, JOURNAL, JSON.stringify(j));
}
function restore(storage: IStorageAdapter, s: LibraryTransferSnapshot, ds: readonly LibraryTransferDomain[]): void {
  for (const k of selectedKeys(ds)) {
    if (storage.get(k) === s[k]) continue;
    if (s[k] === null) storage.remove(k); else storage.set(k, s[k]!);
  }
  if (!equal(capture(storage), s)) fail('READBACK_MISMATCH');
}
export type LibraryPreservationCoverage = Readonly<Record<LibraryTransferDomain, 'preserved' | 'missing' | 'different'>>;
type PreservationSnapshot = Pick<LibraryTransferPlanV1, 'sourceProfileId' | 'source' | 'destination'>;

export function readLibraryPreservationSnapshotV1(root: IStorageAdapter, sourceProfileId: string): PreservationSnapshot {
  const source = openReadyLibraryProfileV1(root, sourceProfileId);
  const target = openReadyLibraryProfileV1(root, null);
  if (source.scope.kind !== 'google') return fail('INVALID_SOURCE');
  if (observeLocalLibraryTransferV1(root).pending) return fail('RECOVERY_REQUIRED');
  const snapshot = { sourceProfileId: source.scope.profileId!, source: capture(source.storage), destination: capture(target.storage) };
  validate(snapshot.source);
  validate(snapshot.destination);
  return snapshot;
}

export function libraryPreservationCoverage(snapshot: PreservationSnapshot): LibraryPreservationCoverage {
  const state = (domain: LibraryTransferDomain) => !differences(snapshot.source, snapshot.destination, domain)
    ? 'preserved' : nonempty(snapshot.destination, domain) ? 'different' : 'missing';
  return { myList: state('myList'), watched: state('watched'), viewingActivity: state('viewingActivity') };
}

export function libraryTransferPlan(snapshot: PreservationSnapshot, selected: readonly LibraryTransferDomain[]): LibraryTransferPlanV1 {
  const ds = domains(selected);
  return { ...snapshot, selected: ds,
    conflicts: ds.filter(d => differences(snapshot.source, snapshot.destination, d) && nonempty(snapshot.destination, d)) };
}

export function verifyLibraryPreservationSnapshotV1(root: IStorageAdapter, snapshot: PreservationSnapshot): void {
  if (observeLocalLibraryTransferV1(root).pending
      || !equal(capture(openReadyLibraryProfileV1(root, snapshot.sourceProfileId).storage), snapshot.source)
      || !equal(capture(openReadyLibraryProfileV1(root, null).storage), snapshot.destination)) return fail('STALE_PREVIEW');
}

/** Read-only preview. Missing/staging profiles fail closed; no implicit migration. */
export function previewGoogleToLocalLibraryTransferV1(root: IStorageAdapter, sourceProfileId: string, selected: readonly LibraryTransferDomain[]): LibraryTransferPlanV1 {
  return libraryTransferPlan(readLibraryPreservationSnapshotV1(root, sourceProfileId), selected);
}
/** Never auto-merge or overwrite populated differing domains. A caller must present
 * the exact preview and explicitly authorize each replacement. No auth/cloud writes. */
export function commitGoogleToLocalLibraryTransferV1(root: IStorageAdapter, plan: LibraryTransferPlanV1, replaceDomains: readonly LibraryTransferDomain[], id: string): 'committed' | 'unchanged' {
  operationId(id);
  const fresh = previewGoogleToLocalLibraryTransferV1(root, plan.sourceProfileId, plan.selected);
  if (!equal(fresh.source, plan.source) || !equal(fresh.destination, plan.destination) || fresh.conflicts.join() !== plan.conflicts.join()) fail('STALE_PREVIEW');
  if (domains(replaceDomains).join() !== fresh.conflicts.join()) fail('EXPLICIT_RESOLUTION_REQUIRED');
  const after = { ...fresh.destination };
  for (const k of selectedKeys(fresh.selected)) after[k] = fresh.source[k];
  if (equal(after, fresh.destination)) return 'unchanged';
  const target = openReadyLibraryProfileV1(root, null).storage;
  const prior = readJournal(target);
  if (prior?.state === 'pending') fail('RECOVERY_REQUIRED');
  if (prior?.operationId === id || target.get(ARCHIVE + id) !== null) fail('OPERATION_ID_REUSED');
  // Keep the prior verified recovery snapshot before replacing the active slot.
  if (prior) preservePriorJournal(target, prior);
  const j: JournalV1 = { schemaVersion: 1, operationId: id, state: 'pending', selected: fresh.selected, before: fresh.destination, after };
  // Write and verify the recovery snapshot before touching any library key.
  writeJournal(target, j);
  // On failure leave a pending journal. Recovery is explicit and must precede
  // further library access; never make a best-effort unverified rollback.
  restore(target, after, fresh.selected);
  writeJournal(target, { ...j, state: 'committed' });
  return 'committed';
}
/** Recovery may restore only a state composed of journal before/after bytes.
 * Unknown intervening data must be preserved for manual resolution. */
export function recoverPendingLocalLibraryTransferV1(root: IStorageAdapter): 'none' | 'committed' | 'rolled-back' {
  const target = openReadyLibraryProfileV1(root, null).storage;
  const j = readJournal(target);
  if (!j) return 'none';
  if (j.state !== 'pending') return j.state;
  const actual = capture(target);
  if (LEGACY_LIBRARY_KEYS.some(k => actual[k] !== j.before[k] && actual[k] !== j.after[k])) fail('RECOVERY_CONFLICT');
  restore(target, j.before, j.selected);
  writeJournal(target, { ...j, state: 'rolled-back' });
  return 'rolled-back';
}

/** Read-only transfer classification. A pending local copy must be settled
 * before an unsealed playback plan can be calculated against its destination. */
// Cache classification only for byte-identical journal evidence on the same
// adapter. Always read storage twice, and validate every changed journal.
// No writer, authority or mutable parsed snapshot is cached.
const transferObservation = new WeakMap<IStorageAdapter,{raw:string;pending:boolean}>();
export function observeLocalLibraryTransferV1(root: IStorageAdapter, onDecode?: () => void): { raw: string | null; pending: boolean } {
  const local = createLibraryProfileStorageAdapterV1(root, localLibraryProfileScopeV1());
  const raw = local.get(JOURNAL);
  const prior = transferObservation.get(root);
  let pending = false;
  if (raw !== null) {
    if (prior?.raw === raw) pending = prior.pending;
    else {
      onDecode?.();
      pending = decodeJournal(raw).state === 'pending';
    }
  }
  if (local.get(JOURNAL) !== raw) return fail('JOURNAL_CHANGED');
  if (raw === null) transferObservation.delete(root);
  else transferObservation.set(root,{raw,pending});
  return { raw, pending };
}
export function hasPendingLocalLibraryTransferV1(root: IStorageAdapter): boolean {
  return observeLocalLibraryTransferV1(root).pending;
}

/** Startup gate: no journal means no writes and no implicit local migration.
 * When a journal exists, the original ready scope must be valid before recovery.
 * Call before either independent or Google scoped library binding. */
export function recoverLocalLibraryBeforeProfileBindingV1(root: IStorageAdapter): 'none' | 'committed' | 'rolled-back' {
  try {
    const local = createLibraryProfileStorageAdapterV1(root, localLibraryProfileScopeV1());
    if (local.get(JOURNAL) === null) return 'none';
    return recoverPendingLocalLibraryTransferV1(root);
  } catch (error) {
    if (error instanceof Error && /^LIBRARY_TRANSFER_[A-Z_]+$/.test(error.message)) throw error;
    // Includes missing/invalid manifests and storage read/write failures. The
    // recovery boundary must not advise reinstalling or clearing app data.
    return fail('STARTUP_RECOVERY_FAILED');
  }
}

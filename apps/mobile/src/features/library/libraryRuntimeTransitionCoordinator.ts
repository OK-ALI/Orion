/**
 * Phase 5D.3A.1: synchronous local-library writer fencing for account transitions.
 *
 * Cloud transactions are drained by portableProfileCloudTransactionCoordinator
 * before a lease is created. A lease then blocks ordinary LibraryContext writes
 * for the selected profile scopes while an approved transition is in progress.
 * Internal reconciliation/transfer code uses its explicit storage ports and
 * must assert the lease before each durable step.
 */
import type { DeferredPlaybackEventV1 } from './libraryReconciliationLocal';

/** Opt-in durable playback owner. All hooks are synchronous and execute under
 * the existing writer scopes; ordinary transitions keep their legacy path. */
export interface DurablePlaybackTransitionV1 {
  admit(profileId: string | null, event: () => DeferredPlaybackEventV1, assertHeld: () => void): void;
  finalize(assertHeld: () => void): void;
}

export type LibraryRuntimeTransitionPhaseV1 =
  | 'transitioning'
  | 'recovering'
  | 'reconciling'
  | 'finalizing';

export interface LibraryRuntimeTransitionEntryV1 {
  operationId: string;
  scopes: readonly string[];
  phase: LibraryRuntimeTransitionPhaseV1;
  startedAt: number;
}

export interface LibraryRuntimeTransitionSnapshotV1 {
  transitions: readonly LibraryRuntimeTransitionEntryV1[];
}

export interface LibraryRuntimeTransitionLeaseV1 {
  readonly operationId: string;
  readonly scopes: readonly string[];
  assertHeld(): void;
  setPhase(phase: LibraryRuntimeTransitionPhaseV1): void;
  /** Attempts deferred writes under the fence and reports whether all persisted. */
  flushDeferredWrites(): boolean;
  /** Idempotently releases the fence after replay and reports whether every deferred write succeeded. */
  release(): boolean;
}

interface ActiveTransition {
  token: symbol;
  entry: LibraryRuntimeTransitionEntryV1;
  deferredWrites: Array<() => void>;
  beforeDeferredWrite?: (assertHeld: () => void) => void;
  deferredAdmissionFailed: boolean;
  durablePlayback?: DurablePlaybackTransitionV1;
  finalizingDurable: boolean;
  assertHeld: () => void;
}

const activeTransitions = new Map<symbol, ActiveTransition>();
const scopeOwners = new Map<string, symbol>();
const listeners = new Set<() => void>();
const scopeCompletionVersions = new Map<string, number>();
let snapshot: LibraryRuntimeTransitionSnapshotV1 = Object.freeze({ transitions: Object.freeze([]) });

function scopeKey(profileId: string | null): string {
  if (profileId === null) return 'local';
  if (typeof profileId !== 'string' || !profileId.trim() || profileId.trim() !== profileId) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_PROFILE');
  }
  return `profile:${profileId}`;
}

function publish(): void {
  const transitions = Array.from(activeTransitions.values())
    .map(({ entry }) => Object.freeze({ ...entry, scopes: Object.freeze([...entry.scopes]) }));
  snapshot = Object.freeze({ transitions: Object.freeze(transitions) });
  for (const listener of [...listeners]) {
    try { listener(); }
    catch (error) { console.warn('[OrionLibraryTransition] state listener failed', error); }
  }
}

export function subscribeLibraryRuntimeTransitionsV1(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLibraryRuntimeTransitionSnapshotV1(): LibraryRuntimeTransitionSnapshotV1 {
  return snapshot;
}

/** Monotonic per-scope completion version; it cannot miss a fast begin/release pair. */
export function getLibraryRuntimeTransitionCompletionVersionV1(profileId: string | null): number {
  return scopeCompletionVersions.get(scopeKey(profileId)) || 0;
}

/** With no argument, reports whether any transition is active. */
export function isLibraryRuntimeTransitionActiveV1(profileId?: string | null): boolean {
  if (arguments.length === 0) return activeTransitions.size > 0;
  return scopeOwners.has(scopeKey(profileId ?? null));
}

export function canWriteLibraryV1(profileId: string | null): boolean {
  return !isLibraryRuntimeTransitionActiveV1(profileId);
}

export function assertLibraryWriteAllowedV1(profileId: string | null): void {
  if (!canWriteLibraryV1(profileId)) throw new Error('LIBRARY_RUNTIME_TRANSITION_BUSY');
}

/**
 * Synchronously acquires every requested scope or none. Null denotes the
 * independent local library; Google account IDs are kept in separate scopes.
 */
export function beginLibraryRuntimeTransitionFenceV1(
  profileIds: readonly (string | null)[],
  operationId: string,
  phase: LibraryRuntimeTransitionPhaseV1 = 'transitioning',
  startedAt = Date.now(),
  beforeDeferredWrite?: (assertHeld: () => void) => void,
  durablePlayback?: DurablePlaybackTransitionV1,
): LibraryRuntimeTransitionLeaseV1 {
  if (!Array.isArray(profileIds) || profileIds.length === 0) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_SCOPES_REQUIRED');
  }
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(operationId)) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_OPERATION');
  }
  if (!Number.isSafeInteger(startedAt) || startedAt < 0) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_TIME');
  }
  const validPhases: LibraryRuntimeTransitionPhaseV1[] = ['transitioning', 'recovering', 'reconciling', 'finalizing'];
  if (!validPhases.includes(phase)) throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_PHASE');
  const scopes = [...new Set(profileIds.map(scopeKey))].sort();
  if (scopes.length === 0) throw new Error('LIBRARY_RUNTIME_TRANSITION_SCOPES_REQUIRED');
  if (scopes.some((scope) => scopeOwners.has(scope))) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_BUSY');
  }

  const token = Symbol(operationId);
  let released = false;
  let releasing = false;
  const assertHeld = () => {
    if (released || activeTransitions.get(token) !== active
        || scopes.some((scope) => scopeOwners.get(scope) !== token)) {
      throw new Error('LIBRARY_RUNTIME_TRANSITION_FENCE_LOST');
    }
  };
  const active: ActiveTransition = {
    token,
    entry: { operationId, scopes, phase, startedAt },
    deferredWrites: [],
    beforeDeferredWrite,
    deferredAdmissionFailed: false,
    durablePlayback,
    finalizingDurable: false,
    assertHeld,
  };
  activeTransitions.set(token, active);
  for (const scope of scopes) scopeOwners.set(scope, token);
  publish();

  let deferredWritesSucceeded = true;
  const flushDeferred = (): boolean => {
    while (active.deferredWrites.length) {
      const deferred = active.deferredWrites.splice(0);
      for (const write of deferred) {
        try { write(); }
        catch {
          deferredWritesSucceeded = false;
          console.warn('[OrionLibraryTransition] deferred library write failed');
        }
      }
    }
    return deferredWritesSucceeded && !active.deferredAdmissionFailed;
  };

  return {
    operationId,
    scopes: Object.freeze([...scopes]),
    assertHeld,
    setPhase(nextPhase) {
      assertHeld();
      if (!['transitioning', 'recovering', 'reconciling', 'finalizing'].includes(nextPhase)) {
        throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_PHASE');
      }
      active.entry = { ...active.entry, phase: nextPhase };
      publish();
    },
    flushDeferredWrites() {
      assertHeld();
      return flushDeferred();
    },
    release() {
      if (released) return deferredWritesSucceeded && !active.deferredAdmissionFailed;
      assertHeld();
      if (releasing) throw new Error('LIBRARY_RUNTIME_TRANSITION_DEFERRED_EVIDENCE_FAILED');
      releasing = true;
      // Subscribers can immediately start another writer when release is published.
      // Finish replay against the original scope before making it writable.
      if (!active.durablePlayback) released = true;
      flushDeferred();
      if (active.durablePlayback) {
        active.finalizingDurable = true;
        if (!deferredWritesSucceeded || active.deferredAdmissionFailed) deferredWritesSucceeded = false;
        else {
          try { active.durablePlayback.finalize(assertHeld); }
          catch { deferredWritesSucceeded = false; }
        }
      }
      released = true;
      activeTransitions.delete(token);
      for (const scope of scopes) {
        if (scopeOwners.get(scope) === token) scopeOwners.delete(scope);
        scopeCompletionVersions.set(scope, (scopeCompletionVersions.get(scope) || 0) + 1);
      }
      publish();
      return deferredWritesSucceeded && !active.deferredAdmissionFailed;
    },
  };
}

/**
 * Queue a playback persistence callback if its library scope is fenced.
 * Returns false when the caller should execute immediately. Deferred callbacks
 * run in arrival order before scope release. An opted-in durable owner
 * instead accepts the event factory and never enqueues its legacy callback.
 */
export function deferLibraryWriteUntilTransitionReleasedV1(
  profileId: string | null,
  write: () => void,
  event?: () => DeferredPlaybackEventV1,
): boolean {
  if (typeof write !== 'function') throw new TypeError('Deferred library write callback is required.');
  const owner = scopeOwners.get(scopeKey(profileId));
  if (!owner) return false;
  const active = activeTransitions.get(owner);
  if (!active) throw new Error('LIBRARY_RUNTIME_TRANSITION_FENCE_LOST');
  // A transition may require durable evidence before accepting a callback.
  // Never fall back to an unfenced write when evidence persistence fails.
  try {
    if (active.finalizingDurable || (active.durablePlayback && active.deferredAdmissionFailed)) {
      throw new Error('LIBRARY_RUNTIME_TRANSITION_DEFERRED_EVIDENCE_FAILED');
    }
    if (event && active.durablePlayback) {
      active.durablePlayback.admit(profileId, event, active.assertHeld);
      active.assertHeld();
      // The durable owner applies the event. Never enqueue its legacy callback.
      return true;
    }
    active.beforeDeferredWrite?.(active.assertHeld);
    if (activeTransitions.get(owner) !== active || scopeOwners.get(scopeKey(profileId)) !== owner) {
      throw new Error('LIBRARY_RUNTIME_TRANSITION_FENCE_LOST');
    }
  }
  catch {
    active.deferredAdmissionFailed = true;
    throw new Error('LIBRARY_RUNTIME_TRANSITION_DEFERRED_EVIDENCE_FAILED');
  }
  active.deferredWrites.push(write);
  return true;
}

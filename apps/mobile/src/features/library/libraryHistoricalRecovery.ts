/** Explicit acknowledgement of the legacy marker which has no event payload.
 * Never replays or fabricates activity. Archive exact bytes before removing the
 * admission barrier. This is private storage evidence, not a library export. */
import type { IStorageAdapter } from '@orion/shared/api';
import { DEFERRED_EVIDENCE_SLOT, DEFERRED_EVIDENCE_BYTES, classifyStartupReconciliationV1 } from './libraryReconciliationLocal';
import type { LibraryRuntimeTransitionLeaseV1 } from './libraryRuntimeTransitionCoordinator';
import { observeLocalLibraryTransferV1 } from './libraryContinuityTransfer';

const fail = (): never => { throw Error('LIBRARY_HISTORICAL_RECOVERY_UNVERIFIED'); };
const archivePrefix = 'phase5.libraryReconciliation.v1:acknowledged-marker:';

/** Read-only projection for verifying a journal/checkpoint with the exact
 * legacy marker present. The reconciliation engine's process failure latch
 * remains authoritative. Never project away a durable or malformed payload. */
export function historicalMarkerVerificationViewV1(root: IStorageAdapter, guard: () => void): IStorageAdapter {
  const check = () => { guard(); if (root.get(DEFERRED_EVIDENCE_SLOT) !== DEFERRED_EVIDENCE_BYTES) return fail(); guard(); };
  check();
  return {
    get(key) { check(); const value = key === DEFERRED_EVIDENCE_SLOT ? null : root.get(key); check(); return value; },
    set: fail, remove: fail,
  };
}

/** Caller owns the actual account lifecycle and closed admission. Its verifier
 * must establish secure receipt/identity compatibility before archival. This
 * function does not grant account access or change collection/checkpoint data. */
export function archiveHistoricalPlaybackMarkerV1(root: IStorageAdapter, lease: LibraryRuntimeTransitionLeaseV1,
  target: string | null, confirmed: true, assertClosed: () => void, verify: (view: IStorageAdapter) => void): void {
  if (confirmed !== true) return fail();
  const guard = () => {
    assertClosed(); lease.assertHeld();
    if (lease.scopes.length !== (target === null ? 1 : 2) || !lease.scopes.includes('local')
      || (target !== null && !lease.scopes.includes('profile:'+target))) return fail();
  };
  const view = historicalMarkerVerificationViewV1(root, guard);
  const check = () => {
    guard();
    const classification = classifyStartupReconciliationV1(view,target);
    if (classification.state === 'blocked') return fail();
    const transfer = observeLocalLibraryTransferV1(view);
    if (transfer.pending && classification.state === 'cloud-verification-required') return fail();
    verify(view); guard();
    if (root.get(DEFERRED_EVIDENCE_SLOT) !== DEFERRED_EVIDENCE_BYTES) return fail();
  };
  const key = archivePrefix + lease.operationId;
  check();
  if (root.get(key) !== null) return fail();
  check();
  root.set(key, DEFERRED_EVIDENCE_BYTES);
  guard();
  if (root.get(key) !== DEFERRED_EVIDENCE_BYTES) return fail();
  check();
  if (root.get(key) !== DEFERRED_EVIDENCE_BYTES) return fail();
  root.remove(DEFERRED_EVIDENCE_SLOT);
  guard();
  if (root.get(DEFERRED_EVIDENCE_SLOT) !== null || root.get(key) !== DEFERRED_EVIDENCE_BYTES) return fail();
  guard();
}

import { publishLibraryOperationStage, type ReportLibraryOperation } from '../account/accountRetirementDiagnostics';
import type { IStorageAdapter } from '@orion/shared/api';
import { openReadyLibraryProfileV1 } from './libraryProfileStorage';
import { rememberDeviceMyListBaselineV1 } from './deviceLibraryRemovalIntent';
import { runExclusivePortableProfileCloudTransition, retirePortableProfileCloudSession } from '../account/portableProfileCloudTransactionCoordinator';
import {
  LIBRARY_TRANSFER_DOMAINS, hasPendingLocalLibraryTransferV1, libraryPreservationCoverage, libraryTransferPlan,
  readLibraryPreservationSnapshotV1, verifyLibraryPreservationSnapshotV1, type LibraryPreservationCoverage,
  commitGoogleToLocalLibraryTransferV1, recoverLocalLibraryBeforeProfileBindingV1,
  type LibraryTransferDomain, type LibraryTransferPlanV1,
} from './libraryContinuityTransfer';

export type LibrarySignOutPreparation =
  | { kind: 'review'; plan: LibraryTransferPlanV1; stale: boolean }
  | { kind: 'coverage-changed'; coverage: LibraryPreservationCoverage }
  | { kind: 'ready'; saved: boolean; hasLateChanges: () => boolean };
export type LibrarySignOutResult =
  | Exclude<LibrarySignOutPreparation, { kind: 'ready' }>
  | { kind: 'signed-out' }
  | { kind: 'failed'; message: string };

let sequence = 0;
function nextOperationId(): string {
  sequence += 1;
  return `signout-${Date.now()}-${sequence}-${Math.random().toString(36).slice(2)}`;
}
const keys = {
  myList: ['saved', 'savedOrder'], watched: ['watched'], viewingActivity: ['history', 'progress'],
} as const;
function samePlan(a: LibraryTransferPlanV1, b: LibraryTransferPlanV1): boolean {
  return a.sourceProfileId === b.sourceProfileId
    && a.selected.join() === b.selected.join() && a.conflicts.join() === b.conflicts.join()
    && LIBRARY_TRANSFER_DOMAINS.every(d => keys[d].every(k =>
      a.source[k] === b.source[k] && a.destination[k] === b.destination[k]));
}

/** Display evidence is provisional until the same account epoch owns the cutover. */
export function readLibraryPreservationCoverageV1(root: IStorageAdapter, profileId: string): LibraryPreservationCoverage {
  const snapshot = readLibraryPreservationSnapshotV1(root, profileId);
  verifyLibraryPreservationSnapshotV1(root, snapshot);
  return libraryPreservationCoverage(snapshot);
}

/** Called synchronously after the account Cloud reservation has drained.
 * No asynchronous gap exists between preview, explicit approval check, copy,
 * and durable read-back. The original Google namespace is never removed.
 * A late write belongs to that original account, not the independent library.
 */
export function prepareLibrarySignOutV1(
  root: IStorageAdapter, profileId: string, selected: readonly LibraryTransferDomain[],
  approved: LibraryTransferPlanV1 | null = null,
  expectedCoverage?: LibraryPreservationCoverage,
  report?: ReportLibraryOperation,
): LibrarySignOutPreparation {
  if (selected.length === 0 && !expectedCoverage) return { kind: 'ready', saved: false, hasLateChanges: () => false };
  publishLibraryOperationStage(report,'preparing');
  // An already classified settled journal does not need the rollback parser.
  if (hasPendingLocalLibraryTransferV1(root)) recoverLocalLibraryBeforeProfileBindingV1(root);
  const snapshot = readLibraryPreservationSnapshotV1(root, profileId);
  const coverage = libraryPreservationCoverage(snapshot);
  verifyLibraryPreservationSnapshotV1(root, snapshot);
  if (expectedCoverage && LIBRARY_TRANSFER_DOMAINS.some(domain => expectedCoverage[domain] !== coverage[domain])) {
    return { kind: 'coverage-changed', coverage };
  }
  const requested = LIBRARY_TRANSFER_DOMAINS.filter(domain => selected.includes(domain)
    || (expectedCoverage && coverage[domain] === 'preserved'));
  if (selected.some(domain => !LIBRARY_TRANSFER_DOMAINS.includes(domain)) || new Set(selected).size !== selected.length) {
    throw Error('LIBRARY_TRANSFER_INVALID_SELECTION');
  }
  const rememberMyList = () => {
    if (requested.includes('myList')) rememberDeviceMyListBaselineV1(root,profileId,snapshot.source);
  };
  const writes = requested.filter(domain => coverage[domain] !== 'preserved');
  if (!writes.length && !approved) {
    publishLibraryOperationStage(report,'verifying');
    rememberMyList();
    return { kind: 'ready', saved: requested.length > 0, hasLateChanges: lateChanges };
  }
  const plan = libraryTransferPlan(snapshot, writes);
  function lateChanges() {
    const source = openReadyLibraryProfileV1(root, profileId).storage;
    return requested.some(domain => keys[domain].some(key => source.get(key) !== snapshot.source[key]));
  }
  if (approved && !samePlan(approved, plan)) return { kind: 'review', plan, stale: true };
  if (plan.conflicts.length && !approved) return { kind: 'review', plan, stale: false };
  try {
    publishLibraryOperationStage(report,'preserving');
    commitGoogleToLocalLibraryTransferV1(root, plan, approved ? approved.conflicts : [], nextOperationId());
    publishLibraryOperationStage(report,'verifying');
    rememberMyList();
  } catch (error) {
    // If the backend permits it, recover the incomplete destination now. If it
    // does not, the startup gate retains the journal and fails closed. Never
    // proceed to authentication removal after either kind of failure.
    recoverLocalLibraryBeforeProfileBindingV1(root);
    throw error;
  }
  return {
    kind: 'ready', saved: true,
    hasLateChanges: lateChanges,
  };
}

export interface LibrarySignOutTransitionV1 {
  profileId: string;
  isCurrent: () => boolean;
  prepare: () => LibrarySignOutPreparation;
  onSigningOut: () => void;
  clearSession: () => Promise<void>;
  clearAuthorizationCache: () => Promise<void>;
  clearCredentialState: () => Promise<void>;
  onSessionRemovalFailed: (message: string) => void;
  onSignedOut: (message: string) => void;
  noSaveSessionFailureMessage: string;
}

/** The verified snapshot is the local cutover point. SecureStore cleanup is
 * asynchronous, so late native activity can still land in the original
 * account scope; that scope is never deleted or overwritten by sign-out. */
export async function executeLibrarySignOutTransitionV1(ops: LibrarySignOutTransitionV1): Promise<LibrarySignOutResult> {
  let completed: Extract<LibrarySignOutPreparation, { kind: 'ready' }> | undefined;
  try {
    return await runExclusivePortableProfileCloudTransition(ops.profileId, async (lease): Promise<LibrarySignOutResult> => {
      if (!ops.isCurrent()) return { kind: 'failed', message: 'The Google account changed. Nothing was disconnected.' };
      let prepared: LibrarySignOutPreparation;
      try { prepared = ops.prepare(); }
      catch (error) {
        const capacity = error instanceof Error && error.message === 'LIBRARY_TRANSFER_RECOVERY_CAPACITY_REACHED';
        return { kind: 'failed', message: capacity
          ? 'Recovery storage is full. Google is still connected and your account library is intact. Do not clear app data.'
          : 'Orion could not verify the requested library copy. Google is still connected. Your account library remains on this device. Do not clear app data.' };
      }
      if (prepared.kind !== 'ready') return prepared;
      ops.onSigningOut();
      try { await ops.clearSession(); }
      catch {
        const message = prepared.saved
          ? 'Google could not be disconnected securely. The verified local copy was retained. Please try again.'
          : ops.noSaveSessionFailureMessage;
        ops.onSessionRemovalFailed(message);
        return { kind: 'failed', message };
      }
      retirePortableProfileCloudSession(ops.profileId);
      try { await ops.clearAuthorizationCache(); } catch { /* best effort; no Drive revocation */ }
      try { await ops.clearCredentialState(); } catch { /* best effort */ }
      // Persist playback events that arrived during the fence to their original
      // Google-scoped adapter before checking for late source-account changes.
      lease.flushDeferredWrites();
      completed = prepared;
      return { kind: 'signed-out' };
    }, [ops.profileId, null], (result, playbackSaved) => {
      if (result.kind !== 'signed-out') {
        if (playbackSaved) return result;
        const warning = 'Some recent playback activity could not be saved. Please try again before confirming.';
        return { kind: 'failed', message: result.kind === 'failed' ? `${result.message} ${warning}` : warning };
      }
      // The secure session is already removed. Do not misreport a failed
      // playback write as failed authentication removal or attempt a rollback.
      const prepared = completed!;
      let later = false;
      try { later = prepared.hasLateChanges(); } catch { later = prepared.saved; }
      const feedback = prepared.saved
        ? later
          ? 'Google was disconnected. Your verified local copy is available. Later activity remains in your previous account library.'
          : 'Google was disconnected. Your selected collections were saved on this device.'
        : 'Google was disconnected. Your independent local library stays on this device. Account collections were not copied.';
      ops.onSignedOut(playbackSaved
        ? feedback
        : `${feedback} Some recent playback activity could not be saved.`);
      return result;
    });
  } catch {
    return { kind: 'failed', message: 'Orion could not start a safe account transition. Please try again.' };
  }
}

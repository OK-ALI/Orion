import { publishLibraryOperationStage, type ReportLibraryOperation } from '../account/accountRetirementDiagnostics';
import { runExclusivePortableProfileCloudTransition } from '../account/portableProfileCloudTransactionCoordinator';
import type { LibrarySignOutPreparation } from './librarySignOutPreparation';
import type { LibraryTransferPlanV1 } from './libraryContinuityTransfer';
import type { CloudDisconnectionPlaybackOwnerV1 } from './libraryReconciliationLocal';

export type LibraryCloudDisconnectionResult =
  | { kind: 'review'; plan: LibraryTransferPlanV1; stale: boolean }
  | { kind: 'disconnected'; saved: boolean; lateChanges: boolean; playbackSaveFailed?: true }
  | { kind: 'failed'; message: string };

export interface LibraryCloudDisconnectionV1 {
  profileId: string;
  isCurrent: () => boolean;
  prepare: () => LibrarySignOutPreparation;
  revoke: () => Promise<void>;
  report?: ReportLibraryOperation;
  /** Live root opts in; legacy isolated ports keep their prior contract. */
  playback?: CloudDisconnectionPlaybackOwnerV1;
}

/** Keep the signed-in profile and its library active. An optional verified
 * copy is made into the independent local profile before revoking Drive access.
 * Do not retire the Google identity or write to the remote profile. Existing
 * domain authorization checks remain responsible for the disconnected state. */
export async function executeLibraryCloudDisconnectionV1(
  ops: LibraryCloudDisconnectionV1,
): Promise<LibraryCloudDisconnectionResult> {
  let completed: Extract<LibrarySignOutPreparation, { kind: 'ready' }> | undefined;
  try {
    return await runExclusivePortableProfileCloudTransition(ops.profileId, async (lease): Promise<LibraryCloudDisconnectionResult> => {
      if (!ops.isCurrent()) return { kind: 'failed', message: 'The Google account changed. Orion Cloud was not disconnected.' };
      ops.playback?.assertReady(lease.assertHeld);
      let prepared: LibrarySignOutPreparation;
      try { prepared = ops.prepare(); }
      catch (error) {
        const capacity = error instanceof Error && error.message === 'LIBRARY_TRANSFER_RECOVERY_CAPACITY_REACHED';
        return { kind: 'failed', message: capacity
          ? 'Recovery storage is full. Orion Cloud is still connected. Your account library is intact. Do not clear app data.'
          : 'Orion could not verify the requested independent local copy. Orion Cloud was not disconnected. Do not clear app data.' };
      }
      if (prepared.kind === 'review') return prepared;
      if (prepared.kind !== 'ready') return { kind: 'failed', message: 'Your library changed. Review it before disconnecting.' };
      if (!ops.isCurrent()) return { kind: 'failed', message: 'The Google account changed. Orion Cloud was not disconnected.' };
      ops.playback?.assertReady(lease.assertHeld);
      publishLibraryOperationStage(ops.report,'stopping-cloud');
      try { await ops.revoke(); }
      catch {
        return { kind: 'failed', message: prepared.saved
          ? 'Orion Cloud could not be disconnected. Your verified independent local copy was retained. Please try again.'
          : 'Orion Cloud could not be disconnected. Your local account library was not removed. Please try again.' };
      }
      if (!ops.playback) lease.flushDeferredWrites();
      completed = prepared;
      return { kind: 'disconnected', saved: prepared.saved, lateChanges: false };
    }, [ops.profileId, null], (result, playbackSaved) => {
      if (!playbackSaved) ops.playback?.reportFailure();
      if (result.kind !== 'disconnected') {
        if (playbackSaved) return result;
        const warning = ops.playback ? 'Recent playback recovery is unresolved. Restart Orion before retrying. Do not clear app data.' : 'Some recent playback activity could not be saved. Please try again before confirming.';
        return { kind: 'failed', message: result.kind === 'failed' ? `${result.message} ${warning}` : warning };
      }
      let lateChanges = false;
      try { lateChanges = completed!.hasLateChanges(); } catch { lateChanges = result.saved; }
      return { ...result, lateChanges, ...(!playbackSaved ? { playbackSaveFailed: true as const } : {}) };
    }, ops.playback && (assertHeld => ops.playback!.rejectLegacy(assertHeld)), ops.playback?.durable);
  } catch {
    return { kind: 'failed', message: ops.playback ? 'Orion could not complete a safe Cloud transition. Check your account state after restarting Orion. Do not clear app data.' : 'Orion could not start a safe Cloud transition. Please try again.' };
  }
}

/** Secure sign-out preparation and guarded session handoff.
 * The actual account lifecycle/epoch and root admission remain caller-owned.
 */
import type { RetirementDiagnostics } from './accountRetirementDiagnostics';
import type { IStorageAdapter } from '@orion/shared/api';
import { loadVerifiedAccountSession } from './accountSessionStore';
import { observeAccountRetirementReceiptV1, clearAccountRetirementReceiptV1, type AccountRetirementReceiptV1 } from './accountRetirementReceipt';
import { prepareSettledRetirementCheckpointV1, verifySettledRetirementCheckpointV1, type RetirementCheckpointPortV1 } from './accountRetirementCheckpoint';
import { runExclusivePortableProfileCloudTransition } from './portableProfileCloudTransactionCoordinator';
import { classifyStartupReconciliationV1, createCloudDisconnectionPlaybackOwnerV1 } from '../library/libraryReconciliationLocal';
import type { DurablePlaybackTransitionV1, LibraryRuntimeTransitionLeaseV1 } from '../library/libraryRuntimeTransitionCoordinator';

export interface RetirementPlaybackHandoffPortV1 {
  readonly root: IStorageAdapter;
  readonly profileId: string;
  readonly connectedAt: number;
  readonly diagnostics?: RetirementDiagnostics;
  /** Verify the exact original live session epoch, lifecycle claim and closed
   * root admission. Never derive this assertion from a retirement receipt. */
  assertOwnedIdentity(): void;
  /** Close root admission and retain recovery evidence on uncertainty. */
  onRecoveryRequired(): void;
}
export interface RetirementPlaybackHandoffLeaseV1 {
  readonly lease: Pick<LibraryRuntimeTransitionLeaseV1, 'operationId' | 'scopes' | 'assertHeld'>;
  /** Call after the existing verified local copy/cutover. Settles accepted
   * activity into its original scope, seals admission, prepares the receipt.
   * No authentication operation is authorized by this returned evidence. */
  sealPlayback(): void;
  prepareCheckpoint(): Promise<AccountRetirementReceiptV1>;
  /** Synchronous exact checkpoint assertion while ownership is still held.
   * Does not independently read SecureStore or authorize session deletion. */
  assertPrepared(): void;
  /** Delete only under the prepared immutable checkpoint, then settle the exact receipt. */
  commitPrepared(clearSession: () => Promise<void>): Promise<void>;
}
const fail = (): never => { throw Error('ORION_RETIREMENT_HANDOFF_UNVERIFIED'); };

/** Owns the actual coordinator reservation and both fences, rather than
 * accepting an arbitrary caller-supplied fence or a claimed playback seal.
 * The root must resolve retirement evidence before admitting startup.
 * A callback may return a review without preparing a receipt; its accepted
 * activity is still replayed on normal release. A prepared receipt is retained,
 * unless the caller explicitly commits the prepared handoff. */
export async function withRetirementPlaybackHandoffV1<T>(
  port: RetirementPlaybackHandoffPortV1,
  work: (handoff: RetirementPlaybackHandoffLeaseV1) => Promise<T> | T,
): Promise<T> {
  const { root, profileId, connectedAt } = port;
  if (typeof profileId !== 'string' || !profileId || profileId.length > 256 || profileId.trim() !== profileId
    || /[\u0000-\u001f\u007f]/.test(profileId) || !Number.isSafeInteger(connectedAt) || connectedAt < 0) return fail();
  const assertIdentity = () => {
    if (port.root !== root || port.profileId !== profileId || port.connectedAt !== connectedAt) return fail();
    port.assertOwnedIdentity();
  };
  const assertSecureSession = async () => {
    assertIdentity(); const session = await loadVerifiedAccountSession(); assertIdentity();
    if (!session || session.accountId !== profileId || session.connectedAt !== connectedAt) return fail();
  };
  const assertEmptyReceipt = async () => {
    if ((await observeAccountRetirementReceiptV1(assertIdentity)).state !== 'none') return fail();
    assertIdentity();
  };
  await assertSecureSession(); await assertEmptyReceipt(); await assertSecureSession();
  if (classifyStartupReconciliationV1(root, profileId).state !== 'none') return fail();
  let state: 'collecting' | 'sealing' | 'sealed' | 'preparing' | 'prepared' | 'committed' | 'failed' = 'collecting';
  let receipt: AccountRetirementReceiptV1 | null = null;
  let checkpoint: RetirementCheckpointPortV1 | null = null;
  let notified = false, started = false, admitting = false, closed = false, committing = false;
  const notify = () => { if (!notified) { notified = true; try { port.onRecoveryRequired(); } catch { /* engine latch remains */ } } };
  // Reuse the existing same-account schema-3 append/replay owner while the
  // authenticated identity is still valid; no native revocation is invoked.
  const owner = createCloudDisconnectionPlaybackOwnerV1(root, profileId, () => {
    try { assertIdentity(); return true; } catch { return false; }
  }, notify);
  const markFailed = () => { state = 'failed'; owner.reportFailure(); notify(); };
  const reject = (held: () => void): never => {
    started = true; state = 'failed';
    try { owner.rejectLegacy(held); } finally { notify(); }
    return fail();
  };
  const assertPrepared = () => {
    if (closed || (state !== 'prepared' && state !== 'committed') || !receipt || !checkpoint) return fail();
    // A release publication may run subscribers before afterRelease executes.
    // An expired handle must not poison a newer transition.
    checkpoint.lease.assertHeld();
    try { verifySettledRetirementCheckpointV1(checkpoint, receipt); }
    catch { markFailed(); return fail(); }
  };
  const durable: DurablePlaybackTransitionV1 = {
    admit(scope,event,held) {
      started = true;
      if (state !== 'collecting' || admitting) return reject(held);
      admitting = true;
      try { owner.durable.admit(scope,event,held); if (state !== 'collecting') return fail(); }
      catch { markFailed(); return fail(); }
      finally { admitting = false; }
    },
    finalize(held) {
      started = true;
      try {
        if (admitting) return fail();
        if (state === 'collecting') {
          state = 'sealing'; owner.durable.finalize(held);
          if (state !== 'sealing') return fail();
          state = 'sealed'; return;
        }
        // A coverage/conflict review can release a sealed handoff without a receipt.
        if (state !== 'sealed') assertPrepared();
        owner.assertReady(held);
      } catch { markFailed(); return fail(); }
    },
  };
  try {
    return await runExclusivePortableProfileCloudTransition(profileId, async lease => {
      started = true;
      const held = () => { lease.assertHeld(); assertIdentity(); };
      try {
        held(); await assertSecureSession(); await assertEmptyReceipt(); await assertSecureSession(); held();
        checkpoint = {
          root, lease, profileId, connectedAt, diagnostics: port.diagnostics, assertOwnedIdentity: assertIdentity,
          assertPlaybackSealed() {
            if (state !== 'sealed' && state !== 'preparing' && state !== 'prepared' && state !== 'committed') return fail();
            // The checkpoint observes the transfer journal once per pass.
            // Keep the playback and lease checks here without nesting a journal read.
            owner.assertPlaybackSeal(held);
          },
        };
        const sealPlayback = () => {
          if (closed) return fail();
          lease.assertHeld();
          if (state !== 'collecting' || admitting) return reject(held);
          state = 'sealing';
          owner.durable.finalize(held);
          if (state !== 'sealing') return fail();
          state = 'sealed';
          checkpoint!.assertPlaybackSealed();
        };
        const prepareCheckpoint = async () => {
          if (closed) return fail();
          lease.assertHeld();
          try {
            if (state === 'collecting') sealPlayback();
            if (state !== 'sealed' || admitting) return reject(held);
            state = 'preparing';
            const prepared = await prepareSettledRetirementCheckpointV1(checkpoint!);
            if (state !== 'preparing') return fail();
            receipt = prepared; state = 'prepared'; assertPrepared();
            port.diagnostics?.stage('receipt-prepared');
            return prepared;
          } catch (error) {
            markFailed();
            if(error instanceof Error && error.message==='ORION_ACCOUNT_RETIREMENT_CHECKPOINT_CAPACITY')throw error;
            return fail();
          }
        };
        const commitPrepared = async (clearSession: () => Promise<void>) => {
          if (closed || committing || state !== 'prepared' || !receipt) return fail();
          committing = true;
          const expected = receipt;
          const guard = () => { assertPrepared(); if (state !== 'prepared') return fail(); };
          try {
            guard();
            const before = await observeAccountRetirementReceiptV1(guard);
            if (before.state !== 'same-session' || JSON.stringify(before.receipt) !== JSON.stringify(expected)) return fail();
            guard(); await clearSession(); guard();
            const after = await observeAccountRetirementReceiptV1(guard);
            if (after.state !== 'session-absent' || JSON.stringify(after.receipt) !== JSON.stringify(expected)) return fail();
            port.diagnostics?.stage('session-absence-verified');
          guard(); await clearAccountRetirementReceiptV1(expected,'settled-signed-out',guard); guard();
            state = 'committed'; assertPrepared();
          port.diagnostics?.stage('receipt-settled');
          } catch { markFailed(); return fail(); }
        };
        // Do not expose flush/release: only this coordinator controls settlement.
        const result = await work({ lease: Object.freeze({operationId:lease.operationId,scopes:lease.scopes,assertHeld:held}), sealPlayback, prepareCheckpoint, assertPrepared, commitPrepared });
        held();
        if (state === 'committed') {
          assertPrepared();
          if (await loadVerifiedAccountSession() !== null) return fail();
          if ((await observeAccountRetirementReceiptV1(assertPrepared)).state !== 'none') return fail();
          assertPrepared();
          if (await loadVerifiedAccountSession() !== null) return fail();
          assertPrepared();
        } else {
          await assertSecureSession(); held();
        }
        if (state === 'prepared') {
          assertPrepared();
          const observed = await observeAccountRetirementReceiptV1(assertPrepared);
          if (observed.state !== 'same-session' || JSON.stringify(observed.receipt) !== JSON.stringify(receipt)) return fail();
          assertPrepared();
        } else if (state !== 'collecting' && state !== 'sealed' && state !== 'committed') return fail();
        return result;
      } catch (error) { markFailed(); throw error; }
    }, [profileId,null], (result, saved) => {
      closed = true;
      if (!saved) { markFailed(); return fail(); }
      return result;
    }, reject, durable);
  } catch (error) { closed = true; if (started) markFailed(); throw error; }
}

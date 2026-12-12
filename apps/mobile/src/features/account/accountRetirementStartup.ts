/** Resolve a settled retirement receipt before ordinary library admission.
 * This is verification and cleanup only, never authentication or data replay.
 * An unresolved queue or changed checkpoint is deliberately not repairable
 * by a retirement receipt. Preserve evidence and require explicit recovery. */
import { createRetirementDiagnostics, type LibraryRecoveryStage } from './accountRetirementDiagnostics';
import { Platform } from 'react-native';
import type { IStorageAdapter } from '@orion/shared/api';
import { loadVerifiedAccountSession } from './accountSessionStore';
import { observeAccountRetirementReceiptV1, clearAccountRetirementReceiptV1 } from './accountRetirementReceipt';
import { verifySettledRetirementCheckpointV1 } from './accountRetirementCheckpoint';
import { runExclusivePortableProfileCloudTransition } from './portableProfileCloudTransactionCoordinator';
import { beginLibraryRuntimeTransitionFenceV1, type DurablePlaybackTransitionV1, type LibraryRuntimeTransitionLeaseV1 } from '../library/libraryRuntimeTransitionCoordinator';
import { archiveHistoricalPlaybackMarkerV1, historicalMarkerVerificationViewV1 } from '../library/libraryHistoricalRecovery';

import { LIBRARY_IMPORT_JOURNAL_V1, recoverLibraryExchangeV1 } from '../library/libraryExchangeTransaction';
import { classifyStartupReconciliationV1, inspectDeferredActivityEvidenceV1, DEFERRED_EVIDENCE_SLOT } from '../library/libraryReconciliationLocal';
import { hasPendingLocalLibraryTransferV1 } from '../library/libraryContinuityTransfer';

let localRecoverySequence = 0;
const fail = (): never => { throw Error('ORION_RETIREMENT_STARTUP_UNVERIFIED'); };
export async function recoverAccountRetirementBeforeBindingV1(root: IStorageAdapter,
  profileId: string | null, connectedAt: number | null, assertAdmissionClosed: () => void, acknowledgeHistoricalMarker?: true,
  reportProgress?: (stage: LibraryRecoveryStage) => void): Promise<void> {
  assertAdmissionClosed();
  let rejected = false;
  const guard = () => { assertAdmissionClosed(); if (rejected) return fail(); };
  const reject = (): never => { rejected = true; return fail(); };
  const durable: DurablePlaybackTransitionV1 = {admit:reject,finalize:guard};
  // Imports are synchronous, but a process can die between collection writes.
  // Resolve exact before/after evidence before normal profile preparation or
  // deferred playback planning. No receipt may overlap a pending import.
  const recoverImport = async (verifyIdentity:()=>Promise<void>) => {
    const raw=root.get(LIBRARY_IMPORT_JOURNAL_V1);if(raw===null)return;
    reportProgress?.('preparing');
    const deferred=root.get(DEFERRED_EVIDENCE_SLOT);
    const check=()=>{
      guard();if(root.get(LIBRARY_IMPORT_JOURNAL_V1)!==raw||root.get(DEFERRED_EVIDENCE_SLOT)!==deferred||hasPendingLocalLibraryTransferV1(root))return fail();
      const evidence=inspectDeferredActivityEvidenceV1(root,profileId);
      if(evidence==='recoverable-payload'){
        const d=JSON.parse(deferred!);if(d.sealed!==false||d.cursor!==0||d.plan!==null)return fail();
      }else if(evidence!=='none'&&evidence!=='historical-payload-unavailable')return fail();
      const view={get:(key:string)=>key===DEFERRED_EVIDENCE_SLOT?null:root.get(key)};
      const classification=classifyStartupReconciliationV1(view,profileId).state;
      if(classification!=='none'&&classification!=='completed-retained')return fail();
    };
    const work=async(lease:LibraryRuntimeTransitionLeaseV1)=>{
      const owned=()=>{guard();lease.assertHeld();};owned();check();await verifyIdentity();owned();check();
      recoverLibraryExchangeV1(root,profileId,lease,()=>{owned();if(root.get(DEFERRED_EVIDENCE_SLOT)!==deferred)return fail();});owned();
    };
    if(profileId!==null)await runExclusivePortableProfileCloudTransition(profileId,work,[profileId,null],(_r,saved)=>{guard();if(!saved)return fail();},reject,durable);
    else{const lease=beginLibraryRuntimeTransitionFenceV1([null],`import-recovery-${Date.now()}-${++localRecoverySequence}`,'recovering',Date.now(),reject,durable);
      try{await work(lease);}finally{if(!lease.release())return fail();}}
    guard();
  };
  // Without a receipt there is no retired identity to infer. Archive the
  // scope-agnostic marker only under the currently verified scope(s).
  const archiveWithoutReceipt = async (verifyIdentity: () => Promise<void>) => {
    if (acknowledgeHistoricalMarker !== true) return;
    reportProgress?.('securing');
    const archive = async (lease: LibraryRuntimeTransitionLeaseV1) => {
      const owned = () => { guard(); lease.assertHeld(); };
      owned(); await verifyIdentity(); owned();
      archiveHistoricalPlaybackMarkerV1(root,lease,profileId,true,owned,()=>{});
      owned();
    };
    if (profileId !== null) {
      await runExclusivePortableProfileCloudTransition(profileId,archive,[profileId,null],(_result,saved)=>{guard();if(!saved)return fail();},reject,durable);
    } else {
      const lease = beginLibraryRuntimeTransitionFenceV1([null],`historical-${Date.now()}-${++localRecoverySequence}`,'recovering',Date.now(),reject,durable);
      try { await archive(lease); } finally { if (!lease.release()) return fail(); }
    }
    guard();
  };
  if (Platform.OS === 'web') {
    if (profileId !== null || connectedAt !== null) return fail();
    await recoverImport(async()=>guard());
    await archiveWithoutReceipt(async()=>guard());
    return; // No secure Google session on web.
  }
  const initial = await observeAccountRetirementReceiptV1(assertAdmissionClosed);
  assertAdmissionClosed();
  const identity = await loadVerifiedAccountSession(); assertAdmissionClosed();
  if ((identity?.accountId ?? null) !== profileId || (identity?.connectedAt ?? null) !== connectedAt) return fail();
  if (initial.state === 'none') {
    const verifyIdentity=async()=>{
      const current = await loadVerifiedAccountSession(); guard();
      if ((current?.accountId ?? null)!==profileId || (current?.connectedAt ?? null)!==connectedAt) return fail();
      if ((await observeAccountRetirementReceiptV1(guard)).state !== 'none') return fail();
    };
    await recoverImport(verifyIdentity);
    await archiveWithoutReceipt(verifyIdentity);
    return;
  }
  if (initial.state === 'blocked'||root.get(LIBRARY_IMPORT_JOURNAL_V1)!==null) return fail();
  const {receipt,state} = initial;
  const diagnostics = createRetirementDiagnostics('startup');
  diagnostics.stage('started');
  reportProgress?.('verifying');
  if (state === 'same-session' ? profileId !== receipt.profileId || connectedAt !== receipt.connectedAt : profileId !== null) return fail();
  // Startup has no legitimate writers; the durable hooks reject all activity.
  await runExclusivePortableProfileCloudTransition(receipt.profileId,async lease=>{
    const owned = () => { guard(); lease.assertHeld(); };
    const checkpoint = {root,lease,profileId:receipt.profileId,connectedAt:receipt.connectedAt,diagnostics,
      assertOwnedIdentity:owned,assertPlaybackSealed:guard};
    const verify = () => { owned(); verifySettledRetirementCheckpointV1(checkpoint,receipt); owned(); };
    // When explicitly acknowledged, verify the exact checkpoint against a
    // read-only projection of ONLY the legacy marker. No other recovery
    // evidence is hidden, and a live process failure latch still blocks.
    const verifyBeforeArchive = () => {
      if (acknowledgeHistoricalMarker !== true) return verify();
      verifySettledRetirementCheckpointV1({...checkpoint,root:historicalMarkerVerificationViewV1(root,owned)},receipt);
    };
    verifyBeforeArchive();
    const current = await observeAccountRetirementReceiptV1(verifyBeforeArchive);
    if (current.state !== state || JSON.stringify(current.receipt) !== JSON.stringify(receipt)) return fail();
    if (acknowledgeHistoricalMarker === true) {
      archiveHistoricalPlaybackMarkerV1(root,lease,receipt.profileId,true,owned,
        view=>verifySettledRetirementCheckpointV1({...checkpoint,root:view},receipt));
    }
    verify();
    reportProgress?.('finishing');
    await clearAccountRetirementReceiptV1(receipt,state==='same-session'?'aborted-same-session':'settled-signed-out',verify);
    verify();
    const session = await loadVerifiedAccountSession(); verify();
    if (state==='same-session' ? session?.accountId!==receipt.profileId || session.connectedAt!==receipt.connectedAt : session!==null) return fail();
    if ((await observeAccountRetirementReceiptV1(verify)).state !== 'none') return fail();
    verify();
    if (state === 'session-absent') diagnostics.stage('session-absence-verified');
    diagnostics.stage('receipt-settled');
  },[receipt.profileId,null],(_result,saved)=>{guard();if(!saved)return fail();},reject,durable);
  guard();
}

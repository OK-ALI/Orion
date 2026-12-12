import { readLibraryPreservationCoverageV1 } from '../library/librarySignOutPreparation';
import type { LibraryPreservationCoverage } from '../library/libraryContinuityTransfer';
import { createRetirementDiagnostics, type ReportLibraryOperation, type LibraryRecoveryStage } from './accountRetirementDiagnostics';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { IStorageAdapter } from '@orion/shared/api';
import type { ReconciliationApprovalV1 } from '@orion/shared/api/portableLibraryReconciliationExecution';
import { planPortableLibraryReconciliationV1 } from '../../../../../packages/shared/src/types/portableLibraryReconciliation';
import { useOrionAccount } from '../../context/AccountContext';
import { getMobileStorageHealth, mmkvStorageAdapter } from '../../services/storageAdapter';
import {
  createLibraryProfileStorageAdapterV1,
  ensureLocalLibraryProfileV1,
  finalizeGoogleLibraryProfileV1,
  prepareGoogleLibraryProfileV1,
  inspectGoogleLibraryCopyChoiceV1,
  deviceLibraryCopyEvidenceMatchesV1,
  type DeviceLibraryCopyEvidence,
  type GoogleLibraryPreparationChoice,
  googleLibraryProfileScopeV1,
  localLibraryProfileScopeV1,
  type LibraryProfileKind,
} from '../library/libraryProfileStorage';
import { recoverLocalLibraryBeforeProfileBindingV1 } from '../library/libraryContinuityTransfer';
import { clearMyListSyncCheckpointV1 } from './myListSyncCheckpoint';
import {
  canCarryWatchedSyncCheckpointToScopedLibraryV1,
  clearWatchedSyncCheckpointV1,
} from './watchedSyncCheckpoint';
import { clearViewingActivitySyncCheckpointV1 } from './viewingActivitySyncCheckpoint';
import { isRetiredReconciliationJournalCurrentV1, observeCompletedReconciliationJournalV1, type LiveJournalRetirementResultV1, createLibraryStartupAdmissionControllerV1, classifyStartupReconciliationV1, inspectDeferredActivityEvidenceV1, refreshLiveLibraryComparisonEvidenceV1, type LibraryStartupSessionV1, type LiveLibraryComparisonV1, type ConfirmedLiveReconciliationResultV1 } from '../library/libraryReconciliationLocal';
import { isLibraryRuntimeTransitionActiveV1, beginLibraryRuntimeTransitionFenceV1, type DurablePlaybackTransitionV1 } from '../library/libraryRuntimeTransitionCoordinator';
import { createCloudDisconnectionPlaybackOwnerV1, DEFERRED_EVIDENCE_SLOT, DEFERRED_EVIDENCE_BYTES, type CloudDisconnectionPlaybackOwnerV1 } from '../library/libraryReconciliationLocal';

import { runExclusivePortableProfileCloudTransition } from './portableProfileCloudTransactionCoordinator';
import { commitLibraryExchangeV1, LIBRARY_IMPORT_JOURNAL_V1 } from '../library/libraryExchangeTransaction';
import type { ExchangeImportPlan } from '../library/libraryExchangeFormat';
import { hasPendingLocalLibraryTransferV1 } from '../library/libraryContinuityTransfer';

let importSequence=0;
export type LibraryImportResult = 'committed'|'unchanged'|'stale'|'blocked'|'recovery-required';

export type LibraryProfilePhase = 'preparing' | 'ready' | 'error';

interface BoundLibraryProfileState {
  session: LibraryStartupSessionV1 | null;
  isAdmissionOpen: () => boolean;
  canPersistRetiringPlayback: () => boolean;
  targetKey: string | null;
  phase: LibraryProfilePhase;
  kind: LibraryProfileKind | null;
  scopeId: string | null;
  profileId: string | null;
  storage: IStorageAdapter | null;
  errorCode: string | null;
}

interface LibraryProfileContextValue extends BoundLibraryProfileState {
  retireCompletedJournal: (expected: string, retirementConfirmed: true) => Promise<LiveJournalRetirementResultV1>;
  createCloudDisconnectionPlayback: () => CloudDisconnectionPlaybackOwnerV1 | null;
  acknowledgeHistoricalMarker: (() => void) | null;
  importLibrary: (plan: ExchangeImportPlan) => Promise<LibraryImportResult>;
  ready: boolean;
  /** Keep an already mounted account dialog alive during its own transition. */
  presentationReady: boolean;
  recoveryStage: LibraryRecoveryStage | null;
  acknowledgeRecoveryComplete(): void;
  chooseDeviceLibrary: ((choice: GoogleLibraryPreparationChoice) => void) | null;
  inspectPreservationCoverage(profileId: string): LibraryPreservationCoverage;
  cloudEligible: boolean;
  /** Root-owned execution survives Settings unmount. */
  executeReconciliation: (comparison: LiveLibraryComparisonV1, approval: ReconciliationApprovalV1, report?: ReportLibraryOperation) => Promise<ConfirmedLiveReconciliationResultV1>;
}

const LibraryProfileContext = createContext<LibraryProfileContextValue | null>(null);

const deny = () => false;
const emptyBinding: BoundLibraryProfileState = {
  session: null, isAdmissionOpen: deny, canPersistRetiringPlayback: deny,
  targetKey: null, phase: 'preparing', kind: null, scopeId: null,
  profileId: null, storage: null, errorCode: null,
};

export function LibraryProfileProvider({ children }: { children: React.ReactNode }) {
  const account = useOrionAccount();
  const session = account.startupSession;
  const accountProfileId = session?.profileId ?? null;
  const targetKey = !session ? null : accountProfileId
    ? googleLibraryProfileScopeV1(accountProfileId).scopeId : localLibraryProfileScopeV1().scopeId;
  const [bound, setBound] = useState<BoundLibraryProfileState>(emptyBinding);
  const [recovery, setRecovery] = useState<{ session: LibraryStartupSessionV1; stage: LibraryRecoveryStage } | null>(null);
  const acknowledgeRecoveryComplete = useCallback(() => {
    setRecovery(current => current?.stage === 'complete' ? null : current);
  }, []);
  const [failure, setFailure] = useState<{ session: LibraryStartupSessionV1 | null; code: string } | null>(null);
  const historicalOfferRef = useRef<LibraryStartupSessionV1 | null>(null);
  const historicalApprovalRef = useRef<LibraryStartupSessionV1 | null>(null);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const copyOffer = useRef<{session: LibraryStartupSessionV1; evidence: DeviceLibraryCopyEvidence} | null>(null);
  const copyChoice = useRef<{session: LibraryStartupSessionV1; evidence: DeviceLibraryCopyEvidence; choice: GoogleLibraryPreparationChoice} | null>(null);
  const [copyPrompt, setCopyPrompt] = useState<LibraryStartupSessionV1 | null>(null);
  const preparedRef = useRef<BoundLibraryProfileState | null>(null);
  const publishedRef = useRef<BoundLibraryProfileState | null>(null);
  const flightRef = useRef<Promise<void> | null>(null);
  type Execution = { binding: BoundLibraryProfileState; running: boolean };
  const executionRef = useRef<Execution | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  // Stable AccountProvider methods check authoritative refs, not render snapshots.
  const { getVerifiedStartupSession, readStartupCloudForSession, isRetiringStartupSession, registerLibraryStartupAdmission, recoverRetirementBeforeLibraryBinding } = account;
  const controllerRef = useRef<ReturnType<typeof createLibraryStartupAdmissionControllerV1> | null>(null);
  if (!controllerRef.current) {
    const controller = createLibraryStartupAdmissionControllerV1({
      root: mmkvStorageAdapter,
      durableAdmission: true,
      getVerifiedSession: getVerifiedStartupSession,
      readCloudForSession: readStartupCloudForSession,
      prepareProfile(current, verify) {
        const assertPreparation = () => {
          verify();
          if (getMobileStorageHealth().state === 'unavailable'
              || isLibraryRuntimeTransitionActiveV1(null)
              || isLibraryRuntimeTransitionActiveV1(current.profileId)) throw Error('LIBRARY_PROFILE_INIT_FAILED');
        };
        // Every read and write in migration/recovery is guarded. The adapter is
        // deliberately NOT published; it is only valid while admission is closed.
        const guarded: IStorageAdapter = {
          get(key) { assertPreparation(); const value = mmkvStorageAdapter.get(key); assertPreparation(); return value; },
          set(key,value) { assertPreparation(); mmkvStorageAdapter.set(key,value); assertPreparation(); },
          remove(key) { assertPreparation(); mmkvStorageAdapter.remove(key); assertPreparation(); },
        };
        recoverLocalLibraryBeforeProfileBindingV1(guarded);
        const accountProfileId = current.profileId;
        let choice: GoogleLibraryPreparationChoice = 'separate';
        if (accountProfileId !== null) {
          const evidence = inspectGoogleLibraryCopyChoiceV1(guarded, accountProfileId);
          const approval = copyChoice.current;
          copyChoice.current = null;
          if (evidence) {
            if (!approval || approval.session !== current || !deviceLibraryCopyEvidenceMatchesV1(approval.evidence, evidence)) {
              copyOffer.current = {session: current, evidence};
              return 'copy-consent-required';
            }
            choice = approval.choice;
          }
        }
        const prepared = accountProfileId === null
          ? ensureLocalLibraryProfileV1(guarded) : prepareGoogleLibraryProfileV1(guarded, accountProfileId, choice);
        if (accountProfileId !== null && prepared.needsFinalization) {
          clearMyListSyncCheckpointV1(accountProfileId, guarded);
          assertPreparation();
          const carryWatchedCheckpoint = choice === 'copy' && canCarryWatchedSyncCheckpointToScopedLibraryV1(accountProfileId, prepared.storage);
          if (!carryWatchedCheckpoint) clearWatchedSyncCheckpointV1(accountProfileId, guarded);
          clearViewingActivitySyncCheckpointV1(accountProfileId, guarded);
          finalizeGoogleLibraryProfileV1(guarded, accountProfileId);
        }
        assertPreparation();
        const scope = prepared.scope;
        const isAdmissionOpen = () => publishedRef.current === binding && preparedRef.current === binding && controller.isAdmissionOpen(current) && executionRef.current === null;
        // An already mounted retiring account can retain its original late
        // playback, but its epoch cannot admit ordinary writes or Cloud sync.
        const canPersistRetiringPlayback = () => {
          try { return publishedRef.current === binding && (isRetiringStartupSession(current)
            || (executionRef.current?.binding === binding && executionRef.current.running
              && preparedRef.current === binding && getVerifiedStartupSession() === current
              && controller.isAdmissionOpen(current) && getMobileStorageHealth().state !== 'unavailable')); }
          catch { return false; }
        };
        const binding: BoundLibraryProfileState = {
          session: current, targetKey: scope.scopeId, phase: 'ready', kind: scope.kind,
          scopeId: scope.scopeId, profileId: scope.profileId,
          storage: createLibraryProfileStorageAdapterV1(mmkvStorageAdapter, scope),
          errorCode: null, isAdmissionOpen, canPersistRetiringPlayback,
        };
        preparedRef.current = binding;
        return true;
      },
    });
    controllerRef.current = controller;
  }
  const controller = controllerRef.current;
  // Account operations are gated too, including callbacks retained by Settings
  // while a same-account replacement is preparing. Recovery uses its separate
  // session-bound read port and does not enter ordinary account admission.
  useLayoutEffect(() => {
    publishedRef.current = bound;
    return () => { if (publishedRef.current === bound) publishedRef.current = null; };
  }, [bound]);
  useLayoutEffect(() => registerLibraryStartupAdmission(() => {
    const binding = publishedRef.current;
    return !!binding && binding.isAdmissionOpen();
  }, mmkvStorageAdapter, () => {
    if (getMobileStorageHealth().state === 'unavailable') throw Error('LIBRARY_STARTUP_STORAGE_UNAVAILABLE');
  }), [registerLibraryStartupAdmission]);

  useEffect(() => {
    let cancelled = false;
    historicalOfferRef.current = null;
    copyOffer.current = null;
    setCopyPrompt(null);
    if (copyChoice.current?.session !== session) copyChoice.current = null;
    const acknowledged = session !== null && historicalApprovalRef.current === session;
    historicalApprovalRef.current = null;
    controller.close();
    preparedRef.current = null;
    setFailure(null);
    setRecovery(null);
    if (!session) return () => { cancelled = true; controller.close(); };
    // A replacement epoch must wait for the previous attempt to settle, not
    // merely invalidate its promise. Never overlap recovery or Cloud reads.
    const prior = flightRef.current;
    const task = (async () => {
      let historicalAtStart = false;
      let performingRecovery = false;
      const diagnostics = createRetirementDiagnostics('startup');
      const reportFailure = (code: string) => {
        if (cancelled) return;
        setRecovery(null);
        controller.close();
        // Only a marker already present when this startup began may be
        // acknowledged here. Live or newly failed admissions need restart.
        if (!acknowledged && historicalAtStart && !executionRef.current
          && inspectDeferredActivityEvidenceV1(mmkvStorageAdapter,session.profileId)==='historical-payload-unavailable') {
          historicalOfferRef.current = session;
          code = 'LIBRARY_STARTUP_HISTORICAL_PLAYBACK';
        }
        setFailure({session,code});
      };
      try {
        if (prior) await prior.catch(() => {});
        const assertCurrent = () => {
          if (cancelled || getVerifiedStartupSession() !== session) throw Error('LIBRARY_STARTUP_IDENTITY_CHANGED');
          if (getMobileStorageHealth().state === 'unavailable') throw Error('LIBRARY_STARTUP_STORAGE_UNAVAILABLE');
        };
        assertCurrent();
        if (executionRef.current) throw Error('LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED');
        historicalAtStart = inspectDeferredActivityEvidenceV1(mmkvStorageAdapter,session.profileId)==='historical-payload-unavailable';
        // The startup owner drains the previous account queue and installs
        // durable admission before its first fence publication. A separate
        // legacy drain would create an unprotected playback window.
        await recoverRetirementBeforeLibraryBinding(session, mmkvStorageAdapter, assertCurrent, acknowledged ? true : undefined, stage => {
          assertCurrent();
          performingRecovery = true;
          setRecovery({ session, stage });
        });
        assertCurrent();
        const result = await controller.initialize(session);
        assertCurrent();
        if (result.phase === 'blocked' && result.reason === 'copy-consent-required') {
          setRecovery(null);
          setCopyPrompt(session);
          return;
        }
        const prepared = preparedRef.current;
        if (result.phase !== 'ready' || !prepared || prepared.session !== session || !controller.isAdmissionOpen(session)) {
          reportFailure(result.phase === 'blocked' ? `LIBRARY_STARTUP_${result.reason.replace(/-/g,'_').toUpperCase()}` : 'LIBRARY_STARTUP_NOT_READY');
          return;
        }
        setBound(prepared);
        if (session.profileId === null) diagnostics.stage('local-profile-admitted');
        if (performingRecovery) setRecovery({ session, stage: 'complete' });
      } catch {
        reportFailure(acknowledged ? 'LIBRARY_STARTUP_HISTORICAL_ARCHIVE_UNVERIFIED' : 'LIBRARY_STARTUP_NOT_READY');
      }
    })();
    flightRef.current = task;
    void task.finally(() => { if (flightRef.current === task) flightRef.current = null; });
    return () => { cancelled = true; controller.close(); };
  }, [controller, getVerifiedStartupSession, recoverRetirementBeforeLibraryBinding, session, recoveryAttempt]);

  const chooseDeviceLibrary = useCallback((choice: GoogleLibraryPreparationChoice) => {
    const offer = copyOffer.current;
    try {
      if (!offer || offer.session !== session || getVerifiedStartupSession() !== offer.session
          || (choice !== 'copy' && choice !== 'separate')) return;
      copyOffer.current = null;
      copyChoice.current = { ...offer, choice };
      setCopyPrompt(null);
      setRecoveryAttempt(n => n + 1);
    } catch { /* Stale account choice has no authority. */ }
  }, [session, getVerifiedStartupSession]);

  const acknowledgeHistoricalMarker = useCallback(() => {
    try {
      if (!session || historicalOfferRef.current !== session || historicalApprovalRef.current || flightRef.current
        || executionRef.current || getVerifiedStartupSession() !== session || controller.isAdmissionOpen(session)
        || getMobileStorageHealth().state === 'unavailable') return;
      historicalOfferRef.current = null;
      if (inspectDeferredActivityEvidenceV1(mmkvStorageAdapter,session.profileId)!=='historical-payload-unavailable') {
        setFailure({session,code:'LIBRARY_STARTUP_HISTORICAL_ARCHIVE_UNVERIFIED'}); return;
      }
      historicalApprovalRef.current = session;
      setRecoveryAttempt(n=>n+1);
    } catch { /* Keep admission closed. Restart if the session is unavailable. */ }
  },[session,controller,getVerifiedStartupSession]);

  const executeReconciliation = useCallback(async (comparison: LiveLibraryComparisonV1,
    approval: ReconciliationApprovalV1, report?: ReportLibraryOperation): Promise<ConfirmedLiveReconciliationResultV1> => {
    const binding = publishedRef.current;
    const blocked = {state:'blocked'} as const;
    const recovery = {state:'recovery-required'} as const;
    if (!binding || binding !== bound || !binding.session || !binding.profileId || executionRef.current) return blocked;
    const epoch = binding.session, target = binding.profileId;
    const sameBinding = () => {
      try { return publishedRef.current === binding && preparedRef.current === binding
        && getVerifiedStartupSession() === epoch && getMobileStorageHealth().state !== 'unavailable'; }
      catch { return false; }
    };
    // Recheck advisory raw evidence before ownership; the engine repeats this
    // under both writer fences and re-reads Cloud before any mutation.
    if (!sameBinding() || !binding.isAdmissionOpen() || comparison.journal !== null || comparison.limitedPreview || approval.targetProfileId !== target) return blocked;
    const refreshed = refreshLiveLibraryComparisonEvidenceV1({root:mmkvStorageAdapter,targetProfileId:target,
      isCurrent:()=>sameBinding() && binding.isAdmissionOpen(),readCloud:async()=>{throw Error('READ_FORBIDDEN');}},comparison);
    if (!refreshed) return blocked;
    comparison = refreshed;
    try {
      const plan = planPortableLibraryReconciliationV1(comparison.input,approval.choice);
      if (plan.state !== 'planned' || plan.comparison.inputEvidence !== approval.inputEvidence
          || (approval.choice !== 'merge' && approval.replacementConfirmed !== true)) return blocked;
    } catch { return blocked; }
    const attempt: Execution = {binding,running:true};
    let claimed = false;
    const isClosed = () => claimed && executionRef.current === attempt && attempt.running && sameBinding() && !binding.isAdmissionOpen();
    let result: ConfirmedLiveReconciliationResultV1;
    try {
      result = await account.runConfirmedLibraryReconciliation(epoch,mmkvStorageAdapter,comparison,approval,{
        close() {
          if (claimed || executionRef.current || !sameBinding() || !binding.isAdmissionOpen()) return false;
          claimed = true; executionRef.current = attempt; setExecution(attempt); return true;
        },isClosed,
      },report);
    } catch { result = recovery; }
    if (!claimed) return blocked;
    // The root—not the dialog—owns completion. Ordinary writers may reopen
    // only for exact verified completion, after fences/replay have settled.
    if (result.state === 'completed' && result.preservationVerified === true && result.completionVerified === true
      && result.deferredWritesSucceeded === true && isClosed()
      && !isLibraryRuntimeTransitionActiveV1(null) && !isLibraryRuntimeTransitionActiveV1(target)
      && classifyStartupReconciliationV1(mmkvStorageAdapter,target).state === 'completed-retained') {
      attempt.running = false; executionRef.current = null; setExecution(null); return result;
    }
    attempt.running = false;
    // Stop all ordinary admissions, including when Settings was unmounted.
    // Keep evidence untouched. Root startup error presentation requires restart.
    if (executionRef.current === attempt) {
      controller.close();
      if (publishedRef.current === binding) setFailure({session:epoch,code:'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED'});
    }
    return recovery;
  }, [bound, account.runConfirmedLibraryReconciliation, controller, getVerifiedStartupSession]);

  const retireCompletedJournal = useCallback(async (expected: string, retirementConfirmed: true): Promise<LiveJournalRetirementResultV1> => {
    const binding=publishedRef.current;
    if(!binding || binding!==bound || !binding.session || !binding.profileId || executionRef.current || retirementConfirmed!==true)return {state:'blocked'};
    const epoch=binding.session,target=binding.profileId;
    const sameBinding=()=>{try{return publishedRef.current===binding && preparedRef.current===binding
      && getVerifiedStartupSession()===epoch && getMobileStorageHealth().state!=='unavailable';}catch{return false;}};
    if(!sameBinding() || !binding.isAdmissionOpen() || typeof expected!=='string'
      || observeCompletedReconciliationJournalV1(mmkvStorageAdapter,target)!==expected)return {state:'blocked'};
    const attempt:Execution={binding,running:true};let claimed=false;
    const isClosed=()=>claimed && executionRef.current===attempt && attempt.running && sameBinding() && !binding.isAdmissionOpen();
    let result:LiveJournalRetirementResultV1;
    try{result=await account.runCompletedJournalRetirement(epoch,mmkvStorageAdapter,expected,retirementConfirmed,{
      close(){if(claimed||executionRef.current||!sameBinding()||!binding.isAdmissionOpen())return false;
        claimed=true;executionRef.current=attempt;setExecution(attempt);return true;},isClosed});}
    catch{result={state:'recovery-required'};}
    if(!claimed)return {state:'blocked'};
    if(result.state==='retired' && isClosed() && !isLibraryRuntimeTransitionActiveV1(null) && !isLibraryRuntimeTransitionActiveV1(target)
      && isRetiredReconciliationJournalCurrentV1(mmkvStorageAdapter,target,expected) && isClosed()){
      attempt.running=false;executionRef.current=null;setExecution(null);return result;
    }
    attempt.running=false;
    if(executionRef.current===attempt){controller.close();if(publishedRef.current===binding)setFailure({session:epoch,code:'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED'});}
    return {state:'recovery-required'};
  },[bound,account.runCompletedJournalRetirement,controller,getVerifiedStartupSession]);

  // The lifecycle claim is still held by AccountProvider.runCloudAccountOperation.
  // This root owns failure admission even if the Settings dialog disappears.
  const createCloudDisconnectionPlayback = useCallback((): CloudDisconnectionPlaybackOwnerV1 | null => {
    const binding = publishedRef.current;
    if (!binding || binding !== bound || !binding.session || !binding.profileId || !binding.isAdmissionOpen()) return null;
    const epoch = binding.session, target = binding.profileId;
    const same = () => {
      try { return publishedRef.current === binding && preparedRef.current === binding &&
        getVerifiedStartupSession() === epoch && controller.getState().phase === 'ready' && executionRef.current === null && getMobileStorageHealth().state !== 'unavailable'; }
      catch { return false; }
    };
    try {
      return createCloudDisconnectionPlaybackOwnerV1(mmkvStorageAdapter,target,same,()=>{
        if (publishedRef.current === binding) {
          controller.close(); setFailure({session:epoch,code:'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED'});
        }
      });
    } catch { return null; }
  },[bound,controller,getVerifiedStartupSession]);

  // Import uses the current profile only. Reuse the existing account lifecycle,
  // queue reservation and durable playback owner; do not publish partial data.
  const importLibrary = useCallback(async (plan: ExchangeImportPlan): Promise<LibraryImportResult> => {
    const binding=publishedRef.current;
    if(!binding || binding!==bound || !binding.session || !binding.isAdmissionOpen() || executionRef.current)return 'blocked';
    const epoch=binding.session,target=binding.profileId;
    const same=()=>{try{return publishedRef.current===binding&&preparedRef.current===binding&&getVerifiedStartupSession()===epoch&&binding.isAdmissionOpen()&&getMobileStorageHealth().state!=='unavailable';}catch{return false;}};
    const failClosed=()=>{if(publishedRef.current===binding){controller.close();setFailure({session:epoch,code:'LIBRARY_STARTUP_IMPORT_UNRESOLVED'});}};
    const ready=()=>{if(!same()||mmkvStorageAdapter.get(LIBRARY_IMPORT_JOURNAL_V1)!==null||hasPendingLocalLibraryTransferV1(mmkvStorageAdapter))return false;
      const state=classifyStartupReconciliationV1(mmkvStorageAdapter,target).state;return state==='none'||state==='completed-retained';};
    try {
      if(!ready()||isLibraryRuntimeTransitionActiveV1())return 'blocked';
      if(target!==null){
        return await account.runCloudAccountOperation<LibraryImportResult>(target,async current=>{
          if(!current()||!ready())return 'blocked';
          const owner=createCloudDisconnectionPlaybackOwnerV1(mmkvStorageAdapter,target,()=>current()&&same(),failClosed);
          let entered=false;
          try{return await runExclusivePortableProfileCloudTransition<LibraryImportResult>(target,lease=>{
            entered=true;
            try{owner.assertReady(lease.assertHeld);return Promise.resolve(commitLibraryExchangeV1(mmkvStorageAdapter,target,lease,plan,()=>{if(!current()||!same())throw Error('LIBRARY_IMPORT_IDENTITY_CHANGED');}));}
            catch{owner.reportFailure();throw Error('LIBRARY_IMPORT_RECOVERY_REQUIRED');}
          },[target,null],(result,saved)=>{if(!saved){failClosed();return 'recovery-required' as const;}return result;},owner.rejectLegacy,owner.durable);}
          catch{if(entered){failClosed();return 'recovery-required';}return 'blocked';}
        });
      }
      let rejected=false;
      const reject=():never=>{rejected=true;try{if(mmkvStorageAdapter.get(DEFERRED_EVIDENCE_SLOT)===null)mmkvStorageAdapter.set(DEFERRED_EVIDENCE_SLOT,DEFERRED_EVIDENCE_BYTES);}finally{failClosed();}throw Error('LIBRARY_IMPORT_PLAYBACK_REJECTED');};
      const durable:DurablePlaybackTransitionV1={admit:reject,finalize(){if(rejected)throw Error('LIBRARY_IMPORT_PLAYBACK_REJECTED');}};
      const lease=beginLibraryRuntimeTransitionFenceV1([null],`import-${Date.now()}-${++importSequence}`,'transitioning',Date.now(),reject,durable);
      let result:LibraryImportResult;
      try{result=commitLibraryExchangeV1(mmkvStorageAdapter,null,lease,plan,()=>{if(rejected||!same())throw Error('LIBRARY_IMPORT_IDENTITY_CHANGED');});}
      catch{failClosed();result='recovery-required';}
      finally{if(!lease.release()){failClosed();result='recovery-required';}}
      return result;
    }catch{return 'blocked';}
  },[bound,controller,getVerifiedStartupSession,account.runCloudAccountOperation]);

  // A previous profile is never considered ready after AccountContext switches
  // identities, even during the render before the preparation effect runs.
  const targetMatches = !!targetKey && bound.targetKey === targetKey && bound.session === session;
  const ready = targetMatches && bound.phase === 'ready' && !!bound.storage && !!bound.scopeId
    && preparedRef.current === bound && !!session && controller.isAdmissionOpen(session) && execution === null && executionRef.current === null;
  const failed = !!failure && failure.session === session;
  const unknown = !session && !account.retiringStartupSession && account.state.phase !== 'restoring';
  const effectivePhase: LibraryProfilePhase = ready ? 'ready' : failed || unknown ? 'error' : 'preparing';
  const retirementFailureReference=account.state.retirementFailureReference;
  // Do not destroy a sign-out review dialog in the middle of its own request.
  // Retain presentation only for the exact retiring epoch or a same-scope
  // replacement being prepared. A different account never sees these bytes.
  const presentationReady = ready || (effectivePhase === 'preparing' && !!bound.storage && !!bound.session
    && (account.retiringStartupSession === bound.session
      || !!session && bound.targetKey === targetKey));
  const cloudEligible = ready && bound.kind === 'google' && !!accountProfileId && bound.profileId === accountProfileId;
  const inspectPreservationCoverage = useCallback((profileId: string) => {
    const epoch = getVerifiedStartupSession();
    const verify = () => {
      if (getVerifiedStartupSession() !== epoch || epoch.profileId !== profileId
          || publishedRef.current !== bound || !bound.isAdmissionOpen()
          || getMobileStorageHealth().state === 'unavailable'
          || classifyStartupReconciliationV1(mmkvStorageAdapter, profileId).state !== 'none') {
        throw Error('LIBRARY_PRESERVATION_UNVERIFIED');
      }
    };
    verify();
    const coverage = readLibraryPreservationCoverageV1(mmkvStorageAdapter, profileId);
    verify();
    return coverage;
  }, [bound, getVerifiedStartupSession]);
  const recoveryStage = recovery && recovery.session === session ? recovery.stage : null;
  const value = useMemo<LibraryProfileContextValue>(() => ({
    ...(presentationReady ? bound : emptyBinding),
    chooseDeviceLibrary: copyPrompt && copyPrompt === session ? chooseDeviceLibrary : null,
    phase: effectivePhase, ready, presentationReady, recoveryStage, acknowledgeRecoveryComplete, inspectPreservationCoverage, cloudEligible, executeReconciliation, retireCompletedJournal, createCloudDisconnectionPlayback, importLibrary,
    acknowledgeHistoricalMarker: failed && failure!.code === 'LIBRARY_STARTUP_HISTORICAL_PLAYBACK' ? acknowledgeHistoricalMarker : null,
    errorCode: failed ? failure!.code : unknown ? retirementFailureReference==='CHECKPOINT_CAPACITY' ? 'LIBRARY_STARTUP_RETIREMENT_CAPACITY' : retirementFailureReference==='HANDOFF_UNVERIFIED' ? 'LIBRARY_STARTUP_RETIREMENT_UNVERIFIED' : 'LIBRARY_STARTUP_IDENTITY_REQUIRED' : null,
  }), [bound, chooseDeviceLibrary, copyPrompt, session, cloudEligible, effectivePhase, failed, failure, presentationReady, recoveryStage, acknowledgeRecoveryComplete, inspectPreservationCoverage, ready, unknown, retirementFailureReference, executeReconciliation, retireCompletedJournal, createCloudDisconnectionPlayback, importLibrary, acknowledgeHistoricalMarker]);
  return <LibraryProfileContext.Provider value={value}>{children}</LibraryProfileContext.Provider>;
}

export function useOrionLibraryProfile(): LibraryProfileContextValue {
  const value = useContext(LibraryProfileContext);
  if (!value) throw new Error('useOrionLibraryProfile must be used within LibraryProfileProvider');
  return value;
}

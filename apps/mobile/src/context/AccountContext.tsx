import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { OrionAccountProfile, OrionAccountState } from '../features/account/accountTypes';
import {
  clearGoogleCredentialState,
  isNativeGoogleIdentityAvailable,
  signInWithGoogle,
} from '../features/account/nativeGoogleIdentity';
import {
  clearAccountSession,
  loadVerifiedAccountSession,
  saveAccountSession,
} from '../features/account/accountSessionStore';
import { checkGoogleDriveAppDataAuthorization, clearGoogleDriveAuthorizationCache, GOOGLE_DRIVE_APPDATA_SCOPE } from '../features/account/nativeGoogleDriveAuthorization';
import { GoogleDriveCloudProfileStore } from '../features/account/googleDriveCloudProfileStore';
import { PORTABLE_PROFILE_PRIMARY_KEY } from '@orion/shared/types';
import type { CloudProfileReadResult, IStorageAdapter } from '@orion/shared/api';
import type { CloudProfileStore } from '@orion/shared/api/cloudProfileStore';
import type { ReconciliationApprovalV1 } from '@orion/shared/api/portableLibraryReconciliationExecution';
import { classifyStartupReconciliationV1, retireLiveCompletedReconciliationV1, type LiveJournalRetirementResultV1, executeConfirmedLiveReconciliationV1, type LibraryStartupSessionV1, type LiveLibraryComparisonV1, type ConfirmedLiveReconciliationResultV1 } from '../features/library/libraryReconciliationLocal';
import { activatePortableProfileCloudSession, retirePortableProfileCloudSession } from '../features/account/portableProfileCloudTransactionCoordinator';
import { type LibrarySignOutPreparation, type LibrarySignOutResult } from '../features/library/librarySignOutPreparation';
import { withRetirementPlaybackHandoffV1 } from '../features/account/accountRetirementPlaybackHandoff';
import { createRetirementDiagnostics, publishLibraryOperationStage, type ReportLibraryOperation, type LibraryRecoveryStage } from '../features/account/accountRetirementDiagnostics';
import { recoverAccountRetirementBeforeBindingV1 } from '../features/account/accountRetirementStartup';
import { isLibraryRuntimeTransitionActiveV1 } from '../features/library/libraryRuntimeTransitionCoordinator';

// Only the root library owner supplies this synchronous admission handshake.
interface ReconciliationAdmissionV1 {
  close(): boolean;
  isClosed(): boolean;
}
let reconciliationSequence = 0;
type AccountSignOutResult = LibrarySignOutResult | { kind: 'failed'; message: string; reason: 'busy' };
interface AccountContextValue {
  state: OrionAccountState;
  googleConfigured: boolean;
  nativeGoogleAvailable: boolean;
  signIn: () => Promise<void>;
  signOut: (expectedProfileId: string, prepare: () => LibrarySignOutPreparation, report?: ReportLibraryOperation) => Promise<AccountSignOutResult>;
  runCloudAccountOperation: <T>(expectedProfileId: string, operation: (isCurrent: () => boolean) => Promise<T>, purpose?: 'drive-status') => Promise<T>;
  getPendingDriveStatusCheck: (profileId: string) => Promise<unknown> | null;
  waitForCloudAccountOperation: () => Promise<void>;
  runConfirmedLibraryReconciliation: (session: LibraryStartupSessionV1, root: IStorageAdapter,
    comparison: LiveLibraryComparisonV1, approval: ReconciliationApprovalV1,
    admission: ReconciliationAdmissionV1, report?: ReportLibraryOperation) => Promise<ConfirmedLiveReconciliationResultV1>;
  runCompletedJournalRetirement: (session: LibraryStartupSessionV1, root: IStorageAdapter, expected: string,
    retirementConfirmed: true, admission: ReconciliationAdmissionV1) => Promise<LiveJournalRetirementResultV1>;
  clearFeedback: () => void;
  /** Render snapshot only; authoritative checks must use the getter. */
  startupSession: LibraryStartupSessionV1 | null;
  /** Retained presentation and late playback only, never startup authorization. */
  retiringStartupSession: LibraryStartupSessionV1 | null;
  isRetiringStartupSession: (session: LibraryStartupSessionV1) => boolean;
  /** Root profile owner registers its current ordinary-operation admission. */
  registerLibraryStartupAdmission: (check: () => boolean, root?: IStorageAdapter, assertStorage?: () => void) => () => void;
  recoverRetirementBeforeLibraryBinding: (session: LibraryStartupSessionV1, root: IStorageAdapter, assertClosed: () => void, acknowledgeHistoricalMarker?: true, reportProgress?: (stage: LibraryRecoveryStage) => void) => Promise<void>;
  getVerifiedStartupSession: () => LibraryStartupSessionV1;
  readStartupCloudForSession: (session: LibraryStartupSessionV1, profileId: string, key: string) => Promise<CloudProfileReadResult>;
}

const AccountContext = createContext<AccountContextValue | null>(null);

const GOOGLE_WEB_CLIENT_ID = (process.env.EXPO_PUBLIC_ORION_GOOGLE_WEB_CLIENT_ID || '').trim();

function friendlyFailure(code?: string): string {
  if (code === 'GOOGLE_SIGN_IN_CANCELLED') return 'Google sign-in was cancelled. Nothing changed.';
  if (code === 'GOOGLE_NO_CREDENTIAL') return 'No Google account was available for sign-in. Check the accounts on this device and try again.';
  if (code === 'GOOGLE_CLIENT_ID_MISSING') return 'This Orion build is missing its Google sign-in configuration.';
  if (code === 'GOOGLE_IDENTITY_UNAVAILABLE') return 'Google sign-in is unavailable on this device build.';
  return 'Google sign-in could not finish. Your local Orion data was not changed.';
}

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const nativeGoogleAvailable = isNativeGoogleIdentityAvailable();
  const googleConfigured = Platform.OS === 'android' && nativeGoogleAvailable && !!GOOGLE_WEB_CLIENT_ID;
  const [state, setState] = useState<OrionAccountState>({
    phase: 'restoring',
    profile: null,
    feedback: null,
  });

  const stateRef = useRef(state);
  const lifecycleBusyRef = useRef(false);
  const cloudOperationRef = useRef<Promise<unknown> | null>(null);
  const driveStatusCheckRef = useRef<{ profileId: string; pending: Promise<unknown> } | null>(null);

  const libraryAdmissionRef = useRef<(() => boolean) | null>(null);
  const retirementRootRef = useRef<{root:IStorageAdapter;assertStorage:()=>void} | null>(null);
  const registerLibraryStartupAdmission = useCallback((check: () => boolean, root?: IStorageAdapter, assertStorage?: () => void) => {
    libraryAdmissionRef.current = check;
    retirementRootRef.current = root && assertStorage ? {root,assertStorage} : null;
    return () => { if (libraryAdmissionRef.current === check) { libraryAdmissionRef.current = () => false; retirementRootRef.current = null; } };
  }, []);
  const ordinaryAdmissionOpen = () => {
    try { return libraryAdmissionRef.current?.() ?? true; } catch { return false; }
  };
  const lifetimeRef = useRef<object | null>(null);
  const retiringSessionRef = useRef<LibraryStartupSessionV1 | null>(null);
  const retiringPlaybackClosedRef = useRef(false);
  const isRetiringStartupSession = useCallback((session: LibraryStartupSessionV1) =>
    !!lifetimeRef.current && !retiringPlaybackClosedRef.current && retiringSessionRef.current === session, []);
  const startupBindingRef = useRef<{ epoch: LibraryStartupSessionV1; email: string | null } | null>(null);

  // Update the authoritative ref synchronously, rather than waiting for React
  // to render. Feedback-only renders must not replace a valid epoch.
  const publishState = useCallback((next: OrionAccountState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const publishVerified = useCallback((next: OrionAccountState) => {
    retiringSessionRef.current = null;
    retiringPlaybackClosedRef.current = false;
    startupBindingRef.current = {
      epoch: Object.freeze({ profileId: next.profile?.accountId ?? null }),
      email: next.profile?.email ?? null,
    };
    publishState(next);
  }, [publishState]);
  const getVerifiedStartupSession = useCallback((): LibraryStartupSessionV1 => {
    const binding = startupBindingRef.current;
    const current = stateRef.current;
    const stable = current.phase === 'signed-in' || current.phase === 'signed-out'
      || current.phase === 'cancelled' || current.phase === 'error';
    if (!lifetimeRef.current || !binding || !stable
        || (current.profile?.accountId ?? null) !== binding.epoch.profileId
        || (current.profile?.email ?? null) !== binding.email
        || (binding.epoch.profileId !== null && current.phase !== 'signed-in')) {
      throw new Error('ORION_STARTUP_SESSION_UNVERIFIED');
    }
    return binding.epoch;
  }, []);

  useEffect(() => {
    const lifetime = {};
    lifetimeRef.current = lifetime;
    retiringSessionRef.current = null;
    startupBindingRef.current = null;
    void loadVerifiedAccountSession().then((profile) => {
      if (lifetimeRef.current !== lifetime) return;
      publishVerified({ phase: profile ? 'signed-in' : 'signed-out', profile, feedback: null });
    }, () => {
      if (lifetimeRef.current !== lifetime) return;
      startupBindingRef.current = null;
      publishState({ phase: 'error', profile: null,
        feedback: 'Orion could not verify the Google session on this device. Restart Orion and try again. Do not clear app data.' });
    });
    return () => {
      if (lifetimeRef.current === lifetime) {
        lifetimeRef.current = null;
        retiringSessionRef.current = null;
        startupBindingRef.current = null;
      }
    };
  }, [publishState, publishVerified]);

  const signIn = useCallback(async () => {
    if (!ordinaryAdmissionOpen() || lifecycleBusyRef.current || isLibraryRuntimeTransitionActiveV1(null)
        || stateRef.current.phase === 'restoring' || stateRef.current.profile) return;
    const lifetime = lifetimeRef.current;
    // Unknown secure session evidence must not be silently replaced by login.
    let previous: LibraryStartupSessionV1;
    try { previous = getVerifiedStartupSession(); } catch { return; }
    if (!lifetime || previous.profileId !== null) return;
    if (!googleConfigured) {
      publishState({ ...stateRef.current, phase: 'error',
        feedback: friendlyFailure(nativeGoogleAvailable ? 'GOOGLE_CLIENT_ID_MISSING' : 'GOOGLE_IDENTITY_UNAVAILABLE') });
      return;
    }

    lifecycleBusyRef.current = true;
    retiringSessionRef.current = previous;
    startupBindingRef.current = null;
    publishState({ ...stateRef.current, phase: 'signing-in', feedback: null });
    let persistenceAttempted = false;
    try {
      const result = await signInWithGoogle(GOOGLE_WEB_CLIENT_ID);
      if (lifetimeRef.current !== lifetime) return;
      if (result.provider !== 'google' || typeof result.accountId !== 'string' || !result.accountId.trim()
          || typeof result.email !== 'string' || !result.email.trim()) throw new Error('ORION_ACCOUNT_SESSION_UNVERIFIED');
      const profile: OrionAccountProfile = {
        schemaVersion: 1,
        provider: 'google',
        accountId: result.accountId.trim(),
        email: result.email.trim(),
        displayName: result.displayName?.trim() || null,
        givenName: result.givenName?.trim() || null,
        familyName: result.familyName?.trim() || null,
        avatarUrl: result.avatarUrl?.trim() || null,
        connectedAt: Date.now(),
      };
      persistenceAttempted = true;
      await saveAccountSession(profile);
      if (lifetimeRef.current !== lifetime) return;
      const verified = await loadVerifiedAccountSession();
      if (lifetimeRef.current !== lifetime) return;
      if (!verified || JSON.stringify(verified) !== JSON.stringify(profile)) throw new Error('ORION_ACCOUNT_SESSION_UNVERIFIED');
      activatePortableProfileCloudSession(profile.accountId);
      publishVerified({ phase: 'signed-in', profile: verified, feedback: null });
    } catch (error) {
      if (lifetimeRef.current !== lifetime) return;
      const code = typeof error === 'object' && error && 'code' in error
        ? String((error as { code?: unknown }).code || '') : '';
      const next: OrionAccountState = { phase: code === 'GOOGLE_SIGN_IN_CANCELLED' ? 'cancelled' : 'error',
        profile: null, feedback: persistenceAttempted
          ? 'Orion could not verify the new Google session on this device. Restart Orion before trying again. Do not clear app data.'
          : friendlyFailure(code) };
      // Before any attempted secure write, the previously verified signed-out
      // state is still valid. A failed/uncertain write needs a fresh restore.
      if (!persistenceAttempted) publishVerified(next);
      else publishState(next);
    } finally {
      lifecycleBusyRef.current = false;
      if (lifetimeRef.current === lifetime && retiringSessionRef.current) {
        retiringSessionRef.current = null;
        publishState({ ...stateRef.current });
      }
    }
  }, [getVerifiedStartupSession, googleConfigured, nativeGoogleAvailable, publishState, publishVerified]);

  const recoverRetirementBeforeLibraryBinding = useCallback(async (session: LibraryStartupSessionV1, root: IStorageAdapter, assertClosed: () => void, acknowledgeHistoricalMarker?: true, reportProgress?: (stage: LibraryRecoveryStage) => void) => {
    const registration = retirementRootRef.current, profile = stateRef.current.profile;
    if (!registration || registration.root !== root || lifecycleBusyRef.current || ordinaryAdmissionOpen()) throw Error('ORION_RETIREMENT_STARTUP_UNVERIFIED');
    lifecycleBusyRef.current = true;
    const guard = () => {
      assertClosed(); registration.assertStorage();
      if (retirementRootRef.current !== registration || !lifecycleBusyRef.current || ordinaryAdmissionOpen() || getVerifiedStartupSession() !== session || stateRef.current.profile !== profile)
        throw Error('ORION_RETIREMENT_STARTUP_UNVERIFIED');
    };
    try { await recoverAccountRetirementBeforeBindingV1(root,session.profileId,profile?.connectedAt ?? null,guard,acknowledgeHistoricalMarker,reportProgress); guard(); }
    finally { lifecycleBusyRef.current = false; }
  }, [getVerifiedStartupSession]);

  const signOut = useCallback(async (
    expectedProfileId: string, prepare: () => LibrarySignOutPreparation, report?: ReportLibraryOperation,
  ): Promise<AccountSignOutResult> => {
    const profile = stateRef.current.profile, registration = retirementRootRef.current;
    const lifetime = lifetimeRef.current, priorBinding = startupBindingRef.current;
    const busy = {kind:'failed',reason:'busy',message:'The Google account or library is busy. Please try again.'} as const;
    if (!registration || !lifetime || !priorBinding || !profile || profile.accountId !== expectedProfileId
      || priorBinding.epoch.profileId !== expectedProfileId || priorBinding.email !== profile.email
      || !ordinaryAdmissionOpen() || lifecycleBusyRef.current || stateRef.current.phase !== 'signed-in'
      || isLibraryRuntimeTransitionActiveV1(null) || isLibraryRuntimeTransitionActiveV1(expectedProfileId)) return busy;
    // Existing explicit archival lifecycle is still required for a retained
    // reconciliation. Do not start a handoff or invalidate an otherwise ready
    // binding just to report this known review requirement.
    if (classifyStartupReconciliationV1(registration.root,expectedProfileId).state === 'completed-retained')
      return {kind:'failed',message:'Archive the completed library reconciliation before signing out.'};
    const diagnostics = createRetirementDiagnostics('sign-out');
    diagnostics.stage('started');
    publishLibraryOperationStage(report,'checking');
    let completed: Extract<LibrarySignOutPreparation,{kind:'ready'}> | undefined;
    const failure = {kind:'failed',message:'Orion could not verify secure Google disconnection. Your libraries remain on this device. Restart Orion before trying again. Do not clear app data.'} as const;
    lifecycleBusyRef.current = true;
    retiringSessionRef.current = priorBinding.epoch;
    retiringPlaybackClosedRef.current = false;
    startupBindingRef.current = null;
    publishState({...stateRef.current});
    const assertOwnedIdentity = () => {
      registration.assertStorage();
      if (lifetimeRef.current !== lifetime || retirementRootRef.current !== registration || !lifecycleBusyRef.current
        || retiringSessionRef.current !== priorBinding.epoch || startupBindingRef.current !== null || ordinaryAdmissionOpen()
        || stateRef.current.profile !== profile || !['signed-in','signing-out'].includes(stateRef.current.phase))
        throw Error('ORION_RETIREMENT_HANDOFF_UNVERIFIED');
    };
    try {
      const result = await withRetirementPlaybackHandoffV1<LibrarySignOutResult>({root:registration.root,profileId:expectedProfileId,
        connectedAt:profile.connectedAt,assertOwnedIdentity,diagnostics,onRecoveryRequired(){retiringPlaybackClosedRef.current=true;}},async handoff=>{
        diagnostics.stage('preserving');
        handoff.sealPlayback();
        assertOwnedIdentity();
        const prepared=prepare();
        assertOwnedIdentity();
        if(prepared.kind!=='ready')return prepared;
        completed=prepared;
        publishLibraryOperationStage(report,'verifying');
        await handoff.prepareCheckpoint();
        assertOwnedIdentity(); handoff.assertPrepared();
        publishState({ phase: 'signing-out', profile, feedback: null });
        await handoff.commitPrepared(async()=>{
          assertOwnedIdentity(); handoff.assertPrepared();
          diagnostics.stage('session-deletion-requested');
          publishLibraryOperationStage(report,'signing-out');
          try { await clearAccountSession(); }
          finally {
            // Even an uncertain deletion must exclude stale Cloud work once
            // the fence releases. Only a new verified startup can recover.
            publishLibraryOperationStage(report,'stopping-cloud');
            retirePortableProfileCloudSession(expectedProfileId);
          }
        });
        // No Drive revoke. Retire Cloud admission under the same reservation.
        retiringPlaybackClosedRef.current = true;
        return {kind:'signed-out'};
      });
      if(result.kind==='signed-out') {
        // The secure deletion and receipt cleanup were verified before fence release.
        // Cache/credential cleanup is best effort; never reauthenticate on failure.
        try { await clearGoogleDriveAuthorizationCache(); } catch { /* best effort */ }
        try { await clearGoogleCredentialState(); } catch { /* best effort */ }
        if(lifetimeRef.current!==lifetime)return failure;
        let late=false; try {late=completed!.hasLateChanges();} catch {late=true;}
        publishLibraryOperationStage(report,'activating-local');
        publishVerified({phase:'signed-out',profile:null,feedback:completed!.saved
          ? late?'Google disconnected. Your verified local copy was retained. Recent activity remains in the original account library.'
            :'Google disconnected. Your selected library data is saved on this device.'
          :'Google disconnected. Your local library remains on this device. Account collections were not copied.'});
        return result;
      }
      if(lifetimeRef.current===lifetime)publishVerified({...stateRef.current});
      return result;
    } catch (error) {
      diagnostics.stage('failed');
      if(lifetimeRef.current===lifetime){
        // Never publish a verified epoch after an uncertain secure operation.
        retiringPlaybackClosedRef.current=true;
        const retirementFailureReference=error instanceof Error && error.message==='ORION_ACCOUNT_RETIREMENT_CHECKPOINT_CAPACITY'
          ? 'CHECKPOINT_CAPACITY' as const : 'HANDOFF_UNVERIFIED' as const;
        publishState({phase:'error',profile:null,feedback:failure.message,retirementFailureReference});
      }
      return failure;
    } finally {
      lifecycleBusyRef.current=false;
      if(lifetimeRef.current===lifetime && retiringSessionRef.current){retiringSessionRef.current=null;publishState({...stateRef.current});}
    }
  }, [publishState,publishVerified]);

  // Cloud authorization and revocation must not race secure identity removal,
  // including when Settings is unmounted and opened again during the request.
  const runCloudAccountOperation = useCallback(async <T,>(
    expectedProfileId: string, operation: (isCurrent: () => boolean) => Promise<T>, purpose?: 'drive-status',
  ): Promise<T> => {
    let session: LibraryStartupSessionV1 | null = null;
    try { session = getVerifiedStartupSession(); } catch { /* unverified */ }
    const isCurrent = () => {
      try { return ordinaryAdmissionOpen() && !!session && session.profileId === expectedProfileId && getVerifiedStartupSession() === session; }
      catch { return false; }
    };
    if (!ordinaryAdmissionOpen() || lifecycleBusyRef.current || isLibraryRuntimeTransitionActiveV1(expectedProfileId)
        || isLibraryRuntimeTransitionActiveV1(null) || !isCurrent()) throw new Error('ORION_ACCOUNT_TRANSITION_BUSY');
    lifecycleBusyRef.current = true;
    const pending = Promise.resolve().then(() => {
      if (!isCurrent()) throw new Error('ORION_ACCOUNT_CHANGED');
      return operation(isCurrent);
    });
    cloudOperationRef.current = pending;
    if (purpose === 'drive-status') driveStatusCheckRef.current = { profileId: expectedProfileId, pending };
    try { return await pending; }
    finally {
      if (driveStatusCheckRef.current?.pending === pending) driveStatusCheckRef.current = null;
      cloudOperationRef.current = null;
      lifecycleBusyRef.current = false;
    }
  }, [getVerifiedStartupSession]);

  const getPendingDriveStatusCheck = useCallback((profileId: string) => {
    const check = driveStatusCheckRef.current;
    return check?.profileId === profileId && check.pending === cloudOperationRef.current ? check.pending : null;
  }, []);

  /** Claim account lifecycle ownership before closing ordinary admission. The
   * native store stays private to this operation, exact epoch and both fences.
   * No nested public Cloud transaction, interactive grant, or automatic retry. */
  const runConfirmedLibraryReconciliation = useCallback(async (
    session: LibraryStartupSessionV1, root: IStorageAdapter,
    comparison: LiveLibraryComparisonV1, approval: ReconciliationApprovalV1,
    admission: ReconciliationAdmissionV1, report?: ReportLibraryOperation,
  ): Promise<ConfirmedLiveReconciliationResultV1> => {
    const binding = startupBindingRef.current;
    const target = session.profileId;
    const email = binding?.email;
    const lifetime = lifetimeRef.current;
    const blocked = { state: 'blocked' } as const;
    const recovery = { state: 'recovery-required' } as const;
    const sameSession = () => {
      try { return !!lifetime && lifetimeRef.current === lifetime && startupBindingRef.current === binding
        && getVerifiedStartupSession() === session && binding?.epoch === session && session.profileId === target; }
      catch { return false; }
    };
    if (!target || !email || !sameSession() || !libraryAdmissionRef.current || !ordinaryAdmissionOpen()
        || lifecycleBusyRef.current || isLibraryRuntimeTransitionActiveV1(target) || isLibraryRuntimeTransitionActiveV1(null)
        || comparison.input.targetProfileId !== target || approval.targetProfileId !== target) return blocked;
    lifecycleBusyRef.current = true;
    let active = true;
    const isCurrent = () => active && sameSession() && lifecycleBusyRef.current && !ordinaryAdmissionOpen() && admission.isClosed();
    const assertClosed = () => { if (!isCurrent()) throw Error('ORION_RECONCILIATION_ADMISSION_UNVERIFIED'); };
    try {
      // No await between lifecycle claim and synchronous closure. If closure
      // is uncertain, retain the closed gate; never invoke a native request.
      if (admission.close() !== true) return blocked;
      assertClosed();
      const assertStore = (key: string) => {
        assertClosed();
        if (key !== PORTABLE_PROFILE_PRIMARY_KEY || !isLibraryRuntimeTransitionActiveV1(null)
            || !isLibraryRuntimeTransitionActiveV1(target)) throw Error('ORION_RECONCILIATION_STORE_UNVERIFIED');
      };
      const verifiedStore = async (key: string) => {
        assertStore(key);
        const grant = await checkGoogleDriveAppDataAuthorization(email);
        assertStore(key);
        if (grant.authorized !== true || grant.interactionRequired !== false || grant.accountEmail !== email
            || grant.scope !== GOOGLE_DRIVE_APPDATA_SCOPE || !Array.isArray(grant.grantedScopes)
            || !grant.grantedScopes.includes(GOOGLE_DRIVE_APPDATA_SCOPE)) throw Error('ORION_RECONCILIATION_CLOUD_UNAUTHORIZED');
        return new GoogleDriveCloudProfileStore(email);
      };
      const store: CloudProfileStore = {
        async read(key) {
          const native = await verifiedStore(key); assertStore(key);
          const response = await native.read(key); assertStore(key);
          if (response.state === 'found' && response.profile.profileId !== target) throw Error('ORION_RECONCILIATION_STORE_UNVERIFIED');
          return response;
        },
        async write(key, request) {
          if (request.profile.profileId !== target) throw Error('ORION_RECONCILIATION_STORE_UNVERIFIED');
          const native = await verifiedStore(key); assertStore(key);
          const response = await native.write(key, request); assertStore(key);
          return response;
        },
      };
      const now = Date.now();
      // Non-secret identifier; durable engine also rejects active/archive collisions.
      const operationId = `reconcile-${now}-${++reconciliationSequence}-${Math.random().toString(36).slice(2)}`;
      const pending = executeConfirmedLiveReconciliationV1({root,targetProfileId:target,report,
        assertAdmissionClosed:assertClosed,isSessionCurrent:isCurrent,store},comparison,approval,operationId,target,now);
      cloudOperationRef.current = pending;
      const result = await pending;
      assertClosed();
      return result;
    } catch { return recovery; }
    finally { active = false; cloudOperationRef.current = null; lifecycleBusyRef.current = false; }
  }, [getVerifiedStartupSession]);

  // Local-only retirement shares the same account lifecycle claim as execution.
  const runCompletedJournalRetirement = useCallback(async (session: LibraryStartupSessionV1,
    root: IStorageAdapter, expected: string, retirementConfirmed: true,
    admission: ReconciliationAdmissionV1): Promise<LiveJournalRetirementResultV1> => {
    const binding=startupBindingRef.current, lifetime=lifetimeRef.current, target=session.profileId;
    const sameSession=()=>{try{return !!lifetime && lifetimeRef.current===lifetime && startupBindingRef.current===binding
      && binding?.epoch===session && getVerifiedStartupSession()===session && session.profileId===target;}catch{return false;}};
    if(!target || !sameSession() || !libraryAdmissionRef.current || !ordinaryAdmissionOpen() || lifecycleBusyRef.current
      || isLibraryRuntimeTransitionActiveV1(null) || isLibraryRuntimeTransitionActiveV1(target) || retirementConfirmed!==true)return {state:'blocked'};
    lifecycleBusyRef.current=true;
    let active=true;
    const isCurrent=()=>active && sameSession() && lifecycleBusyRef.current && !ordinaryAdmissionOpen() && admission.isClosed();
    const assertClosed=()=>{if(!isCurrent())throw Error('ORION_RETIREMENT_ADMISSION_UNVERIFIED');};
    try {
      if(admission.close()!==true)return {state:'blocked'};
      assertClosed();
      const pending=retireLiveCompletedReconciliationV1({root,targetProfileId:target,assertAdmissionClosed:assertClosed,isSessionCurrent:isCurrent},expected,retirementConfirmed);
      cloudOperationRef.current=pending;
      const result=await pending;assertClosed();return result;
    }catch{return {state:'recovery-required'};}
    finally{active=false;cloudOperationRef.current=null;lifecycleBusyRef.current=false;}
  },[getVerifiedStartupSession]);

  /** Startup recovery already owns the Cloud reservation and both local writer
   * scopes. Do not enter the ordinary transaction queue again (deadlock).
   * Native Drive checks request only the existing app-data grant, without UI. */
  const readStartupCloudForSession = useCallback(async (
    session: LibraryStartupSessionV1, profileId: string, key: string,
  ): Promise<CloudProfileReadResult> => {
    const binding = startupBindingRef.current;
    const assertCurrent = () => {
      if (!binding || !binding.email || session !== binding.epoch
          || getVerifiedStartupSession() !== session || session.profileId !== profileId
          || key !== PORTABLE_PROFILE_PRIMARY_KEY
          || !isLibraryRuntimeTransitionActiveV1(null) || !isLibraryRuntimeTransitionActiveV1(profileId)) {
        throw new Error('ORION_STARTUP_SESSION_UNVERIFIED');
      }
    };
    assertCurrent();
    if (lifecycleBusyRef.current) throw new Error('ORION_ACCOUNT_TRANSITION_BUSY');
    lifecycleBusyRef.current = true;
    const email = binding!.email!;
    const pending = (async () => {
      try {
        const authorization = await checkGoogleDriveAppDataAuthorization(email);
        assertCurrent();
        if (authorization.authorized !== true || authorization.interactionRequired !== false
            || authorization.accountEmail !== email || authorization.scope !== GOOGLE_DRIVE_APPDATA_SCOPE
            || !Array.isArray(authorization.grantedScopes) || !authorization.grantedScopes.includes(GOOGLE_DRIVE_APPDATA_SCOPE)) {
          throw new Error('ORION_STARTUP_CLOUD_NOT_AUTHORIZED');
        }
        const result = await new GoogleDriveCloudProfileStore(email).read(key);
        assertCurrent();
        if (result.state === 'found' && result.profile.profileId !== profileId) throw new Error('ORION_STARTUP_SESSION_UNVERIFIED');
        return result;
      } catch {
        // Never expose native exception text, credentials or profile contents.
        assertCurrent();
        throw new Error('ORION_STARTUP_CLOUD_READ_UNCONFIRMED');
      }
    })();
    cloudOperationRef.current = pending;
    try { return await pending; }
    finally { cloudOperationRef.current = null; lifecycleBusyRef.current = false; }
  }, [getVerifiedStartupSession]);

  const waitForCloudAccountOperation = useCallback(async () => {
    const pending = cloudOperationRef.current;
    if (pending) await pending.catch(() => {});
  }, []);

  const clearFeedback = useCallback(() => {
    if (lifecycleBusyRef.current || !startupBindingRef.current) return;
    publishState({ ...stateRef.current,
      phase: stateRef.current.profile ? 'signed-in' : 'signed-out', feedback: null });
  }, [publishState]);

  const value = useMemo<AccountContextValue>(() => ({
    state,
    googleConfigured,
    nativeGoogleAvailable,
    signIn,
    signOut,
    recoverRetirementBeforeLibraryBinding,
    runCloudAccountOperation,
    getPendingDriveStatusCheck,
    runConfirmedLibraryReconciliation,
    runCompletedJournalRetirement,
    waitForCloudAccountOperation,
    clearFeedback,
    startupSession: startupBindingRef.current?.epoch ?? null,
    retiringStartupSession: retiringSessionRef.current,
    isRetiringStartupSession,
    registerLibraryStartupAdmission,
    getVerifiedStartupSession,
    readStartupCloudForSession,
  }), [getVerifiedStartupSession, readStartupCloudForSession, isRetiringStartupSession, registerLibraryStartupAdmission, recoverRetirementBeforeLibraryBinding, clearFeedback, googleConfigured, nativeGoogleAvailable, signIn, signOut, runCloudAccountOperation, getPendingDriveStatusCheck, runConfirmedLibraryReconciliation, runCompletedJournalRetirement, waitForCloudAccountOperation, state]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useOrionAccount() {
  const value = useContext(AccountContext);
  if (!value) throw new Error('useOrionAccount must be used within AccountProvider');
  return value;
}

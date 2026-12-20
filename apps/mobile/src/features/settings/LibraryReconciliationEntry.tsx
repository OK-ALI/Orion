import type { LibraryOperationStage } from '../account/accountRetirementDiagnostics';
import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { useOrionTheme } from '../../context/ThemeContext';
import { useOrionAccount } from '../../context/AccountContext';
import { useLibrary } from '../../context/LibraryContext';
import { useOrionLibraryProfile } from '../account/LibraryProfileContext';
import { mmkvStorageAdapter, getMobileStorageHealth } from '../../services/storageAdapter';
import { checkGoogleDriveAppDataAuthorization, GOOGLE_DRIVE_APPDATA_SCOPE } from '../account/nativeGoogleDriveAuthorization';
import { GoogleDriveCloudProfileStore } from '../account/googleDriveCloudProfileStore';
import { observeCompletedReconciliationJournalV1, acquireLiveLibraryComparisonV1, isLiveLibraryComparisonCurrentV1, type LiveLibraryComparisonV1, type LiveLibraryComparisonPortV1 } from '../library/libraryReconciliationLocal';
import { LibraryReconciliationDialog, LibraryReconciliationConfirmationDialog, type LibraryReconciliationReviewV1, type LibraryReconciliationPresentationV1 } from './LibraryReconciliationDialog';
import { decorativePresentationBorder, studioReadableForeground } from '../appearance/appearanceStudioContrast';

const FAILURE_MESSAGES: Record<string, string> = {
  'LC-AUTH': 'Cloud access could not be verified. Check the Orion Cloud connection and compare again.',
  'LC-READ': 'Orion Cloud could not be read. Check your connection and compare again.',
  'LC-STALE': 'Your libraries changed while Orion was comparing them. Compare again.',
  'LC-RECOVERY': 'A previous Library update needs attention before comparing again.',
  'LC-LINEAGE': 'Orion could not verify the last synced Library state. Let sync finish, then compare again.',
  'LC-INDEPENDENT': 'Some Device Library records could not be verified for this comparison.',
  'LC-ACCOUNT': 'Some Account Library records could not be verified for this comparison.',
  'LC-CLOUD': 'The Cloud Library response could not be verified.',
  'LC-RAW': 'Some on-device Library records could not be verified.',
  'LC-PROJECTION': 'Orion could not match the comparison snapshot to the on-device Library.',
  'LC-PLAN': 'Orion could not prepare a verified comparison from the current records.',
};
const comparisonFailure = (reference: string) => FAILURE_MESSAGES[reference] ?? 'Orion could not verify this comparison. Compare again.';

/** The root library provider owns execution and admission, not this view. */
export function LibraryReconciliationEntry({profileId,accountEmail}: {profileId:string;accountEmail:string}) {
  const account = useOrionAccount();
  const binding = useOrionLibraryProfile();
  // Keep an open comparison responsive to actual mounted Library changes.
  useLibrary();
  const {theme} = useOrionTheme();
  const nextComparisonId = useRef(0);
  const [stage, setStage] = useState<LibraryOperationStage>('checking');
  type Attempt = { id: number; port: LiveLibraryComparisonPortV1; snapshot?: LiveLibraryComparisonV1; review?: LibraryReconciliationReviewV1; submitted?: boolean; terminal?: boolean; previous?: Attempt; epoch: typeof binding.session };
  const active = useRef<Attempt | null>(null);
  const mounted = useRef(false);
  const [display,setDisplay] = useState<Attempt | null>(null);
  const archiving=useRef(false);
  const [archiveBusy,setArchiveBusy]=useState(false);
  const [archiveMessage,setArchiveMessage]=useState<{epoch:typeof binding.session;state:'retired'|'blocked'}|null>(null);
  const [archiveFocused,setArchiveFocused]=useState(false);
  const [loading,setLoading] = useState(false);
  const [failed,setFailed] = useState<string|null>(null);
  const [focused,setFocused] = useState(false);
  useLayoutEffect(() => { mounted.current=true; return () => { mounted.current=false; active.current=null; }; },[]);
  const eligible = () => {
    try { return mounted.current && binding.profileId===profileId && binding.isAdmissionOpen() && account.getVerifiedStartupSession()===binding.session && binding.session?.profileId===profileId && getMobileStorageHealth().state!=='unavailable'; }
    catch { return false; }
  };
  const dismiss = (attempt: Attempt) => { if (active.current===attempt) { active.current=null; setDisplay(null); setLoading(false); } };
  const open = async (previous?: Attempt) => {
    if (active.current !== (previous ?? null) || archiving.current || !eligible()) return;
    const epoch = binding.session;
    const current = () => { try { return mounted.current && active.current===attempt && eligible() && account.getVerifiedStartupSession()===epoch; } catch { return false; } };
    let cloudStage: string | null = null;
    const port: LiveLibraryComparisonPortV1 = {root:mmkvStorageAdapter,targetProfileId:profileId,isCurrent:current,async readCloud(key) {
      cloudStage='LC-AUTH';
      const grant=await checkGoogleDriveAppDataAuthorization(accountEmail);
      if (!current() || grant.authorized!==true || grant.interactionRequired!==false || grant.accountEmail!==accountEmail || grant.scope!==GOOGLE_DRIVE_APPDATA_SCOPE || !Array.isArray(grant.grantedScopes) || !grant.grantedScopes.includes(GOOGLE_DRIVE_APPDATA_SCOPE)) throw Error('COMPARISON_UNAUTHORIZED');
      cloudStage='LC-READ';
      const result=await new GoogleDriveCloudProfileStore(accountEmail).read(key);
      cloudStage=null;
      if (!current()) throw Error('COMPARISON_STALE');
      return result;
    }};
    const attempt: Attempt = {id:++nextComparisonId.current,port,epoch,previous};
    active.current=attempt;setLoading(true);setFailed(null);
    try {
      const result=await account.runCloudAccountOperation(profileId,async isCurrent => {
        if (!current() || !isCurrent()) throw Error('COMPARISON_STALE');
        const snapshot=await acquireLiveLibraryComparisonV1({...port,isCurrent:()=>current()&&isCurrent()},true);
        if (!current() || !isCurrent()) throw Error('COMPARISON_STALE');
        return snapshot;
      });
      if (!current() || !isLiveLibraryComparisonCurrentV1(port,result)) throw Error('COMPARISON_STALE');
      attempt.snapshot=result;attempt.previous=undefined;setDisplay(attempt);
    } catch (error) { if (active.current===attempt && mounted.current) {
      const reference=error instanceof Error?(error as Error & {comparisonReference?:string}).comparisonReference:undefined;
      const allowed=['LC-STALE','LC-RECOVERY','LC-INDEPENDENT','LC-ACCOUNT','LC-LINEAGE','LC-CLOUD','LC-PLAN','LC-RAW','LC-PROJECTION','LC-UNCONFIRMED'];
      active.current = previous && previous.epoch === epoch && eligible() ? previous : null;
      setFailed(cloudStage ?? (reference && allowed.includes(reference) ? reference
        : error instanceof Error && error.message === 'COMPARISON_STALE' ? 'LC-STALE' : 'LC-UNCONFIRMED'));
    } }
    finally { if (mounted.current && (active.current===attempt || active.current===previous || active.current===null)) setLoading(false); }
  };
  const attempt=display;
  const snapshot=attempt?.snapshot;
  const check=(input: LiveLibraryComparisonV1['input']) => !!attempt && !!snapshot && input===snapshot.input && isLiveLibraryComparisonCurrentV1(attempt.port,snapshot);
  // Limited previews are immutable observations, never admission for a write. Keep the
  // captured diagnostics visible during ordinary sync changes, but not across sessions.
  // Keep the review associated with the same attempt; stale dismiss/choice
  // handlers cannot close or publish a subsequent attempt.
  const [review,setReview]=useState<LibraryReconciliationReviewV1 | null>(null);
  const [presentation,setPresentation]=useState<LibraryReconciliationPresentationV1 | null>(null);
  const close = (a: Attempt) => {
    const owner = active.current;
    if (owner && (owner === a || owner.previous === a) && (!a.submitted || a.terminal)) {
      setReview(null); setPresentation(null); dismiss(owner);
    }
  };
  const sessionStillCurrent = (a:Attempt) => { try { return mounted.current && (active.current===a || active.current?.previous===a) && binding.session===a.epoch && account.getVerifiedStartupSession()===a.epoch; } catch { return false; } };
  const confirm = async (a:Attempt,approved:LibraryReconciliationReviewV1) => {
    if (active.current!==a || a.submitted || a.review!==approved || !a.snapshot || (a.snapshot.journal!==null || a.snapshot.limitedPreview)) return;
    a.submitted=true;
    if (!check(approved.snapshot)) { a.terminal=true; setPresentation({review:approved,phase:'blocked',reason:'stale-comparison'}); return; }
    setStage('checking');
    setPresentation({review:approved,phase:'processing'});
    try {
      const result=await binding.executeReconciliation(a.snapshot,{targetProfileId:profileId,choice:approved.choice,
        inputEvidence:approved.inputEvidence,replacementConfirmed:approved.choice!=='merge'}, next => { if (sessionStillCurrent(a)) setStage(next); });
      if (!sessionStillCurrent(a)) return;
      a.terminal=true;
      setPresentation(result.state==='completed' ? {review:approved,phase:'completed',preservationVerified:result.preservationVerified,
        completionVerified:result.completionVerified,deferredWritesSucceeded:result.deferredWritesSucceeded}
        : result.state==='blocked' ? {review:approved,phase:'blocked',reason:'admission-closed'} : {review:approved,phase:'recovery-required'});
    } catch { if(sessionStillCurrent(a)){a.terminal=true;setPresentation({review:approved,phase:'recovery-required'});} }
  };
  const previewCheck=(input:LiveLibraryComparisonV1['input'])=>!!attempt&&!!snapshot&&input===snapshot.input&&(snapshot.limitedPreview?sessionStillCurrent(attempt):check(input));
  const visible=!!attempt && !!snapshot && sessionStillCurrent(attempt) && (attempt.submitted || !!snapshot.limitedPreview || eligible());
  useLayoutEffect(()=>{if(attempt && !visible){setReview(null);setPresentation(null);dismiss(attempt);}},[attempt,visible]);
  // An archive action in the mounted account entry does not require a Cloud
  // comparison or a new native authorization request. Raw evidence
  // is held only in this callback; a changed record requires a fresh action.
  let completedRecord:string|null=null;
  try{if(binding.profileId===profileId && binding.isAdmissionOpen() && account.getVerifiedStartupSession()===binding.session
      && getMobileStorageHealth().state!=='unavailable')completedRecord=observeCompletedReconciliationJournalV1(mmkvStorageAdapter,profileId);}catch{/* unavailable */}
  const archive=async(expected:string)=>{
    if(archiving.current||active.current||!eligible()||observeCompletedReconciliationJournalV1(mmkvStorageAdapter,profileId)!==expected)return;
    const epoch=binding.session;archiving.current=true;setArchiveBusy(true);setArchiveMessage(null);
    try{const result=await binding.retireCompletedJournal(expected,true);
      if(mounted.current && account.getVerifiedStartupSession()===epoch)setArchiveMessage({epoch,state:result.state==='retired'?'retired':'blocked'});}
    catch{/* root owns uncertain outcome */}
    finally{archiving.current=false;if(mounted.current)setArchiveBusy(false);}
  };
  const disabled=archiveBusy || loading || !!display || !binding.isAdmissionOpen();
  return <View style={styles.group}>
    <Pressable accessibilityRole="button" accessibilityLabel="Compare libraries"
      accessibilityHint="Review your independent device library, the account library on this device and the Orion Cloud copy."
      accessibilityState={{disabled,busy:loading}} disabled={disabled} onPress={()=>{void open();}} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
      style={({pressed})=>[styles.compare, {borderColor:focused?studioReadableForeground(theme.background,theme.text,3):theme.border,
        backgroundColor:pressed?theme.surfaceHover:theme.background}]}>
      <Ionicons name="git-compare-outline" size={20} color={theme.accent} />
      <View style={styles.compareCopy}>
        <Text style={[styles.label,{color:studioReadableForeground(theme.background,theme.text)}]}>{loading?'Checking libraries…':'Compare Libraries'}</Text>
        <Text style={[styles.detail,{color:studioReadableForeground(theme.background,theme.textSecondary)}]}>Review your Device, Account and Cloud copies.</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
    </Pressable>
    {(completedRecord!==null||archiveBusy) && <>
      <Text style={[styles.detail,{color:studioReadableForeground(theme.background,theme.textSecondary)}]}>Finish your previous library update before making another change. Your saved titles and Cloud library stay as they are.</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Finish previous library update" accessibilityState={{disabled:disabled||completedRecord===null,busy:archiveBusy}}
        disabled={disabled||completedRecord===null} onPress={()=>{if(completedRecord!==null)void archive(completedRecord);}} onFocus={()=>setArchiveFocused(true)} onBlur={()=>setArchiveFocused(false)}
        style={({pressed})=>[styles.button,{backgroundColor:theme.surface,borderColor:archiveFocused||pressed?studioReadableForeground(theme.surface,theme.text,3):decorativePresentationBorder(theme)}]}>
        <Text style={[styles.label,{color:studioReadableForeground(theme.surface,theme.text)}]}>{archiveBusy?'Finishing update…':'Finish previous library update'}</Text>
      </Pressable>
    </>}
    {archiveMessage!==null && archiveMessage.epoch===binding.session && <Text accessibilityLiveRegion="polite" style={[styles.detail,{color:studioReadableForeground(theme.background,theme.text)}]}>{archiveMessage.state==='retired'?'Previous library update finished. You can compare your libraries again.':'We couldn’t finish the previous update. Please reopen Orion before trying again.'}</Text>}
    {failed && !visible && <View style={{gap:4}}><Text accessibilityLiveRegion="polite" style={[styles.detail,{color:studioReadableForeground(theme.background,theme.text)}]}>{comparisonFailure(failed)}</Text><Text style={{fontSize:12,color:studioReadableForeground(theme.background,theme.textSecondary)}}>Reference: {failed}</Text></View>}
    {visible && attempt && snapshot && (review && attempt.review===review ?
      <LibraryReconciliationConfirmationDialog operationStage={stage} previewOnly={snapshot.journal!==null} retainedJournal={snapshot.journal!==null} review={review} presentation={presentation ?? {review,phase:'review'}} isComparisonCurrent={check} onConfirm={approved=>{void confirm(attempt,approved);}} onDismiss={()=>close(attempt)} /> :
      <LibraryReconciliationDialog key={attempt.id} refreshBusy={loading} refreshFailure={failed ? `${comparisonFailure(failed)} Reference ${failed}` : null}
        onRefresh={() => void open(attempt)} localOnlyActivityCounts={snapshot.localOnlyActivityCounts} limitedPreview={snapshot.limitedPreview} input={snapshot.input} isComparisonCurrent={previewCheck} onReviewChoice={(choice,input,inputEvidence)=>{if(!check(input)||attempt.review||snapshot.limitedPreview)return;const next=Object.freeze({choice,snapshot:input,inputEvidence});attempt.review=next;setReview(next);}} onDismiss={()=>close(attempt)} />)}
  </View>;
}
const styles=StyleSheet.create({group:{gap:8},compare:{minHeight:56,borderTopWidth:StyleSheet.hairlineWidth,flexDirection:'row',alignItems:'center',gap:12,paddingVertical:10},compareCopy:{flex:1,minWidth:0,gap:3},button:{minHeight:48,borderRadius:12,borderWidth:2,padding:12,justifyContent:'center'},label:{fontSize:15,fontWeight:'700'},detail:{fontSize:13,lineHeight:19}});

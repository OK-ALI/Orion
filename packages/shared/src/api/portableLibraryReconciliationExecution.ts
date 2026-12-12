/** Phase 5D.2A: backend-neutral conditional Cloud execution and evidence.
 * Not wired into Orion. A future caller MUST hold the exclusive account
 * transition, fence local writers, bind the store to the verified identity,
 * and persist raw local recovery data before calling. This module never
 * mutates local library records, authentication or sync checkpoints. */
import { createPortableProfileV3, normalizePortableProfileV3, PORTABLE_PROFILE_PRIMARY_KEY, type PortableProfileV3, type PortableProfileRecordV3, type PortableRecordNamespaceV3 } from '../types/portableProfile';
import { planPortableLibraryReconciliationV1, RECONCILIATION_NAMESPACES, type ReconciliationInputV1, type ReconciliationChoice } from '../types/portableLibraryReconciliation';
import type { CloudProfileStore, CloudProfileReadResult } from './cloudProfileStore';

export interface ReconciliationApprovalV1 {
  targetProfileId: string;
  choice: Exclude<ReconciliationChoice, 'cancel'>;
  inputEvidence: string;
  replacementConfirmed: boolean;
}
export interface ReconciliationCloudCandidateV1 {
  before: ReconciliationInputV1['cloud'];
  desired: PortableProfileV3;
  writeRequired: boolean;
}
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
function canonical(v:unknown):string {
  if(Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if(v && typeof v==='object') return `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x)) as T;
const equal=(a:unknown,b:unknown)=>canonical(a)===canonical(b);
function nextRevision(n:number):number { if(!Number.isSafeInteger(n)||n<0||n>=Number.MAX_SAFE_INTEGER) throw new Error('RECONCILIATION_REVISION_LIMIT');return n+1; }
function nextTime(n:number):number {const x=n+1;if(!Number.isFinite(x)||x<=n||x>Number.MAX_SAFE_INTEGER) throw new Error('RECONCILIATION_TIMESTAMP_LIMIT');return x;}
function truth(r:PortableProfileRecordV3):unknown {return r.deletedAt===null?{active:true,value:r.value}:{active:false};}
/** Recompute rather than trusting a caller's mutable candidate records. Keep
 * unrelated namespaces from the target Cloud only, never from another profile.
 * Excluded target records become tombstones rather than disappearing. */
export function prepareReconciliationCloudCandidateV1(input:ReconciliationInputV1,approval:ReconciliationApprovalV1,updatedBy:string,now:number):ReconciliationCloudCandidateV1 {
  const plan=planPortableLibraryReconciliationV1(input,approval.choice);
  if(plan.state!=='planned') throw new Error('RECONCILIATION_NOT_PLANNED');
  if(approval.targetProfileId!==input.targetProfileId||approval.inputEvidence!==plan.comparison.inputEvidence) throw new Error('RECONCILIATION_STALE_APPROVAL');
  if(plan.destructiveConfirmationRequired&&approval.replacementConfirmed!==true) throw new Error('RECONCILIATION_REPLACEMENT_NOT_CONFIRMED');
  if(!updatedBy||updatedBy.trim()!==updatedBy||!Number.isSafeInteger(now)||now<0) throw new Error('RECONCILIATION_INVALID_METADATA');
  const cloud=input.cloud.state==='found'?normalizePortableProfileV3(input.cloud.profile):null;
  const cached=input.cached.state==='found'?normalizePortableProfileV3(input.cached.profile):null;
  if((input.cloud.state==='found'&&(!cloud||!equal(cloud,input.cloud.profile)))||(input.cached.state==='found'&&!cached)) throw new Error('RECONCILIATION_INVALID_PROFILE');
  if(approval.choice==='replace-local-with-cloud') {
    if(!cloud) throw new Error('RECONCILIATION_CLOUD_MISSING');
    // A pull must not revise, rewrite or delete any Cloud records.
    return {before:clone(input.cloud),desired:clone(cloud),writeRequired:false};
  }
  const base=cloud??createPortableProfileV3(input.targetProfileId,now);
  const result=clone(base);
  let timestamp=Math.max(now,base.updatedAt,cached?.updatedAt??0);
  for(const n of RECONCILIATION_NAMESPACES) {
    const remote=base.namespaces[n] as PortableRecordNamespaceV3;
    const local=cached?.namespaces[n] as PortableRecordNamespaceV3|undefined;
    timestamp=Math.max(timestamp,remote.updatedAt,local?.updatedAt??0);
    for(const r of [...Object.values(remote.records),...Object.values(local?.records??{}),...Object.values(plan.records[n])]) timestamp=Math.max(timestamp,r.updatedAt,r.deletedAt??0);
  }
  timestamp=nextTime(timestamp);
  let changed=!cloud;
  for(const n of RECONCILIATION_NAMESPACES) {
    const remote=base.namespaces[n] as PortableRecordNamespaceV3;
    const local=cached?.namespaces[n] as PortableRecordNamespaceV3|undefined;
    const records:Record<string,PortableProfileRecordV3>={};
    const keys=[...new Set([...Object.keys(remote.records),...Object.keys(local?.records??{}),...Object.keys(plan.records[n])])].sort();
    for(const key of keys) {
      const old=own(remote.records,key)?remote.records[key]:undefined;
      const cache=local&&own(local.records,key)?local.records[key]:undefined;
      const desired=own(plan.records[n],key)?plan.records[n][key]:undefined;
      const active=desired?.deletedAt===null;
      const wanted=active?{active:true,value:desired!.value}:{active:false};
      // Reuse exact Cloud metadata only when it also dominates known target
      // cache state; conflicting/equal or higher cached revisions are advanced.
      if(old&&equal(truth(old),wanted)&&(!cache||(old.revision>=cache.revision&&equal(truth(cache),wanted)))) {records[key]=clone(old);continue;}
      records[key]={revision:nextRevision(Math.max(old?.revision??0,cache?.revision??0,desired?.revision??0)),updatedAt:timestamp,updatedBy,deletedAt:active?null:timestamp,value:active?clone(desired!.value):null};
    }
    if(!equal(records,remote.records)) {
      changed=true;
      result.namespaces[n]={schemaVersion:1,revision:nextRevision(Math.max(remote.revision,local?.revision??0)),updatedAt:timestamp,records};
    }
  }
  if(changed){result.revision=nextRevision(Math.max(base.revision,cached?.revision??0));result.updatedAt=timestamp;}
  // Validate all four domains through the same planner, using the candidate as
  // a read-only restore source. Do not silently normalize away unknown data.
  const check=planPortableLibraryReconciliationV1({...input,cloud:{state:'found',profile:result,revisionTag:'candidate-only'}},'replace-local-with-cloud');
  if(check.state!=='planned'||!equal(normalizePortableProfileV3(result),result)) throw new Error('RECONCILIATION_INVALID_CANDIDATE');
  return {before:clone(input.cloud),desired:result,writeRequired:changed};
}

/** Injected storage boundary: one exclusive durable journal slot, no automatic
 * deletion or replay. Implementations must provide synchronous exact read-back.
 * Contains private portable snapshots; never log, export or send as diagnostics. */
export interface ReconciliationJournalPortV1 { read():string|null; write(raw:string):void; }
export interface ReconciliationCloudExecutionPortV1 {
  targetProfileId:string;
  store:CloudProfileStore;
  journal:ReconciliationJournalPortV1;
  readLocalSources():Pick<ReconciliationInputV1,'local'|'cached'|'deviceRemovals'>;
}
interface JournalV1 {
  schemaVersion:1; operationId:string; targetProfileId:string;
  input:ReconciliationInputV1; approval:ReconciliationApprovalV1;
  updatedBy:string; now:number; candidate:ReconciliationCloudCandidateV1;
}
export type ReconciliationCloudOutcomeV1 = 'cloud-verified'|'cloud-unchanged-verified'|'cloud-conflict'|'recovery-required';
function validateId(id:string):void {if(typeof id!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(id)) throw new Error('RECONCILIATION_INVALID_OPERATION_ID');}
function readEvidence(r:CloudProfileReadResult):ReconciliationInputV1['cloud'] {
  if(r.state==='missing'&&r.revisionTag===null)return {state:'missing',revisionTag:null};
  if(r.state==='found'&&typeof r.revisionTag==='string'&&r.revisionTag.trim())return {state:'found',profile:r.profile,revisionTag:r.revisionTag};
  throw new Error('RECONCILIATION_INVALID_CLOUD_READ');
}
function verifies(r:CloudProfileReadResult,p:PortableProfileV3):boolean {
  return r.state==='found'&&typeof r.revisionTag==='string'&&!!r.revisionTag.trim()&&equal(r.profile,p);
}
/** Journal must exist and read back exactly BEFORE submitting a conditional
 * write. One write at most. Even a thrown write may have committed remotely.
 * Never retry it or restore a remote snapshot automatically. */
export async function executeReconciliationCloudStepV1(port:ReconciliationCloudExecutionPortV1,approval:ReconciliationApprovalV1,operationId:string,updatedBy:string,now:number):Promise<ReconciliationCloudOutcomeV1> {
  validateId(operationId);
  // Freeze the decision across the asynchronous read; callers cannot change it
  // after confirmation by mutating the original object.
  approval=clone(approval);
  if(port.targetProfileId!==approval.targetProfileId) throw new Error('RECONCILIATION_TARGET_MISMATCH');
  if(port.journal.read()!==null) throw new Error('RECONCILIATION_RECOVERY_PENDING');
  const cloud=readEvidence(await port.store.read(PORTABLE_PROFILE_PRIMARY_KEY));
  const input:ReconciliationInputV1={targetProfileId:port.targetProfileId,...port.readLocalSources(),cloud};
  const candidate=prepareReconciliationCloudCandidateV1(input,approval,updatedBy,now);
  const journal:JournalV1={schemaVersion:1,operationId,targetProfileId:port.targetProfileId,input,approval,updatedBy,now,candidate};
  const raw=JSON.stringify(journal);
  if(port.journal.read()!==null) throw new Error('RECONCILIATION_RECOVERY_PENDING');
  port.journal.write(raw);
  if(port.journal.read()!==raw) throw new Error('RECONCILIATION_JOURNAL_VERIFY_FAILED');
  // Verify local portable evidence again immediately before submission. Caller
  // must hold the real raw-library write fence across the asynchronous step.
  const fresh=planPortableLibraryReconciliationV1({targetProfileId:port.targetProfileId,...port.readLocalSources(),cloud},approval.choice);
  if(fresh.state!=='planned'||fresh.comparison.inputEvidence!==approval.inputEvidence) throw new Error('RECONCILIATION_STALE_AFTER_JOURNAL');
  if(!candidate.writeRequired) {
    try {return verifies(await port.store.read(PORTABLE_PROFILE_PRIMARY_KEY),candidate.desired)?'cloud-unchanged-verified':'recovery-required';}catch{return 'recovery-required';}
  }
  try {
    const result=await port.store.write(PORTABLE_PROFILE_PRIMARY_KEY,{profile:clone(candidate.desired),expectedRevisionTag:cloud.state==='found'?cloud.revisionTag:null});
    if(result.state==='conflict') return 'cloud-conflict';
  } catch { /* uncertain outcome: only inspect, never replay */ }
  try {return verifies(await port.store.read(PORTABLE_PROFILE_PRIMARY_KEY),candidate.desired)?'cloud-verified':'recovery-required';}catch{return 'recovery-required';}
}
/** Read-only recovery classification; not an authorization to resume, clear the
 * journal, enable sync or undo a write. Even observing the old revision is not
 * proof that an in-flight request cannot later commit. */
export async function inspectReconciliationCloudRecoveryV1(port:Pick<ReconciliationCloudExecutionPortV1,'targetProfileId'|'store'|'journal'>):Promise<'none'|'desired-observed'|'original-observed'|'diverged'|'unavailable'> {
  const raw=port.journal.read();if(raw===null)return 'none';
  let j:JournalV1;
  try {
    j=JSON.parse(raw) as JournalV1;
    validateId(j.operationId);
    if(j.schemaVersion!==1||j.targetProfileId!==port.targetProfileId||j.input.targetProfileId!==port.targetProfileId||!equal(j.candidate,prepareReconciliationCloudCandidateV1(j.input,j.approval,j.updatedBy,j.now))) throw new Error('bad journal');
  }catch{throw new Error('RECONCILIATION_INVALID_JOURNAL');}
  try {
    const observed=await port.store.read(PORTABLE_PROFILE_PRIMARY_KEY);
    if(verifies(observed,j.candidate.desired))return 'desired-observed';
    return equal(readEvidence(observed),j.candidate.before)?'original-observed':'diverged';
  }catch{return 'unavailable';}
}

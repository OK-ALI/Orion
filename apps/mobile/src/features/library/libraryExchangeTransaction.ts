import type { IStorageAdapter } from '@orion/shared/api';
import { openReadyLibraryProfileV1 } from './libraryProfileStorage';
import { EXCHANGE_KEYS, MAX_EXCHANGE_JOURNAL_LENGTH, captureExchangeRaw, validateExchangeRaw, planLibraryExchangeImportV1, type ExchangeImportPlan, type ExchangeRaw } from './libraryExchangeFormat';
import type { LibraryRuntimeTransitionLeaseV1 } from './libraryRuntimeTransitionCoordinator';

export const LIBRARY_IMPORT_JOURNAL_V1='phase5.libraryImport.v1:journal';
const fail=():never=>{throw Error('LIBRARY_IMPORT_RECOVERY_REQUIRED');};
const exact=(a:ExchangeRaw,b:ExchangeRaw)=>EXCHANGE_KEYS.every(k=>a[k]===b[k]);
interface Journal {schemaVersion:1;profileId:string|null;operationId:string;state:'pending'|'committed';before:ExchangeRaw;after:ExchangeRaw}
const parse=(raw:string):Journal=>{
  if(raw.length>MAX_EXCHANGE_JOURNAL_LENGTH)return fail();
  const j=JSON.parse(raw) as Journal;
  if(!j||j.schemaVersion!==1||!(j.profileId===null||typeof j.profileId==='string'&&j.profileId.length>0&&j.profileId.length<=256&&j.profileId.trim()===j.profileId)
    ||typeof j.operationId!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(j.operationId)||!['pending','committed'].includes(j.state))return fail();
  validateExchangeRaw(j.before);validateExchangeRaw(j.after);
  if(JSON.stringify({schemaVersion:1,profileId:j.profileId,operationId:j.operationId,state:j.state,before:j.before,after:j.after})!==raw)return fail();
  return j;
};
function scope(root:IStorageAdapter,profileId:string|null,lease:LibraryRuntimeTransitionLeaseV1,assertIdentity:()=>void){
  const guard=()=>{assertIdentity();lease.assertHeld();if(!lease.scopes.includes('local')||lease.scopes.length!==(profileId===null?1:2)||profileId!==null&&!lease.scopes.includes('profile:'+profileId))return fail();};
  guard();const storage=openReadyLibraryProfileV1(root,profileId).storage;guard();return {storage,guard};
}
function writeExact(root:IStorageAdapter,key:string,raw:string,guard:()=>void){guard();root.set(key,raw);guard();if(root.get(key)!==raw)return fail();guard();}
function assertJournal(root:IStorageAdapter,raw:string|null,guard:()=>void){guard();if(root.get(LIBRARY_IMPORT_JOURNAL_V1)!==raw)return fail();guard();}
function restore(storage:IStorageAdapter,before:ExchangeRaw,after:ExchangeRaw,desired:ExchangeRaw,guard:()=>void){
  const compatible=()=>{guard();const actual=captureExchangeRaw(storage);if(EXCHANGE_KEYS.some(k=>actual[k]!==before[k]&&actual[k]!==after[k]))return fail();guard();return actual;};
  for(const k of EXCHANGE_KEYS){const actual=compatible();if(actual[k]===desired[k])continue;if(desired[k]===null)storage.remove(k);else storage.set(k,desired[k]!);guard();if(storage.get(k)!==desired[k])return fail();}
  if(!exact(compatible(),desired))return fail();
}
function clear(root:IStorageAdapter,raw:string,guard:()=>void){assertJournal(root,raw,guard);root.remove(LIBRARY_IMPORT_JOURNAL_V1);assertJournal(root,null,guard);}
/** No automatic retry or rollback after uncertain live writes. A pending
 * journal blocks normal admission until startup verifies/rolls back its exact
 * before/after bytes. A committed journal requires exact readback, then cleanup. */
export function commitLibraryExchangeV1(root:IStorageAdapter,profileId:string|null,lease:LibraryRuntimeTransitionLeaseV1,plan:ExchangeImportPlan,assertIdentity:()=>void):'committed'|'unchanged'|'stale'{
  const {storage,guard}=scope(root,profileId,lease,assertIdentity);
  assertJournal(root,null,guard);
  const current=captureExchangeRaw(storage);guard();
  if(!exact(current,plan.before))return 'stale';
  const fresh=planLibraryExchangeImportV1(current,plan.text,plan.selected,plan.mode);
  if(!exact(fresh.after,plan.after))return 'stale';
  if(exact(current,fresh.after))return 'unchanged';
  const j:Journal={schemaVersion:1,profileId,operationId:lease.operationId,state:'pending',before:current,after:fresh.after};
  const raw=JSON.stringify(j);parse(raw);assertJournal(root,null,guard);
  // Journal publication precedes the first collection write.
  writeExact(root,LIBRARY_IMPORT_JOURNAL_V1,raw,guard);
  restore(storage,j.before,j.after,j.after,()=>assertJournal(root,raw,guard));
  const committed=JSON.stringify({...j,state:'committed'});assertJournal(root,raw,guard);writeExact(root,LIBRARY_IMPORT_JOURNAL_V1,committed,guard);
  if(!exact(captureExchangeRaw(storage),j.after))return fail();clear(root,committed,guard);
  if(!exact(captureExchangeRaw(storage),j.after))return fail();guard();return 'committed';
}
export function recoverLibraryExchangeV1(root:IStorageAdapter,profileId:string|null,lease:LibraryRuntimeTransitionLeaseV1,assertIdentity:()=>void):'none'|'rolled-back'|'committed'{
  const raw=root.get(LIBRARY_IMPORT_JOURNAL_V1);if(raw===null)return 'none';
  const j=parse(raw);if(j.profileId!==profileId)return fail();
  const {storage,guard}=scope(root,profileId,lease,assertIdentity);
  const held=()=>assertJournal(root,raw,guard);held();
  if(j.state==='pending')restore(storage,j.before,j.after,j.before,held);
  else if(!exact(captureExchangeRaw(storage),j.after))return fail();
  clear(root,raw,guard);return j.state==='pending'?'rolled-back':'committed';
}

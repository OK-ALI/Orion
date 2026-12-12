/** Phase 5D.1: pure comparison/planning only. No storage, authentication,
 * network, mutation, or assignment of new cloud revisions. A caller must
 * build complete portable snapshots from verified raw library state, fence
 * concurrent writes and revalidate every input before later execution. */
import { normalizePortableProfileV3, type PortableProfileV3, type PortableProfileRecordV3, type PortableRecordNamespaceV3 } from './portableProfile';
import { buildPortableMyListPreviewFromProfileV1, type PortableMyListItemV1 } from './portableMyList';
import { buildPortableWatchedPreviewFromProfileV1 } from './portableWatchedSync';
import { buildPortableViewingActivityStateFromProfileV1, mergePortableViewingActivityRecordsV1 } from './portableViewingActivity';

export const RECONCILIATION_NAMESPACES = ['myList', 'watched', 'history', 'progress'] as const;
export type ReconciliationNamespace = typeof RECONCILIATION_NAMESPACES[number];
export type ReconciliationSource = 'local' | 'cached' | 'cloud';
export type ReconciliationChoice = 'merge' | 'merge-with-device-removals' | 'replace-local-with-cloud' | 'replace-cloud-with-local' | 'cancel';
export type ReconciliationRecords = Record<ReconciliationNamespace, Record<string, PortableProfileRecordV3>>;
export type ReconciliationCounts = Record<ReconciliationNamespace, { active: number; deleted: number }>;
export interface ReconciliationInputV1 {
  targetProfileId: string;
  deviceRemovals?: readonly {key: string; record: PortableMyListItemV1}[];
  // The local profile is independent; do not synthesize target identity for it.
  local: { state: 'found'; profile: unknown } | { state: 'unavailable' };
  cached: { state: 'found'; profile: unknown } | { state: 'missing' } | { state: 'unavailable' };
  cloud: { state: 'found'; profile: unknown; revisionTag: string } | { state: 'missing'; revisionTag: null } | { state: 'unavailable' };
}
export interface ReconciliationConflictV1 {
  namespace: ReconciliationNamespace;
  key: string;
  reason: 'deletion-versus-active' | 'different-records';
  sources: ReconciliationSource[];
}
export interface ReconciliationComparisonV1 {
  targetProfileId: string;
  cloudRevisionTag: string | null;
  cloudState: 'found' | 'missing';
  cachedState: 'found' | 'missing';
  counts: Record<ReconciliationSource, ReconciliationCounts>;
  // Exact deterministic equality evidence, not a cryptographic digest.
  // Contains private library information; never log/export this value.
  inputEvidence: string;
  // Semantic display hint only; never an authorization to enable synchronization.
  identical: boolean;
}
export type ReconciliationPlanV1 =
  | { state: 'cancelled' }
  | { state: 'blocked'; reason: 'invalid-input' | 'unavailable-source' | 'profile-mismatch' | 'incomplete-or-invalid-profile' | 'no-cloud-library-to-restore' | 'device-removals-unverified' }
  | { state: 'needs-review'; comparison: ReconciliationComparisonV1; conflicts: ReconciliationConflictV1[] }
  | { state: 'planned'; comparison: ReconciliationComparisonV1; choice: Exclude<ReconciliationChoice, 'cancel'>;
      records: ReconciliationRecords; resultCounts: ReconciliationCounts; recoveryRequired: true;
      destructiveConfirmationRequired: boolean; excludedRecords: Record<ReconciliationSource, ReconciliationCounts> };

const sources: ReconciliationSource[] = ['local','cached','cloud'];
const empty = (): ReconciliationRecords => ({myList:{},watched:{},history:{},progress:{}});
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o,k);
const clone = <T>(v:T):T => JSON.parse(JSON.stringify(v)) as T;
function canonical(v:unknown):string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
// Reject non-JSON and dangerous object keys before using existing normalizers.
function safeJson(v:unknown, depth=0):boolean {
  if(depth>64) return false;
  if(v===null || typeof v==='string' || typeof v==='boolean') return true;
  if(typeof v==='number') return Number.isFinite(v);
  if(!v || typeof v!=='object') return false;
  if(Array.isArray(v)) return v.every(x=>safeJson(x,depth+1));
  if(Object.getPrototypeOf(v)!==Object.prototype && Object.getPrototypeOf(v)!==null) return false;
  return Object.entries(v).every(([k,x])=>!['__proto__','constructor','prototype'].includes(k)&&safeJson(x,depth+1));
}
function validated(raw:unknown):PortableProfileV3|null {
  if(!safeJson(raw)) return null;
  const p=normalizePortableProfileV3(raw);
  if(!p || RECONCILIATION_NAMESPACES.some(n=>!own(p.namespaces,n))) return null;
  if(!buildPortableMyListPreviewFromProfileV1(p)||!buildPortableWatchedPreviewFromProfileV1(p)||!buildPortableViewingActivityStateFromProfileV1(p)) return null;
  for(const n of RECONCILIATION_NAMESPACES) {
    const ns=p.namespaces[n] as PortableRecordNamespaceV3;
    for(const k of Object.keys(ns.records)) {
      if(n==='myList' ? !/^(movie|tv)_[1-9]\d*$/.test(k) : !(/^movie_.+$/u.test(k)||/^tv_.+_s[1-9]\d*_e[1-9]\d*$/u.test(k))) return null;
    }
  }
  return p;
}
function extract(p:PortableProfileV3|null):ReconciliationRecords {
  const out=empty();
  if(p) for(const n of RECONCILIATION_NAMESPACES) out[n]=clone((p.namespaces[n] as PortableRecordNamespaceV3).records);
  return out;
}
function counts(data:ReconciliationRecords):ReconciliationCounts {
  const result={} as ReconciliationCounts;
  for(const n of RECONCILIATION_NAMESPACES) {
    const records=Object.values(data[n]);const active=records.filter(r=>r.deletedAt===null).length;
    result[n]={active,deleted:records.length-active};
  }
  return result;
}
function truth(n:ReconciliationNamespace,r:PortableProfileRecordV3, ignoreOrder=false):string {
  if(r.deletedAt!==null) return 'deleted';
  if(n==='myList' && ignoreOrder) {const {order: _order,...rest}=r.value as unknown as PortableMyListItemV1;return canonical(rest);}
  return canonical(r.value);
}
function signature(data:ReconciliationRecords):string {
  return canonical(RECONCILIATION_NAMESPACES.map(n=>[n,Object.keys(data[n]).sort().map(k=>[k,truth(n,data[n][k]!)])]));
}
function reorder(records:ReconciliationRecords, inputs:Record<ReconciliationSource,ReconciliationRecords>):void {
  const ordered:string[]=[];const seen=new Set<string>();
  for(const s of sources) {
    const keys=Object.keys(inputs[s].myList).filter(k=>inputs[s].myList[k]!.deletedAt===null)
      .sort((a,b)=>(inputs[s].myList[a]!.value as unknown as PortableMyListItemV1).order-(inputs[s].myList[b]!.value as unknown as PortableMyListItemV1).order);
    for(const k of keys) if(!seen.has(k)&&own(records.myList,k)&&records.myList[k]!.deletedAt===null){seen.add(k);ordered.push(k);}
  }
  ordered.forEach((k,order)=>{const r=records.myList[k]!; r.value={...(r.value as unknown as PortableMyListItemV1),order};});
}
function exclusions(input:ReconciliationRecords,result:ReconciliationRecords):ReconciliationCounts {
  const excluded=empty();
  for(const n of RECONCILIATION_NAMESPACES) for(const [k,r] of Object.entries(input[n])) {
    if(!own(result[n],k)||truth(n,r,true)!==truth(n,result[n][k]!,true)) excluded[n][k]=r;
  }
  return counts(excluded);
}
/** Reuse same-account viewing event ordering only when identity is verified.
 * Across independent library lineages, never infer deletion or playback intent
 * from revision or timestamp alone. Conflicting intent requires explicit review.
 * Candidate records are evidence, NOT a write-ready portable profile. */
export function planPortableLibraryReconciliationV1(input:ReconciliationInputV1,choice:ReconciliationChoice):ReconciliationPlanV1 {
  if(choice==='cancel') return {state:'cancelled'};
  if(!input||!['merge','merge-with-device-removals','replace-local-with-cloud','replace-cloud-with-local'].includes(choice)||typeof input.targetProfileId!=='string'||!input.targetProfileId.trim()||input.targetProfileId.trim()!==input.targetProfileId||!input.local||!input.cached||!input.cloud) return {state:'blocked',reason:'invalid-input'};
  if(input.local.state==='unavailable'||input.cached.state==='unavailable'||input.cloud.state==='unavailable') return {state:'blocked',reason:'unavailable-source'};
  if(input.local.state!=='found'||!['found','missing'].includes(input.cached.state)||!['found','missing'].includes(input.cloud.state)) return {state:'blocked',reason:'invalid-input'};
  if(input.cloud.state==='found' ? typeof input.cloud.revisionTag!=='string'||!input.cloud.revisionTag.trim() : input.cloud.revisionTag!==null) return {state:'blocked',reason:'invalid-input'};
  const local=validated(input.local.profile),cached=input.cached.state==='found'?validated(input.cached.profile):null,cloud=input.cloud.state==='found'?validated(input.cloud.profile):null;
  if(!local||(input.cached.state==='found'&&!cached)||(input.cloud.state==='found'&&!cloud)) return {state:'blocked',reason:'incomplete-or-invalid-profile'};
  if(local.profileId===input.targetProfileId||(cached&&cached.profileId!==input.targetProfileId)||(cloud&&cloud.profileId!==input.targetProfileId)) return {state:'blocked',reason:'profile-mismatch'};
  if(choice==='replace-local-with-cloud' && input.cloud.state==='missing') return {state:'blocked',reason:'no-cloud-library-to-restore'};
  const data={local:extract(local),cached:extract(cached),cloud:extract(cloud)};
  const removals = input.deviceRemovals ?? [];
  if (!Array.isArray(removals) || !safeJson(removals)
      || removals.some(item=>!item || typeof item.key !== 'string' || !/^(movie|tv)_[1-9]\d*$/.test(item.key)
        || !item.record || typeof item.record !== 'object')
      || new Set(removals.map(item=>item.key)).size !== removals.length) return {state:'blocked',reason:'invalid-input'};
  const applyRemovals = choice === 'merge-with-device-removals';
  if (applyRemovals && (!removals.length || removals.some(({key,record}) => {
    const {order: _order, ...baseline} = record;
    const accountRecord = data.cached.myList[key], cloudRecord = data.cloud.myList[key];
    return own(data.local.myList,key) || !accountRecord || !cloudRecord
      || accountRecord.deletedAt !== null || cloudRecord.deletedAt !== null
      || truth('myList',accountRecord,true) !== canonical(baseline)
      || truth('myList',cloudRecord,true) !== canonical(baseline);
  }))) return {state:'blocked',reason:'device-removals-unverified'};
  const removeKeys = new Set(applyRemovals ? removals.map(item=>item.key) : []);
  const comparison:ReconciliationComparisonV1={targetProfileId:input.targetProfileId,cloudRevisionTag:input.cloud.revisionTag,cloudState:input.cloud.state,cachedState:input.cached.state,
    counts:{local:counts(data.local),cached:counts(data.cached),cloud:counts(data.cloud)},inputEvidence:canonical({targetProfileId:input.targetProfileId,local:input.local.profile,cached:input.cached.state==='found'?input.cached.profile:null,cachedState:input.cached.state,cloud:input.cloud.state==='found'?input.cloud.profile:null,cloudState:input.cloud.state,revisionTag:input.cloud.revisionTag,...(removals.length ? {deviceRemovals:removals} : {})}),
    identical:signature(data.local)===signature(data.cloud)&&(!cached||signature(data.cached)===signature(data.cloud))};
  let records=empty();const conflicts:ReconciliationConflictV1[]=[];
  if(choice==='merge' || applyRemovals) {
    // The established same-account activity merge handles verified playback event
    // order; never use it to override a local-independent deletion/active conflict.
    const sameAccountActivity=cached&&cloud?mergePortableViewingActivityRecordsV1(cached,cloud):null;
    for(const n of RECONCILIATION_NAMESPACES) {
      const keys=[...new Set(sources.flatMap(s=>Object.keys(data[s][n])))].sort();
      for(const key of keys) {
        if(n==='myList' && removeKeys.has(key)) continue;
        const present=sources.filter(s=>own(data[s][n],key));
        const variants=present.map(s=>data[s][n][key]!);
        const active=variants.filter(r=>r.deletedAt===null);
        if(active.length>0&&active.length!==variants.length){conflicts.push({namespace:n,key,reason:'deletion-versus-active',sources:present});continue;}
        if(active.length===0) {records[n][key]=clone(variants.reduce((a,b)=>a.deletedAt!>=b.deletedAt!?a:b));continue;}
        if(variants.every(r=>truth(n,r,true)===truth(n,variants[0]!,true))){records[n][key]=clone(variants[0]!);continue;}
        if((n==='history'||n==='progress')&&!present.includes('local')&&sameAccountActivity?.state==='merged') {
          const merged=n==='history'?sameAccountActivity.historyRecords:sameAccountActivity.progressRecords;
          if(own(merged,key)){records[n][key]=clone(merged[key]!);continue;}
        }
        conflicts.push({namespace:n,key,reason:'different-records',sources:present});
      }
    }
    if(conflicts.length) return {state:'needs-review',comparison,conflicts};
    reorder(records,data);
  } else {
    // Replacement is directional and exact. Cached differences are exposed;
    // the executor MUST snapshot all affected sources and explicitly confirm.
    records=clone(choice==='replace-local-with-cloud'?data.cloud:data.local);
  }
  return {state:'planned',comparison,choice,records,resultCounts:counts(records),recoveryRequired:true,
    destructiveConfirmationRequired:choice!=='merge',excludedRecords:{local:exclusions(data.local,records),cached:exclusions(data.cached,records),cloud:exclusions(data.cloud,records)}};
}

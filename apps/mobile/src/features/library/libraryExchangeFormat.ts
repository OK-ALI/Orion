import type { IStorageAdapter } from '@orion/shared/api';
import {
  buildPortableMyListPreviewV1, normalizePortableMyListItemV1, portableMyListRecordKey,
  normalizePortableWatchedValueV1, normalizePortableHistoryValueV1, normalizePortableProgressValueV1, portableViewingKey,
  type PortableMyListItemV1, type PortableWatchedValueV1, type PortableHistoryValueV1, type PortableProgressValueV1,
} from '@orion/shared/types';
import { buildMobilePortableViewingStatePreview, buildLocalMobileViewingActivitySnapshotV1 } from './viewingStatePortableAdapter';
import { buildLocalMyListSnapshotV1 } from './myListPortableAdapter';
import { buildLocalMobileWatchedSnapshotV1 } from './watchedSyncAdapter';
import { historyEntryKey } from './playbackLibrary';
import { MAX_SOURCE_AFFINITIES, validateSourcePreference, type SourcePreference } from './sourceAffinity';

export const EXCHANGE_KEYS = ['saved','savedOrder','watched','history','progress','sourceAffinityV1'] as const;
export const EXCHANGE_DOMAINS = ['myList','watched','viewingActivity'] as const;
export type ExchangeKey = typeof EXCHANGE_KEYS[number];
export type ExchangeDomain = typeof EXCHANGE_DOMAINS[number];
export type ExchangeRaw = Record<ExchangeKey,string|null>;
export const MAX_EXCHANGE_LENGTH = 2_000_000;
// Local collections may contain much richer artwork, episode and catalog data
// than an exchange file. Bound local processing independently of the wire format.
export const MAX_EXCHANGE_RAW_LENGTH = 16_000_000;
export const MAX_EXCHANGE_JOURNAL_LENGTH = 64_000_000;
const MAX_RECORDS = 5000;
export const EXCHANGE_FORMAT = 'orion-library-v4.1.0';
export const EXCHANGE_MIME = 'application/vnd.orion.library+json';
const fail = (): never => { throw Error('LIBRARY_EXCHANGE_INVALID'); };
const exportReferences = ['LX-SAVED','LX-ORDER','LX-WATCHED','LX-HISTORY','LX-PROGRESS','LX-AFFINITY','LX-SELECTION','LX-TITLE','LX-LIMIT','LX-STORAGE-SIZE','LX-FILE-SIZE','LX-RECORD-LIMIT','LX-PREPARE','LX-BUSY','LX-CHANGED','LX-NATIVE'] as const;
type ExportReference = typeof exportReferences[number];
class ExchangePreparationError extends Error {
  constructor(readonly reference: ExportReference) { super('LIBRARY_EXCHANGE_INVALID'); }
}
function exportFail(reference: ExportReference): never { throw new ExchangePreparationError(reference); }
export function libraryExchangeReference(error: unknown): ExportReference {
  if (error instanceof ExchangePreparationError) return error.reference;
  if (error instanceof Error && error.message === 'LIBRARY_BUSY') return 'LX-BUSY';
  if (error instanceof Error && error.message === 'LIBRARY_CHANGED') return 'LX-CHANGED';
  return 'LX-PREPARE';
}
const plain = (v: unknown): v is Record<string,any> => !!v && typeof v==='object' && !Array.isArray(v) && Object.getPrototypeOf(v)===Object.prototype;
const same = (a: unknown,b: unknown) => JSON.stringify(a)===JSON.stringify(b);
const safeKey = (k: string) => /^(movie|tv)_[1-9]\d*(?:_s[1-9]\d*_e[1-9]\d*|_episode_[1-9]\d*|_[1-9]\d*_[1-9]\d*)?$/.test(k);
const safeId = (id: unknown) => typeof id==='number' && Number.isSafeInteger(id) && id>0;
const canonicalId = (id: unknown) => typeof id==='string' && /^[1-9]\d*$/.test(id) ? Number(id) : id;
const owns = (o:object,k:string) => Object.prototype.hasOwnProperty.call(o,k);
const safeText = (v: unknown) => v===null || (typeof v==='string' && v.length<=1024 && !/[\u0000-\u001f\u007f]/.test(v));
const safePath = (v: unknown) => v===null || (typeof v==='string' && v.length<=512 && /^\/[A-Za-z0-9_./-]+$/.test(v) && !v.startsWith('//') && !v.includes('..'));
interface Affinity extends SourcePreference { key:string; updatedAt:number }
export interface LibraryExchangeV1 {
  format: typeof EXCHANGE_FORMAT;
  kind: 'my-list'|'personal-backup';
  myList: PortableMyListItemV1[];
  watched: PortableWatchedValueV1[];
  history: PortableHistoryValueV1[];
  progress: PortableProgressValueV1[];
  affinity: Affinity[];
}
export interface ExchangeCounts { myList:number; watched:number; history:number; progress:number; affinity:number }
export function exchangeCounts(file: LibraryExchangeV1): ExchangeCounts {
  return {myList:file.myList.length,watched:file.watched.length,history:file.history.length,progress:file.progress.length,affinity:file.affinity.length};
}
function affinity(value: unknown): Affinity {
  if (!plain(value) || typeof value.key!=='string') return fail();
  const match=/^(movie|tv):([1-9]\d*)$/.exec(value.key);
  if(!match || !safeId(Number(match[2])) || !Number.isSafeInteger(value.updatedAt) || value.updatedAt<=0) return fail();
  const p=validateSourcePreference(value,match[1] as 'movie'|'tv');
  if(!p) return fail();
  return {key:value.key,...p,updatedAt:value.updatedAt};
}
function normalizedList(v: unknown): PortableMyListItemV1 {
  const n=normalizePortableMyListItemV1(v);
  if(!n || !safeId(n.mediaId) || !safeText(n.title) || !safePath(n.posterPath) || !safePath(n.backdropPath)) return fail();
  return n;
}
function normalizedViewing<T extends PortableWatchedValueV1|PortableHistoryValueV1|PortableProgressValueV1>(v: unknown, normalize:(x:unknown)=>T|null):T {
  const n=normalize(v);
  if(!n || !safeId(canonicalId(n.media.id)) || !safeText(n.media.title)
    || (n.media.season!==null && !safeId(n.media.season)) || (n.media.episode!==null && !safeId(n.media.episode))) return fail();
  if('presentation' in n && (!safePath(n.presentation.posterPath) || !safePath(n.presentation.backdropPath)
    || !safeText(n.presentation.seriesTitle) || !safeText(n.presentation.episodeTitle))) return fail();
  return {...n,media:{...n.media,id:Number(n.media.id)}};
}
const viewKey=(v:PortableWatchedValueV1|PortableHistoryValueV1|PortableProgressValueV1)=>portableViewingKey(v.media.mediaType,v.media.id,v.media.season,v.media.episode);
function strictArray<T>(v:unknown,normalize:(v:unknown)=>T,key:(v:T)=>string,limit=MAX_RECORDS):T[] {
  if(!Array.isArray(v)||v.length>limit) return fail();
  const seen=new Set<string>();
  return v.map(raw=>{const n=normalize(raw),k=key(n);if(!same(raw,n)||seen.has(k))return fail();seen.add(k);return n;});
}
/** Same-version compact JSON only. Exact normalized shape rejects additional
 * properties, duplicate object keys, noncanonical IDs and unsafe image URLs. */
export function decodeLibraryExchangeV1(text:string):LibraryExchangeV1 {
  if(typeof text!=='string'||!text.length||text.length>MAX_EXCHANGE_LENGTH)return fail();
  const raw:unknown=JSON.parse(text);
  if(!plain(raw)||raw.format!==EXCHANGE_FORMAT||(raw.kind!=='my-list'&&raw.kind!=='personal-backup'))return fail();
  const out:LibraryExchangeV1={format:EXCHANGE_FORMAT,kind:raw.kind,
    myList:strictArray(raw.myList,normalizedList,v=>portableMyListRecordKey(v.mediaType,v.mediaId)),
    watched:strictArray(raw.watched,v=>normalizedViewing(v,normalizePortableWatchedValueV1),viewKey),
    history:strictArray(raw.history,v=>normalizedViewing(v,normalizePortableHistoryValueV1),viewKey,250),
    progress:strictArray(raw.progress,v=>normalizedViewing(v,normalizePortableProgressValueV1),viewKey),
    affinity:strictArray(raw.affinity,affinity,v=>v.key,MAX_SOURCE_AFFINITIES)};
  const watchedKeys=new Set(out.watched.map(viewKey));
  if(out.myList.some((v,i)=>v.order!==i)||out.kind==='my-list'&&(out.myList.some(v=>v.shared!==undefined)||out.watched.length||out.history.length||out.progress.length||out.affinity.length)
    || out.progress.some(v=>watchedKeys.has(viewKey(v))) || JSON.stringify(out)!==text)return fail();
  return out;
}
export function captureExchangeRaw(storage:IStorageAdapter):ExchangeRaw {
  const out=Object.fromEntries(EXCHANGE_KEYS.map(k=>[k,storage.get(k)])) as ExchangeRaw;
  validateExchangeRaw(out);return out;
}
export function validateExchangeRaw(raw:ExchangeRaw):void {
  if(!plain(raw)||Object.keys(raw).length!==EXCHANGE_KEYS.length)return fail();
  let length=0;
  for(const key of EXCHANGE_KEYS){const v=raw[key];if(v===null)continue;if(typeof v!=='string'||(length+=v.length)>MAX_EXCHANGE_RAW_LENGTH)return fail();
    const parsed=JSON.parse(v);const array=key==='savedOrder'||key==='history'||key==='sourceAffinityV1';
    if(array?!Array.isArray(parsed):!plain(parsed))return fail();
    if(key==='savedOrder'&&parsed.some((k:unknown)=>typeof k!=='string'||!safeKey(k)))return fail();
    if(!array&&Object.keys(parsed).some(k=>!safeKey(k)))return fail();
  }
}
function records(raw:ExchangeRaw){validateExchangeRaw(raw);return {
  saved:JSON.parse(raw.saved??'{}') as Record<string,any>,order:JSON.parse(raw.savedOrder??'[]') as string[],
  watched:JSON.parse(raw.watched??'{}') as Record<string,any>,history:JSON.parse(raw.history??'[]') as any[],
  progress:JSON.parse(raw.progress??'{}') as Record<string,any>,affinity:JSON.parse(raw.sourceAffinityV1??'[]') as any[],
};}
/** Read-only export scope is deliberately separate from the strict six-key
 * import/recovery snapshot. A selected title must not read private activity. */
const exportKeys=(kind:LibraryExchangeV1['kind'],keys?:readonly string[]):readonly ExchangeKey[] =>
  kind==='personal-backup'?EXCHANGE_KEYS:keys===undefined?['saved','savedOrder']:['saved'];
const keyReferences:Record<ExchangeKey,ExportReference>={saved:'LX-SAVED',savedOrder:'LX-ORDER',watched:'LX-WATCHED',history:'LX-HISTORY',progress:'LX-PROGRESS',sourceAffinityV1:'LX-AFFINITY'};
export function captureExchangeExportRaw(storage:IStorageAdapter,kind:LibraryExchangeV1['kind'],keys?:readonly string[]):ExchangeRaw {
  const out=Object.fromEntries(EXCHANGE_KEYS.map(k=>[k,null])) as ExchangeRaw;
  for(const k of exportKeys(kind,keys)){try{out[k]=storage.get(k);}catch{return exportFail(keyReferences[k]);}}
  return out;
}
function exportRecords(raw:ExchangeRaw,kind:LibraryExchangeV1['kind'],keys?:readonly string[]) {
  let length=0;
  const parse=(k:ExchangeKey,array:boolean):any=>{
    if(!exportKeys(kind,keys).includes(k)||raw[k]===null)return array?[]:{};
    try{
      const v=raw[k];if(typeof v!=='string')return exportFail(keyReferences[k]);
      length+=v.length;if(length>MAX_EXCHANGE_RAW_LENGTH)return exportFail('LX-STORAGE-SIZE');
      const parsed=JSON.parse(v);
      if(array?!Array.isArray(parsed):!plain(parsed))return exportFail(keyReferences[k]);
      if(!array&&Object.keys(parsed).some(key=>['__proto__','constructor','prototype'].includes(key)))return exportFail(keyReferences[k]);
      if(k==='savedOrder'&&parsed.some((key:unknown)=>typeof key!=='string'))return exportFail('LX-ORDER');
      return parsed;
    }catch(e){if(e instanceof ExchangePreparationError)throw e;return exportFail(keyReferences[k]);}
  };
  return {saved:parse('saved',false) as Record<string,any>,order:parse('savedOrder',true) as string[],watched:parse('watched',false) as Record<string,any>,history:parse('history',true) as any[],progress:parse('progress',false) as Record<string,any>,affinity:parse('sourceAffinityV1',true) as any[]};
}
export function createLibraryExchangeV1(raw:ExchangeRaw,kind:LibraryExchangeV1['kind'],keys?:readonly string[]):{text:string;omitted:number;supersededPositions:number;metadataOmitted:number;counts:ExchangeCounts} {
  if((kind!=='my-list'&&kind!=='personal-backup')||(keys&&kind!=='my-list'))return exportFail('LX-SELECTION');
  const r=exportRecords(raw,kind,keys);
  if(keys&&(new Set(keys).size!==keys.length||keys.some(k=>!safeKey(k)||!owns(r.saved,k))))return exportFail('LX-SELECTION');
  let omitted=0,supersededPositions=0,metadataOmitted=0;
  const optionalPath=(v:unknown)=>{if(v==null||v==='')return null;if(safePath(v))return v;metadataOmitted++;return null;};
  const optionalText=(v:unknown)=>{if(safeText(v))return v;metadataOmitted++;return null;};
  // Never export arbitrary artwork URLs or private URL parameters. Optional
  // unsafe presentation fields are omitted, not rewritten in stored records.
  const selectedSaved=Object.fromEntries((keys??Object.keys(r.saved)).map(k=>{
    const v=r.saved[k];return [k,plain(v)?{...v,poster_path:optionalPath(v.poster_path),backdrop_path:optionalPath(v.backdrop_path)}:v];
  }));
  const list=buildPortableMyListPreviewV1(selectedSaved,keys??r.order);
  if(list.rejectedKeys.length)return exportFail('LX-TITLE');
  const order=keys===undefined?list.orderedKeys:[...keys];
  if(order.some(k=>!owns(list.records,k)))return exportFail('LX-SELECTION');
  let myList:PortableMyListItemV1[];
  try{myList=order.map((k,i)=>{const {shared,...fields}=normalizedList(list.records[k]);return {...fields,order:i,...(kind==='personal-backup'&&shared===true?{shared:true as const}:{})};});}catch{return exportFail('LX-TITLE');}
  const file:LibraryExchangeV1={format:EXCHANGE_FORMAT,kind,myList,watched:[],history:[],progress:[],affinity:[]};
  if(kind==='personal-backup'){
    const activity=buildMobilePortableViewingStatePreview(r);
    omitted=Object.values(activity.rejected).reduce((n,rows)=>n+rows.length,0);
    supersededPositions=activity.rejected.progress.filter(v=>v.reason==='watched-truth-supersedes-progress').length;
    const supported=<T extends PortableWatchedValueV1|PortableHistoryValueV1|PortableProgressValueV1>(rows:Record<string,T>,normalize:(v:unknown)=>T|null):T[]=>{
      const out:T[]=[];const seen=new Set<string>();
      for(const value of Object.values(rows)){
        try{
          const clean={...value,media:{...value.media,title:optionalText(value.media.title)},...('presentation' in value?{presentation:{posterPath:optionalPath(value.presentation.posterPath),backdropPath:optionalPath(value.presentation.backdropPath),seriesTitle:optionalText(value.presentation.seriesTitle),episodeTitle:optionalText(value.presentation.episodeTitle)}}:{})};
          const n=normalizedViewing(clean,normalize),k=viewKey(n);if(seen.has(k)){omitted++;continue;}seen.add(k);out.push(n);
        }catch{omitted++;}
      }
      return out;
    };
    file.watched=supported(activity.watched,normalizePortableWatchedValueV1);
    file.history=supported(activity.history,normalizePortableHistoryValueV1);
    file.progress=supported(activity.progress,normalizePortableProgressValueV1);
    const watchedKeys=new Set(file.watched.map(viewKey));
    file.progress=file.progress.filter(v=>{if(watchedKeys.has(viewKey(v))){omitted++;return false;}return true;});
    const prefs=new Map<string,Affinity>();
    for(const v of r.affinity){try{const n=affinity(v),prior=prefs.get(n.key);if(prior)omitted++;if(!prior||prior.updatedAt<n.updatedAt)prefs.set(n.key,n);}catch{omitted++;}}
    file.affinity=[...prefs.values()];
  }
  const text=JSON.stringify(file);
  // UTF-8 byte size, including surrogate pairs, matches the Android limit.
  let bytes=0;for(const char of text){const cp=char.codePointAt(0)!;bytes+=cp<128?1:cp<2048?2:cp<65536?3:4;}
  if(bytes>MAX_EXCHANGE_LENGTH)return exportFail('LX-FILE-SIZE');
  if(file.myList.length>MAX_RECORDS||file.watched.length>MAX_RECORDS||file.progress.length>MAX_RECORDS||file.history.length>250||file.affinity.length>MAX_SOURCE_AFFINITIES)return exportFail('LX-RECORD-LIMIT');
  try{decodeLibraryExchangeV1(text);}catch{return exportFail('LX-PREPARE');}
  return {text,omitted,supersededPositions,metadataOmitted,counts:exchangeCounts(file)};
}
export type ExchangeShareScope = 'title'|'all'|'filtered'|'selected';
const filenameExtension = '.orion.json';
function filenameBytes(s:string):number {let n=0;for(const c of s){const cp=c.codePointAt(0)!;n+=cp<128?1:cp<2048?2:cp<65536?3:4;}return n;}
export function exchangeFilename(file:LibraryExchangeV1,scope:ExchangeShareScope='all',filterLabel='',date=new Date()):string {
  const count=file.myList.length;
  const first=file.myList[0];
  const suffix=scope==='title'&&count===1&&first?.year ? ` (${first.year})` : '';
  const sharedCollection=scope==='filtered'&&(filterLabel==='Shared'||filterLabel.startsWith('Shared - '));
  const name=file.kind==='personal-backup' ? `Orion - Library Backup - ${date.toISOString().slice(0,10)}`
    : scope==='title'&&count===1 ? (first.title||'Orion Title')
    : scope==='selected' ? `Orion - Selected (${count} ${count===1?'Title':'Titles'})`
    : `Orion - ${sharedCollection?filterLabel:'My List'+(scope==='filtered'&&filterLabel?' - '+filterLabel:'')} (${count} ${count===1?'Title':'Titles'})`;
  let clean=name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/[\uD800-\uDFFF]/gu,' ').replace(/\s+/g,' ').trim().replace(/^[. ]+|[. ]+$/g,'');
  if(!clean)clean='Orion Title';
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean))clean='Orion - '+clean;
  let shortened='';for(const c of clean){if(filenameBytes(shortened+c+suffix+filenameExtension)>180)break;shortened+=c;}
  return (shortened.trim().replace(/[. ]+$/g,'')||'Orion Title')+suffix+filenameExtension;
}
export interface ExchangeImportPlan { before:ExchangeRaw; after:ExchangeRaw; text:string; selected:ExchangeDomain[]; mode:'merge'|'replace'; counts:ExchangeCounts }
const index=<T,>(rows:readonly T[],key:(v:T)=>string):Record<string,T>=>Object.fromEntries(rows.map(v=>[key(v),v]));
/** Pure plan. Existing records win My List/Watched merge collisions; newer
 * verified imported activity wins only its matching key. No other scope touched. */
export function planLibraryExchangeImportV1(before:ExchangeRaw,text:string,selected:readonly ExchangeDomain[],mode:'merge'|'replace'):ExchangeImportPlan {
  const file=decodeLibraryExchangeV1(text),r=records(before),after={...before};
  if(!selected.length||new Set(selected).size!==selected.length||selected.some(d=>!EXCHANGE_DOMAINS.includes(d)||file.kind==='my-list'&&d!=='myList')||(mode!=='merge'&&mode!=='replace'))return fail();
  const selection=EXCHANGE_DOMAINS.filter(d=>selected.includes(d));
  if(selection.includes('myList')){
    const p=buildPortableMyListPreviewV1(r.saved,r.order);if(p.rejectedKeys.length)return fail();
    const imported=index(file.myList,v=>portableMyListRecordKey(v.mediaType,v.mediaId)),ordered=Object.keys(imported);
    const built=buildLocalMyListSnapshotV1({records:imported,orderedKeys:ordered,rejectedKeys:[]});
    if(file.kind==='my-list')for(const k of ordered)built.saved[k].sharedFromOrion=true;
    const merged=mode==='merge'?{...built.saved,...r.saved}:built.saved;
    // Recommendations never relabel an already-saved title. Restoring a personal
    // backup can recover a marker without replacing its existing metadata.
    if(mode==='merge'&&file.kind==='personal-backup')for(const k of ordered){
      if(owns(r.saved,k)&&imported[k].shared===true)merged[k]={...r.saved[k],sharedFromOrion:true};
    }
    const order=mode==='merge'?[...p.orderedKeys,...ordered.filter(k=>!owns(r.saved,k))]:ordered;
    after.saved=JSON.stringify(merged);after.savedOrder=JSON.stringify(order);
  }
  const current=buildMobilePortableViewingStatePreview(r);
  if(selection.includes('watched')){
    const imported=index(file.watched,viewKey);
    const additions=mode==='merge'?Object.fromEntries(Object.entries(imported).filter(([k])=>!current.watched[k]&&!owns(r.watched,k))):imported;
    const converted=buildLocalMobileWatchedSnapshotV1({records:additions,rejectedKeys:[]});
    after.watched=JSON.stringify(mode==='merge'?{...r.watched,...converted}:converted);
  }
  if(selection.includes('viewingActivity')){
    const finalWatched=selection.includes('watched')?buildMobilePortableViewingStatePreview({...r,watched:JSON.parse(after.watched??'{}')}).watched:current.watched;
    const existingHistoryKeys=new Set(r.history.map(historyEntryKey));
    const hist=file.history.filter(v=>mode==='replace'||(!existingHistoryKeys.has(viewKey(v))&&!current.history[viewKey(v)])||!!current.history[viewKey(v)]&&current.history[viewKey(v)].lastPlayedAt<v.lastPlayedAt);
    const prog=file.progress.filter(v=>!finalWatched[viewKey(v)]&&(mode==='replace'||(!owns(r.progress,viewKey(v))&&!current.progress[viewKey(v)])||!!current.progress[viewKey(v)]&&current.progress[viewKey(v)].lastPlayedAt<v.lastPlayedAt));
    const h=index(hist,viewKey),p=index(prog,viewKey);
    const converted=buildLocalMobileViewingActivitySnapshotV1({history:h,progress:p,rejected:{history:[],progress:[]},tombstones:{history:[],progress:[]}});
    const existingHistory=mode==='merge'?r.history.filter(v=>!owns(h,historyEntryKey(v)??'')):[];
    const history=[...existingHistory,...converted.history].sort((a,b)=>Number(b.lastPlayedAt??b.updatedAt??0)-Number(a.lastPlayedAt??a.updatedAt??0));
    if(history.length>250)return fail(); // never silently trim existing history during merge
    const progress=mode==='merge'?{...r.progress,...converted.progress}:converted.progress;
    after.history=JSON.stringify(history);after.progress=JSON.stringify(progress);
    const existing=mode==='merge'?r.affinity.map(affinity):[];
    const prefs=new Map(existing.map(v=>[v.key,v]));
    for(const v of file.affinity)if(!prefs.has(v.key)||prefs.get(v.key)!.updatedAt<v.updatedAt)prefs.set(v.key,v);
    if(prefs.size>MAX_SOURCE_AFFINITIES)return fail();
    after.sourceAffinityV1=JSON.stringify([...prefs.values()].sort((a,b)=>b.updatedAt-a.updatedAt));
  }
  validateExchangeRaw(after);
  return {before,after,text,selected:selection,mode,counts:exchangeCounts(file)};
}

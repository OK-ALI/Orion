'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (m, filename) => m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
let p, t;
try { p = require('../src/features/library/libraryProfileStorage.ts'); t = require('../src/features/library/libraryContinuityTransfer.ts'); }
finally { if (previous) require.extensions['.ts'] = previous; else delete require.extensions['.ts']; }
const A = 'synthetic-A', B = 'synthetic-B';
const id = 'test-operation-0001';
const journalKey = 'p8.libraryProfile.v1:data:local:phase5.libraryContinuity.v1:journal';
function fixture() {
  const map = new Map(); let fault = null;
  const root = { get: k => map.get(k) ?? null, set(k,v) { if (fault) fault(k,v); map.set(k,v); }, remove(k) { if (fault) fault(k,null); map.delete(k); } };
  const local = p.ensureLocalLibraryProfileV1(root).storage;
  for (const account of [A,B]) { p.prepareGoogleLibraryProfileV1(root,account); p.finalizeGoogleLibraryProfileV1(root,account); }
  const a = p.openReadyLibraryProfileV1(root,A).storage, b = p.openReadyLibraryProfileV1(root,B).storage;
  a.set('saved','{"tv_1":{"id":1}}'); a.set('savedOrder','["tv_1"]'); a.set('watched','{"tv_1":{"watched":true}}'); a.set('history','[{"id":1}]'); a.set('progress','{"tv_1":{"position":12}}');
  b.set('saved','{"tv_2":{"id":2}}'); root.set('other-setting','untouched');
  return {root,local,a,b,map,setFault: f => fault=f};
}
function preview(f, ds=t.LIBRARY_TRANSFER_DOMAINS) { return t.previewGoogleToLocalLibraryTransferV1(f.root,A,ds); }
function commit(f, plan, replacements=[], operation=id) { return t.commitGoogleToLocalLibraryTransferV1(f.root,plan,replacements,operation); }
test('ready accessor rejects missing or staged scope without writes',()=>{ const f=fixture(); const before=[...f.map]; assert.throws(()=>p.openReadyLibraryProfileV1(f.root,'missing'),/NOT_READY/); assert.deepEqual([...f.map],before); p.prepareGoogleLibraryProfileV1(f.root,'staged'); const staged=[...f.map]; assert.throws(()=>p.openReadyLibraryProfileV1(f.root,'staged'),/NOT_READY/); assert.deepEqual([...f.map],staged); });
test('preview read-only; all five bytes preserved without changing source, another account or unrelated setting',()=>{const f=fixture();const before=[...f.map];const plan=preview(f);assert.deepEqual([...f.map],before);assert.equal(commit(f,plan),'committed');for(const k of p.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),f.a.get(k));for(const [k,v] of before)if(!k.startsWith('p8.libraryProfile.v1:data:local:'))assert.equal(f.map.get(k),v);});
for(const [domain,keys] of Object.entries({myList:['saved','savedOrder'],watched:['watched'],viewingActivity:['history','progress']}))test(`selective ${domain} copies only its keys`,()=>{const f=fixture();assert.equal(commit(f,preview(f,[domain])),'committed');for(const k of p.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),keys.includes(k)?f.a.get(k):null);});
test('empty selection and identical snapshot are no-op',()=>{const f=fixture();const before=[...f.map];assert.equal(commit(f,preview(f,[])),'unchanged');assert.deepEqual([...f.map],before);commit(f,preview(f));const done=[...f.map];assert.equal(commit(f,preview(f)),'unchanged');assert.deepEqual([...f.map],done);});
test('populated destination requires explicit replacement; empty source is not permission to delete',()=>{const f=fixture();f.local.set('saved','{"tv_9":{"id":9}}');f.local.set('savedOrder','["tv_9"]');f.a.remove('saved');f.a.remove('savedOrder');const plan=preview(f,['myList']);assert.deepEqual(plan.conflicts,['myList']);const before=[...f.map];assert.throws(()=>commit(f,plan),/EXPLICIT_RESOLUTION/);assert.deepEqual([...f.map],before);assert.equal(commit(f,plan,['myList']),'committed');assert.equal(f.local.get('saved'),null);assert.equal(JSON.parse(f.map.get(journalKey)).before.saved,'{"tv_9":{"id":9}}');});
test('reject source changes, target changes, bad selection and malformed storage',()=>{const f=fixture();let plan=preview(f);f.a.set('watched','{}');assert.throws(()=>commit(f,plan),/STALE_PREVIEW/);plan=preview(f);f.local.set('history','[]');assert.throws(()=>commit(f,plan),/STALE_PREVIEW/);assert.throws(()=>preview(f,['unknown']),/INVALID_SELECTION/);assert.throws(()=>preview(f,['myList','myList']),/INVALID_SELECTION/);f.a.set('saved','[]');assert.throws(()=>preview(f),/INVALID_SNAPSHOT/);});
test('journal failure leaves collections untouched',()=>{const f=fixture();f.setFault(k=>{if(k===journalKey)throw Error('disk fault');});assert.throws(()=>commit(f,preview(f)),/disk fault/);for(const k of p.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),null);});
test('interrupted multi-key write blocks new preview and explicit recovery restores before bytes',()=>{const f=fixture();f.setFault(k=>{if(k.endsWith(':local:savedOrder'))throw Error('disk fault');});assert.throws(()=>commit(f,preview(f)),/disk fault/);assert.equal(f.local.get('saved'),f.a.get('saved'));assert.throws(()=>preview(f),/RECOVERY_REQUIRED/);f.setFault(null);assert.equal(t.recoverPendingLocalLibraryTransferV1(f.root),'rolled-back');for(const k of p.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),null);assert.equal(t.recoverPendingLocalLibraryTransferV1(f.root),'rolled-back');});
test('recovery refuses intervening writes',()=>{const f=fixture();f.setFault(k=>{if(k.endsWith(':local:savedOrder'))throw Error('disk fault');});assert.throws(()=>commit(f,preview(f)),/disk fault/);f.setFault(null);f.local.set('saved','{"tv_3":{"id":3}}');const before=[...f.map];assert.throws(()=>t.recoverPendingLocalLibraryTransferV1(f.root),/RECOVERY_CONFLICT/);assert.deepEqual([...f.map],before);});
test('commit marker failure leaves pending transaction recoverable',()=>{const f=fixture();f.setFault((k,v)=>{if(k===journalKey&&JSON.parse(v).state==='committed')throw Error('marker fault');});assert.throws(()=>commit(f,preview(f)),/marker fault/);f.setFault(null);assert.equal(t.recoverPendingLocalLibraryTransferV1(f.root),'rolled-back');for(const k of p.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),null);});
test('successive transactions preserve prior recovery snapshot; reused id refused',()=>{const f=fixture();commit(f,preview(f,['myList']));const prior=f.map.get(journalKey);const plan=preview(f,['watched']);assert.throws(()=>commit(f,plan,[],id),/OPERATION_ID_REUSED/);commit(f,plan,[],'test-operation-0002');assert.ok([...f.map].some(([k,v])=>k.endsWith(':archive:'+id)&&v===prior));assert.equal(t.recoverPendingLocalLibraryTransferV1(f.root),'committed');});
test('corrupt journal blocks write rather than guessing',()=>{const f=fixture();f.map.set(journalKey,'broken');assert.throws(()=>preview(f),/INVALID_JOURNAL/);assert.throws(()=>t.recoverPendingLocalLibraryTransferV1(f.root),/INVALID_JOURNAL/);});

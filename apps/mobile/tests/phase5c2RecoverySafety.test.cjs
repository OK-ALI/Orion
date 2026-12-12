"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const prior = require.extensions['.ts'];
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, file);
let profile, transfer, queue;
try {
  profile = require('../src/features/library/libraryProfileStorage.ts');
  transfer = require('../src/features/library/libraryContinuityTransfer.ts');
  queue = require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
} finally { if (prior) require.extensions['.ts'] = prior; else delete require.extensions['.ts']; }
const account = 'synthetic-account';
const prefix = 'p8.libraryProfile.v1:data:local:phase5.libraryContinuity.v1:';
const journal = prefix + 'journal';
const index = prefix + 'archiveIndex';
function fixture() {
  const map = new Map(); let fault;
  const root = {get: k => map.get(k) ?? null, set(k,v) {if(fault) fault(k,v); map.set(k,v);}, remove(k) {if(fault) fault(k,null); map.delete(k);}};
  const local = profile.ensureLocalLibraryProfileV1(root).storage;
  profile.prepareGoogleLibraryProfileV1(root,account); profile.finalizeGoogleLibraryProfileV1(root,account);
  const source = profile.openReadyLibraryProfileV1(root,account).storage;
  source.set('saved','{"tv_1":{"id":1}}'); source.set('savedOrder','["tv_1"]');
  return {map,root,local,source,fault: f => fault=f};
}
function write(f,id) {
  const plan = transfer.previewGoogleToLocalLibraryTransferV1(f.root, account, ['myList']);
  return transfer.commitGoogleToLocalLibraryTransferV1(f.root,plan,plan.conflicts,`synthetic-operation-${id}`);
}
function change(f,n) { f.source.set('saved',JSON.stringify({[`tv_${n}`]:{id:n}})); f.source.set('savedOrder',JSON.stringify([`tv_${n}`])); }
test('startup gate is read only on fresh storage and does not create a profile',()=>{
  const root={get:()=>null,set:()=>assert.fail('unexpected write'),remove:()=>assert.fail('unexpected removal')};
  assert.equal(transfer.recoverLocalLibraryBeforeProfileBindingV1(root),'none');
});
test('startup gate recovers interrupted transfer before new account can seed from local',()=>{
  const f=fixture(); f.fault(k=>{if(k.endsWith(':local:savedOrder'))throw Error('fault');});
  assert.throws(()=>write(f,1),/fault/); f.fault(null);
  assert.equal(transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),'rolled-back');
  assert.equal(f.local.get('saved'),null); assert.equal(f.source.get('saved'),' {"tv_1":{"id":1}}'.trim());
  const next=profile.prepareGoogleLibraryProfileV1(f.root,'new-synthetic'); assert.equal(next.storage.get('saved'),null);
});
test('startup refuses intervening data and corrupt journal; no destructive guessing',()=>{
  const f=fixture(); f.fault(k=>{if(k.endsWith(':local:savedOrder'))throw Error('fault');});
  assert.throws(()=>write(f,1)); f.fault(null); f.local.set('saved','{"external":{}}');
  let before=[...f.map]; assert.throws(()=>transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),/RECOVERY_CONFLICT/); assert.deepEqual([...f.map],before);
  f.map.set(journal,'corrupt'); before=[...f.map]; assert.throws(()=>transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),/INVALID_JOURNAL/); assert.deepEqual([...f.map],before);
});
test('startup does not replay a committed transfer or overwrite subsequent changes',()=>{
  const f=fixture(); write(f,1); f.local.set('saved','{"later":{}}'); const before=[...f.map];
  assert.equal(transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),'committed'); assert.deepEqual([...f.map],before);
});
test('archive index reservation failure does not mutate collection or current journal',()=>{
  const f=fixture(); write(f,1); change(f,2); const before=[...f.map]; f.fault(k=>{if(k===index)throw Error('index fault');});
  assert.throws(()=>write(f,2),/index fault/); assert.deepEqual([...f.map],before);
});
test('interruption after archive slot reservation permits safe retry without consuming a second slot',()=>{
  const f=fixture(); write(f,1); const active=f.map.get(journal); change(f,2);
  f.fault(k=>{if(k.startsWith(prefix+'archive:'))throw Error('archive fault');}); assert.throws(()=>write(f,2),/archive fault/);
  assert.equal(f.map.get(journal),active); assert.equal(f.local.get('saved'),'{"tv_1":{"id":1}}');
  assert.equal(JSON.parse(f.map.get(index)).length,1); f.fault(null); assert.equal(write(f,2),'committed');
  assert.equal(JSON.parse(f.map.get(index)).length,1); assert.equal(f.map.get(prefix+'archive:synthetic-operation-1'),active);
});
test('archive capacity stops further changes, never prunes or blocks unchanged transfers',()=>{
  const f=fixture(); write(f,1); const max=transfer.LIBRARY_TRANSFER_ARCHIVE_LIMIT;
  for(let n=2;n<=max+1;n++){change(f,n); assert.equal(write(f,n),'committed');}
  assert.equal(JSON.parse(f.map.get(index)).length,max); assert.equal(write(f,max+2),'unchanged');
  change(f,max+2); const before=[...f.map]; assert.throws(()=>write(f,max+2),/RECOVERY_CAPACITY_REACHED/); assert.deepEqual([...f.map],before);
  assert.equal(transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),'committed');
});
test('corrupt archive index fails before replacing the current recovery journal',()=>{
  const f=fixture(); write(f,1); change(f,2); f.map.set(index,'["bad"]'); const before=[...f.map];
  assert.throws(()=>write(f,2),/INVALID_OPERATION_ID/); assert.deepEqual([...f.map],before);
});
test('only genuine coordinator admission denial is classified as intentional, never backend errors',async()=>{
  let release; const gate=new Promise(r=>release=r); const pending=queue.runExclusivePortableProfileCloudTransition(account,()=>gate);
  try {await assert.rejects(queue.runPortableProfileCloudTransaction(account,()=>assert.fail('denied callback ran')),e=>queue.isPortableProfileTransitionReservedError(e));
    assert.equal(queue.isPortableProfileTransitionReservedError(Error(queue.PORTABLE_PROFILE_TRANSITION_RESERVED)),false);
    assert.equal(queue.isPortableProfileTransitionReservedError(null),false);
  }finally{release(); await pending;}
  await assert.rejects(queue.runPortableProfileCloudTransaction(account,()=>{throw Error('backend');}),e=>!queue.isPortableProfileTransitionReservedError(e));
});
const read = rel => fs.readFileSync(path.resolve(__dirname,'../'+rel),'utf8');
test('binding gates both local and Google preparation behind startup recovery',()=>{
  const s=read('src/features/account/LibraryProfileContext.tsx'); const gate=s.indexOf('recoverLocalLibraryBeforeProfileBindingV1(guarded);');
  assert.ok(gate>=0 && gate<s.indexOf('ensureLocalLibraryProfileV1(guarded)') && gate<s.indexOf('prepareGoogleLibraryProfileV1(guarded, accountProfileId, choice)'));
  assert.match(s,/createLibraryStartupAdmissionControllerV1\(/);
  assert.match(s,/LIBRARY_STARTUP_/);
});
for(const name of ['MyList','Watched','ViewingActivity'])test(`${name} steady-state and explicit conflict resolution treat reservation denial as neutral`,()=>{
  const s=read(`src/features/account/${name}SteadyStateSync.tsx`); assert.equal((s.match(/if \(isPortableProfileTransitionReservedError\(error\)\) return;/g)||[]).length,2);
  assert.match(s,/if \(isPortableProfileTransitionReservedError\(error\)\) return;\s*reportGoogleDriveCloudFailure/);
});
for(const [name,count] of [['MyListEnrollmentPreflight',3],['WatchedSyncControl',2],['ViewingActivitySyncControl',2]])test(`${name} returns to previous state on admission denial`,()=>{
  const s=read(`src/features/settings/${name}.tsx`); assert.equal((s.match(/if \(isPortableProfileTransitionReservedError\(error\)\) \{\s*(?:if \(contextKeyRef\.current === (?:confirmedContextKey|restoreContextKey)\) )?setState\(state\);\s*return;/g)||[]).length,count);
});
test('journal recovery failure message does not recommend reinstall or clearing storage',()=>{
  const s=read('src/components/StorageUnavailableScreen.tsx'); assert.match(s,/errorCode\.startsWith\('LIBRARY_TRANSFER_'\)/); assert.match(s,/do not uninstall Orion or clear its app data/);
});

test('startup with a journal but missing ready manifest fails at the recovery boundary',()=>{
  const f=fixture(); write(f,1); f.map.delete('p8.libraryProfile.v1:manifest:local'); const before=[...f.map];
  assert.throws(()=>transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),/STARTUP_RECOVERY_FAILED/); assert.deepEqual([...f.map],before);
});
test('backend failure is surfaced as a recovery-specific error',()=>{
  assert.throws(()=>transfer.recoverLocalLibraryBeforeProfileBindingV1({get(){throw Error('fault')},set(){assert.fail()},remove(){assert.fail()}}),/STARTUP_RECOVERY_FAILED/);
});

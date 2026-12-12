'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const prior = require.extensions['.ts'];
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
let profiles, transfer, preparation, coordinator, disconnect, fence;
try {
  profiles = require('../src/features/library/libraryProfileStorage.ts');
  transfer = require('../src/features/library/libraryContinuityTransfer.ts');
  preparation = require('../src/features/library/librarySignOutPreparation.ts');
  coordinator = require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
  disconnect = require('../src/features/library/libraryCloudDisconnection.ts');
  fence = require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');
} finally { if(prior) require.extensions['.ts']=prior; else delete require.extensions['.ts']; }
const all = transfer.LIBRARY_TRANSFER_DOMAINS;
const prepare = preparation.prepareLibrarySignOutV1;
const execute = disconnect.executeLibraryCloudDisconnectionV1;
let fixtureId = 0;
function fixture(){
  const id = `synthetic-cloud-disconnect-${++fixtureId}`, otherId = `${id}-other`;
  const map = new Map(); let fault = null;
  const root = {get:k=>map.get(k)??null,set(k,v){if(fault) fault(k,v);map.set(k,v);},remove(k){if(fault)fault(k,null);map.delete(k);}};
  const local = profiles.ensureLocalLibraryProfileV1(root).storage;
  for(const x of [id,otherId]){profiles.prepareGoogleLibraryProfileV1(root,x);profiles.finalizeGoogleLibraryProfileV1(root,x);}
  const source = profiles.openReadyLibraryProfileV1(root,id).storage;
  const other = profiles.openReadyLibraryProfileV1(root,otherId).storage;
  source.set('saved','{"tv_12":{"id":12,"legacy":"retained"}}'); source.set('savedOrder','["tv_12"]');
  source.set('watched','{"tv_13":{"id":13}}'); source.set('history','[{"id":14}]'); source.set('progress','{"tv_14":{"time":23}}');
  other.set('saved','{"movie_999":{"id":999}}'); root.set('appearance','untouched');
  return {id,root,map,local,source,other,fault:f=>fault=f};
}
function request(f, selected=all, approved=null, overrides={}) {
  const events=[];
  return { events, ops: { profileId:f.id, isCurrent:()=>true,
    prepare:()=>{events.push('prepare');return prepare(f.root,f.id,selected,approved);},
    revoke:async()=>{events.push('revoke');for(const d of selected){const keys=d==='myList'?['saved','savedOrder']:d==='watched'?['watched']:['history','progress'];for(const k of keys)assert.equal(f.local.get(k),f.source.get(k));}}, ...overrides } };
}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
test('all domains copied and verified before revocation; active account and other account unchanged',async()=>{
  const f=fixture(),before=[...f.map],q=request(f);assert.deepEqual(await execute(q.ops),{kind:'disconnected',saved:true,lateChanges:false});
  assert.deepEqual(q.events,['prepare','revoke']);for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),f.source.get(k));
  for(const [k,v] of before)if(!k.startsWith('p8.libraryProfile.v1:data:local:'))assert.equal(f.map.get(k),v);
  // Disconnection is not identity retirement: the same account can sign out later.
  assert.equal(await coordinator.runExclusivePortableProfileCloudTransition(f.id,()=>42),42);
});
for(const [domain,keys] of Object.entries({myList:['saved','savedOrder'],watched:['watched'],viewingActivity:['history','progress']}))test(`copy ${domain} only without hiding or deleting any active account records`,async()=>{
  const f=fixture(),q=request(f,[domain]);assert.equal((await execute(q.ops)).kind,'disconnected');
  for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),keys.includes(k)?f.source.get(k):null);
});
test('disconnect without saving makes no library writes',async()=>{
  const f=fixture(),before=[...f.map],q=request(f,[]);assert.deepEqual(await execute(q.ops),{kind:'disconnected',saved:false,lateChanges:false});assert.deepEqual([...f.map],before);
});
test('existing independent local conflict returns review before revocation, explicit approval preserves recovery copy',async()=>{
  const f=fixture();f.local.set('saved','{"movie_8":{}}');f.local.set('savedOrder','["movie_8"]');const before=[...f.map],q=request(f);const review=await execute(q.ops);
  assert.equal(review.kind,'review');assert.deepEqual(review.plan.conflicts,['myList']);assert.deepEqual(q.events,['prepare']);assert.deepEqual([...f.map],before);
  const confirmed=request(f,all,review.plan);assert.equal((await execute(confirmed.ops)).kind,'disconnected');const j=JSON.parse(f.local.get('phase5.libraryContinuity.v1:journal'));assert.equal(j.before.saved,'{"movie_8":{}}');assert.equal(j.state,'committed');
});
test('stale approval returns a new review, never invokes revocation',async()=>{
  const f=fixture();f.local.set('watched','{"movie_8":{}}');const first=await execute(request(f).ops);assert.equal(first.kind,'review');
  f.source.set('watched','{"tv_9":{}}');const q=request(f,all,first.plan),next=await execute(q.ops);assert.equal(next.kind,'review');assert.equal(next.stale,true);assert.deepEqual(q.events,['prepare']);
});
test('failed preparation prevents native revoke and retains active account records',async()=>{
  const f=fixture(),before=[...f.map],q=request(f,all,null,{prepare:()=>{throw Error('synthetic fault');},revoke:async()=>assert.fail('revoked')});
  assert.match((await execute(q.ops)).message,/could not verify/);assert.deepEqual([...f.map],before);
});
test('native revocation rejection retains verified independent local copy, does not claim disconnected',async()=>{
  const f=fixture(),q=request(f,all,null,{revoke:async()=>{throw Error('native revoke failed');}});const result=await execute(q.ops);assert.equal(result.kind,'failed');assert.match(result.message,/verified independent local copy was retained/);for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),f.source.get(k));assert.equal(await coordinator.runPortableProfileCloudTransaction(f.id,()=>1),1);
});
test('native revocation rejection without saving leaves all libraries unchanged',async()=>{
  const f=fixture(),before=[...f.map],q=request(f,[],null,{revoke:async()=>{throw Error('native revoke failed');}});assert.equal((await execute(q.ops)).kind,'failed');assert.deepEqual([...f.map],before);
});
test('prior Cloud work drains; new work and duplicate transition rejected until native revoke settles',async()=>{
  const f=fixture(),gate=deferred(),native=deferred(),entered=deferred();const q=request(f,all,null,{revoke:async()=>{entered.resolve();await native.promise;}});
  const prior=coordinator.runPortableProfileCloudTransaction(f.id,async()=>{await gate.promise;f.source.set('watched','{"tv_777":{}}');});
  const pending=execute(q.ops);await assert.rejects(coordinator.runPortableProfileCloudTransaction(f.id,()=>assert.fail('unexpected Cloud admission')),coordinator.isPortableProfileTransitionReservedError);
  assert.deepEqual(q.events,[]);gate.resolve();await prior;await entered.promise;assert.equal(f.local.get('watched'),f.source.get('watched'));
  assert.equal((await execute(request(f).ops)).kind,'failed');await assert.rejects(coordinator.runPortableProfileCloudTransaction(f.id,()=>assert.fail('unexpected Cloud admission')),coordinator.isPortableProfileTransitionReservedError);
  native.resolve();assert.equal((await pending).kind,'disconnected');assert.equal(await coordinator.runPortableProfileCloudTransaction(f.id,()=>7),7);
});
test('account identity mismatch aborts before copying or revocation',async()=>{
  const f=fixture(),before=[...f.map],q=request(f,all,null,{isCurrent:()=>false});assert.equal((await execute(q.ops)).kind,'failed');assert.deepEqual(q.events,[]);assert.deepEqual([...f.map],before);
});
test('activity after the verified copy remains available in active account and is reported',async()=>{
  const f=fixture(),old=f.source.get('progress'),q=request(f,all,null,{revoke:async()=>{f.source.set('progress','{"tv_14":{"time":99}}');}});assert.deepEqual(await execute(q.ops),{kind:'disconnected',saved:true,lateChanges:true});assert.equal(f.local.get('progress'),old);assert.equal(f.source.get('progress'),'{"tv_14":{"time":99}}');
});
const read=p=>fs.readFileSync(path.resolve(__dirname,'../'+p),'utf8');
test('both account Cloud authorization and revocation use shared identity lifecycle guard; re-open waits before checking',()=>{
  const a=read('src/context/AccountContext.tsx'),s=read('src/features/settings/AccountSettingsContent.tsx');
  assert.match(a,/const runCloudAccountOperation = useCallback/);assert.match(a,/if \(!ordinaryAdmissionOpen\(\) \|\| lifecycleBusyRef\.current \|\| isLibraryRuntimeTransitionActiveV1\(expectedProfileId\)\s*\|\| isLibraryRuntimeTransitionActiveV1\(null\) \|\| !isCurrent\(\)\) throw new Error\('ORION_ACCOUNT_TRANSITION_BUSY'\)/);assert.match(a,/cloudOperationRef.current = pending/);assert.match(a,/finally \{\s*cloudOperationRef.current = null;\s*lifecycleBusyRef.current = false/);
  assert.match(s,/runCloudAccountOperation\(profile.accountId, async \(isCurrent\) => \{\s*if \(!admissionOpen\(\) \|\| !isCurrent\(\)\) throw Error\(\x27ORION_ACCOUNT_CHANGED\x27\);\s*await authorizeGoogleDriveAppData\(profile.email\)/);assert.match(s,/runCloudAccountOperation\(profile.accountId, async \(isCurrent\) =>/);assert.match(s,/void waitForCloudAccountOperation\(\)[\s\S]*?checkGoogleDriveAppDataAuthorization\(profile.email\)/);
});
test('Cloud mode reuses Orion dialog and explicit review; does not route through sign-out',()=>{
  const d=read('src/features/settings/LibrarySignOutDialog.tsx'),s=read('src/features/settings/AccountSettingsContent.tsx');assert.match(s,/disconnectCloud=\{revokeDrive\}/);assert.match(d,/disconnectCloud \? await disconnectCloud\(prepare,setStage\) : await signOut\(profileId, prepare,setStage\)/);assert.match(d,/Save & Disconnect/);assert.match(d,/Replace & Disconnect/);assert.match(d,/Disconnect Without Saving/);assert.match(d,/cloud-offline-outline/);assert.match(d,/your active account collections remain available/);
});
test('disconnection uses the existing revoke API, retains account identity, and never retires session or writes remote document',()=>{
  const s=read('src/features/library/libraryCloudDisconnection.ts'),ui=read('src/features/settings/AccountSettingsContent.tsx');assert.doesNotMatch(s,/retirePortableProfileCloudSession|clearAccountSession|clearGoogleCredentialState|GoogleDriveCloudProfileStore|\.write\(/);assert.match(ui,/await revokeGoogleDriveAppData\(profile.email\)/);assert.match(ui,/setDrivePhase\('ready'\);\s*setDriveFeedback\('revoke-error'\)/);assert.match(ui,/result.kind === 'disconnected'/);
});


test('Cloud disconnect fences both source and independent destination and reports deferred activity after copy', async () => {
  const f = fixture(), old = f.source.get('progress');
  const updated = '{"tv_14":{"time":99}}';
  const q = request(f, all, null, { revoke: async () => {
    assert.equal(fence.canWriteLibraryV1(f.id), false);
    assert.equal(fence.canWriteLibraryV1(null), false);
    assert.throws(() => fence.assertLibraryWriteAllowedV1(null), /LIBRARY_RUNTIME_TRANSITION_BUSY/);
    assert.equal(fence.deferLibraryWriteUntilTransitionReleasedV1(f.id, () => f.source.set('progress', updated)), true);
    assert.equal(f.source.get('progress'), old);
  } });
  assert.deepEqual(await execute(q.ops), { kind: 'disconnected', saved: true, lateChanges: true });
  assert.equal(f.local.get('progress'), old);
  assert.equal(f.source.get('progress'), updated);
  assert.equal(fence.canWriteLibraryV1(null), true);
});

test('Cloud disconnect reports replay failure without pretending successful revocation failed', async () => {
  const f = fixture(), originalWarn = console.warn;
  console.warn = () => {};
  try {
    const q = request(f, [], null, { revoke: async () => {
      assert.equal(fence.deferLibraryWriteUntilTransitionReleasedV1(f.id, () => { throw Error('synthetic persistence failure'); }), true);
    } });
    assert.deepEqual(await execute(q.ops), { kind: 'disconnected', saved: false, lateChanges: false, playbackSaveFailed: true });
    assert.equal(await coordinator.runPortableProfileCloudTransaction(f.id, () => 'active account'), 'active account');
  } finally { console.warn = originalWarn; }
});

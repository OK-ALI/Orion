'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const prior = require.extensions['.ts'];
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
let profiles, transfer, preparation, coordinator, persistence, fence;
try {
  profiles = require('../src/features/library/libraryProfileStorage.ts');
  transfer = require('../src/features/library/libraryContinuityTransfer.ts');
  preparation = require('../src/features/library/librarySignOutPreparation.ts');
  coordinator = require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
  persistence = require('../src/features/library/myListPersistence.ts');
  fence = require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');
} finally { if(prior) require.extensions['.ts']=prior; else delete require.extensions['.ts']; }
const all = transfer.LIBRARY_TRANSFER_DOMAINS;
const prepare = preparation.prepareLibrarySignOutV1;
const execute = preparation.executeLibrarySignOutTransitionV1;
let fixtureId = 0;
function fixture(){
  const id = `synthetic-signout-${++fixtureId}`, otherId = `${id}-other`;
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
function ops(f, selected=all, approved=null, overrides={}){
  const events=[]; let active=true;
  const request={profileId:f.id,isCurrent:()=>active,prepare:()=>{events.push('prepare');return prepare(f.root,f.id,selected,approved);},onSigningOut:()=>events.push('signing-out'),
    clearSession:async()=>{events.push('clear-session');for(const d of selected){const keys=d==='myList'?['saved','savedOrder']:d==='watched'?['watched']:['history','progress'];for(const k of keys)assert.equal(f.local.get(k),f.source.get(k));}},
    clearAuthorizationCache:async()=>{events.push('clear-cache');},clearCredentialState:async()=>{events.push('clear-credential');},
    onSessionRemovalFailed:m=>events.push(`failed:${m}`),onSignedOut:m=>{active=false;events.push(`signed-out:${m}`);},noSaveSessionFailureMessage:'nothing removed',...overrides};
  return {request,events};
}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
test('all three collections are saved and verified before secure session removal, without touching original or other account',async()=>{
  const f=fixture(),before=[...f.map],o=ops(f);
  assert.equal((await execute(o.request)).kind,'signed-out');
  assert.deepEqual(o.events.slice(0,5),['prepare','signing-out','clear-session','clear-cache','clear-credential']);
  for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),f.source.get(k));
  for(const [k,v] of before)if(!k.startsWith('p8.libraryProfile.v1:data:local:'))assert.equal(f.map.get(k),v);
  assert.match(o.events[5],/selected collections were saved/);
});
for(const [domain,keys] of Object.entries({myList:['saved','savedOrder'],watched:['watched'],viewingActivity:['history','progress']}))test(`only ${domain} is copied when individually selected`,async()=>{
  const f=fixture(),o=ops(f,[domain]);assert.equal((await execute(o.request)).kind,'signed-out');
  for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),keys.includes(k)?f.source.get(k):null);
});
test('explicit no-save does not modify any storage or cloud collection',async()=>{
  const f=fixture();f.local.set('saved','{"movie_7":{}}');const before=[...f.map],o=ops(f,[]);
  assert.equal((await execute(o.request)).kind,'signed-out');assert.deepEqual([...f.map],before);assert.match(o.events.at(-1),/were not copied/);
});
test('differing independent local library stops before authentication removal and requires exact replacement approval',async()=>{
  const f=fixture();f.local.set('saved','{"movie_8":{}}');f.local.set('savedOrder','["movie_8"]');const before=[...f.map],o=ops(f);
  const result=await execute(o.request);assert.equal(result.kind,'review');assert.deepEqual(result.plan.conflicts,['myList']);assert.deepEqual(o.events,['prepare']);assert.deepEqual([...f.map],before);
  const confirmed=ops(f,all,result.plan);assert.equal((await execute(confirmed.request)).kind,'signed-out');
  const journal=JSON.parse(f.local.get('phase5.libraryContinuity.v1:journal'));assert.equal(journal.before.saved,'{"movie_8":{}}');assert.equal(journal.state,'committed');
});
test('stale confirmed source or destination is reviewed again without clearing session',async()=>{
  const f=fixture();f.local.set('saved','{"movie_8":{}}');const first=await execute(ops(f).request);assert.equal(first.kind,'review');
  f.source.set('saved','{"tv_15":{}}');let before=[...f.map];let o=ops(f,all,first.plan);let review=await execute(o.request);
  assert.equal(review.kind,'review');assert.equal(review.stale,true);assert.deepEqual([...f.map],before);assert.deepEqual(o.events,['prepare']);
  f.local.set('watched','{"movie_9":{}}');before=[...f.map];o=ops(f,all,review.plan);review=await execute(o.request);assert.equal(review.kind,'review');assert.deepEqual(review.plan.conflicts,['myList','watched']);assert.deepEqual([...f.map],before);
});
test('empty selected account collection never silently replaces populated independent collection',async()=>{
  const f=fixture();f.source.remove('watched');f.local.set('watched','{"movie_1":{}}');const before=[...f.map];
  const result=await execute(ops(f,['watched']).request);assert.equal(result.kind,'review');assert.deepEqual(result.plan.conflicts,['watched']);assert.deepEqual([...f.map],before);
});
test('preservation storage failure prevents session removal and rolls back when backend permits',async()=>{
  const f=fixture();let injected=false;f.fault(k=>{if(!injected&&k.endsWith(':local:savedOrder')){injected=true;throw Error('synthetic I/O fault');}});
  const o=ops(f),r=await execute(o.request);assert.equal(r.kind,'failed');assert.deepEqual(o.events,['prepare']);
  for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),null);
  assert.equal(JSON.parse(f.local.get('phase5.libraryContinuity.v1:journal')).state,'rolled-back');assert.equal(coordinator.isPortableProfileCloudTransitionReserved(f.id),false);
});
test('persistent storage failure retains pending recovery and does not remove session',async()=>{
  const f=fixture();f.fault(k=>{if(k.endsWith(':local:savedOrder'))throw Error('persistent fault');});const o=ops(f);
  assert.equal((await execute(o.request)).kind,'failed');assert.deepEqual(o.events,['prepare']);
  f.fault(null);assert.equal(transfer.recoverLocalLibraryBeforeProfileBindingV1(f.root),'rolled-back');
});
test('failed secure sign-out retains verified copy and reopens synchronization without deleting account data',async()=>{
  const f=fixture(),o=ops(f,all,null,{clearSession:async()=>{throw Error('secure store fault');}});
  assert.equal((await execute(o.request)).kind,'failed');assert.match(o.events.at(-1),/verified local copy was retained/);
  for(const k of profiles.LEGACY_LIBRARY_KEYS)assert.equal(f.local.get(k),f.source.get(k));
  assert.equal(await coordinator.runPortableProfileCloudTransaction(f.id,()=>42),42);
  assert.equal(o.events.some(e=>e==='clear-cache'||e==='clear-credential'),false);
});
test('already admitted Cloud transactions drain; new work is denied; verified snapshot includes drained writes',async()=>{
  const f=fixture(),gate=deferred(),events=[];
  const active=coordinator.runPortableProfileCloudTransaction(f.id,async()=>{events.push('old-start');await gate.promise;f.source.set('watched','{"tv_777":{}}');events.push('old-finish');});
  const o=ops(f);const pending=execute(o.request);await assert.rejects(coordinator.runPortableProfileCloudTransaction(f.id,()=>assert.fail('late Cloud call ran')),e=>coordinator.isPortableProfileTransitionReservedError(e));
  assert.deepEqual(o.events,[]);gate.resolve();await active;assert.equal((await pending).kind,'signed-out');assert.deepEqual(events,['old-start','old-finish']);assert.equal(f.local.get('watched'),'{'+'"tv_777":{}}');
});
test('retired account cannot admit stale Cloud work after reservation releases; successful sign-in explicitly reactivates it',async()=>{
  const f=fixture();assert.equal((await execute(ops(f).request)).kind,'signed-out');
  await assert.rejects(coordinator.runPortableProfileCloudTransaction(f.id,()=>assert.fail('retired work ran')),e=>coordinator.isPortableProfileTransitionReservedError(e));
  await assert.rejects(coordinator.runExclusivePortableProfileCloudTransition(f.id,()=>assert.fail('retired transition ran')));
  coordinator.activatePortableProfileCloudSession(f.id);assert.equal(await coordinator.runPortableProfileCloudTransaction(f.id,()=>1),1);
});
test('account identity change while draining aborts preparation before any writes',async()=>{
  const f=fixture(),before=[...f.map],o=ops(f,all,null,{isCurrent:()=>false});assert.equal((await execute(o.request)).kind,'failed');assert.deepEqual(o.events,[]);assert.deepEqual([...f.map],before);
});
test('late native activity after verified cutoff remains in original account and is explicitly reported, not silently erased',async()=>{
  const f=fixture(),old=f.source.get('progress'),o=ops(f,all,null,{clearSession:async()=>{assert.equal(f.local.get('progress'),old);f.source.set('progress','{"tv_14":{"time":99}}');}});
  assert.equal((await execute(o.request)).kind,'signed-out');assert.equal(f.local.get('progress'),old);assert.equal(f.source.get('progress'),'{'+'"tv_14":{"time":99}}');assert.match(o.events.at(-1),/Later activity remains/);
});
test('authorization cleanup failure after successful secure removal is best effort, never revokes Drive',async()=>{
  const f=fixture(),o=ops(f,all,null,{clearAuthorizationCache:async()=>{throw Error('cache cleanup');},clearCredentialState:async()=>{throw Error('credential cleanup');}});
  assert.equal((await execute(o.request)).kind,'signed-out');assert.match(o.events.at(-1),/selected collections were saved/);
});
test('ordinary My List pair persistence retains legacy raw metadata and verifies both keys synchronously',()=>{
  const f=fixture(),raw={unrecognizedLegacyKey:{legacyPayload:'retain exactly'}};persistence.persistLocalMyListPairV1(f.source,raw,['unrecognizedLegacyKey']);assert.equal(f.source.get('saved'),JSON.stringify(raw));assert.equal(f.source.get('savedOrder'),'["unrecognizedLegacyKey"]');
});
test('ordinary pair persistence restores both prior raw keys if order write fails',()=>{
  const f=fixture(),old=[f.source.get('saved'),f.source.get('savedOrder')];let fired=false;f.fault(k=>{if(!fired&&k.endsWith(':savedOrder')){fired=true;throw Error('synthetic order fault');}});
  assert.throws(()=>persistence.persistLocalMyListPairV1(f.source,{x:{}},['x']),/order fault/);assert.deepEqual([f.source.get('saved'),f.source.get('savedOrder')],old);
});
const read=p=>fs.readFileSync(path.resolve(__dirname,'../'+p),'utf8');
test('the existing Disconnect Google row opens the new dialog and leaves Cloud revocation handler unchanged',()=>{
  const s=read('src/features/settings/AccountSettingsContent.tsx');assert.match(s,/onPress=\{\(\) => \{ if \(admissionOpen\(\)\) setShowLibrarySignOut\(true\); \}\}/);assert.match(s,/<LibrarySignOutDialog key=\{profile.accountId\}/);assert.match(s,/await revokeGoogleDriveAppData\(profile.email\)/);assert.doesNotMatch(s,/void signOut\(\)/);
});
test('sign-out dialog defaults to all domains, uses accessible checkboxes, locks dismissal while busy, and explicitly requests replacement',()=>{
  const s=read('src/features/settings/LibrarySignOutDialog.tsx');assert.match(s,/useState<LibraryTransferDomain\[\]>\(\[\.\.\.LIBRARY_TRANSFER_DOMAINS\]\)/);assert.match(s,/accessibilityRole="checkbox"/);assert.match(s,/if \(!busyRef.current\) onDismiss\(\)/);assert.match(s,/Replace & Sign Out/);assert.match(s,/Sign Out Without Saving/);assert.match(s,/collectionCounts\(review.destination, domain\)/);assert.match(s,/submit\(true, review\)/);
});
test('account context fences duplicate lifecycle actions and uses original secure session operations only',()=>{
  const s=read('src/context/AccountContext.tsx');assert.match(s,/if \(!ordinaryAdmissionOpen\(\) \|\| lifecycleBusyRef\.current \|\| isLibraryRuntimeTransitionActiveV1\(null\)\s*\|\| stateRef\.current\.phase === 'restoring' \|\| stateRef\.current\.profile\) return;/);assert.match(s,/if \(!registration \|\| !lifetime \|\| !priorBinding \|\| !profile \|\| profile\.accountId !== expectedProfileId/);assert.match(s,/!ordinaryAdmissionOpen\(\) \|\| lifecycleBusyRef\.current \|\| stateRef\.current\.phase !== 'signed-in'/);assert.match(s,/isLibraryRuntimeTransitionActiveV1\(null\) \|\| isLibraryRuntimeTransitionActiveV1\(expectedProfileId\)/);assert.match(s,/withRetirementPlaybackHandoffV1<LibrarySignOutResult>\(/);assert.match(s,/await handoff\.commitPrepared\(/);assert.match(s,/await clearAccountSession\(\)/);assert.match(s,/activatePortableProfileCloudSession\(profile.accountId\)/);assert.doesNotMatch(s,/revokeGoogleDriveAppData|mmkvStorageAdapter/);
});
test('My List toggle no longer schedules storage mutations inside a React updater',()=>{
  const s=read('src/context/LibraryContext.tsx');const start=s.indexOf('const toggleSave ='),end=s.indexOf('const replaceMyListFromSync',start),part=s.slice(start,end);
  assert.match(part,/persistLocalMyListPairV1\(storage, next, order\)/);assert.doesNotMatch(part,/setSavedOrder\(prev/);assert.match(part,/savedOrderRef.current = order/);
});


test('sign-out reports replay failure without claiming secure session removal failed', async () => {
  const f = fixture(), originalWarn = console.warn;
  console.warn = () => {};
  try {
    const o = ops(f, [], null, { clearSession: async () => {
      assert.equal(fence.deferLibraryWriteUntilTransitionReleasedV1(f.id, () => { throw Error('synthetic persistence failure'); }), true);
    } });
    assert.equal((await execute(o.request)).kind, 'signed-out');
    assert.equal(o.events.filter(e => e.startsWith('signed-out:')).length, 1);
    assert.match(o.events.at(-1), /Some recent playback activity could not be saved/);
    assert.equal(fence.canWriteLibraryV1(f.id), true);
    await assert.rejects(coordinator.runPortableProfileCloudTransaction(f.id, () => assert.fail('retired account admitted')));
  } finally { console.warn = originalWarn; }
});

test('coverage reflects exact current bytes across partial and previously unchecked collections', () => {
  const f = fixture();
  for (const key of ['saved','savedOrder','watched']) f.local.set(key,f.source.get(key));
  const read = () => preparation.readLibraryPreservationCoverageV1(f.root,f.id);
  const proof = read();
  assert.deepEqual(proof,{myList:'preserved',watched:'preserved',viewingActivity:'missing'});
  const before = [...f.map];
  assert.equal(prepare(f.root,f.id,[],null,proof).kind,'ready');
  assert.deepEqual([...f.map],before);
  assert.equal(prepare(f.root,f.id,['viewingActivity'],null,proof).kind,'ready');
  assert.deepEqual(read(),{myList:'preserved',watched:'preserved',viewingActivity:'preserved'});
  const settled = [...f.map];
  assert.equal(prepare(f.root,f.id,[],null,read()).saved,true);
  assert.deepEqual([...f.map],settled);
  assert.equal(f.other.get('saved'),'{"movie_999":{"id":999}}');
});

test('coverage rechecks changed playback and preserves local-only records for explicit review', () => {
  const f = fixture();
  for (const key of profiles.LEGACY_LIBRARY_KEYS) f.local.set(key,f.source.get(key));
  const read = () => preparation.readLibraryPreservationCoverageV1(f.root,f.id);
  const proof = read();
  f.source.set('progress','{"tv_14":{"time":99}}');
  const changed = [...f.map];
  const refreshed = prepare(f.root,f.id,[],null,proof);
  assert.equal(refreshed.kind,'coverage-changed');
  assert.equal(refreshed.coverage.viewingActivity,'different');
  assert.deepEqual([...f.map],changed);
  const review = prepare(f.root,f.id,['viewingActivity'],null,refreshed.coverage);
  assert.equal(review.kind,'review');
  assert.deepEqual(review.plan.conflicts,['viewingActivity']);
  assert.deepEqual([...f.map],changed);
  assert.equal(prepare(f.root,f.id,[],null,refreshed.coverage).kind,'ready');
  assert.deepEqual([...f.map],changed);
});

test('coverage rejects a missing profile and does not treat an unreadable saved collection as preserved', () => {
  const f = fixture(), read = () => preparation.readLibraryPreservationCoverageV1(f.root,f.id);
  assert.throws(() => preparation.readLibraryPreservationCoverageV1(f.root,'wrong-profile'));
  f.local.set('watched','bad-json'); f.source.set('watched','bad-json');
  const before=[...f.map];
  assert.throws(read,/LIBRARY_TRANSFER_INVALID_SNAPSHOT/);
  assert.deepEqual([...f.map],before);
});

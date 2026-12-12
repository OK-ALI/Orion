'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),crypto=require('node:crypto'),ts=require('typescript');
const shared=path.resolve(__dirname,'../../../packages/shared/src');
const typeModules=['portableProfile','portableMyList','portableWatchedSync','portableViewingActivity','portableViewingState'];
const sessionKey='orion.mobile.account.session.v1', receiptKey='orion.mobile.account.retirement.v1';
const target='fixture-A', connectedAt=1000, profile={schemaVersion:1,provider:'google',accountId:target,email:'a@example.invalid',connectedAt};
let values,calls,hook;
const secure={async getItemAsync(k){calls.push(['get',k]);return hook?hook('get',k,()=>values.get(k)??null):values.get(k)??null;},
  async setItemAsync(k,v){calls.push(['set',k]);const commit=()=>values.set(k,v);if(hook)await hook('set',k,commit);else commit();},
  async deleteItemAsync(k){calls.push(['delete',k]);values.delete(k);}};
let checkpoint,profiles,coordinator,runtime,transfer,receipt,handoff,engine,disconnect,signout,startup;
function load(){
for(const key of Object.keys(require.cache))if(key.startsWith(path.resolve(__dirname,'../src')+path.sep))delete require.cache[key];
const prior=require.extensions['.ts'],oldLoad=Module._load;
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
Module._load=function(request,parent,isMain){
  if(request==='react-native')return {Platform:{OS:'android'}};
  if(request==='expo-secure-store')return secure;
  if(request==='@orion/shared/types')return Object.assign({},...typeModules.map(n=>oldLoad(path.join(shared,'types',n+'.ts'),parent,isMain)));
  if(request.startsWith('@orion/shared/api/'))return oldLoad(path.join(shared,'api',request.slice('@orion/shared/api/'.length)+'.ts'),parent,isMain);
  if(request==='@orion/shared/sources')return oldLoad(path.join(shared,'sources/index.ts'),parent,isMain);
  if(request==='@orion/shared/cinema-block-rules')return oldLoad(path.join(shared,'../cinemaBlockRules.cjs'),parent,isMain);
  return oldLoad.apply(this,arguments);
};

try{
  handoff=require('../src/features/account/accountRetirementPlaybackHandoff.ts');
  engine=require('../src/features/library/libraryReconciliationLocal.ts');
  checkpoint=require('../src/features/account/accountRetirementCheckpoint.ts');
  profiles=require('../src/features/library/libraryProfileStorage.ts');
  coordinator=require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
  runtime=require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');
  transfer=require('../src/features/library/libraryContinuityTransfer.ts');
  receipt=require('../src/features/account/accountRetirementReceipt.ts');
  disconnect=require('../src/features/library/libraryCloudDisconnection.ts');
  signout=require('../src/features/library/librarySignOutPreparation.ts');
  startup=require('../src/features/account/accountRetirementStartup.ts');
}finally{Module._load=oldLoad;if(prior)require.extensions['.ts']=prior;else delete require.extensions['.ts'];}
}
const deferredKey='phase5.libraryReconciliation.v1:deferred-unresolved';
function fixture(){
  load(); values=new Map([[sessionKey,JSON.stringify(profile)]]);calls=[];hook=null;
  const map=new Map(),writes=[];let owned=true,notified=0,legacy=0;
  const root={get:k=>map.get(k)??null,set(k,v){writes.push(k);map.set(k,v);},remove(k){writes.push(k);map.delete(k);}};
  const local=profiles.ensureLocalLibraryProfileV1(root).storage;
  profiles.prepareGoogleLibraryProfileV1(root,target);profiles.finalizeGoogleLibraryProfileV1(root,target);
  const cached=profiles.openReadyLibraryProfileV1(root,target).storage;
  const port={root,profileId:target,connectedAt,assertOwnedIdentity(){if(!owned)throw Error('lost identity');},onRecoveryRequired(){notified++;}};
  const event=(scope=target,patch={})=>({eventId:'playback-event-001',profileId:scope,id:51,mediaType:'movie',title:'Fixture title',year:2025,season:null,episode:null,posterPath:'/poster.jpg',backdropPath:null,seriesTitle:null,episodeTitle:null,currentTime:30,duration:100,evidence:'native-video-event',sessionId:'verified-playback-session',sourceId:'source1',sourceVariant:null,completionVerified:false,observedAt:1000,...patch});
  const emit=(scope=target,patch={})=>runtime.deferLibraryWriteUntilTransitionReleasedV1(scope,()=>legacy++,()=>event(scope,patch));
  return {root,local,cached,port,map,writes,run:fn=>handoff.withRetirementPlaybackHandoffV1(port,fn),event,emit,notified:()=>notified,legacy:()=>legacy,loseIdentity(){owned=false;}};
}
const stored=s=>JSON.parse(s.get('history')||'[]');
test('TEST 08: Save & Disconnect with a retained populated Library allows verified Google retirement and idempotent startup',async()=>{
  const f=fixture();
  const watched=Object.fromEntries(Array.from({length:1780},(_,i)=>['movie_'+(i+1),{
    id:i+1,media_type:'movie',title:'Synthetic '+i,overview:'x'.repeat(1700),
  }]));
  const before=JSON.stringify(watched);
  f.cached.set('watched',before);
  let revoked=0;
  const playback=engine.createCloudDisconnectionPlaybackOwnerV1(f.root,target,()=>true,()=>assert.fail('Cloud copy requires recovery'));
  const cloud=await disconnect.executeLibraryCloudDisconnectionV1({
    profileId:target,isCurrent:()=>true,playback,
    prepare:()=>signout.prepareLibrarySignOutV1(f.root,target,['watched']),
    revoke:async()=>{revoked++;},
  });
  assert.deepEqual(cloud,{kind:'disconnected',saved:true,lateChanges:false});
  assert.equal(revoked,1);
  assert.equal(values.get(sessionKey),JSON.stringify(profile));
  assert.equal(f.local.get('watched'),before);
  const journal=transfer.observeLocalLibraryTransferV1(f.root).raw;
  assert.ok(2*before.length+journal.length>8_000_000);
  let removals=0;
  await f.run(async h=>{
    // The prior copy is identical, so a second Save must not overwrite the journal.
    assert.equal(signout.prepareLibrarySignOutV1(f.root,target,['watched']).kind,'ready');
    assert.equal(transfer.observeLocalLibraryTransferV1(f.root).raw,journal);
    await h.prepareCheckpoint();
    await h.commitPrepared(async()=>{removals++;await secure.deleteItemAsync(sessionKey);});
  });
  assert.equal(removals,1);
  assert.equal(values.has(sessionKey),false);
  assert.equal(values.has(receiptKey),false);
  assert.equal(f.notified(),0);
  const durable=[...f.map];
  await startup.recoverAccountRetirementBeforeBindingV1(f.root,null,null,()=>{});
  await startup.recoverAccountRetirementBeforeBindingV1(f.root,null,null,()=>{});
  assert.deepEqual([...f.map],durable);
  assert.equal(f.cached.get('watched'),before);
  assert.equal(f.local.get('watched'),before);
});
test('retirement handoff installs durable ownership before first fence publication and settles original scopes before receipt',async()=>{
  const f=fixture();let once=false;
  const unsub=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!once&&runtime.isLibraryRuntimeTransitionActiveV1(target)){once=true;assert.equal(f.emit(),true);}});
  try{await f.run(async h=>{assert(once);assert(f.root.get(deferredKey));assert.equal(stored(f.cached).length,0);assert.equal(f.emit(null,{eventId:'playback-event-002',id:52}),true);const r=await h.prepareCheckpoint();assert.equal(r.operationId,h.lease.operationId);assert.equal(f.root.get(deferredKey),null);assert.equal(stored(f.cached).length,1);assert.equal(stored(f.local).length,1);h.assertPrepared();assert.equal(f.legacy(),0);assert.equal(values.get(receiptKey),JSON.stringify(r));});}finally{unsub();}
  assert.equal(f.notified(),0);assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.equal(runtime.isLibraryRuntimeTransitionActiveV1(target),false);
  assert.deepEqual(calls.filter(x=>x[0]!=='get'),[['set',receiptKey]]);
});
test('review without checkpoint settles accepted playback but creates no retirement receipt',async()=>{const f=fixture();assert.equal(await f.run(h=>{assert.equal(f.emit(),true);return 'review';}),'review');assert.equal(stored(f.cached).length,1);assert.equal(f.root.get(deferredKey),null);assert(!values.has(receiptKey));assert.equal(f.legacy(),0);assert.equal(f.notified(),0);});
test('no playback produces no queue and prepared checkpoint stays valid only under lease',async()=>{const f=fixture();let check;await f.run(async h=>{assert.equal(f.root.get(deferredKey),null);await h.prepareCheckpoint();check=h.assertPrepared;check();assert(!('release' in h.lease));assert(!('flushDeferredWrites' in h.lease));});assert.throws(check);assert.equal(f.notified(),0);});
test('late event during secure receipt write invalidates actual seal and retains receipt',async()=>{const f=fixture();hook=(op,k,commit)=>{const r=commit();if(op==='set'&&k===receiptKey)assert.throws(()=>f.emit(target,{eventId:'playback-event-003'}),/DEFERRED_EVIDENCE_FAILED/);return r;};await assert.rejects(f.run(async h=>{await h.prepareCheckpoint();}));assert(values.has(receiptKey));assert(f.root.get(deferredKey));assert.equal(f.notified(),1);assert.equal(f.legacy(),0);assert.equal(values.get(sessionKey),JSON.stringify(profile));});
test('late event after receipt preparation blocks completion even if callback catches admission error',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{await h.prepareCheckpoint();assert.throws(()=>f.emit(),/DEFERRED_EVIDENCE_FAILED/);assert.throws(h.assertPrepared);}));assert.equal(f.notified(),1);assert(values.has(receiptKey));assert(f.root.get(deferredKey));assert.equal(f.legacy(),0);});
test('legacy callback never executes and prevents checkpoint preparation',async()=>{const f=fixture();let executed=false;await assert.rejects(f.run(async h=>{assert.throws(()=>runtime.deferLibraryWriteUntilTransitionReleasedV1(target,()=>{executed=true;}));await h.prepareCheckpoint();}));assert(!executed);assert(!values.has(receiptKey));assert.equal(f.notified(),1);});
test('wrong scope payload fails closed before receipt',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{assert.throws(()=>f.emit(target,{profileId:null}));await h.prepareCheckpoint();}));assert.equal(f.notified(),1);assert(!values.has(receiptKey));assert.equal(f.legacy(),0);});
test('existing receipt or unresolved evidence blocks detached handoff before work',async()=>{for(const key of [receiptKey,deferredKey]){const f=fixture();if(key===receiptKey)values.set(key,'{}');else f.root.set(key,'{}');let worked=false;await assert.rejects(f.run(()=>{worked=true;}));assert(!worked);assert.equal(key===receiptKey?values.get(key):f.root.get(key),'{}');assert.equal(runtime.isLibraryRuntimeTransitionActiveV1(target),false);}});
test('secure replacement generation refuses entry before any receipt or library write',async()=>{const f=fixture(),n=f.writes.length;values.set(sessionKey,JSON.stringify({...profile,connectedAt:1001}));await assert.rejects(f.run(()=>assert.fail('work called')));assert.equal(f.writes.length,n);assert(!values.has(receiptKey));});
test('identity lost while writing receipt preserves evidence and never removes session',async()=>{const f=fixture();hook=(op,k,commit)=>{const r=commit();if(op==='set'&&k===receiptKey)f.loseIdentity();return r;};await assert.rejects(f.run(h=>h.prepareCheckpoint()));assert(values.has(receiptKey));assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.equal(f.notified(),1);});
test('checkpoint mutation after preparation is detected before returning',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{await h.prepareCheckpoint();f.cached.set('sourceAffinityV1','[]');}));assert(values.has(receiptKey));assert.equal(f.cached.get('sourceAffinityV1'),'[]');assert.equal(f.notified(),1);});
test('receipt replacement after preparation is preserved and blocks handoff',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{await h.prepareCheckpoint();values.set(receiptKey,'replacement');}));assert.equal(values.get(receiptKey),'replacement');assert.equal(f.notified(),1);});
test('lost receipt acknowledgement preserves the secure receipt without session removal',async()=>{const f=fixture();hook=(op,k,commit)=>{const r=commit();if(op==='set'&&k===receiptKey)throw Error('ack lost');return r;};await assert.rejects(f.run(h=>h.prepareCheckpoint()));assert(values.has(receiptKey));assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.equal(f.notified(),1);});
test('exclusive coordinator refusal does not poison another transition or overwrite evidence',async()=>{const f=fixture();await coordinator.runExclusivePortableProfileCloudTransition(target,async()=>{await assert.rejects(f.run(()=>assert.fail('work called')));assert.equal(engine.classifyStartupReconciliationV1(f.root,target).state,'none');assert.equal(f.notified(),0);},[target,null]);await f.run(()=>{});assert.equal(f.notified(),0);});
test('approved copy cutover remains distinct from later playback in original account',async()=>{const f=fixture();f.cached.set('saved',JSON.stringify({movie_1:{id:1,media_type:'movie',title:'Title'}}));await f.run(async h=>{const plan=transfer.previewGoogleToLocalLibraryTransferV1(f.root,target,['myList','viewingActivity']);transfer.commitGoogleToLocalLibraryTransferV1(f.root,plan,plan.conflicts,'transfer-fixture-00001');assert(f.emit());await h.prepareCheckpoint();assert.equal(stored(f.cached).length,1);assert.equal(stored(f.local).length,0);assert.equal(f.cached.get('saved'),f.local.get('saved'));h.assertPrepared();});});
test('failed durable append cannot reach receipt preparation or legacy callback',async()=>{const f=fixture();const original=f.root.set;f.root.set=(k,v)=>{if(k===deferredKey)throw Error('storage failure');original(k,v);};await assert.rejects(f.run(async h=>{assert.throws(()=>f.emit());await h.prepareCheckpoint();}));assert(!values.has(receiptKey));assert.equal(f.legacy(),0);assert.equal(f.notified(),1);});
test('secure generation replacement after accepted activity blocks review release and retains queue',async()=>{const f=fixture();await assert.rejects(f.run(()=>{assert(f.emit());values.set(sessionKey,JSON.stringify({...profile,connectedAt:1001}));return 'review';}));assert(f.root.get(deferredKey));assert.equal(stored(f.cached).length,0);assert(!values.has(receiptKey));assert.equal(f.notified(),1);});
test('reentrant playback during sealing fails closed instead of accepting outside the immutable checkpoint',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{assert(f.emit());const original=f.root.set;let tried=false;f.root.set=(k,v)=>{original(k,v);if(k===deferredKey&&!tried){tried=true;assert.throws(()=>f.emit(target,{eventId:'playback-event-004'}));}};await h.prepareCheckpoint();}));assert(f.root.get(deferredKey));assert(!values.has(receiptKey));assert.equal(f.notified(),1);assert.equal(f.legacy(),0);});
test('expired detached handoff handles cannot latch or interfere with a later transition',async()=>{const f=fixture();let old;await f.run(h=>{old=h;return 'review';});await assert.rejects(old.prepareCheckpoint());assert.throws(old.assertPrepared);assert.equal(f.notified(),0);assert.equal(engine.classifyStartupReconciliationV1(f.root,target).state,'none');await f.run(()=>{});});
test('detected checkpoint mismatch irreversibly invalidates handoff even if callback restores bytes',async()=>{const f=fixture();await assert.rejects(f.run(async h=>{await h.prepareCheckpoint();f.cached.set('sourceAffinityV1','[]');assert.throws(h.assertPrepared);f.cached.remove('sourceAffinityV1');assert.throws(h.assertPrepared);}));assert(values.has(receiptKey));assert.equal(f.notified(),1);});

test('retirement seals newly admitted activity before the preservation cutover and can return to review without deleting', async () => {
  const f=fixture();
  assert.equal(signout.prepareLibrarySignOutV1(f.root,target,['viewingActivity']).kind,'ready');
  const coverage=signout.readLibraryPreservationCoverageV1(f.root,target);
  assert.equal(coverage.viewingActivity,'preserved');
  let once=false;
  const off=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!once&&runtime.isLibraryRuntimeTransitionActiveV1(target)){once=true;assert.equal(f.emit(),true);}});
  try {
    const outcome=await f.run(h=>{
      h.sealPlayback();
      return signout.prepareLibrarySignOutV1(f.root,target,[],null,coverage);
    });
    assert.equal(outcome.kind,'coverage-changed');
    assert.notEqual(outcome.coverage.viewingActivity,'preserved');
    assert.equal(stored(f.cached).length,1);
    assert.equal(stored(f.local).length,0);
    assert.equal(values.has(sessionKey),true);
    assert.equal(values.has(receiptKey),false);
  } finally {off();}
});

test('real-size retirement validates one checkpoint, bounds redundant journal reads and keeps exact copy', async () => {
  const f=fixture(), counts={};
  const title=(id)=>({id,media_type:'movie',title:'Synthetic '+id,overview:'A fixture synopsis. '.repeat(58)});
  const asDict=(n,base)=>Object.fromEntries(Array.from({length:n},(_,i)=>['movie_'+(base+i),title(base+i)]));
  const saved=asDict(226,1);
  const source={saved,savedOrder:Object.keys(saved),watched:asDict(1854,300),
    history:Array.from({length:102},(_,i)=>({id:i+4000,title:'Fixture history'})),progress:asDict(54,5000)};
  for (const [key,val] of Object.entries(source))f.cached.set(key,JSON.stringify(val));
  signout.prepareLibrarySignOutV1(f.root,target,transfer.LIBRARY_TRANSFER_DOMAINS);
  const preserved=signout.readLibraryPreservationCoverageV1(f.root,target);
  const snapshot=[...f.map];
  const baseGet=f.root.get;
  let journalReads=0;
  f.root.get=key=>{if(key.endsWith(':phase5.libraryContinuity.v1:journal'))journalReads++;return baseGet(key);};
  f.port.diagnostics={add(name,value=1){counts[name]=(counts[name]??0)+value;},stage(){}};
  await f.run(async h=>{
    h.sealPlayback();
    assert.equal(signout.prepareLibrarySignOutV1(f.root,target,[],null,preserved).kind,'ready');
    await h.prepareCheckpoint();
    h.assertPrepared();
    await h.commitPrepared(async()=>{h.assertPrepared();await secure.deleteItemAsync(sessionKey);});
  });
  assert.deepEqual([...f.map],snapshot);
  assert.equal(counts.captures,1);
  assert.equal(counts.journalDecodes,1);
  assert.ok(journalReads<160,'bounded exact journal reads across all secure boundaries');
  assert.equal(calls.filter(([op,key])=>op==='delete'&&key===sessionKey).length,1);
});

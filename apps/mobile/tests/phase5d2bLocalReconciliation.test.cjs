'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const Module=require('node:module');const ts=require('typescript');
const prior=require.extensions['.ts'], priorResolve=Module._resolveFilename;
const shared=path.resolve(__dirname,'../../../packages/shared/src');
// Load the actual shared source modules, not compiled or mocked sync algorithms.
// The narrowed type barrel exposes just the existing modules needed by these
// captured sources, independent of unrelated package exports.
const typeModules=['portableProfile','portableMyList','portableWatchedSync','portableViewingActivity','portableViewingState'];
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const actualLoad=Module._load;
Module._load=function(request,parent,isMain){if(request==='@orion/shared/types')return Object.assign({},...typeModules.map(n=>actualLoad(path.join(shared,'types',n+'.ts'),parent,isMain)));if(request.startsWith('@orion/shared/api/'))return actualLoad(path.join(shared,'api',request.slice('@orion/shared/api/'.length)+'.ts'),parent,isMain);return actualLoad.apply(this,arguments);};
let engine,profiles,plan,create,primary,previewMy,activityPreview,runtime,cloudCoordinator;
try{engine=require('../src/features/library/libraryReconciliationLocal.ts');profiles=require('../src/features/library/libraryProfileStorage.ts');({planPortableLibraryReconciliationV1:plan}=require(path.join(shared,'types/portableLibraryReconciliation.ts')));({createPortableProfileV3:create,PORTABLE_PROFILE_PRIMARY_KEY:primary}=require(path.join(shared,'types/portableProfile.ts')));({buildPortableMyListPreviewV1:previewMy}=require(path.join(shared,'types/portableMyList.ts')));activityPreview=require('../src/features/library/viewingStatePortableAdapter.ts');runtime=require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');cloudCoordinator=require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');}finally{Module._load=actualLoad;Module._resolveFilename=priorResolve;if(prior)require.extensions['.ts']=prior;else delete require.extensions['.ts'];}
const copy=x=>JSON.parse(JSON.stringify(x));const op='synthetic-local-operation-001';const slot='phase5.libraryReconciliation.v1:journal';const keys=['p8.myListSyncCheckpoint.v1:','p8.watchedSyncCheckpoint.v1:','p8.viewingActivitySyncCheckpoint.v1:'];
const rec=(value)=>({revision:1,updatedAt:5,updatedBy:'fixture',deletedAt:null,value});
function my(n){return {id:n,media_type:'movie',title:`Title ${n}`,poster_path:null,backdrop_path:null,year:'',overview:'local metadata'};}
function setMy(storage,n){storage.set('saved',JSON.stringify({[`movie_${n}`]:my(n)}));storage.set('savedOrder',JSON.stringify([`movie_${n}`]));}
function profileFromStorage(storage,id){const p=create(id,1);const raw=k=>JSON.parse(storage.get(k)??(['history','savedOrder'].includes(k)?'[]':'{}'));const m=previewMy(raw('saved'),raw('savedOrder'));for(const [k,v] of Object.entries(m.records))p.namespaces.myList.records[k]=rec(v);const w=activityPreview.buildMobilePortableWatchedPreviewV1(raw('watched'));for(const [k,v] of Object.entries(w.records))p.namespaces.watched.records[k]=rec(v);const a=activityPreview.buildMobilePortableViewingActivityPreviewV1({watched:raw('watched'),history:raw('history'),progress:raw('progress')});for(const n of ['history','progress'])for(const [k,v] of Object.entries(a[n]))p.namespaces[n].records[k]=rec(v);return p;}
function fixture(choice='merge'){
  const map=new Map();let fault=null,fence=true,writeMode='normal',readMode='normal',writes=0,reads=0,events=[];
  const root={get:k=>map.get(k)??null,set(k,v){if(fault)fault(k,v);map.set(k,v);events.push(k);},remove(k){if(fault)fault(k,null);map.delete(k);events.push(k);}};
  const local=profiles.ensureLocalLibraryProfileV1(root).storage;const target='target-B',otherId='other-account';
  for(const id of [target,otherId]){profiles.prepareGoogleLibraryProfileV1(root,id);profiles.finalizeGoogleLibraryProfileV1(root,id);}
  const cached=profiles.openReadyLibraryProfileV1(root,target).storage,other=profiles.openReadyLibraryProfileV1(root,otherId).storage;
  setMy(local,1);setMy(cached,2);setMy(other,999);root.set('appearance','unchanged');for(const k of keys){root.set(k+target,'old-'+k);root.set(k+otherId,'other-'+k);}
  const cloud=create(target,1);cloud.namespaces.myList.records.movie_3=rec({schemaVersion:1,mediaType:'movie',mediaId:3,title:'Title 3',posterPath:null,backdropPath:null,year:null,order:0});cloud.namespaces.future={unknown:true};let remote={state:'found',revisionTag:'etag-1',profile:cloud};
  const sources=()=>({local:{state:'found',profile:profileFromStorage(local,'independent')},cached:{state:'found',profile:profileFromStorage(cached,target)}});
  const store={async read(key){assert.equal(key,primary);reads++;if(readMode==='error')throw Error('offline');return {...copy(remote),remoteModifiedAt:null};},async write(key,req){assert.equal(key,primary);assert.equal(req.expectedRevisionTag,remote.revisionTag);assert.ok(root.get(slot));const j=JSON.parse(root.get(slot));assert.equal(j.phase,'cloud-pending');assert.equal(j.before.cached.saved,cached.get('saved'));assert.equal(j.before.independent.saved,local.get('saved'));writes++;if(writeMode==='conflict')return {state:'conflict',revisionTag:'different'};if(writeMode==='throw-before')throw Error('lost');remote={state:'found',revisionTag:'etag-new',profile:copy(req.profile)};if(writeMode==='throw-after')throw Error('lost');return {state:'written',revisionTag:'etag-new',remoteModifiedAt:null};}};
  const port={root,targetProfileId:target,store,assertFence(){if(!fence)throw Error('fence lost');},readLocalSources:sources};
  const snapshot=()=>engine.captureRawReconciliationEvidenceV1(root,target);
  const prepare=()=>{const input={targetProfileId:target,...sources(),cloud:copy(remote)};const p=plan(input,choice);assert.equal(p.state,'planned');return {input,approval:{targetProfileId:target,choice,inputEvidence:p.comparison.inputEvidence,replacementConfirmed:true},evidence:snapshot()};};
  const execute=(a=prepare())=>engine.executeLocalReconciliationV1(port,a.input,a.approval,a.evidence,op,'synthetic',20);
  return {root,local,cached,other,target,otherId,port,prepare,execute,snapshot,persisted:()=>[...map],get remote(){return remote;},set remote(v){remote=v;},get writes(){return writes;},get reads(){return reads;},get events(){return events;},set fault(v){fault=v;},set fence(v){fence=v;},set writeMode(v){writeMode=v;},set readMode(v){readMode=v;}};
}
function j(f){return JSON.parse(f.root.get(slot));}
function active(f){return JSON.parse(f.cached.get('savedOrder'));}
function cp(f){return keys.map(k=>f.root.get(k+f.target));}
function protectedData(f){return {local:f.local.get('saved'),other:f.other.get('saved'),appearance:f.root.get('appearance'),otherCheckpoints:keys.map(k=>f.root.get(k+f.otherId))};}
test('merge persists complete raw recovery before Cloud, then target only and all verified checkpoint records',async()=>{const f=fixture(),p=protectedData(f),a=f.prepare();assert.equal(await f.execute(a),'completed');assert.equal(f.writes,1);assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);assert.equal(JSON.parse(f.cached.get('saved')).movie_2.overview,'local metadata');assert.deepEqual(protectedData(f),p);assert.deepEqual(f.remote.profile.namespaces.future,{unknown:true});assert.equal(j(f).phase,'completed');assert.deepEqual(j(f).before,a.evidence);for(const raw of cp(f)){const x=JSON.parse(raw);assert.equal(x.profileId,f.target);assert.equal(x.schemaVersion,1);assert.ok(x.localSignature||x.localTruthSignature);assert.ok(x.cloudNamespaceSignature);}assert.deepEqual(cp(f),j(f).desired.checkpoints);});
test('replace local with Cloud makes zero Cloud writes and preserves independent raw library',async()=>{const f=fixture('replace-local-with-cloud'),p=protectedData(f);assert.equal(await f.execute(),'completed');assert.equal(f.writes,0);assert.deepEqual(active(f),['movie_3']);assert.deepEqual(protectedData(f),p);});
test('replace Cloud with local tombstones excluded titles and updates only target local',async()=>{const f=fixture('replace-cloud-with-local'),p=protectedData(f);assert.equal(await f.execute(),'completed');assert.deepEqual(active(f),['movie_1']);assert.ok(f.remote.profile.namespaces.myList.records.movie_2.deletedAt);assert.ok(f.remote.profile.namespaces.myList.records.movie_3.deletedAt);assert.deepEqual(protectedData(f),p);});
test('nonempty stale raw metadata changes invalidate the original confirmation',async()=>{const f=fixture(),a=f.prepare();const data=JSON.parse(f.cached.get('saved'));data.movie_2.overview='changed';f.cached.set('saved',JSON.stringify(data));await assert.rejects(f.execute(a),/STALE_RAW_EVIDENCE/);assert.equal(f.writes,0);assert.equal(f.root.get(slot),null);});
test('stale raw checkpoint prevents write before Cloud operation',async()=>{const f=fixture(),a=f.prepare();f.root.set(keys[1]+f.target,'new checkpoint');await assert.rejects(f.execute(a),/STALE_RAW_EVIDENCE/);assert.equal(f.writes,0);});
test('portable inputs must represent exact raw active collection truth',async()=>{const f=fixture(),a=f.prepare();a.input.local.profile.namespaces.myList.records={};const p=plan(a.input,'merge');a.approval.inputEvidence=p.comparison.inputEvidence;await assert.rejects(f.execute(a),/PORTABLE_RAW_MISMATCH/);assert.equal(f.writes,0);});
test('missing ready cache is not initialized implicitly',()=>{const f=fixture();assert.throws(()=>engine.captureRawReconciliationEvidenceV1(f.root,'never-connected'),/LIBRARY_PROFILE_NOT_READY/);});
test('explicit destructive confirmation still required',async()=>{const f=fixture('replace-cloud-with-local'),a=f.prepare();a.approval.replacementConfirmed=false;await assert.rejects(f.execute(a),/NOT_CONFIRMED/);assert.equal(f.writes,0);});
test('journal storage failure before submission cannot touch Cloud or library',async()=>{const f=fixture(),a=f.prepare();f.fault=k=>{if(k===slot)throw Error('disk fault');};await assert.rejects(f.execute(a),/disk fault/);assert.equal(f.writes,0);assert.deepEqual(f.snapshot(),a.evidence);});
test('Cloud conditional conflict leaves journal and original raw data',async()=>{const f=fixture(),a=f.prepare();f.writeMode='conflict';assert.equal(await f.execute(a),'cloud-conflict');assert.equal(f.writes,1);assert.deepEqual(f.snapshot(),a.evidence);assert.equal(j(f).phase,'cloud-pending');assert.equal(await engine.resumeLocalReconciliationV1(f.port),'recovery-required');assert.equal(f.writes,1);});
test('lost response after successful submission can complete from exact readback',async()=>{const f=fixture();f.writeMode='throw-after';assert.equal(await f.execute(),'completed');assert.equal(f.writes,1);});
test('uncertain response with original Cloud still observed never replays or applies local',async()=>{const f=fixture(),a=f.prepare();f.writeMode='throw-before';assert.equal(await f.execute(a),'recovery-required');assert.equal(await engine.resumeLocalReconciliationV1(f.port),'recovery-required');assert.equal(f.writes,1);assert.deepEqual(f.snapshot(),a.evidence);});
test('partial five-key application is resumable only when each byte matches before or after',async()=>{const f=fixture(),a=f.prepare();let once=true;f.fault=k=>{if(once&&k.endsWith(':savedOrder')){once=false;throw Error('simulated interruption');}};await assert.rejects(f.execute(a),/simulated interruption/);assert.equal(j(f).phase,'local-pending');assert.deepEqual(cp(f),a.evidence.checkpoints);f.fault=null;assert.equal(await engine.resumeLocalReconciliationV1(f.port),'completed');assert.equal(f.writes,1);assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);});
test('unexpected local write after interrupted local commit is not overwritten',async()=>{const f=fixture();f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('interrupted');};await assert.rejects(f.execute(),/interrupted/);f.fault=null;f.cached.set('savedOrder','["movie_777"]');assert.equal(j(f).phase,'local-pending');await assert.rejects(engine.resumeLocalReconciliationV1(f.port),/RECOVERY_CONFLICT/);assert.equal(f.cached.get('savedOrder'),'["movie_777"]');assert.equal(f.writes,1);});
test('partial checkpoint write is journaled and resumes without another remote write',async()=>{const f=fixture();f.fault=k=>{if(k===keys[1]+f.target)throw Error('checkpoint interrupted');};await assert.rejects(f.execute(),/checkpoint interrupted/);assert.equal(j(f).phase,'checkpoints-pending');assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);f.fault=null;assert.equal(await engine.resumeLocalReconciliationV1(f.port),'completed');assert.equal(f.writes,1);assert.deepEqual(cp(f),j(f).desired.checkpoints);});
test('Cloud divergence after interruption blocks local resume',async()=>{const f=fixture();f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('interrupted');};await assert.rejects(f.execute(),/interrupted/);f.fault=null;const remote=copy(f.remote);remote.profile.revision++;remote.revisionTag='changed';f.remote=remote;const before=f.snapshot();assert.equal(await engine.resumeLocalReconciliationV1(f.port),'recovery-required');assert.deepEqual(f.snapshot(),before);assert.equal(f.writes,1);});
test('corrupt journal and foreign account cannot initiate a recovery read',async()=>{const f=fixture();f.root.set(slot,'invalid');await assert.rejects(engine.resumeLocalReconciliationV1(f.port),/INVALID_JOURNAL/);assert.equal(f.reads,0);const g=fixture();await g.execute();const reads=g.reads;await assert.rejects(engine.resumeLocalReconciliationV1({...g.port,targetProfileId:g.otherId}),/INVALID_JOURNAL/);assert.equal(g.reads,reads);});
test('completed journal is retained and cannot replay or authorize another transaction',async()=>{const f=fixture();await f.execute();const reads=f.reads;f.cached.set('savedOrder','["movie_2"]');assert.equal(await engine.resumeLocalReconciliationV1(f.port),'already-completed');assert.equal(f.cached.get('savedOrder'),'["movie_2"]');assert.equal(f.reads,reads);await assert.rejects(f.execute(),/JOURNAL_RETAINED/);assert.equal(f.writes,1);});
test('writer fence loss after Cloud response prevents local application',async()=>{const f=fixture(),a=f.prepare(),write=f.port.store.write;f.port.store.write=async(...args)=>{const r=await write(...args);f.fence=false;return r;};assert.equal(await f.execute(a),'recovery-required');assert.deepEqual(f.snapshot(),a.evidence);assert.equal(f.writes,1);f.fence=true;assert.equal(await engine.resumeLocalReconciliationV1(f.port),'completed');});
test('nonportable local-only activity requires review before merge rather than silently removing it',async()=>{const f=fixture();f.local.set('history','[{"id":8,"media_type":"movie","title":"unverified"}]');await assert.rejects(f.execute(),/NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED/);assert.equal(f.writes,0);assert.equal(f.root.get(slot),null);});
test('Watched and Viewing Activity are materialized with existing adapters and exact checkpoint truth',async()=>{const f=fixture();f.local.set('watched',JSON.stringify({movie_8:{id:8,media_type:'movie',title:'Watched'}}));f.cached.set('history',JSON.stringify([{id:9,media_type:'movie',title:'History',lastPlayedAt:10,portableVerified:true,poster_path:null,backdrop_path:null}]));f.cached.set('progress',JSON.stringify({movie_9:{schemaVersion:3,key:'movie_9',mediaIdentity:{id:9,mediaType:'movie',title:'History',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:10,duration:100,percent:10,portableVerified:true,startedAt:5,lastPlayedAt:10}}));assert.equal(await f.execute(),'completed');assert.ok(JSON.parse(f.cached.get('watched')).movie_8);assert.equal(JSON.parse(f.cached.get('history'))[0].id,9);assert.equal(JSON.parse(f.cached.get('progress')).movie_9.currentTime,10);assert.ok(JSON.parse(cp(f)[2]).localTruthSignature.includes('movie_9'));});
test('existing checkpoint prefixes and record field contracts match the three production loaders',()=>{for(const [i,name] of ['myListSyncCheckpoint','watchedSyncCheckpoint','viewingActivitySyncCheckpoint'].entries()){const s=fs.readFileSync(path.resolve(__dirname,'../src/features/account',name+'.ts'),'utf8');assert.ok(s.includes(keys[i]));assert.ok(s.includes(i===0?'localSignature':'localTruthSignature'));assert.ok(s.includes('cloudNamespaceSignature'));}});
test('late local metadata change after conditional submission is retained and never overwritten',async()=>{const f=fixture(),a=f.prepare(),write=f.port.store.write;f.port.store.write=async(...args)=>{const r=await write(...args);const d=JSON.parse(f.cached.get('saved'));d.movie_2.overview='late update';f.cached.set('saved',JSON.stringify(d));return r;};assert.equal(await f.execute(a),'recovery-required');assert.equal(f.writes,1);await assert.rejects(engine.resumeLocalReconciliationV1(f.port),/STALE_RAW_EVIDENCE/);assert.equal(JSON.parse(f.cached.get('saved')).movie_2.overview,'late update');assert.deepEqual(cp(f),a.evidence.checkpoints);});
test('changed Cloud revision rejects stale approval before any journal or data write',async()=>{const f=fixture(),a=f.prepare();const r=copy(f.remote);r.revisionTag='new revision';f.remote=r;await assert.rejects(f.execute(a),/STALE_APPROVAL/);assert.equal(f.root.get(slot),null);assert.equal(f.writes,0);assert.deepEqual(f.snapshot(),a.evidence);});
test('same-target retained playback evidence survives merge of a new independent history record',async()=>{const f=fixture();f.cached.set('history',JSON.stringify([{id:9,media_type:'movie',title:'History',lastPlayedAt:10,evidence:'native-video-event',sessionId:'original-session',sourceId:'original-source',poster_path:null,backdrop_path:null}]));f.local.set('history',JSON.stringify([{id:10,media_type:'movie',title:'New history',lastPlayedAt:15,evidence:'native-video-event',sessionId:'other-session',sourceId:'other-source',poster_path:null,backdrop_path:null}]));assert.equal(await f.execute(),'completed');const h=JSON.parse(f.cached.get('history'));assert.equal(h.find(x=>x.id===9).sessionId,'original-session');assert.equal(h.find(x=>x.id===9).sourceId,'original-source');assert.equal(h.find(x=>x.id===10).sessionId,null);assert.equal(h.find(x=>x.id===10).sourceId,null);});

// Phase 5D.3A.2A: only classification; no recovery action or Cloud port.
function classify(f,target=f.target,expected) {
  const before=f.events.length,reads=f.reads,writes=f.writes,retained=f.root.get(slot);
  const result=engine.classifyStartupReconciliationV1({get:k=>f.root.get(k)},target);
  assert.deepEqual(result,expected);assert.equal(f.events.length,before);assert.equal(f.reads,reads);assert.equal(f.writes,writes);assert.equal(f.root.get(slot),retained);
}
test('startup classification: empty slot allows normal startup decision without identity or writes',()=>{const f=fixture();classify(f,null,{state:'none'});});
test('startup classification: malformed or structurally invalid journal fails closed',()=>{const f=fixture();for(const value of ['','null','{}','not json','{"schemaVersion":2}']){f.root.set(slot,value);classify(f,f.target,{state:'blocked',reason:'invalid-journal'});}});
test('startup classification: storage read error never becomes no journal',()=>{assert.deepEqual(engine.classifyStartupReconciliationV1({get(){throw Error('private detail');}},null),{state:'blocked',reason:'storage-unavailable'});});
test('startup classification: cloud-pending remains read-only and requires fresh Cloud truth',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();classify(f,f.target,{state:'cloud-verification-required',phase:'cloud-pending'});});
test('startup classification: unknown identity and different account never inspect library storage',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();for(const [target,reason] of [[null,'identity-required'],[' target-B ','identity-required'],[f.otherId,'wrong-account']]){assert.deepEqual(engine.classifyStartupReconciliationV1({get:k=>{assert.ok([slot,'phase5.libraryReconciliation.v1:deferred-unresolved'].includes(k));return f.root.get(k);}},target),{state:'blocked',reason});}});
test('startup classification: changed raw original is a conflict, not permission to resume',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();f.local.set('savedOrder','["movie_5"]');classify(f,f.target,{state:'blocked',reason:'local-conflict'});});
test('startup classification: interrupted local application accepts only before or after bytes',async()=>{const f=fixture();f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('interrupt');};await assert.rejects(f.execute(),/interrupt/);f.fault=null;classify(f,f.target,{state:'cloud-verification-required',phase:'local-pending'});f.cached.set('savedOrder','["movie_777"]');classify(f,f.target,{state:'blocked',reason:'local-conflict'});});
test('startup classification: interrupted checkpoint phase requires compatible checkpoints',async()=>{const f=fixture();f.fault=k=>{if(k===keys[1]+f.target)throw Error('interrupt');};await assert.rejects(f.execute(),/interrupt/);f.fault=null;classify(f,f.target,{state:'cloud-verification-required',phase:'checkpoints-pending'});f.root.set(keys[1]+f.target,'unexpected');classify(f,f.target,{state:'blocked',reason:'local-conflict'});});
test('startup classification: completed journal is retained despite legitimate later changes',async()=>{const f=fixture();await f.execute();f.cached.set('savedOrder','["movie_2"]');classify(f,f.target,{state:'completed-retained'});classify(f,f.otherId,{state:'blocked',reason:'wrong-account'});});
test('startup classification: tampered desired evidence is invalid even with matching account',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();const journal=j(f);journal.desired.after.savedOrder='[]';f.root.set(slot,JSON.stringify(journal));classify(f,f.target,{state:'blocked',reason:'invalid-journal'});});
test('startup classification: missing or unreadable ready library does not initialize it',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();const events=f.events.length;const result=engine.classifyStartupReconciliationV1({get:k=>k===slot?f.root.get(k):null},f.target);assert.deepEqual(result,{state:'blocked',reason:'local-evidence-unavailable'});assert.equal(f.events.length,events);});
test('startup classification: journal changed during observation cannot authorize a decision',async()=>{const f=fixture();f.writeMode='throw-before';await f.execute();let reads=0;const result=engine.classifyStartupReconciliationV1({get:k=>k===slot&&++reads>1?null:f.root.get(k)},f.target);assert.deepEqual(result,{state:'blocked',reason:'journal-changed'});});

// Phase 5D.3A.2B: execute only a previously approved journal, with the real
// transaction coordinator and local writer fence. The caller's startup gate
// is deliberately separate: no React provider is mounted by this adapter.
const tickStartup = () => new Promise(resolve => setImmediate(resolve));
function startupPort(f) {
  let identity=f.target, closed=true, sessionValid=true;
  const port={root:f.root,assertStartupAdmissionClosed(){if(!closed)throw Error('gate open');},
    getVerifiedTargetProfileId(){if(!sessionValid)throw Error('session retired');return identity;},
    readCloudForTarget(id,key){assert.equal(id,f.target);assert.equal(key,primary);return f.port.store.read(key);}};
  return {port,run:()=>engine.recoverStartupReconciliationV1(port),set identity(v){identity=v;},set closed(v){closed=v;},set sessionValid(v){sessionValid=v;}};
}
async function pendingStartup(f, mode='throw-after') {
  f.writeMode=mode;const write=f.port.store.write;f.port.store.write=async(...args)=>{try{return await write(...args);}finally{f.readMode='error';}};try{assert.equal(await f.execute(),'recovery-required');}finally{f.port.store.write=write;f.readMode='normal';}assert.equal(j(f).phase,'cloud-pending');
}
// Recreate the recovery module and both in-memory coordinators. Preserve only
// persisted storage bytes and the simulated remote document across this boundary.
// This is a process-restart simulation, not a physical Android process kill.
function freshStartupRuntime() {
  const ids=['../src/features/library/libraryReconciliationLocal.ts','../src/features/library/libraryRuntimeTransitionCoordinator.ts','../src/features/account/portableProfileCloudTransactionCoordinator.ts'].map(p=>require.resolve(p));
  const saved=ids.map(id=>require.cache[id]);
  const oldTS=require.extensions['.ts'],oldLoad=Module._load;
  require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
  Module._load=function(request,parent,isMain){if(request==='@orion/shared/types')return Object.assign({},...typeModules.map(n=>oldLoad(path.join(shared,'types',n+'.ts'),parent,isMain)));if(request.startsWith('@orion/shared/api/'))return oldLoad(path.join(shared,'api',request.slice('@orion/shared/api/'.length)+'.ts'),parent,isMain);return oldLoad.apply(this,arguments);};
  try { for(const id of ids)delete require.cache[id];const [e,r,c]=ids.map(id=>require(id));return {engine:e,runtime:r,cloudCoordinator:c}; }
  finally {Module._load=oldLoad;if(oldTS)require.extensions['.ts']=oldTS;else delete require.extensions['.ts'];ids.forEach((id,i)=>{if(saved[i])require.cache[id]=saved[i];else delete require.cache[id];});}
}
function rebootStartup(f, bytes=f.persisted()) {
  const fresh=freshStartupRuntime(),map=new Map(bytes),events=[];
  let fault=null,identity=f.target,closed=true,sessionValid=true;
  const root={get:k=>map.get(k)??null,set(k,v){fault?.('before',k,v);map.set(k,v);events.push(k);fault?.('after',k,v);},remove(k){fault?.('before',k,null);map.delete(k);events.push(k);fault?.('after',k,null);}};
  const port={root,assertStartupAdmissionClosed(){if(!closed)throw Error('gate open');},getVerifiedTargetProfileId(){if(!sessionValid)throw Error('session retired');return identity;},readCloudForTarget(id,key){assert.equal(id,f.target);assert.equal(key,primary);return f.port.store.read(key);}};
  return {...fresh,root,port,events,persisted:()=>[...map],run:()=>fresh.engine.recoverStartupReconciliationV1(port),snapshot:()=>fresh.engine.captureRawReconciliationEvidenceV1(root,f.target),set fault(v){fault=v;},set identity(v){identity=v;},set closed(v){closed=v;},set sessionValid(v){sessionValid=v;}};
}
const blockedStartup = reason => ({state:'blocked',reason});
const readyStartup = reason => ({state:'ready',reason});
test('startup recovery: absent journal allows admission decision without Cloud or mutation',async()=>{const f=fixture(),s=startupPort(f),count=f.events.length;s.identity=null;assert.deepEqual(await s.run(),readyStartup('no-journal'));assert.equal(f.events.length,count);assert.equal(f.reads,0);assert.equal(f.writes,0);});
test('startup recovery: completed journal is retained without remote replay or local rollback',async()=>{const f=fixture();await f.execute();f.cached.set('savedOrder','["movie_2"]');const raw=f.root.get(slot),before=f.events.length,reads=f.reads;assert.deepEqual(await startupPort(f).run(),readyStartup('completed-retained'));assert.equal(f.root.get(slot),raw);assert.equal(f.events.length,before);assert.equal(f.reads,reads);assert.equal(f.writes,1);});
test('startup recovery: invalid journal, unknown identity and wrong account are blocked before Cloud',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const raw=f.root.get(slot),reads=f.reads,events=f.events.length;s.identity=null;assert.deepEqual(await s.run(),blockedStartup('identity-required'));s.identity=f.otherId;assert.deepEqual(await s.run(),blockedStartup('wrong-account'));assert.equal(f.events.length,events);assert.equal(f.root.get(slot),raw);s.identity=f.target;f.root.set(slot,'{');assert.deepEqual(await s.run(),blockedStartup('invalid-journal'));assert.equal(f.root.get(slot),'{');assert.equal(f.reads,reads);assert.equal(f.writes,1);});
test('startup recovery: caller admission barrier is required even for an empty journal',async()=>{const f=fixture(),s=startupPort(f);s.closed=false;let reads=0;s.port.root={get(){reads++;return null;},set(){assert.fail('write');},remove(){assert.fail('remove');}};assert.deepEqual(await s.run(),blockedStartup('startup-admission-not-closed'));assert.equal(reads,0);});
test('startup recovery: desired Cloud truth is read under real local and account fences; never resubmits Cloud write',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const before=protectedData(f),reads=f.reads;let inspected=false;const read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{inspected=true;assert.equal(runtime.canWriteLibraryV1(null),false);assert.equal(runtime.canWriteLibraryV1(f.target),false);assert.equal(runtime.canWriteLibraryV1(f.otherId),true);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),true);await assert.rejects(cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>assert.fail('sync admitted')),/PORTABLE_PROFILE_TRANSITION_RESERVED/);assert.equal(await cloudCoordinator.runPortableProfileCloudTransaction(f.otherId,()=>42),42);return read(...args);};assert.deepEqual(await s.run(),readyStartup('recovered'));assert.ok(inspected);assert.equal(f.reads,reads+1);assert.equal(f.writes,1);assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);assert.deepEqual(protectedData(f),before);assert.equal(j(f).phase,'completed');assert.deepEqual(cp(f),j(f).desired.checkpoints);assert.equal(runtime.canWriteLibraryV1(null),true);assert.equal(runtime.canWriteLibraryV1(f.target),true);});
test('startup recovery: original Cloud truth is not proof of rollback or permission to retry',async()=>{const f=fixture();await pendingStartup(f,'throw-before');const before=f.snapshot(),raw=f.root.get(slot);assert.deepEqual(await startupPort(f).run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(f.snapshot(),before);assert.equal(f.root.get(slot),raw);assert.equal(f.writes,1);});
test('startup recovery: offline Cloud retains exact pending evidence and releases attempt lease only',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);f.readMode='error';const before=f.snapshot(),raw=f.root.get(slot);assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(f.snapshot(),before);assert.equal(f.root.get(slot),raw);assert.equal(f.writes,1);assert.equal(runtime.canWriteLibraryV1(null),true);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),false);s.port.assertStartupAdmissionClosed();});
test('startup recovery: diverged Cloud is blocked and local data stays untouched',async()=>{const f=fixture();await pendingStartup(f);const remote=copy(f.remote);remote.profile.revision++;remote.revisionTag='diverged';f.remote=remote;const before=f.snapshot(),raw=f.root.get(slot);assert.deepEqual(await startupPort(f).run(),blockedStartup('cloud-unconfirmed'));assert.equal(f.root.get(slot),raw);assert.deepEqual(f.snapshot(),before);assert.equal(f.writes,1);});
test('startup recovery: partially applied local keys resume only after desired truth verification',async()=>{const f=fixture();f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('interrupted');};await assert.rejects(f.execute(),/interrupted/);f.fault=null;assert.equal(j(f).phase,'local-pending');assert.deepEqual(await startupPort(f).run(),readyStartup('recovered'));assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);assert.equal(f.writes,1);assert.equal(j(f).phase,'completed');});
test('startup recovery: partial checkpoints complete without submitting another Cloud write',async()=>{const f=fixture();f.fault=k=>{if(k===keys[1]+f.target)throw Error('interrupted');};await assert.rejects(f.execute(),/interrupted/);f.fault=null;assert.equal(j(f).phase,'checkpoints-pending');assert.deepEqual(await startupPort(f).run(),readyStartup('recovered'));assert.deepEqual(cp(f),j(f).desired.checkpoints);assert.equal(f.writes,1);});
test('startup recovery: local conflict blocks before Cloud inspection',async()=>{const f=fixture();await pendingStartup(f);f.local.set('savedOrder','["movie_777"]');const reads=f.reads,raw=f.root.get(slot),before=f.snapshot();assert.deepEqual(await startupPort(f).run(),blockedStartup('local-conflict'));assert.equal(f.reads,reads);assert.deepEqual(f.snapshot(),before);assert.equal(f.root.get(slot),raw);});
test('startup recovery: account change or same-ID session invalidation during Cloud read blocks local application',async()=>{for(const change of [s=>{s.identity='other-account';},s=>{s.sessionValid=false;}]){const f=fixture(),s=startupPort(f);await pendingStartup(f);const raw=f.root.get(slot),before=f.snapshot(),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);change(s);return response;};assert.deepEqual(await s.run(),blockedStartup('identity-changed'));assert.equal(f.root.get(slot),raw);assert.deepEqual(f.snapshot(),before);assert.equal(f.writes,1);assert.equal(runtime.canWriteLibraryV1(null),true);}});
test('startup recovery: queue drains first and changed journal during drainage cannot authorize another operation',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const reads=f.reads;let release,entered=false;const wait=new Promise(resolve=>{release=resolve;});const previous=cloudCoordinator.runPortableProfileCloudTransaction(f.target,async()=>{entered=true;await wait;});await tickStartup();assert.ok(entered);const attempt=s.run();await tickStartup();assert.equal(f.reads,reads);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),true);const altered=j(f);altered.operationId='different-operation-1234';f.root.set(slot,JSON.stringify(altered));release();await previous;assert.deepEqual(await attempt,blockedStartup('journal-changed'));assert.equal(f.reads,reads);assert.deepEqual(j(f),altered);assert.equal(f.writes,1);});
test('startup recovery: concurrent attempts cannot share the same runtime lease or repeat the Cloud read',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);let release,entered;const seen=new Promise(resolve=>{entered=resolve;}),wait=new Promise(resolve=>{release=resolve;});const read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{entered();await wait;return read(...args);};const first=s.run();await seen;try{assert.deepEqual(await startupPort(f).run(),blockedStartup('transition-unavailable'));}finally{release();}assert.deepEqual(await first,readyStartup('recovered'));assert.equal(f.writes,1);});
test('startup recovery: interrupted storage write retains journal and returns blocked; explicit retry can finish',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('private disk detail');};assert.deepEqual(await s.run(),blockedStartup('recovery-failed'));assert.equal(j(f).phase,'local-pending');assert.equal(f.writes,1);f.fault=null;assert.deepEqual(await s.run(),readyStartup('recovered'));assert.equal(f.writes,1);});
test('startup recovery: deferred replay failure cannot be reported as admission-ready',async()=>{const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('private replay detail');}));return read(...args);};const originalWarn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}finally{console.warn=originalWarn;}assert.equal(JSON.parse(s.root.get(slot)).phase,'completed');assert.equal(f.writes,1);});
test('startup recovery: loss of caller admission protection during Cloud read prevents durable writes',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const before=f.snapshot(),raw=f.root.get(slot),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);s.closed=false;return response;};assert.deepEqual(await s.run(),blockedStartup('startup-admission-not-closed'));assert.deepEqual(f.snapshot(),before);assert.equal(f.root.get(slot),raw);assert.equal(f.writes,1);});
test('startup recovery: exact completed journal is checked again after deferred replay before readiness',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>f.root.set(slot,'unexpected journal mutation')));return read(...args);};assert.deepEqual(await s.run(),blockedStartup('journal-changed'));assert.equal(f.root.get(slot),'unexpected journal mutation');assert.equal(f.writes,1);});

test('startup recovery: concurrent observer during final release cannot admit a completed journal',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);let duringRelease;const unsubscribe=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!runtime.isLibraryRuntimeTransitionActiveV1()&&j(f).phase==='completed')duringRelease=startupPort(f).run();});try{assert.deepEqual(await s.run(),readyStartup('recovered'));assert.ok(duringRelease);assert.deepEqual(await duringRelease,blockedStartup('transition-unavailable'));}finally{unsubscribe();}assert.equal(f.writes,1);});
test('startup recovery: raw local conflict introduced during Cloud inspection is never overwritten',async()=>{const f=fixture(),s=startupPort(f);await pendingStartup(f);const raw=f.root.get(slot),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);f.cached.set('savedOrder','["movie_777"]');return response;};assert.deepEqual(await s.run(),blockedStartup('recovery-failed'));assert.equal(f.cached.get('savedOrder'),'["movie_777"]');assert.equal(f.root.get(slot),raw);assert.equal(f.writes,1);});

// Phase 5D.3A.2C: combined interruption and offline recovery qualification.
function seedRestartDomains(f){
  f.local.set('watched',JSON.stringify({movie_8:{id:8,media_type:'movie',title:'Watched'}}));
  f.cached.set('history',JSON.stringify([{id:9,media_type:'movie',title:'History',lastPlayedAt:10,portableVerified:true,poster_path:null,backdrop_path:null}]));
  f.local.set('history',JSON.stringify([{id:10,media_type:'movie',title:'Independent history',lastPlayedAt:15,portableVerified:true,poster_path:null,backdrop_path:null}]));
  f.local.set('progress',JSON.stringify({movie_10:{schemaVersion:3,key:'movie_10',mediaIdentity:{id:10,mediaType:'movie',title:'Independent history',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:15,duration:100,percent:15,portableVerified:true,startedAt:5,lastPlayedAt:15}}));
  f.cached.set('progress',JSON.stringify({movie_9:{schemaVersion:3,key:'movie_9',mediaIdentity:{id:9,mediaType:'movie',title:'History',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:10,duration:100,percent:10,portableVerified:true,startedAt:5,lastPlayedAt:10}}));
}
function assertRecoveredRestart(f,s){const journal=JSON.parse(s.root.get(slot));assert.equal(journal.phase,'completed');assert.deepEqual(s.snapshot(),{targetProfileId:f.target,independent:journal.before.independent,cached:journal.desired.after,checkpoints:journal.desired.checkpoints});assert.equal(f.writes,1);assert.equal(s.runtime.canWriteLibraryV1(null),true);assert.equal(s.runtime.canWriteLibraryV1(f.target),true);assert.equal(s.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),false);}
test('startup restart: repeated offline attempts preserve all persisted bytes; later online recovery converges once',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);let bytes=f.persisted();f.readMode='error';for(let i=0;i<3;i++){const s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(s.persisted(),bytes);assert.equal(s.events.length,0);assert.equal(f.writes,1);bytes=s.persisted();}f.readMode='normal';const s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),readyStartup('recovered'));assertRecoveredRestart(f,s);const done=rebootStartup(f,s.persisted()),reads=f.reads;assert.deepEqual(await done.run(),readyStartup('completed-retained'));assert.equal(done.events.length,0);assert.equal(f.reads,reads);assert.deepEqual(done.persisted(),s.persisted());});
test('startup restart: faults before each actual persistence boundary resume without another Cloud write',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);const initial=f.persisted();const control=rebootStartup(f,initial);assert.deepEqual(await control.run(),readyStartup('recovered'));assert.equal(control.events.length,11);for(let i=0;i<control.events.length;i++){let count=0;const interrupted=rebootStartup(f,initial);interrupted.fault=(when)=>{if(when==='before'&&count++===i)throw Error('simulated interruption');};assert.deepEqual(await interrupted.run(),blockedStartup('recovery-failed'));const restart=rebootStartup(f,interrupted.persisted());assert.deepEqual(await restart.run(),readyStartup('recovered'));assertRecoveredRestart(f,restart);assert.deepEqual(restart.persisted(),control.persisted());}});
test('startup restart: committed writes with lost acknowledgement recover at every persistence boundary',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);const initial=f.persisted(),control=rebootStartup(f,initial);assert.deepEqual(await control.run(),readyStartup('recovered'));assert.equal(control.events.length,11);for(let i=0;i<control.events.length;i++){let count=0;const interrupted=rebootStartup(f,initial);interrupted.fault=(when)=>{if(when==='after'&&count++===i)throw Error('lost acknowledgement');};assert.deepEqual(await interrupted.run(),blockedStartup('recovery-failed'));const restart=rebootStartup(f,interrupted.persisted());const completed=JSON.parse(interrupted.root.get(slot)).phase==='completed';assert.deepEqual(await restart.run(),readyStartup(completed?'completed-retained':'recovered'));assertRecoveredRestart(f,restart);assert.deepEqual(restart.persisted(),control.persisted());}});
test('startup restart: successive failures in local and checkpoint stages keep original evidence and converge',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);let s=rebootStartup(f);s.fault=(when,k)=>{if(when==='after'&&k.endsWith(':savedOrder'))throw Error('local interruption');};assert.deepEqual(await s.run(),blockedStartup('recovery-failed'));assert.equal(JSON.parse(s.root.get(slot)).phase,'local-pending');s=rebootStartup(f,s.persisted());s.fault=(when,k)=>{if(when==='after'&&k===keys[1]+f.target)throw Error('checkpoint interruption');};assert.deepEqual(await s.run(),blockedStartup('recovery-failed'));assert.equal(JSON.parse(s.root.get(slot)).phase,'checkpoints-pending');s=rebootStartup(f,s.persisted());assert.deepEqual(await s.run(),readyStartup('recovered'));assertRecoveredRestart(f,s);assert.ok(JSON.parse(s.snapshot().cached.watched).movie_8);assert.equal(JSON.parse(s.snapshot().cached.progress).movie_9.currentTime,10);});
test('startup restart: partial checkpoints with divergent remote stay unchanged until exact truth returns',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);let s=rebootStartup(f);s.fault=(when,k)=>{if(when==='after'&&k===keys[0]+f.target)throw Error('checkpoint interruption');};assert.deepEqual(await s.run(),blockedStartup('recovery-failed'));const bytes=s.persisted(),desired=copy(f.remote);f.remote={...copy(desired),profile:{...copy(desired.profile),revision:desired.profile.revision+1}};s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(s.persisted(),bytes);assert.equal(s.events.length,0);f.remote=desired;s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),readyStartup('recovered'));assertRecoveredRestart(f,s);});
test('startup restart: stale and wrong account sessions leave journal and all storage unchanged',async()=>{const f=fixture();await pendingStartup(f);const bytes=f.persisted(),s=rebootStartup(f,bytes);s.identity=f.otherId;assert.deepEqual(await s.run(),blockedStartup('wrong-account'));assert.deepEqual(s.persisted(),bytes);s.identity=f.target;const read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);s.sessionValid=false;return response;};assert.deepEqual(await s.run(),blockedStartup('identity-changed'));assert.deepEqual(s.persisted(),bytes);const fresh=rebootStartup(f,bytes);assert.deepEqual(await fresh.run(),readyStartup('recovered'));assertRecoveredRestart(f,fresh);});
test('startup restart: completed retained journal never rolls back subsequent library or checkpoint changes',async()=>{const f=fixture();seedRestartDomains(f);await pendingStartup(f);let s=rebootStartup(f);assert.deepEqual(await s.run(),readyStartup('recovered'));const cached=profiles.openReadyLibraryProfileV1(s.root,f.target).storage;setMy(cached,42);cached.set('history','[]');cached.set('progress','{}');cached.set('watched','{}');s.root.set(keys[2]+f.target,'new legitimate checkpoint');const bytes=s.persisted(),reads=f.reads;s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),readyStartup('completed-retained'));assert.deepEqual(s.persisted(),bytes);assert.equal(s.events.length,0);assert.equal(f.reads,reads);assert.equal(f.writes,1);});
test('startup recovery: replay failure remains blocking for later attempts even with a fresh port and root wrapper',async()=>{const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('private replay detail');}));return read(...args);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}finally{console.warn=warn;}assert.equal(JSON.parse(s.root.get(slot)).phase,'completed');const bytes=s.persisted(),reads=f.reads;assert.deepEqual(await s.engine.recoverStartupReconciliationV1({...s.port,root:{...s.root}}),blockedStartup('deferred-write-failed'));assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);assert.equal(f.writes,1);});
test('startup recovery: replay failure is retained when recovery itself throws before completion',async()=>{const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('private replay detail');}));return read(...args);};s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':savedOrder'))throw Error('interruption');};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}finally{console.warn=warn;}assert.equal(JSON.parse(s.root.get(slot)).phase,'local-pending');s.fault=null;const bytes=s.persisted(),reads=f.reads;assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);assert.equal(f.writes,1);});
test('startup recovery: release-time identity invalidation cannot hide a replay failure from a later attempt',async()=>{const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{s.sessionValid=false;throw Error('private replay detail');}));return read(...args);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}finally{console.warn=warn;}s.sessionValid=true;const bytes=s.persisted();assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(s.persisted(),bytes);assert.equal(f.writes,1);});

// Phase 5D.3A.3A: explicit archive-before-removal retirement.
const archiveKeyFor = operation => 'phase5.libraryReconciliation.v1:retired:' + operation;
const retirementApproval = (f, operation=op) => ({targetProfileId:f.target,operationId:operation,retirementConfirmed:true});
const retireJournal = (f, approval=retirementApproval(f)) => engine.retireCompletedReconciliationJournalV1(f.port,approval);
function withoutJournalBytes(bytes, operation=op){return bytes.filter(([k])=>k!==slot&&k!==archiveKeyFor(operation));}
async function completedRetirementFixture(){const f=fixture();await f.execute();assert.equal(j(f).phase,'completed');return f;}
test('journal retirement: archives exact completed bytes before removal; no library, checkpoint or Cloud changes',async()=>{
  const f=await completedRetirementFixture();const raw=f.root.get(slot),before=f.persisted(),reads=f.reads,writes=f.writes,eventStart=f.events.length;
  assert.equal(retireJournal(f),'retired');assert.equal(f.root.get(slot),null);assert.equal(f.root.get(archiveKeyFor(op)),raw);
  assert.deepEqual(f.events.slice(eventStart),[archiveKeyFor(op),slot]);assert.deepEqual(withoutJournalBytes(f.persisted()),withoutJournalBytes(before));assert.equal(f.reads,reads);assert.equal(f.writes,writes);
  assert.deepEqual(engine.classifyStartupReconciliationV1(f.root,f.target),{state:'none'});
});
test('journal retirement: explicit confirmation, target and operation must match; invalid attempts preserve storage',async()=>{
  const f=await completedRetirementFixture();const bytes=f.persisted();
  for(const a of [{...retirementApproval(f),retirementConfirmed:false},{...retirementApproval(f),targetProfileId:f.otherId},retirementApproval(f,'another-operation-123'),retirementApproval(f,'../bad')]){assert.throws(()=>retireJournal(f,a));assert.deepEqual(f.persisted(),bytes);}
  assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,targetProfileId:f.otherId},{...retirementApproval(f),targetProfileId:f.otherId}),/INVALID_JOURNAL/);assert.deepEqual(f.persisted(),bytes);
});
test('journal retirement: every pending phase is rejected without archiving or removing the journal',async()=>{
  const f=await completedRetirementFixture();const completed=j(f);for(const phase of ['cloud-pending','local-pending','checkpoints-pending']){f.root.set(slot,JSON.stringify({...completed,phase}));const bytes=f.persisted();assert.throws(()=>retireJournal(f),/RETIREMENT_PENDING_JOURNAL/);assert.deepEqual(f.persisted(),bytes);}
});
test('journal retirement: malformed, altered, and unsafe journal evidence is retained',async()=>{
  const f=await completedRetirementFixture();const raw=f.root.get(slot);const tampered=j(f);tampered.desired.after.saved='{}';for(const value of ['{invalid',JSON.stringify(tampered),raw.replace('"schemaVersion":1','"__proto__":{},"schemaVersion":1')]){f.root.set(slot,value);const bytes=f.persisted();assert.throws(()=>retireJournal(f),/INVALID_JOURNAL/);assert.deepEqual(f.persisted(),bytes);}
});
test('journal retirement: newer legitimate local activity and checkpoints are never rolled back',async()=>{
  const f=await completedRetirementFixture();setMy(f.cached,55);setMy(f.local,77);f.root.set(keys[1]+f.target,'new checkpoint');f.cached.set('history','[]');const bytes=f.persisted(),reads=f.reads;
  assert.equal(retireJournal(f),'retired');assert.deepEqual(withoutJournalBytes(f.persisted()),withoutJournalBytes(bytes));assert.equal(f.reads,reads);
});
test('journal retirement: conflicting archive is never replaced, even when active journal is completed',async()=>{
  const f=await completedRetirementFixture();f.root.set(archiveKeyFor(op),'unrecognized archive');const bytes=f.persisted();assert.throws(()=>retireJournal(f),/RETIREMENT_ARCHIVE_CONFLICT/);assert.deepEqual(f.persisted(),bytes);
});
test('journal retirement: interruption before or after archive write and active removal permits exact retry',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot),initial=f.persisted();
  for(const key of [archiveKeyFor(op),slot])for(const when of ['before','after']){
    let s=rebootStartup(f,initial);const port={root:s.root,targetProfileId:f.target,assertFence(){}};
    s.fault=(stage,k)=>{if(stage===when&&k===key)throw Error('lost acknowledgement');};
    assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(port,retirementApproval(f)),/lost acknowledgement/);
    if(s.root.get(slot)===null)assert.equal(s.root.get(archiveKeyFor(op)),raw);else assert.equal(s.root.get(slot),raw);
    const removed=s.root.get(slot)===null;s=rebootStartup(f,s.persisted());const retry={...port,root:s.root};
    assert.equal(s.engine.retireCompletedReconciliationJournalV1(retry,retirementApproval(f)),removed?'already-retired':'retired');assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.deepEqual(withoutJournalBytes(s.persisted()),withoutJournalBytes(initial));
  }
});
test('journal retirement: missing or incorrect archive readback does not permit active removal',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot);const root={...f.root,set(k,v){if(k!==archiveKeyFor(op))f.root.set(k,v);}};
  assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,root},retirementApproval(f)),/RETIREMENT_ARCHIVE_VERIFY_FAILED/);assert.equal(f.root.get(slot),raw);assert.equal(f.root.get(archiveKeyFor(op)),null);
});
test('journal retirement: fence loss after archive persistence prevents active removal',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot);const root={...f.root,set(k,v){f.root.set(k,v);if(k===archiveKeyFor(op))f.fence=false;}};
  assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,root},retirementApproval(f)),/fence lost/);assert.equal(f.root.get(slot),raw);assert.equal(f.root.get(archiveKeyFor(op)),raw);f.fence=true;assert.equal(retireJournal(f),'retired');
});
test('journal retirement: retry is idempotent and verifies archived identity; no absent-journal deletion',async()=>{
  const f=await completedRetirementFixture();assert.equal(retireJournal(f),'retired');const bytes=f.persisted(),events=f.events.length;
  assert.equal(retireJournal(f),'already-retired');assert.equal(f.events.length,events);assert.deepEqual(f.persisted(),bytes);
  assert.throws(()=>retireJournal(f,retirementApproval(f,'absent-operation-123')),/RETIREMENT_JOURNAL_MISSING/);assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,targetProfileId:f.otherId},{...retirementApproval(f),targetProfileId:f.otherId}),/INVALID_JOURNAL/);
  f.root.set(archiveKeyFor(op),'malformed');const bad=f.persisted();assert.throws(()=>retireJournal(f),/INVALID_JOURNAL/);assert.deepEqual(f.persisted(),bad);
});
test('journal retirement: fresh approved reconciliation requires new operation identity and preserves prior archive',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot);assert.equal(retireJournal(f),'retired');const before=f.persisted(),reads=f.reads,writes=f.writes;
  await assert.rejects(()=>f.execute(),/OPERATION_ALREADY_RETIRED/);assert.deepEqual(f.persisted(),before);assert.equal(f.reads,reads);assert.equal(f.writes,writes);
  setMy(f.local,42);const a=f.prepare(),newOp='synthetic-local-operation-002';assert.equal(await engine.executeLocalReconciliationV1(f.port,a.input,a.approval,a.evidence,newOp,'synthetic',30),'completed');assert.equal(j(f).operationId,newOp);assert.equal(f.root.get(archiveKeyFor(op)),raw);assert.equal(f.writes,writes+1);
  assert.equal(retireJournal(f,retirementApproval(f,newOp)),'retired');assert.equal(f.root.get(archiveKeyFor(op)),raw);assert.ok(f.root.get(archiveKeyFor(newOp)));
});
test('journal retirement: archive appearing during new Cloud inspection blocks journal creation and Cloud write',async()=>{
  const f=fixture(),read=f.port.store.read;f.port.store.read=async(...args)=>{const result=await read(...args);f.root.set(archiveKeyFor(op),'occupied archive');return result;};
  await assert.rejects(()=>f.execute(),/OPERATION_ALREADY_RETIRED/);assert.equal(f.writes,0);assert.equal(f.root.get(slot),null);assert.equal(f.root.get(archiveKeyFor(op)),'occupied archive');
});
test('journal retirement: same-process deferred replay failure prevents retirement of completed journal',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('private failure');}));return read(...args);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}finally{console.warn=warn;}
  const bytes=s.persisted();assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1({root:s.root,targetProfileId:f.target,assertFence(){}},retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);assert.deepEqual(s.persisted(),bytes);
});
test('journal retirement: recovery in flight cannot be retired even with completed active evidence during release',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert.ok(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{assert.equal(JSON.parse(s.root.get(slot)).phase,'completed');assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1({root:s.root,targetProfileId:f.target,assertFence(){}},retirementApproval(f)),/RETIREMENT_RECOVERY_IN_FLIGHT/);}));return read(...args);};
  assert.deepEqual(await s.run(),readyStartup('recovered'));assert.ok(s.root.get(slot));assert.equal(s.root.get(archiveKeyFor(op)),null);
});
test('journal retirement: a changed active journal after archiving is never removed',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot),other=JSON.stringify({...j(f),phase:'local-pending'});const root={...f.root,set(k,v){f.root.set(k,v);if(k===archiveKeyFor(op))f.root.set(slot,other);}};
  assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,root},retirementApproval(f)),/RETIREMENT_EVIDENCE_CHANGED/);assert.equal(f.root.get(slot),other);assert.equal(f.root.get(archiveKeyFor(op)),raw);
});
test('journal retirement: unsuccessful active removal remains retryable without rewriting archived evidence',async()=>{
  const f=await completedRetirementFixture(),raw=f.root.get(slot);const root={...f.root,remove(k){if(k!==slot)f.root.remove(k);}};
  assert.throws(()=>engine.retireCompletedReconciliationJournalV1({...f.port,root},retirementApproval(f)),/RETIREMENT_READBACK_FAILED/);assert.equal(f.root.get(slot),raw);assert.equal(f.root.get(archiveKeyFor(op)),raw);const eventStart=f.events.length;
  assert.equal(retireJournal(f),'retired');assert.deepEqual(f.events.slice(eventStart),[slot]);
});
test('journal retirement: caller-owned real transition protects both scopes and rejects use after release',async()=>{
  const f=await completedRetirementFixture();let guarded;
  await cloudCoordinator.runExclusivePortableProfileCloudTransition(f.target,lease=>{
    guarded={root:f.root,targetProfileId:f.target,assertFence(){lease.assertHeld();assert.ok(lease.scopes.includes('local'));assert.ok(lease.scopes.includes('profile:'+f.target));}};
    assert.equal(runtime.canWriteLibraryV1(null),false);assert.equal(runtime.canWriteLibraryV1(f.target),false);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),true);
    assert.equal(engine.retireCompletedReconciliationJournalV1(guarded,retirementApproval(f)),'retired');
  },[null,f.target]);
  const bytes=f.persisted();assert.throws(()=>engine.retireCompletedReconciliationJournalV1(guarded,retirementApproval(f)));assert.deepEqual(f.persisted(),bytes);assert.equal(runtime.canWriteLibraryV1(null),true);assert.equal(runtime.canWriteLibraryV1(f.target),true);
});

// Phase 5D.3A.3B: durable evidence, not a serialized playback queue.
const deferredSlot='phase5.libraryReconciliation.v1:deferred-unresolved';
const deferredBytes='{"schemaVersion":1,"state":"unresolved-deferred-write"}';
async function withQuietReplay(fn){const warn=console.warn;try{console.warn=()=>{};return await fn();}finally{console.warn=warn;}}
test('durable deferred evidence: marker precedes callback acceptance; fresh process snapshot blocks before replay',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;let captured,runs=0;
  s.port.readCloudForTarget=async(...args)=>{assert.equal(s.root.get(deferredSlot),null);assert.equal(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{runs++;assert.equal(s.root.get(deferredSlot),deferredBytes);}),true);assert.equal(s.root.get(deferredSlot),deferredBytes);captured=s.persisted();return read(...args);};
  assert.deepEqual(await s.run(),readyStartup('recovered'));assert.equal(runs,1);assert.equal(s.root.get(deferredSlot),null);
  const restart=rebootStartup(f,captured),reads=f.reads;assert.deepEqual(await restart.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(restart.persisted(),captured);assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('durable deferred evidence: successful final replay across both scopes including nested deferrals clears only after all callbacks',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;const seen=[];
  s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{seen.push('local');assert.equal(s.root.get(deferredSlot),deferredBytes);s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{seen.push('nested');assert.equal(s.root.get(deferredSlot),deferredBytes);});});s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{seen.push('target');assert.equal(s.root.get(deferredSlot),deferredBytes);});return read(...args);};
  assert.deepEqual(await s.run(),readyStartup('recovered'));assert.deepEqual(seen,['local','target','nested']);assert.equal(s.events.filter(k=>k===deferredSlot).length,2);assert.equal(s.root.get(deferredSlot),null);const fresh=rebootStartup(f,s.persisted());assert.deepEqual(await fresh.run(),readyStartup('completed-retained'));
});
test('durable deferred evidence: failed replay survives a fresh runtime and blocks classification and journal retirement',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('private media URL');});return read(...args);};
  assert.deepEqual(await withQuietReplay(()=>s.run()),blockedStartup('deferred-write-failed'));assert.equal(s.root.get(deferredSlot),deferredBytes);const fresh=rebootStartup(f,s.persisted()),bytes=fresh.persisted(),reads=f.reads;
  assert.deepEqual(fresh.engine.classifyStartupReconciliationV1(fresh.root,f.target),blockedStartup('deferred-write-failed'));assert.deepEqual(await fresh.run(),blockedStartup('deferred-write-failed'));assert.throws(()=>fresh.engine.retireCompletedReconciliationJournalV1({root:fresh.root,targetProfileId:f.target,assertFence(){}},retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);await assert.rejects(fresh.engine.resumeLocalReconciliationV1({...f.port,root:fresh.root}),/DEFERRED_WRITE_FAILED/);assert.deepEqual(fresh.persisted(),bytes);assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('durable deferred evidence: no journal, no identity, different identity and malformed marker all block without mutation',async()=>{
  const f=fixture();for(const raw of [deferredBytes,'','corrupt','{"schemaVersion":99}']){const s=rebootStartup(f);s.root.set(deferredSlot,raw);const bytes=s.persisted(),reads=f.reads;for(const identity of [null,f.otherId,f.target]){s.identity=identity;assert.deepEqual(s.engine.classifyStartupReconciliationV1(s.root,identity),blockedStartup('deferred-write-failed'));assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));}assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);}
});
test('durable deferred evidence: new reconciliation blocked even with no active journal',async()=>{
  const f=fixture(),a=f.prepare(),s=rebootStartup(f);s.root.set(deferredSlot,deferredBytes);const bytes=s.persisted(),reads=f.reads;await assert.rejects(s.engine.executeLocalReconciliationV1({...f.port,root:s.root},a.input,a.approval,a.evidence,op,'synthetic',20),/DEFERRED_WRITE_FAILED/);assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);assert.equal(f.writes,0);
});
test('durable deferred evidence: read failure cannot become no-journal readiness',async()=>{
  const f=fixture(),s=rebootStartup(f),get=s.root.get;s.root.get=k=>{if(k===deferredSlot)throw Error('private storage detail');return get(k);};assert.deepEqual(s.engine.classifyStartupReconciliationV1(s.root,null),blockedStartup('storage-unavailable'));assert.deepEqual(await s.run(),blockedStartup('storage-unavailable'));assert.equal(f.reads,0);
});
test('durable deferred evidence: failed marker write rejects callback and closes in-process readiness even if no bytes persisted',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;let runs=0;s.fault=(when,k)=>{if(when==='before'&&k===deferredSlot)throw Error('storage full');};s.port.readCloudForTarget=async(...args)=>{assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>runs++),/DEFERRED_EVIDENCE_FAILED/);return read(...args);};
  assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(runs,0);assert.equal(s.root.get(deferredSlot),null);s.fault=null;assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: lost acknowledgement after marker write rejects callback and restart preserves blocker',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;let runs=0;s.fault=(when,k)=>{if(when==='after'&&k===deferredSlot)throw Error('lost acknowledgement');};s.port.readCloudForTarget=async(...args)=>{assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>runs++),/DEFERRED_EVIDENCE_FAILED/);return read(...args);};
  assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(runs,0);assert.equal(s.root.get(deferredSlot),deferredBytes);const fresh=rebootStartup(f,s.persisted());assert.deepEqual(await fresh.run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: failed clear retains evidence and blocks restart even after callback success',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;let runs=0;s.fault=(when,k,v)=>{if(when==='before'&&k===deferredSlot&&v===null)throw Error('remove failed');};s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>runs++);return read(...args);};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(runs,1);assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: successful callback with session replacement retains marker and blocks new session',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{s.sessionValid=false;});return read(...args);};assert.deepEqual(await s.run(),blockedStartup('identity-changed'));assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: marker injected during queue drainage cannot be owned or removed by recovery',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f);let finish,entered;const waiting=new Promise(r=>finish=r),started=new Promise(r=>entered=r);const queued=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,async()=>{entered();await waiting;s.root.set(deferredSlot,'unknown existing evidence');});await started;const recovery=s.run();finish();await queued;assert.deepEqual(await recovery,blockedStartup('deferred-write-failed'));assert.equal(s.root.get(deferredSlot),'unknown existing evidence');assert.equal(f.writes,1);
});
test('durable deferred evidence: corrupt replacement during replay is preserved, never cleared',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>s.root.set(deferredSlot,'corrupt replacement'));return read(...args);};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(s.root.get(deferredSlot),'corrupt replacement');assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: disappearance during replay is restored conservatively and blocks restart',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>s.root.remove(deferredSlot));return read(...args);};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));
});
test('durable deferred evidence: initial fence publication cannot admit a callback before the marker hook is installed',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f);let admitted=false,runs=0,markerAtAdmission=null;
  const unsubscribe=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!admitted&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){admitted=s.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>runs++);markerAtAdmission=s.root.get(deferredSlot);}});
  try{assert.deepEqual(await s.run(),readyStartup('recovered'));assert.equal(admitted,true);assert.equal(markerAtAdmission,deferredBytes);assert.equal(runs,1);assert.equal(s.root.get(deferredSlot),null);}finally{unsubscribe();}
});
test('durable deferred evidence: marker readback mismatch prevents callback admission and preserves any persisted bytes',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget,get=s.root.get,set=s.root.set;let hide=false,runs=0;s.root.set=(k,v)=>{set(k,v);if(k===deferredSlot)hide=true;};s.root.get=k=>{if(k===deferredSlot&&hide){hide=false;return null;}return get(k);};s.port.readCloudForTarget=async(...args)=>{assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>runs++),/DEFERRED_EVIDENCE_FAILED/);return read(...args);};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(runs,0);assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));
});

// Phase 5D.3A.3C: combined lifecycle qualification across fresh runtimes.
const retirementPortFor=(f,s)=>({root:s.root,targetProfileId:f.target,assertFence(){s.port.assertStartupAdmissionClosed();assert.equal(s.port.getVerifiedTargetProfileId(),f.target);}});
test('lifecycle: offline pending recovery, online completion, interrupted retirement and exact restart retry',async()=>{
  const f=fixture();seedRestartDomains(f);await pendingStartup(f);let s=rebootStartup(f);const initial=s.persisted();f.readMode='error';assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(s.persisted(),initial);
  f.readMode='normal';s=rebootStartup(f,s.persisted());assert.deepEqual(await s.run(),readyStartup('recovered'));assertRecoveredRestart(f,s);const raw=s.root.get(slot),snapshot=s.snapshot();
  s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op))throw Error('archive acknowledgement lost');};assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),/archive acknowledgement lost/);
  s=rebootStartup(f,s.persisted());s.identity=f.otherId;assert.deepEqual(await s.run(),blockedStartup('wrong-account'));assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)));s.identity=f.target;
  assert.deepEqual(await s.run(),readyStartup('completed-retained'));assert.equal(s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),'retired');assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.deepEqual(s.snapshot(),snapshot);
  s=rebootStartup(f,s.persisted());assert.deepEqual(await s.run(),readyStartup('no-journal'));assert.equal(s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),'already-retired');assert.deepEqual(s.snapshot(),snapshot);assert.equal(f.writes,1);
});
test('lifecycle: unresolved marker appearing during archive creation blocks removal and survives restart',async()=>{
  const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op))s.root.set(deferredSlot,deferredBytes);};assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);
  assert.equal(s.root.get(slot),raw);assert.equal(s.root.get(archiveKeyFor(op)),raw);const fresh=rebootStartup(f,s.persisted()),bytes=fresh.persisted();assert.deepEqual(await fresh.run(),blockedStartup('deferred-write-failed'));assert.throws(()=>fresh.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,fresh),retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);assert.deepEqual(fresh.persisted(),bytes);
});
test('lifecycle: marker introduced during active removal blocks idempotent retirement after restart',async()=>{
  const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);s.fault=(when,k,v)=>{if(when==='after'&&k===slot&&v===null)s.root.set(deferredSlot,deferredBytes);};assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);
  assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);const fresh=rebootStartup(f,s.persisted()),bytes=fresh.persisted();assert.deepEqual(await fresh.run(),blockedStartup('deferred-write-failed'));assert.throws(()=>fresh.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,fresh),retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);assert.deepEqual(fresh.persisted(),bytes);
});
test('lifecycle: partial local recovery plus failed deferred callback survives repeated restart and blocks every recovery entry',async()=>{
  const f=fixture();seedRestartDomains(f);await pendingStartup(f);let s=rebootStartup(f),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{throw Error('private playback evidence');});return read(...args);};s.fault=(when,k)=>{if(when==='after'&&k.endsWith(':savedOrder'))throw Error('local persistence interrupted');};assert.deepEqual(await withQuietReplay(()=>s.run()),blockedStartup('deferred-write-failed'));assert.equal(JSON.parse(s.root.get(slot)).phase,'local-pending');assert.equal(s.root.get(deferredSlot),deferredBytes);
  const bytes=s.persisted(),reads=f.reads;for(let i=0;i<2;i++){s=rebootStartup(f,bytes);assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));await assert.rejects(s.engine.resumeLocalReconciliationV1({...f.port,root:s.root}),/DEFERRED_WRITE_FAILED/);assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),/RETIREMENT_DEFERRED_WRITE_FAILED/);assert.deepEqual(s.persisted(),bytes);assert.equal(s.root.get(archiveKeyFor(op)),null);}assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('lifecycle: corrupt journal, corrupt marker and corrupt same-operation archive remain byte-identical across account changes',async()=>{
  const f=fixture(),s=rebootStartup(f);s.root.set(slot,'private invalid journal');s.root.set(deferredSlot,'private invalid marker');s.root.set(archiveKeyFor(op),'private invalid archive');const bytes=s.persisted(),reads=f.reads;for(const identity of [null,f.otherId,f.target]){const fresh=rebootStartup(f,bytes);fresh.identity=identity;assert.deepEqual(await fresh.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(fresh.persisted(),bytes);}assert.equal(f.reads,reads);assert.equal(f.writes,0);
});
test('lifecycle: lost marker removal acknowledgement after successful callback never causes replay of completed evidence',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget;let runs=0;s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>runs++);return read(...args);};s.fault=(when,k,v)=>{if(when==='after'&&k===deferredSlot&&v===null)throw Error('lost removal acknowledgement');};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(runs,1);assert.equal(s.root.get(deferredSlot),null);const fresh=rebootStartup(f,s.persisted()),reads=f.reads;assert.deepEqual(await fresh.run(),readyStartup('completed-retained'));assert.equal(runs,1);assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('lifecycle: active pending journal cannot replay an already archived operation after partial storage rollback',async()=>{
  const f=fixture();await pendingStartup(f);const pending=f.persisted(),s=rebootStartup(f);assert.deepEqual(await s.run(),readyStartup('recovered'));const completed=s.root.get(slot);assert.equal(s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),'retired');const stale=rebootStartup(f,[...pending,[archiveKeyFor(op),completed]]),bytes=stale.persisted(),reads=f.reads;
  assert.deepEqual(stale.engine.classifyStartupReconciliationV1(stale.root,f.target),blockedStartup('invalid-journal'));assert.deepEqual(await stale.run(),blockedStartup('invalid-journal'));await assert.rejects(stale.engine.resumeLocalReconciliationV1({...f.port,root:stale.root}),/JOURNAL_ARCHIVE_CONFLICT/);assert.deepEqual(stale.persisted(),bytes);assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('lifecycle: completed active journal with conflicting same-operation archive blocks readiness and explicit resume',async()=>{
  const f=await completedRetirementFixture(),s=rebootStartup(f);s.root.set(archiveKeyFor(op),'different archived bytes');const bytes=s.persisted(),reads=f.reads;assert.deepEqual(s.engine.classifyStartupReconciliationV1(s.root,f.target),blockedStartup('invalid-journal'));assert.deepEqual(await s.run(),blockedStartup('invalid-journal'));await assert.rejects(s.engine.resumeLocalReconciliationV1({...f.port,root:s.root}),/JOURNAL_ARCHIVE_CONFLICT/);assert.throws(()=>s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),/RETIREMENT_ARCHIVE_CONFLICT/);assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);
});
test('lifecycle: same-operation archive introduced during Cloud inspection prevents local replay',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget,raw=s.root.get(slot),before=s.snapshot();s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);s.root.set(archiveKeyFor(op),'unexpected archive');return response;};assert.equal((await s.run()).state,'blocked');assert.equal(s.root.get(slot),raw);assert.equal(s.root.get(archiveKeyFor(op)),'unexpected archive');assert.deepEqual(s.snapshot(),before);assert.equal(f.writes,1);
});
test('lifecycle: archive read failure cannot authorize active journal startup or explicit recovery',async()=>{
  const f=await completedRetirementFixture(),s=rebootStartup(f),get=s.root.get,bytes=s.persisted(),reads=f.reads;s.root.get=k=>{if(k===archiveKeyFor(op))throw Error('private archive storage error');return get(k);};assert.deepEqual(s.engine.classifyStartupReconciliationV1(s.root,f.target),blockedStartup('storage-unavailable'));assert.deepEqual(await s.run(),blockedStartup('storage-unavailable'));await assert.rejects(s.engine.resumeLocalReconciliationV1({...f.port,root:s.root}),/private archive storage error/);assert.deepEqual(s.persisted(),bytes);assert.equal(f.reads,reads);
});
test('lifecycle: exact completed archive coexistence is valid after lost acknowledgement and does not roll back newer activity',async()=>{
  const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);s.root.set(archiveKeyFor(op),raw);const cached=profiles.openReadyLibraryProfileV1(s.root,f.target).storage;cached.set('savedOrder','["movie_2"]');const snapshot=s.snapshot(),reads=f.reads;assert.deepEqual(await s.run(),readyStartup('completed-retained'));assert.equal(await s.engine.resumeLocalReconciliationV1({...f.port,root:s.root}),'already-completed');assert.equal(s.engine.retireCompletedReconciliationJournalV1(retirementPortFor(f,s),retirementApproval(f)),'retired');assert.deepEqual(s.snapshot(),snapshot);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(f.reads,reads);
});
test('lifecycle: combined storage and replay errors expose only fixed diagnostics, never private data',async()=>{
  const f=fixture();await pendingStartup(f);const s=rebootStartup(f),read=s.port.readCloudForTarget,logs=[];s.port.readCloudForTarget=async(...args)=>{s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{throw Error('PRIVATE_PLAYBACK_123');});return read(...args);};s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':savedOrder'))throw Error('PRIVATE_STORAGE_456');};const warn=console.warn;try{console.warn=(...args)=>logs.push(args);const result=await s.run();assert.deepEqual(result,blockedStartup('deferred-write-failed'));assert.deepEqual(logs,[['[OrionLibraryTransition] deferred library write failed']]);assert.equal(s.root.get(deferredSlot),deferredBytes);assert.doesNotMatch(JSON.stringify([result,logs,s.root.get(deferredSlot)]),/PRIVATE_|target-B/);}finally{console.warn=warn;}
});

// Phase 5D.3A.4A: caller-owned admission; test the actual recovery adapter,
// with a synthetic authenticated epoch and synchronous profile preparation.
function admissionFixture(f,profileId=f.target) {
  const s=rebootStartup(f);let session=Object.freeze({profileId}),verified=true,bindings=0;
  const port={root:s.root,getVerifiedSession(){if(!verified)throw Error('private auth error');return session;},
    readCloudForSession(epoch,id,key){assert.equal(epoch,session);assert.equal(id,epoch.profileId);return s.port.readCloudForTarget(id,key);},
    prepareProfile(epoch,guard){assert.equal(epoch,session);guard();bindings++;return true;}};
  const controller=s.engine.createLibraryStartupAdmissionControllerV1(port);
  return {...s,port,controller,get session(){return session;},get bindings(){return bindings;},replace(id=session.profileId){session=Object.freeze({profileId:id});return session;},set verified(v){verified=v;},run(){return controller.initialize(session);}};
}
const admissionReady=reason=>({phase:'ready',reason});
const admissionBlocked=reason=>({phase:'blocked',reason});
test('admission: starts closed and stays closed during local preparation until ready',async()=>{const f=fixture(),a=admissionFixture(f,null),c=a.controller;assert.deepEqual(c.getState(),{phase:'closed'});assert.equal(c.isAdmissionOpen(a.session),false);const prepare=a.port.prepareProfile;a.port.prepareProfile=(session,guard)=>{assert.deepEqual(c.getState(),{phase:'binding'});assert.equal(c.isAdmissionOpen(session),false);return prepare(session,guard);};const run=a.run();assert.deepEqual(c.getState(),{phase:'recovering'});assert.deepEqual(await run,admissionReady('no-journal'));assert.equal(c.isAdmissionOpen(a.session),true);assert.equal(a.bindings,1);assert.equal(f.reads,0);assert.equal(f.writes,0);});
test('admission: repeated same-session initialization shares one flight and binds only once',async()=>{const f=fixture(),a=admissionFixture(f),first=a.run(),second=a.run();assert.equal(first,second);assert.deepEqual(await first,admissionReady('no-journal'));assert.deepEqual(await a.run(),admissionReady('no-journal'));assert.equal(a.bindings,1);assert.equal(f.reads,0);});
test('admission: unknown auth is not equivalent to signed out',async()=>{const f=fixture(),a=admissionFixture(f,null);a.verified=false;assert.deepEqual(await a.run(),admissionBlocked('identity-changed'));assert.equal(a.bindings,0);assert.equal(a.controller.isAdmissionOpen(a.session),false);assert.equal(a.events.length,0);a.verified=true;assert.deepEqual(await a.run(),admissionReady('no-journal'));});
test('admission: malformed or unverified epoch cannot open admission',async()=>{const f=fixture(),a=admissionFixture(f);assert.deepEqual(await a.controller.initialize({profileId:' bad '}),admissionBlocked('identity-required'));assert.deepEqual(await a.controller.initialize({profileId:f.target}),admissionBlocked('identity-changed'));assert.equal(a.bindings,0);assert.equal(a.controller.isAdmissionOpen(a.session),false);});
test('admission: verified wrong account or local epoch cannot bind pending journal',async()=>{const f=fixture();await pendingStartup(f);const a=admissionFixture(f,f.otherId),bytes=a.persisted(),reads=f.reads;assert.deepEqual(await a.run(),admissionBlocked('wrong-account'));a.replace(null);assert.deepEqual(await a.run(),admissionBlocked('identity-required'));assert.equal(a.bindings,0);assert.equal(f.reads,reads);assert.deepEqual(a.persisted(),bytes);});
test('admission: offline stays closed until explicit retry verifies desired Cloud',async()=>{const f=fixture();await pendingStartup(f);const a=admissionFixture(f),bytes=a.persisted();f.readMode='error';assert.deepEqual(await a.run(),admissionBlocked('cloud-unconfirmed'));assert.equal(a.controller.isAdmissionOpen(a.session),false);assert.equal(a.bindings,0);assert.deepEqual(a.persisted(),bytes);f.readMode='normal';assert.equal(a.controller.isAdmissionOpen(a.session),false);assert.deepEqual(await a.run(),admissionReady('recovered'));assert.equal(a.bindings,1);assert.equal(f.writes,1);assert.equal(JSON.parse(a.root.get(slot)).phase,'completed');});
test('admission: marker and corrupt journal prevent profile preparation',async()=>{const f=fixture(),a=admissionFixture(f);a.root.set(slot,'bad journal');assert.deepEqual(await a.run(),admissionBlocked('invalid-journal'));a.root.remove(slot);a.root.set(deferredSlot,'bad marker');assert.deepEqual(await a.run(),admissionBlocked('deferred-write-failed'));assert.equal(a.bindings,0);assert.equal(a.root.get(deferredSlot),'bad marker');});
test('admission: storage read failure stays closed without leaking provider error',async()=>{const f=fixture(),a=admissionFixture(f);a.root.get=()=>{throw Error('PRIVATE_STORAGE_DETAIL');};const result=await a.run();assert.deepEqual(result,admissionBlocked('storage-unavailable'));assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);assert.equal(a.bindings,0);});
test('admission: same-account session replacement invalidates already ready binding synchronously',async()=>{const f=fixture(),a=admissionFixture(f);await a.run();const previous=a.session;const next=a.replace();assert.equal(a.controller.isAdmissionOpen(previous),false);assert.deepEqual(a.controller.getState(),admissionBlocked('identity-changed'));assert.equal(a.controller.isAdmissionOpen(next),false);assert.deepEqual(await a.run(),admissionReady('no-journal'));assert.equal(a.bindings,2);assert.equal(a.controller.isAdmissionOpen(previous),false);assert.equal(a.controller.isAdmissionOpen(next),true);});
test('admission: replacement during Cloud read cannot bind stale session or start second flight',async()=>{const f=fixture();await pendingStartup(f);const a=admissionFixture(f),bytes=a.persisted();let release,entered;const wait=new Promise(r=>release=r),started=new Promise(r=>entered=r);const read=a.port.readCloudForSession;a.port.readCloudForSession=async(...args)=>{const response=await read(...args);entered();await wait;return response;};const first=a.run(),old=a.session;await started;assert.equal(a.controller.isAdmissionOpen(old),false);a.replace();assert.deepEqual(await a.run(),admissionBlocked('transition-unavailable'));assert.equal(a.controller.isAdmissionOpen(a.session),false);release();assert.deepEqual(await first,admissionBlocked('identity-changed'));assert.deepEqual(a.persisted(),bytes);assert.equal(a.bindings,0);assert.deepEqual(await a.run(),admissionReady('recovered'));assert.equal(a.bindings,1);assert.equal(f.writes,1);});
test('admission: explicit close invalidates in-flight recovery even without identity change',async()=>{const f=fixture();await pendingStartup(f);const a=admissionFixture(f),bytes=a.persisted(),read=a.port.readCloudForSession;a.port.readCloudForSession=async(...args)=>{const result=await read(...args);a.controller.close();return result;};assert.deepEqual(await a.run(),admissionBlocked('identity-changed'));assert.deepEqual(a.controller.getState(),{phase:'closed'});assert.equal(a.bindings,0);assert.deepEqual(a.persisted(),bytes);});
test('admission: profile preparation failure remains blocked and explicitly retryable',async()=>{const f=fixture(),a=admissionFixture(f),prepare=a.port.prepareProfile;a.port.prepareProfile=()=>{throw Error('PRIVATE_BINDING_DETAIL');};assert.deepEqual(await a.run(),admissionBlocked('profile-binding-failed'));assert.equal(a.controller.isAdmissionOpen(a.session),false);a.port.prepareProfile=prepare;assert.deepEqual(await a.run(),admissionReady('no-journal'));assert.equal(a.bindings,1);});
test('admission: identity changes during profile preparation never publish ready',async()=>{const f=fixture(),a=admissionFixture(f);a.port.prepareProfile=(session,guard)=>{guard();a.replace();assert.throws(guard);return true;};assert.deepEqual(await a.run(),admissionBlocked('identity-changed'));assert.equal(a.controller.isAdmissionOpen(a.session),false);});
test('admission: journal or durable marker introduced during binding fails closed',async()=>{for(const key of [slot,deferredSlot]){const f=fixture(),a=admissionFixture(f);a.port.prepareProfile=(session,guard)=>{guard();a.root.set(key,'unexpected');return true;};assert.deepEqual(await a.run(),admissionBlocked(key===slot?'journal-changed':'deferred-write-failed'));assert.equal(a.controller.isAdmissionOpen(a.session),false);assert.equal(a.root.get(key),'unexpected');}});
test('admission: completed retained journal preserves newer data and requires no Cloud read',async()=>{const f=fixture();await f.execute();f.cached.set('savedOrder','["movie_2"]');const a=admissionFixture(f),bytes=a.persisted(),reads=f.reads;assert.deepEqual(await a.run(),admissionReady('completed-retained'));assert.equal(a.bindings,1);assert.deepEqual(a.persisted(),bytes);assert.equal(f.reads,reads);});
test('admission: returned snapshots cannot mutate controller and close revokes readiness',async()=>{const f=fixture(),a=admissionFixture(f),c=a.controller;const closed=c.getState();closed.phase='ready';assert.equal(c.isAdmissionOpen(a.session),false);const ready=await a.run();ready.phase='blocked';assert.equal(c.isAdmissionOpen(a.session),true);c.close();assert.equal(c.isAdmissionOpen(a.session),false);assert.deepEqual(c.getState(),{phase:'closed'});});
test('admission: completed journal replacement between recovery and binding is rejected',async()=>{const f=fixture();await f.execute();const a=admissionFixture(f),other=fixture(),approved=other.prepare();assert.equal(await engine.executeLocalReconciliationV1(other.port,approved.input,approved.approval,approved.evidence,'different-completed-operation-1234','synthetic',20),'completed');const raw=other.root.get(slot);assert.deepEqual(a.engine.classifyStartupReconciliationV1({get:k=>k===slot?raw:a.root.get(k)},f.target),{state:'completed-retained'});const flight=a.run();queueMicrotask(()=>a.root.set(slot,raw));assert.deepEqual(await flight,admissionBlocked('journal-changed'));assert.equal(a.bindings,0);assert.equal(a.root.get(slot),raw);});
test('admission: preparation guard rechecks marker before each caller-owned mutation',async()=>{const f=fixture(),a=admissionFixture(f);let mutations=0;a.port.prepareProfile=(session,guard)=>{guard();a.root.set(deferredSlot,'unexpected');guard();mutations++;return true;};assert.deepEqual(await a.run(),admissionBlocked('deferred-write-failed'));assert.equal(mutations,0);assert.equal(a.controller.isAdmissionOpen(a.session),false);});

// 5D.3A.4B: real AccountProvider, strict SecureStore reader, native JS bridges,
// Drive read normalization, and real writer/Cloud coordinator. Native calls
// and React scheduling are simulated; no credentials or network are used.
const accountScope='https://www.googleapis.com/auth/drive.appdata';
let accountFixtureSequence=0;
function startupAccountFixture({signedIn=true,rawOverride,readFault,initialRead,accountId,receiptOverride,runtimeOverride}={}) {
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'), h=hookHarness();
  const id=accountId??('synthetic-epoch-'+(++accountFixtureSequence)),email=id+'@example.invalid';
  const profile={schemaVersion:1,provider:'google',accountId:id,email,displayName:null,givenName:null,familyName:null,avatarUrl:null,connectedAt:1};
  let raw=rawOverride!==undefined?rawOverride:signedIn?JSON.stringify(profile):null, readFailure=readFault, firstRead=initialRead;
  const events=[],receiptEvents=[];let receiptRaw=receiptOverride??null;
  const secure={async getItemAsync(k){if(k==='orion.mobile.account.retirement.v1'){receiptEvents.push('receipt-read');return receiptRaw;}events.push('secure-read');if(firstRead){const gate=firstRead;firstRead=null;await gate;}if(readFailure)throw Error('secret storage detail');return raw;},
    async setItemAsync(k,v){if(k==='orion.mobile.account.retirement.v1'){receiptEvents.push('receipt-set');receiptRaw=v;return;}events.push('secure-set');raw=v;},async deleteItemAsync(k){if(k==='orion.mobile.account.retirement.v1'){receiptEvents.push('receipt-delete');receiptRaw=null;return;}events.push('secure-delete');raw=null;}};
  const authorization={async checkAppDataAuthorization(e){events.push(['auth-check',e]);return {authorized:true,interactionRequired:false,accountEmail:e,scope:accountScope,grantedScopes:[accountScope]};},
    async authorizeAppData(){assert.fail('interactive authorization');},async revokeAppData(){assert.fail('revocation');},async clearAuthorizationCache(){events.push('cache-clear');return true;}};
  const store={async readPortableProfile(e,k){events.push(['cloud-read',e,k]);return {state:'found',profileJson:JSON.stringify(create(id,1)),revisionTag:'fixture-tag',remoteModifiedAt:1};},
    async writePortableProfile(){assert.fail('unexpected Cloud write');}};
  const identity={async signIn(){events.push('native-sign-in');return {provider:'google',accountId:id,email};},async clearCredentialState(){events.push('credential-clear');return true;}};
  const fakeReact={...h.react,createContext(){return {Provider:Symbol('provider')};},useContext(){return h.result;},createElement(_component,props){return props.value;}};
  const modules=['../src/context/AccountContext.tsx','../src/features/account/accountSessionStore.ts','../src/features/account/nativeGoogleIdentity.ts','../src/features/account/nativeGoogleDriveAuthorization.ts','../src/features/account/googleDriveCloudProfileStore.ts','../src/features/account/accountRetirementReceipt.ts','../src/features/account/accountRetirementCheckpoint.ts','../src/features/account/accountRetirementPlaybackHandoff.ts','../src/features/account/accountRetirementStartup.ts','../src/features/library/libraryHistoricalRecovery.ts'];
  const ids=modules.map(n=>require.resolve(n)),oldCache=ids.map(n=>require.cache[n]);
  const previousTS=require.extensions['.ts'],previousTSX=require.extensions['.tsx'],oldLoad=Module._load,oldClient=process.env.EXPO_PUBLIC_ORION_GOOGLE_WEB_CLIENT_ID;
  const compile=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText,f);
  let Provider,strictStore;
  try {
    for(const n of ids)delete require.cache[n];
    process.env.EXPO_PUBLIC_ORION_GOOGLE_WEB_CLIENT_ID='synthetic-client';
    require.extensions['.ts']=compile;require.extensions['.tsx']=compile;
    Module._load=function(request,parent,isMain){
      if(request==='react')return fakeReact;
      if(request==='react-native')return {Platform:{OS:'android'},NativeModules:{OrionGoogleIdentity:identity,OrionGoogleDriveAuthorization:authorization,OrionGoogleDriveProfileStore:store}};
      if(request==='expo-secure-store')return secure;
      if(runtimeOverride&&request.endsWith('/libraryReconciliationLocal'))return runtimeOverride.engine;
      if(runtimeOverride&&request.endsWith('/libraryRuntimeTransitionCoordinator'))return runtimeOverride.runtime;
      if(runtimeOverride&&request.endsWith('/portableProfileCloudTransactionCoordinator'))return runtimeOverride.cloudCoordinator;
      if(request==='@orion/shared/types')return Object.assign({},...typeModules.map(n=>oldLoad(path.join(shared,'types',n+'.ts'),parent,isMain)));
      if(request.startsWith('@orion/shared/api/'))return oldLoad(path.join(shared,'api',request.slice('@orion/shared/api/'.length)+'.ts'),parent,isMain);
      return oldLoad.apply(this,arguments);
    };
    Provider=require(modules[0]).AccountProvider;strictStore=require(modules[1]);
  }finally{
    Module._load=oldLoad;if(previousTS)require.extensions['.ts']=previousTS;else delete require.extensions['.ts'];if(previousTSX)require.extensions['.tsx']=previousTSX;else delete require.extensions['.tsx'];
    if(oldClient===undefined)delete process.env.EXPO_PUBLIC_ORION_GOOGLE_WEB_CLIENT_ID;else process.env.EXPO_PUBLIC_ORION_GOOGLE_WEB_CLIENT_ID=oldClient;
    ids.forEach((n,i)=>{if(oldCache[i])require.cache[n]=oldCache[i];else delete require.cache[n];});
  }
  h.start(Provider,{children:null});
  return {h,id,email,profile,events,receiptEvents,secure,authorization,store,identity,strictStore,get receiptRaw(){return receiptRaw;},get raw(){return raw;},get ctx(){return h.result;},setRaw(v){raw=v;},failRead(v){readFailure=v;},
    epoch(){return h.result.getVerifiedStartupSession();},async read(session,profileId=id,key=primary){return cloudCoordinator.runExclusivePortableProfileCloudTransition(id,()=>h.result.readStartupCloudForSession(session,profileId,key),[id,null]);}};
}
function attachRetirementRoot(f,root=bareProfileRoot()){
  profiles.ensureLocalLibraryProfileV1(root);profiles.prepareGoogleLibraryProfileV1(root,f.id);profiles.finalizeGoogleLibraryProfileV1(root,f.id);
  f.ctx.registerLibraryStartupAdmission(()=>{try{f.epoch();return true;}catch{return false;}},root,()=>{});return root;
}
function epochDeferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
const noCopy=()=>({kind:'ready',saved:false,hasLateChanges:()=>false});
const epochError=/ORION_STARTUP_SESSION_UNVERIFIED/;
test('startup account epoch: restoring is unverified, confirmed absence establishes a frozen local epoch',async()=>{const gate=epochDeferred(),f=startupAccountFixture({signedIn:false,initialRead:gate.promise});try{assert.equal(f.ctx.startupSession,null);assert.throws(()=>f.epoch(),epochError);gate.resolve();await f.h.settle();const epoch=f.epoch();assert.equal(epoch.profileId,null);assert.ok(Object.isFrozen(epoch));assert.equal(f.ctx.startupSession,epoch);f.ctx.clearFeedback();await f.h.settle();assert.equal(f.epoch(),epoch);assert.equal(f.ctx.startupSession,epoch);}finally{f.h.dispose();}});
test('startup account epoch: malformed secure evidence is not removed or replaced by sign-in',async()=>{for(const raw of ['','not-json','{}','null']){const f=startupAccountFixture({rawOverride:raw});try{await f.h.settle();assert.equal(f.ctx.state.phase,'error');assert.equal(f.ctx.startupSession,null);assert.throws(()=>f.epoch(),epochError);await f.ctx.signIn();assert.equal(f.raw,raw);assert.deepEqual(f.events,['secure-read']);f.ctx.clearFeedback();await f.h.settle();assert.equal(f.ctx.state.phase,'error');assert.throws(()=>f.epoch(),epochError);}finally{f.h.dispose();}}});
test('startup account epoch: secure read failure is not signed-out proof and errors are redacted',async()=>{const f=startupAccountFixture({readFault:true});try{await f.h.settle();assert.throws(()=>f.epoch(),epochError);await assert.rejects(f.strictStore.loadVerifiedAccountSession(),/^Error: ORION_ACCOUNT_SESSION_UNVERIFIED$/);assert.equal(f.raw,JSON.stringify(f.profile));assert.equal(f.ctx.state.phase,'error');assert.doesNotMatch(f.ctx.state.feedback,/secret storage detail/);assert.ok(!f.events.includes('secure-delete'));}finally{f.h.dispose();}});
test('startup account epoch: verified persisted account remains stable across feedback renders',async()=>{const f=startupAccountFixture();try{await f.h.settle();const epoch=f.epoch();assert.deepEqual(epoch,{profileId:f.id});assert.equal(f.ctx.startupSession,epoch);f.ctx.clearFeedback();await f.h.settle();assert.equal(f.epoch(),epoch);assert.equal(f.ctx.state.profile.email,f.email);assert.deepEqual(Object.keys(epoch),['profileId']);}finally{f.h.dispose();}});
test('startup account epoch: sign-in revokes local epoch immediately and requires secure readback',async()=>{const gate=epochDeferred(),f=startupAccountFixture({signedIn:false});try{await f.h.settle();const old=f.epoch();f.identity.signIn=()=>gate.promise;const signing=f.ctx.signIn();assert.throws(()=>f.epoch(),epochError);gate.resolve({provider:'google',accountId:f.id,email:f.email});await signing;await f.h.settle();const epoch=f.epoch();assert.equal(epoch.profileId,f.id);assert.notEqual(epoch,old);assert.deepEqual(f.events,['secure-read','secure-set','secure-read']);assert.equal(JSON.parse(f.raw).accountId,f.id);}finally{f.h.dispose();}});
test('startup account epoch: cancellation renews only previously verified local identity',async()=>{const f=startupAccountFixture({signedIn:false});try{await f.h.settle();const old=f.epoch();f.identity.signIn=async()=>{throw Object.assign(Error('cancelled'),{code:'GOOGLE_SIGN_IN_CANCELLED'});};await f.ctx.signIn();await f.h.settle();assert.equal(f.ctx.state.phase,'cancelled');assert.notEqual(f.epoch(),old);assert.equal(f.epoch().profileId,null);assert.equal(f.raw,null);assert.ok(!f.events.includes('secure-set'));}finally{f.h.dispose();}});
test('startup account epoch: uncertain or mismatched secure sign-in persistence never grants readiness',async()=>{for(const mode of ['no-write','committed-then-error','read-error']){const f=startupAccountFixture({signedIn:false});try{await f.h.settle();f.secure.setItemAsync=async(_k,v)=>{if(mode!=='no-write')f.setRaw(v);if(mode==='committed-then-error')throw Error('lost acknowledgement');if(mode==='read-error')f.failRead(true);};await f.ctx.signIn();await f.h.settle();assert.throws(()=>f.epoch(),epochError);assert.equal(f.ctx.startupSession,null);assert.equal(f.ctx.state.phase,'error');}finally{f.h.dispose();}}});
test('startup account epoch: sign-out invalidates before Cloud drain and only verified absence establishes local epoch',async()=>{const f=startupAccountFixture(),gate=epochDeferred();try{await f.h.settle();attachRetirementRoot(f);const old=f.epoch();const queued=cloudCoordinator.runPortableProfileCloudTransaction(f.id,()=>gate.promise);const signout=f.ctx.signOut(f.id,noCopy);assert.throws(()=>f.epoch(),epochError);assert.ok(!f.events.includes('secure-delete'));gate.resolve();await queued;assert.equal((await signout).kind,'signed-out');await f.h.settle();assert.equal(f.epoch().profileId,null);assert.notEqual(f.epoch(),old);assert.equal(f.raw,null);assert.deepEqual(f.events.filter(e=>['secure-delete','cache-clear','credential-clear'].includes(e)),['secure-delete','cache-clear','credential-clear']);assert.equal(f.receiptRaw,null);assert.deepEqual(f.receiptEvents.filter(e=>e!=='receipt-read'),['receipt-set','receipt-delete']);await f.ctx.signIn();await f.h.settle();assert.equal(f.epoch().profileId,f.id);assert.notEqual(f.epoch(),old);await assert.rejects(f.read(old),epochError);assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='auth-check'));}finally{f.h.dispose();}});
test('startup account epoch: pre-removal review renews account epoch without changing secure evidence',async()=>{const f=startupAccountFixture();try{await f.h.settle();attachRetirementRoot(f);const old=f.epoch(),raw=f.raw;const review=await f.ctx.signOut(f.id,()=>({kind:'review',plan:{},stale:false}));assert.equal(review.kind,'review');await f.h.settle();assert.equal(f.epoch().profileId,f.id);assert.notEqual(f.epoch(),old);assert.equal(f.raw,raw);assert(f.events.every(e=>e==='secure-read'));assert(f.receiptEvents.every(e=>e==='receipt-read'));}finally{f.h.dispose();}});
test('startup account epoch: failed or unconfirmed secure removal remains unverified',async()=>{for(const mode of ['throw-before','lost-ack','no-delete']){const f=startupAccountFixture({runtimeOverride:freshStartupRuntime()});try{await f.h.settle();attachRetirementRoot(f);f.secure.deleteItemAsync=async()=>{if(mode==='lost-ack')f.setRaw(null);if(mode!=='no-delete')throw Error('secure delete failed');};const failed=await f.ctx.signOut(f.id,noCopy);assert.equal(failed.kind,'failed');assert.match(failed.message,/could not verify secure Google disconnection/);assert.doesNotMatch(failed.message,/Nothing was removed/);await f.h.settle();assert.equal(f.ctx.state.phase,'error');assert(f.receiptRaw);assert.throws(()=>f.epoch(),epochError);assert.ok(!f.events.includes('cache-clear'));assert.match(f.ctx.state.feedback,/Restart Orion/);await assert.rejects(f.ctx.runCloudAccountOperation(f.id,()=>assert.fail('unverified Cloud operation')),/ORION_ACCOUNT_TRANSITION_BUSY/);}finally{f.h.dispose();}}});
test('startup account epoch: unmounted restore cannot publish a session or revive a stale getter',async()=>{const gate=epochDeferred(),f=startupAccountFixture({initialRead:gate.promise});const getter=f.ctx.getVerifiedStartupSession;f.h.dispose();gate.resolve();await f.h.settle();assert.throws(getter,epochError);});
test('startup Cloud reader: exact epoch, account, key and both live scopes required before native calls',async()=>{const f=startupAccountFixture();try{await f.h.settle();const epoch=f.epoch();await assert.rejects(f.ctx.readStartupCloudForSession(epoch,f.id,primary),epochError);await assert.rejects(f.read({profileId:f.id}),epochError);await assert.rejects(f.read(epoch,'foreign-account'),epochError);await assert.rejects(f.read(epoch,f.id,'foreign-key'),epochError);assert.deepEqual(f.events,['secure-read']);const result=await f.read(epoch);assert.equal(result.state,'found');assert.equal(result.profile.profileId,f.id);assert.deepEqual(f.events.slice(1),[['auth-check',f.email],['cloud-read',f.email,primary]]);}finally{f.h.dispose();}});
test('startup Cloud reader: denied, interactive, mismatched or malformed grant does not read profile',async()=>{for(const patch of [{authorized:false},{interactionRequired:true},{accountEmail:'foreign@example.invalid'},{scope:'other'},{grantedScopes:[]},{grantedScopes:null}]){const f=startupAccountFixture();try{await f.h.settle();f.authorization.checkAppDataAuthorization=async()=>({authorized:true,interactionRequired:false,accountEmail:f.email,scope:accountScope,grantedScopes:[accountScope],...patch});await assert.rejects(f.read(f.epoch()),/ORION_STARTUP_CLOUD_READ_UNCONFIRMED/);assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='cloud-read'));}finally{f.h.dispose();}}});
test('startup Cloud reader: foreign profile and native failure are rejected without private error contents',async()=>{const f=startupAccountFixture();try{await f.h.settle();f.store.readPortableProfile=async()=>({state:'found',profileJson:JSON.stringify(create('foreign-id',1)),revisionTag:'fixture-tag',remoteModifiedAt:1});await assert.rejects(f.read(f.epoch()),/^Error: ORION_STARTUP_CLOUD_READ_UNCONFIRMED$/);f.store.readPortableProfile=async()=>{throw Error('private native token example.invalid');};await assert.rejects(f.read(f.epoch()),/^Error: ORION_STARTUP_CLOUD_READ_UNCONFIRMED$/);}finally{f.h.dispose();}});
test('startup Cloud reader: unmount during authorization rejects response before profile read',async()=>{const gate=epochDeferred(),f=startupAccountFixture();await f.h.settle();const epoch=f.epoch();f.authorization.checkAppDataAuthorization=()=>gate.promise;const pending=f.read(epoch);await f.h.settle();f.h.dispose();gate.resolve({authorized:true,interactionRequired:false,accountEmail:f.email,scope:accountScope,grantedScopes:[accountScope]});await assert.rejects(pending,epochError);assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='cloud-read'));});
test('startup Cloud reader: unmount during native read rejects stale response and releases reservation',async()=>{const gate=epochDeferred(),f=startupAccountFixture();await f.h.settle();const epoch=f.epoch();let entered=false;f.store.readPortableProfile=()=>{entered=true;return gate.promise;};const pending=f.read(epoch);await f.h.settle();assert.ok(entered);f.h.dispose();gate.resolve({state:'missing',revisionTag:null});await assert.rejects(pending,epochError);assert.equal(runtime.canWriteLibraryV1(null),true);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.id),false);});
test('startup Cloud reader: live read excludes overlapping account operations; missing is read-only truth',async()=>{const gate=epochDeferred(),f=startupAccountFixture();try{await f.h.settle();const epoch=f.epoch();f.store.readPortableProfile=()=>gate.promise;const pending=f.read(epoch);await f.h.settle();await assert.rejects(f.ctx.runCloudAccountOperation(f.id,()=>assert.fail('overlap')),/ORION_ACCOUNT_TRANSITION_BUSY/);assert.equal((await f.ctx.signOut(f.id,noCopy)).kind,'failed');await assert.rejects(f.ctx.readStartupCloudForSession(epoch,f.id,primary),/ORION_ACCOUNT_TRANSITION_BUSY/);let waited=false;const wait=f.ctx.waitForCloudAccountOperation().then(()=>{waited=true;});await f.h.settle();assert.equal(waited,false);gate.resolve({state:'missing',revisionTag:null});assert.deepEqual(await pending,{state:'missing',revisionTag:null});await wait;assert.equal(waited,true);assert.equal(f.epoch(),epoch);assert.equal(await f.ctx.runCloudAccountOperation(f.id,async current=>current()),true);}finally{f.h.dispose();}});

test('startup Cloud reader: qualified admission controller recovers using actual AccountProvider epoch and native read adapter',async()=>{
  const data=fixture(),f=startupAccountFixture({accountId:data.target});try{await f.h.settle();await pendingStartup(data);const preserved=protectedData(data);let prepared=0;
    f.store.readPortableProfile=async(email,key)=>{assert.equal(email,f.email);assert.equal(key,primary);return {state:'found',profileJson:JSON.stringify(data.remote.profile),revisionTag:data.remote.revisionTag,remoteModifiedAt:null};};
    const controller=engine.createLibraryStartupAdmissionControllerV1({root:data.root,getVerifiedSession:f.ctx.getVerifiedStartupSession,readCloudForSession:f.ctx.readStartupCloudForSession,prepareProfile(session,guard){assert.equal(session,f.epoch());guard();prepared++;return true;}});
    assert.deepEqual(await controller.initialize(f.epoch()),admissionReady('recovered'));assert.equal(controller.isAdmissionOpen(f.epoch()),true);assert.equal(prepared,1);assert.equal(data.writes,1);assert.equal(j(data).phase,'completed');assert.deepEqual(protectedData(data),preserved);
  }finally{f.h.dispose();}
});

// 5D.3A.4C: actual LibraryProfileProvider and AccountProvider, recovered
// storage/migration/coordinators and simulated native bridge/scheduler.
function profileProviderFixture(account, root, {unavailable=false,runtimeOverride=null}={}) {
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'), h=hookHarness();
  const fakeReact={...h.react,createContext(){return {Provider:Symbol('profile-provider')};},createElement(_c,p){return p.value;}};
  const modules=['../src/features/account/LibraryProfileContext.tsx','../src/features/account/myListSyncCheckpoint.ts','../src/features/account/watchedSyncCheckpoint.ts','../src/features/account/viewingActivitySyncCheckpoint.ts'];
  const ids=modules.map(n=>require.resolve(n)),saved=ids.map(n=>require.cache[n]);
  const oldTS=require.extensions['.ts'],oldTSX=require.extensions['.tsx'],oldLoad=Module._load;
  const compile=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText,f);
  let Provider;
  try {
    ids.forEach(n=>delete require.cache[n]);require.extensions['.ts']=compile;require.extensions['.tsx']=compile;
    Module._load=function(request,parent,isMain){
      if(request==='react')return fakeReact;
      if(request==='../../context/AccountContext')return {useOrionAccount:()=>account.ctx};
      if(runtimeOverride&&request==='../library/libraryReconciliationLocal')return runtimeOverride.engine;
      if(runtimeOverride&&request==='../library/libraryRuntimeTransitionCoordinator')return runtimeOverride.runtime;
      if(request==='../../services/storageAdapter')return {mmkvStorageAdapter:root,getMobileStorageHealth:()=>({state:unavailable?'unavailable':'ready'})};
      if(request==='@orion/shared/types')return Object.assign({},...typeModules.map(n=>oldLoad(path.join(shared,'types',n+'.ts'),parent,isMain)));
      if(request.startsWith('@orion/shared/api/'))return oldLoad(path.join(shared,'api',request.slice('@orion/shared/api/'.length)+'.ts'),parent,isMain);
      return oldLoad.apply(this,arguments);
    };
    Provider=require(modules[0]).LibraryProfileProvider;
  } finally {
    Module._load=oldLoad;if(oldTS)require.extensions['.ts']=oldTS;else delete require.extensions['.ts'];if(oldTSX)require.extensions['.tsx']=oldTSX;else delete require.extensions['.tsx'];
    ids.forEach((n,i)=>{if(saved[i])require.cache[n]=saved[i];else delete require.cache[n];});
  }
  h.start(Provider,{children:null});
  return {h,get ctx(){return h.result;},render(){h.update({children:null});},async settle(){await account.h.settle();h.update({children:null});await h.settle();}};
}
function bareProfileRoot(){const map=new Map(),events=[];return {map,events,get:k=>map.get(k)??null,set(k,v){events.push(k);map.set(k,v);},remove(k){events.push(k);map.delete(k);}};}
function disposeProfiles(a,p){p.h.dispose();a.h.dispose();}
const expectClosedProfile=p=>{assert.equal(p.ctx.ready,false);assert.equal(p.ctx.cloudEligible,false);assert.equal(p.ctx.isAdmissionOpen(),false);};
// Phase 5E: actual account and library providers; no mocked import owner.
function exchangePlanFor(storage){const {loader}=require('./helpers/animeModules.cjs');const format=loader({'@orion/shared/types':Object.assign({},...typeModules.map(n=>require(path.join(shared,'types',n+'.ts'))))})('apps/mobile/src/features/library/libraryExchangeFormat.ts');const source=bareProfileRoot();setMy(source,98);const text=format.createLibraryExchangeV1(format.captureExchangeRaw(source),'my-list').text;return format.planLibraryExchangeImportV1(format.captureExchangeRaw(storage),text,['myList'],'merge');}
for(const signedIn of [false,true])test('Phase 5E root import verifies current '+(signedIn?'Google':'independent')+' profile and preserves the other scope',async()=>{const a=startupAccountFixture({signedIn}),root=bareProfileRoot();setMy(root,42);await a.h.settle();const p=profileProviderFixture(a,root);try{await p.h.settle();if(signedIn){expectClosedProfile(p);p.ctx.chooseDeviceLibrary('copy');await p.h.settle();}assert(p.ctx.ready);const local=profiles.openReadyLibraryProfileV1(root,null).storage,before=local.get('saved');const plan=exchangePlanFor(p.ctx.storage);assert.equal(await p.ctx.importLibrary(plan),'committed');assert.deepEqual(JSON.parse(p.ctx.storage.get('savedOrder')),['movie_42','movie_98']);assert.equal(root.get('phase5.libraryImport.v1:journal'),null);if(signedIn)assert.equal(local.get('saved'),before);assert(!a.events.some(e=>Array.isArray(e)&&e[0]==='cloud-read'));}finally{disposeProfiles(a,p);}});
test('Phase 5E root startup rolls back an interrupted exact local import before admission',async()=>{const root=bareProfileRoot(),storage=profiles.ensureLocalLibraryProfileV1(root).storage;setMy(storage,42);const plan=exchangePlanFor(storage);const key='phase5.libraryImport.v1:journal';root.set(key,JSON.stringify({schemaVersion:1,profileId:null,operationId:'import-fixture-00001',state:'pending',before:plan.before,after:plan.after}));storage.set('saved',plan.after.saved);const a=startupAccountFixture({signedIn:false});await a.h.settle();const p=profileProviderFixture(a,root);try{await p.h.settle();assert(p.ctx.ready);assert.equal(root.get(key),null);assert.equal(storage.get('saved'),plan.before.saved);assert.equal(storage.get('savedOrder'),plan.before.savedOrder);}finally{disposeProfiles(a,p);}});
test('live profile: secure restoration precedes local binding and preserves the legacy source',async()=>{const gate=epochDeferred(),a=startupAccountFixture({signedIn:false,initialRead:gate.promise}),root=bareProfileRoot();setMy(root,41);const before=root.get('saved'),p=profileProviderFixture(a,root);try{expectClosedProfile(p);assert.equal(p.ctx.presentationReady,false);assert.equal(p.ctx.storage,null);assert.equal(root.events.length,2);gate.resolve();await p.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.profileId,null);assert.equal(p.ctx.storage.get('saved'),before);assert.equal(root.get('saved'),before);assert.equal(p.ctx.cloudEligible,false);assert.equal(p.ctx.isAdmissionOpen(),true);assert.ok(!a.events.some(e=>Array.isArray(e)));}finally{disposeProfiles(a,p);}});
test('live profile: Google migration clears obsolete checkpoints before publishing scoped binding',async()=>{const a=startupAccountFixture(),root=bareProfileRoot();setMy(root,52);for(const key of keys)root.set(key+a.id,'old');await a.h.settle();const p=profileProviderFixture(a,root);try{expectClosedProfile(p);await p.h.settle();expectClosedProfile(p);assert.equal(typeof p.ctx.chooseDeviceLibrary,'function');p.ctx.chooseDeviceLibrary('copy');await p.h.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.cloudEligible,true);assert.equal(p.ctx.profileId,a.id);assert.equal(p.ctx.storage.get('saved'),root.get('saved'));assert.equal(profiles.openReadyLibraryProfileV1(root,null).storage.get('saved'),root.get('saved'));for(const key of keys)assert.equal(root.get(key+a.id),null);assert.ok(!a.events.some(e=>Array.isArray(e)));}finally{disposeProfiles(a,p);}});
test('live profile: recovery completes through actual AccountProvider reader before binding any storage',async()=>{const f=fixture();await pendingStartup(f);const a=startupAccountFixture({accountId:f.target});await a.h.settle();const gate=epochDeferred();let entered=false;a.store.readPortableProfile=async()=>{entered=true;return gate.promise;};const p=profileProviderFixture(a,f.root);try{await p.h.settle();assert.ok(entered);expectClosedProfile(p);assert.equal(p.ctx.storage,null);assert.equal(runtime.canWriteLibraryV1(null),false);assert.equal(runtime.canWriteLibraryV1(f.target),false);await assert.rejects(a.ctx.runCloudAccountOperation(f.target,()=>assert.fail('ordinary account admitted')));gate.resolve({state:'found',profileJson:JSON.stringify(f.remote.profile),revisionTag:f.remote.revisionTag,remoteModifiedAt:1});await p.h.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.cloudEligible,true);assert.equal(p.ctx.storage.get('savedOrder'),'["movie_1","movie_2","movie_3"]');assert.equal(j(f).phase,'completed');assert.equal(f.writes,1);assert.equal(runtime.canWriteLibraryV1(f.target),true);}finally{gate.resolve({state:'missing'});disposeProfiles(a,p);}});
test('live profile: offline recovery withholds binding, keeps evidence and denies ordinary account operations',async()=>{const f=fixture();await pendingStartup(f);const raw=f.root.get(slot),before=f.persisted(),a=startupAccountFixture({accountId:f.target});await a.h.settle();a.store.readPortableProfile=async()=>{throw Error('secret native failure');};const p=profileProviderFixture(a,f.root);try{await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(p.ctx.presentationReady,false);assert.equal(p.ctx.storage,null);assert.equal(p.ctx.errorCode,'LIBRARY_STARTUP_CLOUD_UNCONFIRMED');assert.deepEqual(f.persisted(),before);assert.equal(f.root.get(slot),raw);await assert.rejects(a.ctx.runCloudAccountOperation(f.target,()=>assert.fail('ordinary account admitted')));assert.equal(runtime.canWriteLibraryV1(f.target),true);}finally{disposeProfiles(a,p);}});
test('live profile: malformed empty journal and marker never admit implicit profile migration',async()=>{for(const key of [slot,deferredSlot]){const root=bareProfileRoot();root.set(key,'');const a=startupAccountFixture({signedIn:false});await a.h.settle();const p=profileProviderFixture(a,root);try{await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(p.ctx.storage,null);assert.deepEqual([...root.map],[[key,'']]);}finally{disposeProfiles(a,p);}}});
test('live profile: signed out with pending reconciliation is not an absent-journal local startup',async()=>{const f=fixture();await pendingStartup(f);const before=f.persisted(),a=startupAccountFixture({signedIn:false});await a.h.settle();const p=profileProviderFixture(a,f.root);try{await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(p.ctx.errorCode,'LIBRARY_STARTUP_IDENTITY_REQUIRED');assert.deepEqual(f.persisted(),before);}finally{disposeProfiles(a,p);}});
test('live profile: unavailable backend never attempts profile preparation',async()=>{const root=bareProfileRoot(),a=startupAccountFixture({signedIn:false});await a.h.settle();const p=profileProviderFixture(a,root,{unavailable:true});try{await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(root.events.length,0);}finally{disposeProfiles(a,p);}});
test('live profile: preexisting Cloud queue drains before binding or migration',async()=>{const root=bareProfileRoot(),a=startupAccountFixture();await a.h.settle();const gate=epochDeferred();const prior=cloudCoordinator.runPortableProfileCloudTransaction(a.id,()=>gate.promise);const p=profileProviderFixture(a,root);try{await p.h.settle();expectClosedProfile(p);assert.equal(root.events.length,0);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(a.id),true);gate.resolve();await prior;await p.h.settle();assert.equal(p.ctx.ready,true);}finally{gate.resolve();disposeProfiles(a,p);}});
test('live profile: sign-out review keeps presentation but revokes ordinary access until fresh epoch binds',async()=>{const a=startupAccountFixture(),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root);try{await p.h.settle();const old=p.ctx,epoch=a.epoch();assert.equal(old.isAdmissionOpen(),true);const gate=epochDeferred();const queued=cloudCoordinator.runPortableProfileCloudTransaction(a.id,()=>gate.promise);const review={kind:'review',plan:{},stale:false};const result=a.ctx.signOut(a.id,()=>review);assert.equal(old.isAdmissionOpen(),false);assert.equal(old.canPersistRetiringPlayback(),true);await a.h.settle();p.render();expectClosedProfile(p);assert.equal(p.ctx.presentationReady,true);assert.equal(p.ctx.scopeId,old.scopeId);gate.resolve();await queued;assert.equal((await result).kind,'review');await p.settle();assert.equal(p.ctx.ready,true);assert.notEqual(a.epoch(),epoch);assert.equal(p.ctx.scopeId,old.scopeId);assert.equal(old.isAdmissionOpen(),false);assert.equal(old.canPersistRetiringPlayback(),false);assert.equal(p.ctx.isAdmissionOpen(),true);}finally{disposeProfiles(a,p);}});
test('live profile: successful sign-out never publishes previous account storage as local',async()=>{const a=startupAccountFixture(),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root);try{await p.h.settle();const old=p.ctx;setMy(old.storage,93);assert.equal((await a.ctx.signOut(a.id,noCopy)).kind,'signed-out');await a.h.settle();p.render();assert.equal(p.ctx.presentationReady,false);assert.equal(p.ctx.storage,null);await p.h.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.profileId,null);assert.notEqual(p.ctx.scopeId,old.scopeId);assert.equal(p.ctx.storage.get('saved'),null);assert.ok(old.storage.get('saved').includes('movie_93'));assert.equal(old.isAdmissionOpen(),false);}finally{disposeProfiles(a,p);}});
test('live profile: unmount during pending native recovery cannot publish or complete stale local application',async()=>{const f=fixture();await pendingStartup(f);const before=f.persisted(),a=startupAccountFixture({accountId:f.target});await a.h.settle();const gate=epochDeferred();let entered=false;a.store.readPortableProfile=()=>{entered=true;return gate.promise;};const p=profileProviderFixture(a,f.root);try{await p.h.settle();assert.ok(entered);p.h.dispose();gate.resolve({state:'found',profileJson:JSON.stringify(f.remote.profile),revisionTag:f.remote.revisionTag,remoteModifiedAt:1});await a.h.settle();assert.deepEqual(f.persisted(),before);assert.equal(runtime.canWriteLibraryV1(null),true);assert.equal(cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),false);}finally{a.h.dispose();}});

function scopedWriterHarness(storage, options) {
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness();
  const {loader}=require('./helpers/animeModules.cjs');const jsx=(type,props)=>({type,props});
  const types=Object.assign({},...typeModules.map(n=>require(path.join(shared,'types',n+'.ts'))));
  const load=loader({react:{...h.react,createContext:()=>({Provider:'Provider'})},'react/jsx-runtime':{jsx,jsxs:jsx},
    '@orion/shared/types':types,'@orion/shared/api':{tmdbFetch:options.tmdbFetch??(async()=>({}))},
    '@orion/shared/sources':{getEffectivePlayerSources:()=>[],isManualAnimeProvider:()=>false},
    '../features/playback/animeSourceAffinity':{getAnimeAffinity:()=>null},'../services/mobileDiagnostics':{updateMobileDiagnostics(){}}});
  const Provider=load('apps/mobile/src/context/LibraryContext.tsx').LibraryProvider;
  const props={children:null,storage,profileId:options.profileId??null,isAdmissionOpen:options.isAdmissionOpen,canPersistRetiringPlayback:options.canPersistRetiringPlayback??(()=>false)};
  h.start(Provider,props);
  return {h,load,props,get library(){return h.result.props.children.props.children.props.value;}};
}
const playbackInput={item:{id:73,title:'Synthetic'},mediaType:'movie',currentTime:25,duration:90,evidence:'native-video-event',sessionId:'verified-synthetic'};
test('live writer: stale render snapshot cannot admit ordinary mutations or playback after admission closes',async()=>{const root=bareProfileRoot();let open=true;const f=scopedWriterHarness(root,{isAdmissionOpen:()=>open});try{const old=f.library;old.toggleSave(my(1));await f.h.settle();const before=[...root.map];open=false;old.toggleSave(my(2));old.markWatched(my(3));old.clearHistory();old.recordPlayback(playbackInput);assert.throws(()=>old.replaceMyListFromSync({},[]),/LIBRARY_STARTUP_ADMISSION_CLOSED/);assert.throws(()=>old.replaceWatchedFromSync({}),/LIBRARY_STARTUP_ADMISSION_CLOSED/);assert.throws(()=>old.replaceViewingActivityFromSync([],{}),/LIBRARY_STARTUP_ADMISSION_CLOSED/);assert.deepEqual([...root.map],before);}finally{f.h.dispose();}});
test('live writer: same-scope replacement rehydrates all collections and cannot reopen old callbacks',async()=>{const root=bareProfileRoot();let oldOpen=true;const f=scopedWriterHarness(root,{isAdmissionOpen:()=>oldOpen});try{const old=f.library;old.toggleSave(my(1));await f.h.settle();oldOpen=false;const nextStorage={get:root.get,set:root.set,remove:root.remove};setMy(root,2);root.set('watched','{"movie_2":{"id":2}}');root.set('history','[{"id":2}]');root.set('progress','{"movie_2":{"currentTime":17}}');f.h.update({...f.props,storage:nextStorage,isAdmissionOpen:()=>true});await f.h.settle();assert.deepEqual(f.library.savedOrder,['movie_2']);assert.equal(f.library.watched.movie_2.id,2);assert.equal(f.library.history[0].id,2);assert.equal(f.library.progress.movie_2.currentTime,17);const before=[...root.map];old.toggleSave(my(9));old.recordPlayback(playbackInput);assert.deepEqual([...root.map],before);f.library.toggleSave(my(3));assert.ok(root.get('saved').includes('movie_3'));}finally{f.h.dispose();}});
test('live writer: retiring playback retains original scope under fence, ordinary changes remain blocked',async()=>{const root=bareProfileRoot();let open=true,retiring=false;const f=scopedWriterHarness(root,{profileId:'retiring-fixture',isAdmissionOpen:()=>open,canPersistRetiringPlayback:()=>retiring});const runtime=f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');try{open=false;retiring=true;const lease=runtime.beginLibraryRuntimeTransitionFenceV1(['retiring-fixture',null],'synthetic-retiring-fence');try{f.library.toggleSave(my(1));f.library.recordPlayback(playbackInput);assert.equal(root.get('saved'),null);assert.equal(root.get('progress'),null);assert.equal(lease.release(),true);await f.h.settle();assert.equal(JSON.parse(root.get('progress')).movie_73.currentTime,25);retiring=false;f.library.recordPlayback({...playbackInput,currentTime:30});assert.equal(JSON.parse(root.get('progress')).movie_73.currentTime,25);}finally{lease.release();}}finally{f.h.dispose();}});
test('live writer: stale metadata response after session invalidation cannot persist',async()=>{const root=bareProfileRoot(),gate=epochDeferred();let open=true;root.set('progress',JSON.stringify({movie_77:{id:77,title:'Old',currentTime:5,duration:90}}));const f=scopedWriterHarness(root,{isAdmissionOpen:()=>open,tmdbFetch:()=>gate.promise});try{const task=f.library.enrichPlaybackMetadata('movie_77');const before=[...root.map];open=false;gate.resolve({title:'Stale',poster_path:'/synthetic.jpg'});await task;assert.deepEqual([...root.map],before);}finally{f.h.dispose();}});
test('native storage: empty recovery journal, marker, archive and transfer bytes remain distinguishable from absence',()=>{const {loader}=require('./helpers/animeModules.cjs'),map=new Map();const load=loader({'react-native':{Platform:{OS:'android'}},'react-native-mmkv':{createMMKV:()=>({getString:k=>map.get(k),set:(k,v)=>map.set(k,v),remove:k=>map.delete(k)})},'@orion/shared/api':{}});const {mmkvStorageAdapter:root,getMobileStorageHealth}=load('apps/mobile/src/services/storageAdapter.ts');assert.equal(getMobileStorageHealth().state,'ready');for(const key of [slot,deferredSlot,archiveKeyFor('synthetic'),'p8.libraryProfile.v1:data:local:phase5.libraryContinuity.v1:journal']){assert.equal(root.get(key),null);root.set(key,'');assert.equal(root.get(key),'');}root.set('unrelated-legacy','');assert.equal(root.get('unrelated-legacy'),null);});
function syncAdmissionFixture(domain){
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness();const {loader}=require('./helpers/animeModules.cjs');const jsx=(type,props)=>({type,props});
  const types=Object.assign({},...typeModules.map(n=>require(path.join(shared,'types',n+'.ts'))));let open=false,checks=0,reads=0,mutations=0,checkpoints=0;const auth=epochDeferred();const id='sync-epoch-'+domain;
  const profile={cloudEligible:true,profileId:id,isAdmissionOpen:()=>open};const account={state:{phase:'signed-in',profile:{accountId:id,email:id+'@example.invalid'}}};
  const library={saved:{},savedOrder:[],watched:{},history:[],progress:{},replaceMyListFromSync(){mutations++;},replaceWatchedFromSync(){mutations++;},replaceViewingActivityFromSync(){mutations++;}};
  const checkpoint={profileId:id,localSignature:'old',localTruthSignature:'old',cloudNamespaceSignature:'old',verifiedAt:1,schemaVersion:1};
  const load=loader({react:{...h.react,createContext:()=>({Provider:'Provider'})},'react/jsx-runtime':{jsx,jsxs:jsx},'react-native':{AppState:{addEventListener:()=>({remove(){}})}},
    '@orion/shared/types':types,'@orion/shared/api':{reconcilePortableWatchedSteadyStateSyncV1(){mutations++;assert.fail('stale engine');},reconcilePortableViewingActivitySteadyStateSyncV1(){mutations++;assert.fail('stale engine');}},
    '../../context/AccountContext':{useOrionAccount:()=>account},'../../context/LibraryContext':{useLibrary:()=>library},'../../context/NetworkContext':{useNetworkStatus:()=>({online:true,internetReachable:true})},'./LibraryProfileContext':{useOrionLibraryProfile:()=>profile},'./SyncPolicyContext':{useOrionSyncPolicy:()=>({ready:true,getAutomatic:()=>true})},
    './portableProfileAutoSyncHeartbeat':{startPortableProfileAutoSyncHeartbeat:()=>()=>{}},'./nativeGoogleDriveAuthorization':{isNativeGoogleDriveAuthorizationAvailable:()=>true,checkGoogleDriveAppDataAuthorization(){checks++;return auth.promise;}},
    './googleDriveCloudProfileStore':{GoogleDriveCloudProfileStore:class{async read(){reads++;assert.fail('stale read');}async write(){mutations++;assert.fail('stale write');}},reportGoogleDriveCloudFailure(){},describeGoogleDriveCloudFailure:()=>''},
    './myListSyncCheckpoint':{loadMyListSyncCheckpointV1:()=>checkpoint,saveMyListSyncCheckpointV1(){checkpoints++;}},'./watchedSyncCheckpoint':{loadWatchedSyncCheckpointV1:()=>checkpoint,saveWatchedSyncCheckpointV1(){checkpoints++;}},'./viewingActivitySyncCheckpoint':{loadViewingActivitySyncCheckpointV1:()=>checkpoint,saveViewingActivitySyncCheckpointV1(){checkpoints++;}}});
  const name=domain+'SteadyStateSync';h.start(load('apps/mobile/src/features/account/'+name+'.tsx')[name+'Provider'],{children:null});
  return {h,auth,profile,get ctx(){return h.result.props.value;},setOpen(v){open=v;},counts:()=>({checks,reads,mutations,checkpoints})};
}
for(const domain of ['MyList','Watched','ViewingActivity'])test(`live sync: ${domain} refuses closed admission and drops stale authorization completion`,async()=>{const f=syncAdmissionFixture(domain);try{await f.h.settle();f.ctx.refresh();await f.h.settle();assert.deepEqual(f.counts(),{checks:0,reads:0,mutations:0,checkpoints:0});f.setOpen(true);f.ctx.refresh();await f.h.settle();assert.equal(f.counts().checks,1);f.setOpen(false);f.auth.resolve({authorized:true});await f.h.settle();assert.deepEqual(f.counts(),{checks:1,reads:0,mutations:0,checkpoints:0});}finally{f.auth.resolve({authorized:false});f.h.dispose();}});

// 5D.3A.4D: release listeners can execute before the next React commit.
test('combined startup: immediate post-release My List writer rebases on the durable replacement',async()=>{
  const root=bareProfileRoot();setMy(root,1);const f=scopedWriterHarness(root,{isAdmissionOpen:()=>true});
  const rt=f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');let released=false;
  const off=rt.subscribeLibraryRuntimeTransitionsV1(()=>{if(rt.canWriteLibraryV1(null)&&!released){released=true;f.library.toggleSave(my(3));}});
  try{const lease=rt.beginLibraryRuntimeTransitionFenceV1([null],'release-listener-test');setMy(root,2);lease.release();assert.equal(released,true);assert.deepEqual(JSON.parse(root.get('savedOrder')),['movie_2','movie_3']);await f.h.settle();assert.deepEqual(f.library.savedOrder,['movie_2','movie_3']);}finally{off();f.h.dispose();}
});
test('combined startup: immediate post-release Watched writer preserves reconciled Watched truth',async()=>{
  const root=bareProfileRoot();root.set('watched','{"movie_1":{"id":1}}');const f=scopedWriterHarness(root,{isAdmissionOpen:()=>true});const rt=f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');let released=false;
  const off=rt.subscribeLibraryRuntimeTransitionsV1(()=>{if(rt.canWriteLibraryV1(null)&&!released){released=true;f.library.markWatched(my(3));}});
  try{const lease=rt.beginLibraryRuntimeTransitionFenceV1([null],'release-watched-test');root.set('watched','{"movie_2":{"id":2}}');lease.release();assert.deepEqual(Object.keys(JSON.parse(root.get('watched'))).sort(),['movie_2','movie_3']);await f.h.settle();assert.deepEqual(Object.keys(f.library.watched).sort(),['movie_2','movie_3']);}finally{off();f.h.dispose();}
});
test('combined startup: immediate retiring playback after release preserves reconciled progress and history',async()=>{
  const root=bareProfileRoot();let open=true,retiring=false;const id='retiring-release';const f=scopedWriterHarness(root,{profileId:id,isAdmissionOpen:()=>open,canPersistRetiringPlayback:()=>retiring});const rt=f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');let released=false;
  const off=rt.subscribeLibraryRuntimeTransitionsV1(()=>{if(rt.canWriteLibraryV1(id)&&!released){released=true;f.library.recordPlayback(playbackInput);}});
  try{const lease=rt.beginLibraryRuntimeTransitionFenceV1([id,null],'release-playback-test');open=false;retiring=true;root.set('progress','{"movie_2":{"currentTime":19}}');root.set('history','[{"id":2,"media_type":"movie"}]');lease.release();assert.equal(JSON.parse(root.get('progress')).movie_2.currentTime,19);assert.equal(JSON.parse(root.get('progress')).movie_73.currentTime,25);assert.ok(JSON.parse(root.get('history')).some(x=>x.id===2));await f.h.settle();assert.equal(f.library.progress.movie_2.currentTime,19);}finally{off();f.h.dispose();}
});

const uiNodes=tree=>Array.isArray(tree)?tree.flatMap(uiNodes):tree?.props?[tree,...uiNodes(tree.props.children)]:[];
function manualEnrollmentFixture(domain){
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness(),{loader}=require('./helpers/animeModules.cjs');const jsx=(type,props)=>({type,props});const id='manual-'+domain,props={profileId:id,accountEmail:id+'@example.invalid'};
  const types=Object.assign({},...typeModules.map(n=>require(path.join(shared,'types',n+'.ts'))));let open=true,reads=0,writes=0,mutations=0,checkpoints=0,inspections=0;const gate=epochDeferred();let binding={profileId:id,isAdmissionOpen:()=>open};
  const library={saved:{movie_1:my(1)},savedOrder:['movie_1'],watched:{},history:[],progress:{},replaceMyListFromSync(){mutations++;},replaceWatchedFromSync(){mutations++;},replaceViewingActivityFromSync(){mutations++;}};
  const steady={phase:'unenrolled',hasCheckpoint:false,refresh(){},resolveReview(){mutations++;}};
  const aligned=async({store})=>{inspections++;await store.read(primary);return {state:'aligned',checkpoint:{},localCount:domain==='Watched'?0:{history:0,progress:0}};};
  const mocks={react:{...h.react},'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'react-native':{StyleSheet:{create:x=>x},Pressable:'Pressable',Text:'Text',View:'View'},'@expo/vector-icons':{Ionicons:'Icon'},'@orion/shared/types':types,'@orion/shared/tokens':{fontSizes:{},spacing:{},radii:{}},'@orion/shared/api':{inspectPortableWatchedOneShotSyncV1:aligned,inspectPortableViewingActivityOneShotSyncV1:aligned},
    '../../context/LibraryContext':{useLibrary:()=>library},'../../context/ThemeContext':{useOrionTheme:()=>({theme:{}})},'../account/LibraryProfileContext':{useOrionLibraryProfile:()=>binding},'../account/SyncPolicyContext':{useOrionSyncPolicy:()=>({ready:true,getAutomatic:()=>false,setAutomatic(){mutations++;}})},'../account/MyListSteadyStateSync':{useMyListSteadyStateSync:()=>steady},'../account/WatchedSteadyStateSync':{useWatchedSteadyStateSync:()=>steady},'../account/ViewingActivitySteadyStateSync':{useViewingActivitySteadyStateSync:()=>steady},
    './AccountSyncDomainRow':{AccountSyncDomainRow:'DomainRow'},'../../components/OrionDialog':{OrionDialog:'Dialog'},'./useManualSyncPresentation':{useManualSyncPresentation:()=>({manualBusy:false,runManualSync(){mutations++;}})},
    '../account/googleDriveCloudProfileStore':{GoogleDriveCloudProfileStore:class{read(){reads++;return gate.promise;}write(){writes++;assert.fail('unexpected Cloud write');}}},
    '../account/myListSyncCheckpoint':{loadMyListSyncCheckpointV1:()=>null,saveMyListSyncCheckpointV1(){checkpoints++;}},'../account/watchedSyncCheckpoint':{loadWatchedSyncCheckpointV1:()=>null,saveWatchedSyncCheckpointV1(){checkpoints++;}},'../account/viewingActivitySyncCheckpoint':{loadViewingActivitySyncCheckpointV1:()=>null,saveViewingActivitySyncCheckpointV1(){checkpoints++;}}};
  const name=domain==='MyList'?'MyListEnrollmentPreflight':domain+'SyncControl';h.start(loader(mocks)('apps/mobile/src/features/settings/'+name+'.tsx')[name],props);
  const result=()=>({state:'found',profile:profileFromStorage({get:k=>JSON.stringify(library[k]??{})},id),revisionTag:'synthetic',remoteModifiedAt:1});
  return {h,gate,result,counts:()=>({reads,writes,mutations,checkpoints,inspections}),action:()=>uiNodes(h.result).find(x=>x.type==='DomainRow').props.action.onPress,setOpen(v){open=v;},replace(){open=false;binding={profileId:id,isAdmissionOpen:()=>true};h.update(props);}};
}
for(const domain of ['MyList','Watched','ViewingActivity']){
  test(`combined manual ${domain}: a retained Settings handler cannot start enrollment after admission closes`,async()=>{const f=manualEnrollmentFixture(domain);try{const old=f.action();f.setOpen(false);old();await f.h.settle();assert.deepEqual(f.counts(),{reads:0,writes:0,mutations:0,checkpoints:0,inspections:0});}finally{f.gate.resolve(f.result());f.h.dispose();}});
  test(`combined manual ${domain}: an in-flight enrollment read cannot publish a checkpoint after identity changes`,async()=>{const f=manualEnrollmentFixture(domain);try{f.action()();await f.h.settle();assert.equal(f.counts().reads,1);f.setOpen(false);f.gate.resolve(f.result());await f.h.settle();assert.equal(f.counts().checkpoints,0);assert.equal(f.counts().writes,0);assert.equal(f.counts().mutations,0);}finally{f.gate.resolve(f.result());f.h.dispose();}});
  test(`combined manual ${domain}: same-account replacement invalidates retained handlers without blocking new binding`,async()=>{const f=manualEnrollmentFixture(domain);try{const old=f.action();f.replace();old();await f.h.settle();assert.equal(f.counts().reads,0);f.action()();await f.h.settle();assert.equal(f.counts().reads,1);f.gate.resolve(f.result());await f.h.settle();assert.equal(f.counts().checkpoints,1);}finally{f.gate.resolve(f.result());f.h.dispose();}});
}

function cloudSettingsFixture(component,{initialOpen=true}={}){
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness(),{loader}=require('./helpers/animeModules.cjs');const jsx=(type,props)=>({type,props});let open=initialOpen,checks=0,quotas=0,authorizations=0;const gate=epochDeferred(),id='settings-session',email=id+'@example.invalid';let profileBinding={profileId:id,isAdmissionOpen:()=>open};const accountProfile={accountId:id,email,displayName:'Fixture'};
  const account={state:{phase:'signed-in',profile:accountProfile},googleConfigured:true,nativeGoogleAvailable:true,signIn(){},clearFeedback(){},waitForCloudAccountOperation:async()=>{},runCloudAccountOperation:async(profile,fn)=>{assert.equal(profile,id);return fn(()=>profileBinding.isAdmissionOpen());}};
  const mocks={react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'react-native':{StyleSheet:{create:x=>x},Pressable:'Pressable',Text:'Text',View:'View',Image:'Image',ActivityIndicator:'Spinner'},'@expo/vector-icons':{Ionicons:'Icon'},'@orion/shared/types':{},'@orion/shared/tokens':{fontSizes:{},spacing:{},radii:{}},'../../context/ThemeContext':{useOrionTheme:()=>({theme:{}})},'../../context/AccountContext':{useOrionAccount:()=>account},'../account/LibraryProfileContext':{useOrionLibraryProfile:()=>profileBinding},'../../services/responsive':{useResponsiveLayout:()=>({layout:'compact-phone',fontScale:1})},'../appearance/appearanceStudioContrast':{usesContrastSafePresentation:()=>false},'./LibrarySignOutDialog':{LibrarySignOutDialog:'SignOutDialog'},'./LocalLibrarySettingsRows':{LocalLibrarySettingsRows:'LocalLibrarySettingsRows'},'../library/libraryCloudDisconnection':{},'./GoogleDriveStorageUsage':{GoogleDriveStorageUsage:'Quota'},'./LibraryReconciliationEntry':{LibraryReconciliationEntry:'LibraryReconciliationEntry'}, './MyListEnrollmentPreflight':{MyListEnrollmentPreflight:'MyList'},'./WatchedSyncControl':{WatchedSyncControl:'Watched'},'./ViewingActivitySyncControl':{ViewingActivitySyncControl:'ViewingActivity'},'../account/nativeGoogleDriveAuthorization':{isNativeGoogleDriveAuthorizationAvailable:()=>true,checkGoogleDriveAppDataAuthorization:()=>{checks++;return gate.promise;},authorizeGoogleDriveAppData:async()=>{authorizations++;},revokeGoogleDriveAppData:async()=>assert.fail('unexpected revoke')},'../account/googleDriveCloudProfileStore':{getGoogleDriveStorageQuota:()=>{quotas++;return gate.promise;},getGoogleDriveCloudFailureCode:()=>''}};
  const props=component==='GoogleDriveStorageUsage'?{accountEmail:email}:{};h.start(loader(mocks)('apps/mobile/src/features/settings/'+component+'.tsx')[component],props);
  return {h,gate,counts:()=>({checks,quotas,authorizations}),setOpen(v){open=v;},replace(){open=false;profileBinding={profileId:id,isAdmissionOpen:()=>true};h.update(props);},nodes:()=>uiNodes(h.result)};
}
test('combined settings: closed admission does not request Drive authorization status or open native consent',async()=>{const f=cloudSettingsFixture('AccountSettingsContent',{initialOpen:false});try{await f.h.settle();assert.equal(f.counts().checks,0);const button=f.nodes().find(x=>x.props.accessibilityLabel==='Connect Orion Cloud');assert.ok(button);button.props.onPress();await f.h.settle();assert.equal(f.counts().authorizations,0);}finally{f.gate.resolve({authorized:false});f.h.dispose();}});
test('combined settings: stale native authorization response cannot mount enrollment controls',async()=>{const f=cloudSettingsFixture('AccountSettingsContent');try{await f.h.settle();assert.equal(f.counts().checks,1);f.setOpen(false);f.gate.resolve({authorized:true});await f.h.settle();assert.ok(!f.nodes().some(x=>x.type==='MyList'||x.type==='Watched'||x.type==='ViewingActivity'));}finally{f.gate.resolve({authorized:false});f.h.dispose();}});
test('combined quota: closed admission refuses native quota read including retained refresh',async()=>{const f=cloudSettingsFixture('GoogleDriveStorageUsage',{initialOpen:false});try{await f.h.settle();const button=f.nodes().find(x=>x.props.accessibilityLabel==='Refresh Google storage details');assert.ok(button);button.props.onPress();await f.h.settle();assert.equal(f.counts().quotas,0);}finally{f.gate.resolve({usageBytes:1,limitBytes:100});f.h.dispose();}});
test('combined quota: a returned quota from invalidated admission cannot publish a meter',async()=>{const f=cloudSettingsFixture('GoogleDriveStorageUsage');try{await f.h.settle();assert.equal(f.counts().quotas,1);f.setOpen(false);f.gate.resolve({usageBytes:1,limitBytes:100,usageInDriveBytes:1,usageInDriveTrashBytes:0});await f.h.settle();assert.ok(!f.nodes().some(x=>x.props.accessibilityRole==='progressbar'));}finally{f.gate.resolve({usageBytes:1,limitBytes:100});f.h.dispose();}});

test('combined settings: same-account review rebind defers Drive status until the sign-out dialog closes',async()=>{const f=cloudSettingsFixture('AccountSettingsContent');try{f.gate.resolve({authorized:true});await f.h.settle();const button=f.nodes().find(x=>x.props.accessibilityLabel==='Disconnect Google from Orion');assert.ok(button);button.props.onPress();await f.h.settle();assert.ok(f.nodes().some(x=>x.type==='SignOutDialog'));f.replace();await f.h.settle();assert.equal(f.counts().checks,1);const dialog=f.nodes().find(x=>x.type==='SignOutDialog');assert.ok(dialog);dialog.props.onDismiss();await f.h.settle();assert.equal(f.counts().checks,2);assert.ok(!f.nodes().some(x=>x.type==='SignOutDialog'));}finally{f.gate.resolve({authorized:true});f.h.dispose();}});
test('combined settings: old sign-out dialog callback is denied but reviewed replacement binding can submit',async()=>{
 const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness(),{loader}=require('./helpers/animeModules.cjs');const jsx=(type,props)=>({type,props});const id='dialog-fixture';let oldOpen=true,calls=0,dismissed=0;const inspectPreservationCoverage=()=>({myList:'preserved',watched:'preserved',viewingActivity:'missing'});
 let binding={profileId:id,session:{profileId:id},isAdmissionOpen:()=>oldOpen,inspectPreservationCoverage};
 const load=loader({react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'react-native':{StyleSheet:{create:x=>x},Pressable:'Pressable',Text:'Text',View:'View',ActivityIndicator:'Spinner'},'@expo/vector-icons':{Ionicons:'Icon'},'../../components/OrionDialog':{OrionDialog:'Dialog'},'../../context/ThemeContext':{useOrionTheme:()=>({theme:{}})},'../../context/AccountContext':{useOrionAccount:()=>({getPendingDriveStatusCheck:()=>null,signOut:async()=>{calls++;return {kind:'signed-out'};}})},'../account/LibraryProfileContext':{useOrionLibraryProfile:()=>binding},'../../services/storageAdapter':{mmkvStorageAdapter:{}},'../appearance/appearanceStudioContrast':{decorativePresentationBorder:()=>'',studioReadableForeground:()=>''},'../library/libraryContinuityTransfer':{LIBRARY_TRANSFER_DOMAINS:['myList','watched','viewingActivity']},'../library/librarySignOutPreparation':{}});
 const props={profileId:id,onDismiss:()=>{dismissed++;}};h.start(load('apps/mobile/src/features/settings/LibrarySignOutDialog.tsx').LibrarySignOutDialog,props);
 try{await h.settle();assert.ok(h.result.props.actions.some(x=>x.label==='Save Viewing Activity & Sign Out'&&!x.disabled));const old=h.result.props.actions.find(x=>x.label==='Sign Out Without Saving').onPress;oldOpen=false;binding={profileId:id,session:{profileId:id},isAdmissionOpen:()=>true,inspectPreservationCoverage};h.update(props);old();await h.settle();assert.equal(calls,0);h.result.props.actions.find(x=>x.label==='Sign Out Without Saving').onPress();await h.settle();assert.equal(calls,1);assert.equal(dismissed,1);}finally{h.dispose();}
});

// Phase 5D.3C.1: acquire actual ready raw scopes, never a write port.
function liveComparisonFixture(){
 const f=fixture(); for(const key of keys)f.root.remove(key+f.target);let current=true;
 const port={root:f.root,targetProfileId:f.target,isCurrent:()=>current,readCloud:key=>f.port.store.read(key)};
 return {f,port,close:()=>{current=false;},acquire:()=>engine.acquireLiveLibraryComparisonV1(port)};
}
test('live comparison reads three real scopes, preserves all storage bytes and freezes evidence',async()=>{const x=liveComparisonFixture(),before=x.f.persisted(),c=await x.acquire();assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.reads,1);assert.equal(x.f.writes,0);assert.equal(Object.isFrozen(c.input),true);assert.equal(Object.isFrozen(c.evidence.cached),true);const p=plan(c.input,'merge');assert.equal(p.state,'planned');assert.equal(p.resultCounts.myList.active,3);assert.equal(engine.isLiveLibraryComparisonCurrentV1(x.port,c),true);});
test('live comparison distinguishes missing Cloud without creating one',async()=>{const x=liveComparisonFixture();x.f.remote={state:'missing',revisionTag:null};const c=await x.acquire();assert.deepEqual(c.input.cloud,{state:'missing',revisionTag:null});assert.equal(plan(c.input,'replace-local-with-cloud').state,'blocked');assert.equal(x.f.writes,0);});
test('live comparison blocks malformed or changed checkpoint lineage rather than infer tombstones',async()=>{const x=liveComparisonFixture();x.f.root.set(keys[0]+x.f.target,'invalid');await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.writes,0);});
test('live comparison preserves exact checkpoint-confirmed Cloud tombstones in cached evidence',async()=>{const x=liveComparisonFixture();const f=x.f;const remote=copy(f.remote);remote.profile=profileFromStorage(f.cached,f.target);remote.profile.namespaces.myList.records.movie_8={revision:2,updatedAt:4,updatedBy:'fixture',deletedAt:4,value:null};f.remote=remote;
 const {loader}=require('./helpers/animeModules.cjs');const m=loader()('packages/shared/src/types/portableMyList.ts');const saved=JSON.parse(f.cached.get('saved')),order=JSON.parse(f.cached.get('savedOrder'));f.root.set(keys[0]+f.target,JSON.stringify({schemaVersion:1,profileId:f.target,verifiedAt:10,localSignature:m.portableMyListPreviewSignatureV1(previewMy(saved,order)),cloudNamespaceSignature:m.portableMyListNamespaceSignatureV1(remote.profile)}));
 const c=await x.acquire();assert.deepEqual(c.input.cached.profile.namespaces.myList.records.movie_8,remote.profile.namespaces.myList.records.movie_8);assert.equal(c.input.local.profile.namespaces.myList.records.movie_8,undefined);assert.equal(f.writes,0);});
test('live comparison invalidates local or checkpoint changes after acquisition',async()=>{const x=liveComparisonFixture(),c=await x.acquire();x.f.root.set(keys[0]+x.f.target,'changed');assert.equal(engine.isLiveLibraryComparisonCurrentV1(x.port,c),false);});
test('live comparison rejects local writes during Cloud inspection without undoing them',async()=>{const x=liveComparisonFixture();x.port.readCloud=async()=>{setMy(x.f.local,9);return x.f.remote;};await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(JSON.parse(x.f.local.get('savedOrder'))[0],'movie_9');});
test('live comparison rejects wrong account, offline failure and invalid revision',async()=>{for(const bad of [async()=>{throw Error('private credential');},async()=>({state:'found',revisionTag:'x',profile:create('other-account',1)}),async()=>({state:'found',revisionTag:'',profile:create('target-B',1)})]){const x=liveComparisonFixture();x.port.readCloud=bad;await assert.rejects(x.acquire(),e=>e.message==='LIBRARY_RECONCILIATION_COMPARISON_UNCONFIRMED');assert.equal(x.f.writes,0);}});
test('live comparison waits for existing Cloud queue and captures after drain',async()=>{const x=liveComparisonFixture(),gate=epochDeferred();const prior=cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,async()=>{await gate.promise;setMy(x.f.cached,7);});const pending=x.acquire();await Promise.resolve();assert.equal(x.f.reads,0);gate.resolve();await prior;const c=await pending;assert.ok(c.input.cached.profile.namespaces.myList.records.movie_7);});
test('live comparison denies stale session and existing writer transition before remote read',async()=>{const x=liveComparisonFixture();x.close();await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.reads,0);const y=liveComparisonFixture(),lease=runtime.beginLibraryRuntimeTransitionFenceV1([null],'comparison-test-fence');try{await assert.rejects(y.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(y.f.reads,0);}finally{lease.release();}});
test('live comparison blocks unresolved recovery marker before any Cloud call',async()=>{const x=liveComparisonFixture();x.f.root.set('phase5.libraryReconciliation.v1:deferred-unresolved','corrupt');await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.reads,0);});

function liveEntryFixture({authorized=true, delayed=false, owner, existing}={}) {
 const x=existing??liveComparisonFixture(),f=x.f,{hookHarness}=require('./helpers/playerHookHarness.cjs'),{loader}=require('./helpers/animeModules.cjs');const h=hookHarness(),jsx=(type,props)=>({type,props});let epoch={profileId:f.target},admitted=true,checks=0,reads=0;const grant=epochDeferred(),email=existing?.a.email??'fixture@example.invalid',scope='https://www.googleapis.com/auth/drive.appdata';const requests=[];const binding={profileId:f.target,session:epoch,isAdmissionOpen:()=>admitted,executeReconciliation:async(c,a)=>{requests.push({c,a});return owner?owner(c,a):{state:'blocked'};}};const account={getVerifiedStartupSession:()=>epoch,runCloudAccountOperation:async(id,fn)=>{assert.equal(id,f.target);const session=epoch;return fn(()=>epoch===session&&admitted);}};
 const auth={authorized,interactionRequired:false,accountEmail:email,scope,grantedScopes:[scope]};
 const load=loader({react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx},'react-native':{Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x}},'@expo/vector-icons':{Ionicons:'Icon'},'../../context/ThemeContext':{useOrionTheme:()=>({theme:{surface:'#fff',background:'#fff',text:'#111',textSecondary:'#333',border:'#ddd'}})},'../../context/LibraryContext':{useLibrary:()=>({})},'../../context/AccountContext':{useOrionAccount:()=>existing?.a.ctx??account},'../account/LibraryProfileContext':{useOrionLibraryProfile:()=>existing?.p.ctx??binding},'../../services/storageAdapter':{mmkvStorageAdapter:f.root,getMobileStorageHealth:()=>({state:'ready'})},'../account/nativeGoogleDriveAuthorization':{GOOGLE_DRIVE_APPDATA_SCOPE:scope,checkGoogleDriveAppDataAuthorization:async e=>{assert.equal(e,email);checks++;return delayed?grant.promise:auth;}},'../account/googleDriveCloudProfileStore':{GoogleDriveCloudProfileStore:class{constructor(e){assert.equal(e,email);}async read(key){reads++;return f.port.store.read(key);}}},'../library/libraryReconciliationLocal':engine,'./LibraryReconciliationDialog':{LibraryReconciliationDialog:'Comparison',LibraryReconciliationConfirmationDialog:'Review'},'../appearance/appearanceStudioContrast':{decorativePresentationBorder:()=> '#ddd',studioReadableForeground:(_b,c)=>c}});
 h.start(load('apps/mobile/src/features/settings/LibraryReconciliationEntry.tsx').LibraryReconciliationEntry,{profileId:f.target,accountEmail:email});
 return {h,f,grant,auth,requests,setAdmitted(v){admitted=v;h.update({profileId:f.target,accountEmail:email});},refresh(){h.update({profileId:f.target,accountEmail:email});},button:()=>uiNodes(h.result).find(x=>x.props.accessibilityLabel==='Compare libraries').props,dialog:type=>uiNodes(h.result).find(x=>x.type===type)?.props,counts:()=>({checks,reads}),replace(){epoch={profileId:f.target};admitted=false;},dispose(){grant.resolve(auth);h.dispose();}};
}
test('comparison and disconnect rows explain each destination without initiating an operation', async () => {
  const entry = liveEntryFixture();
  const settings = cloudSettingsFixture('AccountSettingsContent');
  try {
    assert.equal(entry.button().accessibilityHint, 'Review your independent device library, the account library on this device and the Orion Cloud copy.');
    assert.ok(uiNodes(entry.button().children).some(node => node.props.children === 'Review your Device, Account and Cloud copies.'));
    assert.deepEqual(entry.counts(), { checks: 0, reads: 0 });
    settings.gate.resolve({ authorized: true });
    await settings.h.settle();
    for (const [label, copy] of [
      ['Disconnect Google from Orion', 'Switch to your independent Local Profile.'],
      ['Disconnect Orion Cloud', 'Keep Google and your account library on this device.'],
    ]) {
      const button = settings.nodes().find(node => node.props.accessibilityLabel === label);
      assert.ok(button && uiNodes(button.props.children).some(node => node.props.children === copy));
    }
    assert.ok(settings.nodes().some(node => node.type === 'Quota'));
    assert.equal(settings.counts().authorizations, 0);
  } finally {
    entry.dispose();
    settings.h.dispose();
  }
});
test('live settings entry opens one actual comparison and mounts explicit confirmation without execution before consent',async()=>{const x=liveEntryFixture();try{const before=x.f.persisted(),press=x.button().onPress;press();press();await x.h.settle();assert.deepEqual(x.counts(),{checks:1,reads:1});const dialog=x.dialog('Comparison');assert.ok(dialog);assert.equal(dialog.isComparisonCurrent(dialog.input),true);const p=plan(dialog.input,'merge');dialog.onReviewChoice('merge',dialog.input,p.comparison.inputEvidence);await x.h.settle();const review=x.dialog('Review');assert.ok(review);assert.equal(review.previewOnly,false);assert.equal(review.review.inputEvidence,p.comparison.inputEvidence);assert.equal(x.requests.length,0);review.onDismiss();await x.h.settle();assert.equal(x.dialog('Review'),undefined);assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);}finally{x.dispose();}});
test('live settings entry discards same-account epoch replacement during native grant',async()=>{const x=liveEntryFixture({delayed:true});try{x.button().onPress();await x.h.settle();assert.equal(x.counts().checks,1);x.replace();x.grant.resolve(x.auth);await x.h.settle();assert.equal(x.counts().reads,0);assert.equal(x.dialog('Comparison'),undefined);}finally{x.dispose();}});
test('live settings entry never requests Cloud read without noninteractive authorization',async()=>{const x=liveEntryFixture({authorized:false});try{x.button().onPress();await x.h.settle();assert.deepEqual(x.counts(),{checks:1,reads:0});assert.equal(x.dialog('Comparison'),undefined);assert.match(JSON.stringify(x.h.result),/Cloud access could not be verified/);assert.match(JSON.stringify(x.h.result),/LC-AUTH/);}finally{x.dispose();}});
test('live settings entry unmount invalidates an admitted read without retry or publication',async()=>{const x=liveEntryFixture({delayed:true});x.button().onPress();await x.h.settle();assert.equal(x.counts().checks,1);x.dispose();await new Promise(resolve=>setImmediate(resolve));assert.equal(x.counts().reads,0);});
test('live settings entry rejects old review action after durable local evidence changes',async()=>{const x=liveEntryFixture();try{x.button().onPress();await x.h.settle();const d=x.dialog('Comparison');assert.ok(d);const p=plan(d.input,'merge');setMy(x.f.cached,20);d.onReviewChoice('merge',d.input,p.comparison.inputEvidence);await x.h.settle();assert.equal(x.dialog('Review'),undefined);assert.equal(x.f.writes,0);}finally{x.dispose();}});

// Phase 5D.3C.2A: verified historical checkpoint reconstruction and guarded
// execution. The live entry stays read-only until it owns a closed gate.
function historicalComparisonFixture(withActivity=false){
 const x=liveComparisonFixture(),f=x.f,{loader}=require('./helpers/animeModules.cjs'),load=loader();
 const m=load('packages/shared/src/types/portableMyList.ts'),w=load('packages/shared/src/types/portableWatchedSync.ts'),a=load('packages/shared/src/types/portableViewingActivity.ts');
 if(withActivity){seedRestartDomains(f);f.cached.set('watched',JSON.stringify({movie_8:{id:8,media_type:'movie',title:'Watched'}}));}
 const historical=profileFromStorage(f.cached,f.target);historical.namespaces.myList.records.movie_8={revision:4,updatedAt:12,updatedBy:'fixture',deletedAt:12,value:null};
 const r=k=>JSON.parse(f.cached.get(k)??(['history','savedOrder'].includes(k)?'[]':'{}'));
 const signatures=[m.portableMyListPreviewSignatureV1(previewMy(r('saved'),r('savedOrder'))),w.portableWatchedTruthSignatureV1(activityPreview.buildMobilePortableWatchedPreviewV1(r('watched'))),a.portableViewingActivityTruthSignatureV1(activityPreview.buildMobilePortableViewingActivityPreviewV1({history:r('history'),progress:r('progress'),watched:r('watched')}))];
 const remoteSigs=[m.portableMyListNamespaceSignatureV1(historical),w.portableWatchedNamespaceSignatureV1(historical),a.portableViewingActivityNamespaceSignatureV1(historical)];
 for(let i=0;i<3;i++) f.root.set(keys[i]+f.target,JSON.stringify({schemaVersion:1,profileId:f.target,verifiedAt:20,[i===0?'localSignature':'localTruthSignature']:signatures[i],cloudNamespaceSignature:remoteSigs[i]}));
 return {...x,historical};
}
test('divergent Cloud with unchanged cached truth reconstructs prior verified namespaces and tombstones',async()=>{const x=historicalComparisonFixture(),before=x.f.persisted(),c=await x.acquire();assert.deepEqual(c.input.cached.profile.namespaces.myList,x.historical.namespaces.myList);assert.equal(c.input.cloud.profile.namespaces.myList.records.movie_8,undefined);assert.equal(plan(c.input,'merge').state,'planned');assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);});
test('divergent lineage with a changed local checkpoint remains blocked without inferring deletion',async()=>{const x=historicalComparisonFixture();setMy(x.f.cached,11);await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.writes,0);});
test('divergent lineage rejects malformed historical record envelope and duplicate key',async()=>{for(const modify of [v=>{v.records[0][1]=-1;},v=>v.records.push(v.records[0])]){const x=historicalComparisonFixture(),k=keys[0]+x.f.target,c=JSON.parse(x.f.root.get(k)),v=JSON.parse(c.cloudNamespaceSignature);modify(v);c.cloudNamespaceSignature=JSON.stringify(v);x.f.root.set(k,JSON.stringify(c));await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.writes,0);}});
test('divergent checkpoint with missing Cloud remains blocked rather than interpreting a deletion',async()=>{const x=historicalComparisonFixture();x.f.remote={state:'missing',revisionTag:null};await assert.rejects(x.acquire(),/COMPARISON_UNCONFIRMED/);assert.equal(x.f.writes,0);});
async function confirmedFixture(choice='merge',historical=false){
 const x=historical?historicalComparisonFixture():liveComparisonFixture(),f=x.f,fresh=freshStartupRuntime();let closed=true,current=true;
 const comparison=await fresh.engine.acquireLiveLibraryComparisonV1(x.port),p=plan(comparison.input,choice);assert.equal(p.state,'planned');
 const approval={targetProfileId:f.target,choice,inputEvidence:p.comparison.inputEvidence,replacementConfirmed:true};
 const port={root:f.root,targetProfileId:f.target,store:{...f.port.store},assertAdmissionClosed(){if(!closed)throw Error('admission open');},isSessionCurrent:()=>current};
 const run=(a=approval,c=comparison)=>fresh.engine.executeConfirmedLiveReconciliationV1(port,c,a,op,'synthetic',30);
 return {...x,...fresh,comparison,approval,port,run,setClosed(v){closed=v;},setCurrent(v){current=v;}};
}
const completedExecution={state:'completed',preservationVerified:true,completionVerified:true,deferredWritesSucceeded:true};
test('confirmed execution merges under both real fences with verified journal before conditional write',async()=>{const x=await confirmedFixture(),f=x.f,read=x.port.store.read,write=x.port.store.write,before=protectedData(f);x.port.store.read=async k=>{assert.equal(x.runtime.canWriteLibraryV1(null),false);assert.equal(x.runtime.canWriteLibraryV1(f.target),false);return read(k);};x.port.store.write=async(k,r)=>{assert.deepEqual(j(f).before,x.comparison.evidence);assert.equal(x.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),true);return write(k,r);};assert.deepEqual(await x.run(),completedExecution);assert.equal(f.writes,1);assert.deepEqual(active(f),['movie_1','movie_2','movie_3']);assert.deepEqual(protectedData(f),before);assert.equal(j(f).phase,'completed');assert.deepEqual(cp(f),j(f).desired.checkpoints);});
test('confirmed execution verifies Cloud replacement without any Cloud write',async()=>{const x=await confirmedFixture('replace-local-with-cloud'),before=protectedData(x.f);assert.deepEqual(await x.run(),completedExecution);assert.equal(x.f.writes,0);assert.deepEqual(active(x.f),['movie_3']);assert.deepEqual(protectedData(x.f),before);});
test('confirmed execution verifies explicit device replacement with one conditional Cloud write',async()=>{const x=await confirmedFixture('replace-cloud-with-local');assert.deepEqual(await x.run(),completedExecution);assert.deepEqual(active(x.f),['movie_1']);assert.equal(x.f.writes,1);assert.equal(x.f.remote.profile.namespaces.myList.records.movie_3.value,null);});
test('confirmed execution supports remote divergence reconstructed from unchanged verified checkpoints',async()=>{const x=await confirmedFixture('merge',true);assert.deepEqual(await x.run(),completedExecution);assert.equal(x.f.writes,1);assert.notEqual(x.f.remote.profile.namespaces.myList.records.movie_8.deletedAt,null);});
test('confirmed execution rejects unconfirmed replacement and stale planner approval without reading or writing',async()=>{const x=await confirmedFixture('replace-cloud-with-local'),reads=x.f.reads,before=x.f.persisted();for(const a of [{...x.approval,replacementConfirmed:false},{...x.approval,inputEvidence:'wrong'}])assert.deepEqual(await x.run(a),{state:'blocked'});assert.equal(x.f.reads,reads);assert.deepEqual(x.f.persisted(),before);});
test('confirmed execution refuses open admission and changed local evidence before remote read',async()=>{const x=await confirmedFixture(),reads=x.f.reads;x.setClosed(false);assert.deepEqual(await x.run(),{state:'blocked'});x.setClosed(true);setMy(x.f.cached,17);assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.f.reads,reads);assert.equal(x.f.writes,0);});
test('confirmed execution rejects changed Cloud revision or session before persistence',async()=>{for(const change of ['revision','session']){const x=await confirmedFixture(),read=x.port.store.read,before=x.f.persisted();x.port.store.read=async k=>{const v=await read(k);if(change==='session')x.setCurrent(false);return change==='revision'?{...v,revisionTag:'newer'}:v;};assert.deepEqual(await x.run(),{state:'blocked'});assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);}});
test('confirmed execution drains existing queue and rejects changed evidence after queue drain',async()=>{const x=await confirmedFixture(),gate=epochDeferred(),reads=x.f.reads;const q=x.cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,async()=>{await gate.promise;setMy(x.f.cached,27);});const running=x.run();await Promise.resolve();assert.equal(x.f.reads,reads);gate.resolve();await q;assert.deepEqual(await running,{state:'blocked'});assert.equal(x.f.reads,reads);assert.equal(x.f.writes,0);});
test('confirmed execution preserves pending journal on conditional conflict and refuses retry',async()=>{const x=await confirmedFixture(),before=protectedData(x.f);x.f.writeMode='conflict';assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(j(x.f).phase,'cloud-pending');assert.deepEqual(protectedData(x.f),before);assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.f.writes,1);});
test('confirmed execution persists deferred marker before accepting callback and clears only after completed replay',async()=>{const x=await confirmedFixture(),read=x.port.store.read;let queued=false,runs=0;x.port.store.read=async k=>{if(!queued){queued=true;assert.ok(x.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{assert.equal(x.f.root.get(deferredSlot),deferredBytes);runs++;}));assert.equal(x.f.root.get(deferredSlot),deferredBytes);}return read(k);};assert.deepEqual(await x.run(),completedExecution);assert.equal(runs,1);assert.equal(x.f.root.get(deferredSlot),null);});
test('confirmed execution retains failed replay evidence across simulated restart and never reports success',async()=>{const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;x.runtime.deferLibraryWriteUntilTransitionReleasedV1(x.f.target,()=>{throw Error('private detail');});}return read(k);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await x.run(),{state:'recovery-required'});}finally{console.warn=warn;}assert.equal(j(x.f).phase,'completed');assert.equal(x.f.root.get(deferredSlot),deferredBytes);const reboot=freshStartupRuntime();assert.deepEqual(reboot.engine.classifyStartupReconciliationV1(x.f.root,x.f.target),blockedStartup('deferred-write-failed'));assert.deepEqual(await x.run(),{state:'blocked'});});
test('confirmed execution retains marker if operation fails after callback admission',async()=>{const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;x.runtime.deferLibraryWriteUntilTransitionReleasedV1(x.f.target,()=>{});}return read(k);};x.f.writeMode='conflict';assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.root.get(deferredSlot),deferredBytes);assert.equal(x.f.writes,1);});
test('divergent Watched and Viewing Activity restore exact prior record envelopes, not invented event times',async()=>{const x=historicalComparisonFixture(true),before=x.f.persisted(),c=await x.acquire();for(const n of ['watched','history','progress']){assert.ok(Object.keys(x.historical.namespaces[n].records).length);assert.deepEqual(c.input.cached.profile.namespaces[n].records,x.historical.namespaces[n].records);}assert.deepEqual(x.f.persisted(),before);});
test('confirmed execution preserves evidence when local persistence fails after verified Cloud write',async()=>{const x=await confirmedFixture(),f=x.f;f.fault=k=>{if(k.endsWith(':savedOrder'))throw Error('interruption');};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(f.writes,1);assert.equal(j(f).phase,'local-pending');assert.deepEqual(j(f).before,x.comparison.evidence);});
test('confirmed execution restores disappeared deferred marker best effort and blocks readiness',async()=>{const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;x.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>x.f.root.remove(deferredSlot));}return read(k);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.root.get(deferredSlot),deferredBytes);assert.equal(j(x.f).phase,'completed');});
test('confirmed execution retains unresolved marker when failing callback also removes it',async()=>{const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;x.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{x.f.root.remove(deferredSlot);throw Error('private failure');});}return read(k);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await x.run(),{state:'recovery-required'});}finally{console.warn=warn;}assert.equal(x.f.root.get(deferredSlot),deferredBytes);assert.equal(j(x.f).phase,'completed');});

// 5D.3C.2B: real root and account execution owner, simulated native bridge.
// Exercise the exact provider operation rather than replacing its gate with a mock.
async function executionOwnerFixture(choice='merge') {
 const x=liveComparisonFixture(),f=x.f,a=startupAccountFixture({accountId:f.target});
 await a.h.settle(); const p=profileProviderFixture(a,f.root);await p.h.settle();assert.equal(p.ctx.ready,true);
 const nativeRead=async(email,key)=>{assert.equal(email,a.email);const r=await f.port.store.read(key);return r.state==='missing'?r:{state:'found',profileJson:JSON.stringify(r.profile),revisionTag:r.revisionTag,remoteModifiedAt:r.remoteModifiedAt};};
 a.store.readPortableProfile=nativeRead;
 a.store.writePortableProfile=async(email,key,profileJson,expectedRevisionTag)=>{assert.equal(email,a.email);assert.equal(runtime.canWriteLibraryV1(null),false);assert.equal(runtime.canWriteLibraryV1(f.target),false);assert.equal(p.ctx.isAdmissionOpen(),false);return f.port.store.write(key,{profile:JSON.parse(profileJson),expectedRevisionTag});};
 const comparison=await x.acquire(),approval={targetProfileId:f.target,choice,inputEvidence:plan(comparison.input,choice).comparison.inputEvidence,replacementConfirmed:choice!=='merge'};
 return {...x,a,p,comparison,approval,nativeRead,run:(ap=approval,c=comparison)=>p.ctx.executeReconciliation(c,ap),dispose:()=>disposeProfiles(a,p)};
}
for(const [choice,expected,writes] of [['merge',['movie_1','movie_2','movie_3'],1],['replace-local-with-cloud',['movie_3'],0],['replace-cloud-with-local',['movie_1'],1]]) {
 test(`root execution owner: ${choice} closes admission synchronously, verifies result and reopens only after replay`,async()=>{const x=await executionOwnerFixture(choice);try{const before=protectedData(x.f),old=x.p.ctx.isAdmissionOpen,gate=epochDeferred();x.a.store.readPortableProfile=async(...args)=>{await gate.promise;return x.nativeRead(...args);};const pending=x.run();assert.equal(old(),false);assert.equal(x.p.ctx.canPersistRetiringPlayback(),true);await x.p.h.settle();assert.equal(x.p.ctx.presentationReady,true);assert.equal(x.p.ctx.cloudEligible,false);gate.resolve();assert.deepEqual(await pending,completedExecution);await x.p.h.settle();assert.equal(old(),true);assert.equal(x.p.ctx.ready,true);assert.equal(x.p.ctx.canPersistRetiringPlayback(),false);assert.deepEqual(active(x.f),expected);assert.equal(x.f.writes,writes);assert.equal(j(x.f).phase,'completed');assert.deepEqual(protectedData(x.f),before);assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.f.writes,writes);}finally{x.dispose();}});
}
test('root execution owner: existing account lifecycle operation rejects request before closing admission',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{const running=x.a.ctx.runCloudAccountOperation(x.f.target,()=>gate.promise);await x.a.h.settle();assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.p.ctx.isAdmissionOpen(),true);assert.equal(x.f.writes,0);assert.equal(x.f.root.get(slot),null);gate.resolve();await running;}finally{gate.resolve();x.dispose();}});
test('root execution owner: stale comparison rejected before account ownership or write',async()=>{const x=await executionOwnerFixture();try{setMy(x.f.cached,88);const before=x.f.persisted(),reads=x.f.reads;assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.p.ctx.isAdmissionOpen(),true);assert.equal(x.f.reads,reads);assert.deepEqual(x.f.persisted(),before);}finally{x.dispose();}});
test('root execution owner: duplicate, sign-out and ordinary Cloud operations denied while native read pending',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{let entered=false;x.a.store.readPortableProfile=async(...args)=>{entered=true;await gate.promise;return x.nativeRead(...args);};const running=x.run();await x.p.h.settle();assert.ok(entered);expectClosedProfile(x.p);assert.equal(x.p.ctx.presentationReady,true);assert.equal(x.p.ctx.canPersistRetiringPlayback(),true);assert.deepEqual(await x.run(),{state:'blocked'});await assert.rejects(x.a.ctx.runCloudAccountOperation(x.f.target,()=>assert.fail('unexpected ordinary Cloud')));assert.equal((await x.a.ctx.signOut(x.f.target,noCopy)).kind,'failed');let waited=false;const wait=x.a.ctx.waitForCloudAccountOperation().then(()=>{waited=true;});await x.a.h.settle();assert.equal(waited,false);gate.resolve();assert.deepEqual(await running,completedExecution);await wait;assert.equal(waited,true);await x.p.h.settle();assert.equal(x.p.ctx.isAdmissionOpen(),true);}finally{gate.resolve();x.dispose();}});
test('root execution owner: invalid noninteractive grant stops native access and retains closed admission',async()=>{const x=await executionOwnerFixture();try{const before=x.f.persisted(),reads=x.f.reads;x.a.authorization.checkAppDataAuthorization=async()=>({authorized:true,interactionRequired:true,accountEmail:x.a.email,scope:accountScope,grantedScopes:[accountScope]});assert.deepEqual(await x.run(),{state:'recovery-required'});await x.p.h.settle();expectClosedProfile(x.p);assert.equal(x.p.ctx.phase,'error');assert.equal(x.p.ctx.errorCode,'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED');assert.equal(x.p.ctx.canPersistRetiringPlayback(),false);assert.equal(x.f.reads,reads);assert.deepEqual(x.f.persisted(),before);assert.deepEqual(await x.run(),{state:'blocked'});}finally{x.dispose();}});
test('root execution owner: changed remote revision prevents write and leaves the root closed',async()=>{const x=await executionOwnerFixture();try{x.f.remote={...x.f.remote,revisionTag:'new-version'};const before=x.f.persisted();assert.deepEqual(await x.run(),{state:'recovery-required'});await x.p.h.settle();expectClosedProfile(x.p);assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);assert.equal(x.f.root.get(slot),null);}finally{x.dispose();}});
test('root execution owner: conditional conflict retains pending journal and closes ordinary operations after settlement',async()=>{const x=await executionOwnerFixture();try{x.f.writeMode='conflict';const before=protectedData(x.f);assert.deepEqual(await x.run(),{state:'recovery-required'});await x.p.h.settle();expectClosedProfile(x.p);assert.equal(j(x.f).phase,'cloud-pending');assert.equal(x.f.writes,1);assert.deepEqual(protectedData(x.f),before);await assert.rejects(x.a.ctx.runCloudAccountOperation(x.f.target,()=>assert.fail('closed admission')));assert.equal((await x.a.ctx.signOut(x.f.target,noCopy)).kind,'failed');assert.deepEqual(await x.run(),{state:'blocked'});}finally{x.dispose();}});
test('root execution owner: drain window preserves playback path, changed raw evidence prevents replacement',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{const q=cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,()=>gate.promise);const old=x.p.ctx;const running=x.run();assert.equal(old.isAdmissionOpen(),false);assert.equal(old.canPersistRetiringPlayback(),true);assert.equal(runtime.canWriteLibraryV1(x.f.target),true);setMy(x.f.cached,64);gate.resolve();await q;assert.deepEqual(await running,{state:'recovery-required'});await x.p.h.settle();expectClosedProfile(x.p);assert.deepEqual(active(x.f),['movie_64']);assert.equal(x.f.writes,0);assert.equal(x.f.root.get(slot),null);}finally{gate.resolve();x.dispose();}});
test('root execution owner: deferred callback is admitted only with marker; success waits for replay and releases gate',async()=>{const x=await executionOwnerFixture();try{let queued=false,replayed=0;x.a.store.readPortableProfile=async(...args)=>{if(!queued){queued=true;assert.equal(x.p.ctx.canPersistRetiringPlayback(),true);assert(runtime.deferLibraryWriteUntilTransitionReleasedV1(x.f.target,()=>{assert.equal(x.p.ctx.isAdmissionOpen(),false);assert.equal(x.f.root.get(deferredSlot),deferredBytes);replayed++;}));assert.equal(x.f.root.get(deferredSlot),deferredBytes);}return x.nativeRead(...args);};assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();assert.equal(replayed,1);assert.equal(x.p.ctx.ready,true);assert.equal(x.f.root.get(deferredSlot),null);}finally{x.dispose();}});
test('root execution owner: root unmount during authorization prevents late native read and completion publication',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{let entered=false;x.a.authorization.checkAppDataAuthorization=async()=>{entered=true;return gate.promise;};const reads=x.f.reads,running=x.run();await x.p.h.settle();assert.ok(entered);x.p.h.dispose();gate.resolve({authorized:true,interactionRequired:false,accountEmail:x.a.email,scope:accountScope,grantedScopes:[accountScope]});assert.deepEqual(await running,{state:'recovery-required'});assert.equal(x.f.reads,reads);assert.equal(x.f.writes,0);assert.equal(x.f.root.get(slot),null);}finally{gate.resolve();x.a.h.dispose();}});

test('root execution owner: invalid or missing replacement approval never claims gate',async()=>{const x=await executionOwnerFixture('replace-cloud-with-local');try{const before=x.f.persisted(),reads=x.f.reads;for(const a of [{...x.approval,replacementConfirmed:false},{...x.approval,inputEvidence:'invalid'},{...x.approval,targetProfileId:'other-account'}]){assert.deepEqual(await x.run(a),{state:'blocked'});assert.equal(x.p.ctx.isAdmissionOpen(),true);}assert.equal(x.f.reads,reads);assert.deepEqual(x.f.persisted(),before);}finally{x.dispose();}});


async function entryReview(x,choice='merge'){x.button().onPress();await x.h.settle();const d=x.dialog('Comparison');assert.ok(d);const p=plan(d.input,choice);assert.equal(p.state,'planned');d.onReviewChoice(choice,d.input,p.comparison.inputEvidence);await x.h.settle();const r=x.dialog('Review');assert.ok(r);return r;}
test('live settings entry: consent hands exact reviewed input and evidence to owner once, keeps busy review despite closed admission',async()=>{const gate=epochDeferred(),x=liveEntryFixture({owner:()=>gate.promise});try{const r=await entryReview(x,'replace-cloud-with-local');r.onConfirm(r.review);r.onConfirm(r.review);await x.h.settle();assert.equal(x.requests.length,1);assert.equal(x.requests[0].c.input,r.review.snapshot);assert.deepEqual(x.requests[0].a,{targetProfileId:x.f.target,choice:'replace-cloud-with-local',inputEvidence:r.review.inputEvidence,replacementConfirmed:true});x.setAdmitted(false);assert.equal(x.dialog('Review').presentation.phase,'processing');r.onDismiss();await x.h.settle();assert.ok(x.dialog('Review'));gate.resolve(completedExecution);await x.h.settle();assert.equal(x.dialog('Review').presentation.phase,'completed');x.setAdmitted(true);x.dialog('Review').onDismiss();await x.h.settle();assert.equal(x.dialog('Review'),undefined);assert.equal(x.f.writes,0);}finally{gate.resolve({state:'blocked'});x.dispose();}});
test('live settings entry: stale dispatch receives terminal blocked status, no owner request',async()=>{const x=liveEntryFixture();try{const r=await entryReview(x);setMy(x.f.cached,65);r.onConfirm(r.review);await x.h.settle();assert.equal(x.requests.length,0);assert.equal(x.dialog('Review').presentation.phase,'blocked');assert.equal(x.dialog('Review').presentation.reason,'stale-comparison');x.dialog('Review').onDismiss();await x.h.settle();assert.equal(x.dialog('Review'),undefined);}finally{x.dispose();}});
test('live settings entry: terminal recovery does not claim success and closing message does not reopen gate',async()=>{const gate=epochDeferred(),x=liveEntryFixture({owner:()=>gate.promise});try{const r=await entryReview(x);r.onConfirm(r.review);x.setAdmitted(false);gate.resolve({state:'recovery-required'});await x.h.settle();assert.equal(x.dialog('Review').presentation.phase,'recovery-required');x.dialog('Review').onDismiss();await x.h.settle();assert.equal(x.button().disabled,true);assert.equal(x.requests.length,1);}finally{gate.resolve({state:'blocked'});x.dispose();}});
test('live settings entry: session change during submission never publishes old result or leaves stale dialog',async()=>{const gate=epochDeferred(),x=liveEntryFixture({owner:()=>gate.promise});try{const r=await entryReview(x);r.onConfirm(r.review);x.replace();x.refresh();assert.equal(x.dialog('Review'),undefined);gate.resolve(completedExecution);await x.h.settle();assert.equal(x.dialog('Review'),undefined);assert.equal(x.requests.length,1);}finally{gate.resolve({state:'blocked'});x.dispose();}});
test('live settings entry: retained completed journal is comparison-only until retirement',async()=>{const x=liveEntryFixture();try{assert.equal(await x.f.execute(),'completed');const r=await entryReview(x,'replace-cloud-with-local');assert.equal(r.previewOnly,true);r.onConfirm(r.review);await x.h.settle();assert.equal(x.requests.length,0);r.onDismiss();await x.h.settle();assert.equal(x.dialog('Review'),undefined);assert.equal(j(x.f).phase,'completed');}finally{x.dispose();}});
test('live settings entry: actual confirmed root execution survives entry unmount and returns verified result',async()=>{const root=await executionOwnerFixture(),gate=epochDeferred();const x=liveEntryFixture({existing:root});try{const r=await entryReview(x);let entered=false;root.a.store.readPortableProfile=async(...args)=>{entered=true;await gate.promise;return root.nativeRead(...args);};r.onConfirm(r.review);await root.p.h.settle();assert.ok(entered);assert.equal(root.p.ctx.isAdmissionOpen(),false);x.refresh();assert.equal(x.dialog('Review').presentation.phase,'processing');x.dispose();gate.resolve();await root.p.h.settle();assert.equal(root.p.ctx.ready,true);assert.equal(j(root.f).phase,'completed');assert.deepEqual(active(root.f),['movie_1','movie_2','movie_3']);assert.equal(root.f.writes,1);}finally{gate.resolve();root.dispose();}});

// Phase 5D.3C.3A: the explicit archive action is local-only and root-owned.
const retiredState={state:'retired'},retirementBlocked={state:'blocked'},retirementRecovery={state:'recovery-required'};
const liveRetirementPort=(f,s)=>({root:s.root,targetProfileId:f.target,assertAdmissionClosed:()=>s.port.assertStartupAdmissionClosed(),isSessionCurrent:()=>s.port.getVerifiedTargetProfileId()===f.target});
const liveArchive=(x)=>x.p.ctx.retireCompletedJournal(x.f.root.get(slot),true);
test('live retirement: observation rejects missing, pending, wrong-account, corrupt and conflicting archive evidence',async()=>{const f=fixture();assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.target),null);await pendingStartup(f);assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.target),null);assert.equal(await engine.resumeLocalReconciliationV1(f.port),'completed');const raw=f.root.get(slot);assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.target),raw);assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.otherId),null);f.root.set(archiveKeyFor(op),'conflict');assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.target),null);f.root.remove(archiveKeyFor(op));f.root.set(slot,'{');assert.equal(engine.observeCompletedReconciliationJournalV1(f.root,f.target),null);});
test('live retirement: exact completed archive succeeds with no Cloud call or current library change, including newer local records',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);profiles.openReadyLibraryProfileV1(s.root,f.target).storage.set('savedOrder','["movie_2"]');const before=s.snapshot(),reads=f.reads,writes=f.writes;assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retiredState);assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(s.engine.isRetiredReconciliationJournalCurrentV1(s.root,f.target,raw),true);assert.deepEqual(s.snapshot(),before);assert.equal(f.reads,reads);assert.equal(f.writes,writes);s.root.set(archiveKeyFor(op),'changed');assert.equal(s.engine.isRetiredReconciliationJournalCurrentV1(s.root,f.target,raw),false);});
test('live retirement: rejects missing consent, wrong raw bytes and wrong authenticated target without mutation',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot),before=s.persisted(),p=liveRetirementPort(f,s);assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(p,raw,false),retirementBlocked);assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(p,raw+' ',true),retirementBlocked);s.identity=f.otherId;assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(p,raw,true),retirementBlocked);assert.deepEqual(s.persisted(),before);});
test('live retirement: queue drain reserves admission and revalidates exact changed active evidence before writing',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),gate=epochDeferred(),raw=s.root.get(slot);try{const queued=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>gate.promise),running=s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true);assert.equal(s.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target),true);s.root.set(slot,raw+' ');gate.resolve();await queued;assert.deepEqual(await running,retirementBlocked);assert.equal(s.root.get(archiveKeyFor(op)),null);assert.equal(s.root.get(slot),raw+' ');}finally{gate.resolve();}});
test('live retirement: archive acknowledgement lost leaves exact active and archive for a fresh explicit retry',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op))throw Error('archive acknowledgement lost');};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);assert.equal(s.root.get(slot),raw);assert.equal(s.root.get(archiveKeyFor(op)),raw);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,next),raw,true),retiredState);assert.equal(next.root.get(slot),null);assert.equal(next.root.get(archiveKeyFor(op)),raw);});
test('live retirement: active removal acknowledgement lost preserves exact archive and no startup replay',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot),reads=f.reads;s.fault=(when,k)=>{if(when==='after'&&k===slot)throw Error('remove acknowledgement lost');};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(next.root.get(archiveKeyFor(op)),raw);assert.equal(f.reads,reads);});
test('live retirement: deferred write during archive preserves marker, replays callback, blocks retirement and restart',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);let runs=0;s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op)){assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>{assert.equal(s.root.get(deferredSlot),deferredBytes);runs++;}));}};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);assert.equal(runs,1);assert.equal(s.root.get(slot),raw);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));});
test('live retirement: failed deferred replay after archive cannot claim success or clear evidence',async()=>{const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);s.fault=(when,k)=>{if(when==='after'&&k===slot){assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>{throw Error('deferred failure');}));}};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);}finally{console.warn=warn;}assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(s.root.get(deferredSlot),deferredBytes);assert.deepEqual(await rebootStartup(f,s.persisted()).run(),blockedStartup('deferred-write-failed'));});
test('root retirement owner: explicit archive reopens only after exact evidence, and a second fresh reconciliation succeeds',async()=>{const x=await executionOwnerFixture();try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();const raw=x.f.root.get(slot),operation=j(x.f).operationId,before=x.f.snapshot(),reads=x.f.reads,writes=x.f.writes;const running=liveArchive(x);assert.equal(x.p.ctx.isAdmissionOpen(),false);assert.deepEqual(await running,retiredState);await x.p.h.settle();assert.equal(x.p.ctx.ready,true);assert.equal(x.f.root.get(archiveKeyFor(operation)),raw);assert.deepEqual(x.f.snapshot(),before);assert.equal(x.f.reads,reads);assert.equal(x.f.writes,writes);const c=await x.acquire(),a={targetProfileId:x.f.target,choice:'merge',inputEvidence:plan(c.input,'merge').comparison.inputEvidence,replacementConfirmed:false};assert.equal(c.journal,null);assert.deepEqual(await x.run(a,c),completedExecution);assert.notEqual(j(x.f).operationId,operation);assert.equal(x.f.root.get(archiveKeyFor(operation)),raw);}finally{x.dispose();}});
test('root retirement owner: stale and unconfirmed requests do not close ordinary admission',async()=>{const x=await executionOwnerFixture();try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();const raw=x.f.root.get(slot);assert.deepEqual(await x.p.ctx.retireCompletedJournal(raw+' ',true),retirementBlocked);assert.deepEqual(await x.p.ctx.retireCompletedJournal(raw,false),retirementBlocked);assert.equal(x.p.ctx.isAdmissionOpen(),true);assert.equal(x.f.root.get(slot),raw);}finally{x.dispose();}});
test('root retirement owner: drains existing Cloud work, rejects duplicate and overlapping account operation',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();const q=cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,()=>gate.promise),raw=x.f.root.get(slot),running=liveArchive(x);assert.equal(x.p.ctx.isAdmissionOpen(),false);assert.equal(x.p.ctx.canPersistRetiringPlayback(),true);assert.equal(x.f.root.get(slot),raw);assert.deepEqual(await liveArchive(x),retirementBlocked);await assert.rejects(x.a.ctx.runCloudAccountOperation(x.f.target,()=>assert.fail('overlap')));gate.resolve();await q;assert.deepEqual(await running,retiredState);await x.p.h.settle();assert.equal(x.p.ctx.ready,true);}finally{gate.resolve();x.dispose();}});
test('root retirement owner: archive write failure retains active record and routes to recovery',async()=>{const x=await executionOwnerFixture();try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();const raw=x.f.root.get(slot),key=archiveKeyFor(j(x.f).operationId);x.f.fault=k=>{if(k===key)throw Error('storage failure');};assert.deepEqual(await liveArchive(x),retirementRecovery);await x.p.h.settle();expectClosedProfile(x.p);assert.equal(x.p.ctx.phase,'error');assert.equal(x.f.root.get(slot),raw);assert.equal(x.f.root.get(key),null);}finally{x.dispose();}});
test('settings archive action: actual root archive is explicit, local-only, and a new comparison permits confirmation',async()=>{const root=await executionOwnerFixture();try{assert.deepEqual(await root.run(),completedExecution);await root.p.h.settle();const x=liveEntryFixture({existing:root});try{const button=()=>uiNodes(x.h.result).find(n=>n.props.accessibilityLabel==='Finish previous library update')?.props;const raw=root.f.root.get(slot),operation=j(root.f).operationId,reads=root.f.reads,writes=root.f.writes;assert.ok(button());assert.equal(root.f.root.get(slot),raw);const press=button().onPress;press();press();await root.p.h.settle();await x.h.settle();x.refresh();assert.equal(root.f.root.get(slot),null);assert.equal(root.f.root.get(archiveKeyFor(operation)),raw);assert.equal(root.f.reads,reads);assert.equal(root.f.writes,writes);assert.equal(button(),undefined);assert.match(JSON.stringify(x.h.result),/Previous library update finished/);const review=await entryReview(x);assert.equal(review.previewOnly,false);}finally{x.dispose();}}finally{root.dispose();}});
test('settings archive action: stale rendered record cannot archive changed evidence',async()=>{const root=await executionOwnerFixture();try{assert.deepEqual(await root.run(),completedExecution);await root.p.h.settle();const x=liveEntryFixture({existing:root});try{const button=uiNodes(x.h.result).find(n=>n.props.accessibilityLabel==='Finish previous library update').props,raw=root.f.root.get(slot);root.f.root.set(slot,raw+' ');button.onPress();await x.h.settle();assert.equal(root.f.root.get(slot),raw+' ');assert.equal(root.p.ctx.isAdmissionOpen(),true);}finally{x.dispose();}}finally{root.dispose();}});

test('root retirement owner: unmounted root invalidates the claimed session before archival after queue drain',async()=>{const x=await executionOwnerFixture(),gate=epochDeferred();try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();const q=cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,()=>gate.promise),raw=x.f.root.get(slot),key=archiveKeyFor(j(x.f).operationId),running=liveArchive(x);x.p.h.dispose();gate.resolve();await q;assert.deepEqual(await running,retirementRecovery);assert.equal(x.f.root.get(slot),raw);assert.equal(x.f.root.get(key),null);}finally{gate.resolve();x.a.h.dispose();}});
test('settings archive action: root ownership survives entry unmount during queue drain',async()=>{const root=await executionOwnerFixture(),gate=epochDeferred();try{assert.deepEqual(await root.run(),completedExecution);await root.p.h.settle();const x=liveEntryFixture({existing:root}),q=cloudCoordinator.runPortableProfileCloudTransaction(root.f.target,()=>gate.promise),raw=root.f.root.get(slot),key=archiveKeyFor(j(root.f).operationId);try{uiNodes(x.h.result).find(n=>n.props.accessibilityLabel==='Finish previous library update').props.onPress();assert.equal(root.p.ctx.isAdmissionOpen(),false);x.dispose();gate.resolve();await q;await root.p.h.settle();assert.equal(root.p.ctx.ready,true);assert.equal(root.f.root.get(slot),null);assert.equal(root.f.root.get(key),raw);}finally{gate.resolve();}}finally{root.dispose();}});

// The failure latch is intentionally sticky; keep this original-engine case last.
// Mount the real LibraryProvider with the existing hook harness. Unrelated
// source affinity and native/metadata ports are mocked explicitly; all
// reconciliation, fence, profile storage and playback projection code is real.
function livePlaybackProvider(x){
 const {hookHarness}=require('./helpers/playerHookHarness.cjs'),{loader}=require('./helpers/animeModules.cjs');const h=hookHarness();let affinityWrites=0;
 const react={...h.react,createContext:()=>({Provider:'Provider'})};const jsx=(type,props)=>({type,props});
 const load=loader({react,'react/jsx-runtime':{jsx,jsxs:jsx},'@orion/shared/api':{tmdbFetch:async()=>({})},'@orion/shared/types':Object.assign({},...typeModules.map(n=>require(path.join(shared,'types',n+'.ts')))), '../features/library/libraryRuntimeTransitionCoordinator':runtime,'../features/library/sourceAffinity':{rememberSourcePreference(){affinityWrites++;},resolveSourcePreference(){return null;}},'../features/playback/animeSourceAffinity':{getAnimeAffinity(){return null;}},'../services/mobileDiagnostics':{updateMobileDiagnostics(){}}});
 h.start(load('apps/mobile/src/context/LibraryContext.tsx').LibraryProvider,{storage:x.f.cached,profileId:x.f.target,isAdmissionOpen:x.p.ctx.isAdmissionOpen,canPersistRetiringPlayback:x.p.ctx.canPersistRetiringPlayback,children:null});
 return {h,get library(){return h.result.props.children.props.children.props.value;},get affinityWrites(){return affinityWrites;}};
}
function actualPlaybackInput(){return {item:{id:'51',title:'Synthetic title',release_date:'2025-01-01',poster_path:'/poster.jpg',backdrop_path:'https://private.example/not-persisted',streamUrl:'https://private.example/stream'},mediaType:'movie',currentTime:35,duration:100,sourceId:'source1',evidence:'native-video-event',sessionId:'verified-playback-session'};}
test('root live durable playback: real LibraryProvider captures verified event and refreshes from durable result, never runs legacy callback',async()=>{
 const x=await executionOwnerFixture();let l;try{l=livePlaybackProvider(x);let queued=false,at;x.a.store.readPortableProfile=async(...args)=>{if(!queued){queued=true;assert.equal(x.p.ctx.canPersistRetiringPlayback(),true);const e=actualPlaybackInput();l.library.recordPlayback(e);const raw=x.f.root.get(payloadSlot),v=JSON.parse(raw).events[0];at=v.observedAt;assert.equal(v.currentTime,35);assert.equal(v.posterPath,'/poster.jpg');assert.equal(v.backdropPath,null);assert(!raw.includes('private.example'));assert.equal(v.profileId,x.f.target);assert.equal(l.affinityWrites,0);e.currentTime=99;assert.equal(payloadProgress({root:x.f.root},x.f.target),undefined);}return x.nativeRead(...args);};assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();await l.h.settle();assert.equal(l.library.progress.movie_51.currentTime,35);assert.equal(l.library.progress.movie_51.lastPlayedAt,at);assert.equal(l.affinityWrites,0);assert.equal(x.p.ctx.isAdmissionOpen(),true);assert.equal(x.f.root.get(payloadSlot),null);}finally{l?.h.dispose();x.dispose();}
});
test('root live durable playback: ordinary and non-opted legacy playback remain on original writer path',async()=>{
 const x=await executionOwnerFixture();let l,lease;try{l=livePlaybackProvider(x);const e=actualPlaybackInput();l.library.recordPlayback(e);assert.equal(l.affinityWrites,1);assert.equal(x.f.root.get(payloadSlot),null);lease=runtime.beginLibraryRuntimeTransitionFenceV1([x.f.target],'legacy-playback-test');l.library.recordPlayback({...e,currentTime:42});assert.equal(l.affinityWrites,1);assert.equal(lease.release(),true);assert.equal(l.affinityWrites,2);assert.equal(payloadProgress({root:x.f.root},x.f.target).currentTime,42);assert.equal(x.f.root.get(payloadSlot),null);}finally{lease?.release();l?.h.dispose();x.dispose();}
});

test('live profile: durable pending startup publishes only after exact reconciliation and playback replay',async()=>{
 const f=fixture();await pendingStartup(f);await cloudCoordinator.runExclusivePortableProfileCloudTransition(f.target,lease=>engine.appendDeferredPlaybackEventV1({root:f.root,targetProfileId:f.target,operationId:op,assertFence:()=>lease.assertHeld()},payloadEvent(f)),[null,f.target]);
 const a=startupAccountFixture({accountId:f.target});await a.h.settle();const gate=epochDeferred();let entered=false;a.store.readPortableProfile=()=>{entered=true;return gate.promise;};const p=profileProviderFixture(a,f.root);try{await p.h.settle();assert(entered);expectClosedProfile(p);assert.equal(p.ctx.storage,null);assert.equal(payloadProgress({root:f.root},f.target),undefined);gate.resolve({state:'found',profileJson:JSON.stringify(f.remote.profile),revisionTag:f.remote.revisionTag,remoteModifiedAt:1});await p.h.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.isAdmissionOpen(),true);assert.equal(JSON.parse(p.ctx.storage.get('progress')).movie_51.currentTime,30);assert.equal(f.root.get(payloadSlot),null);assert.equal(j(f).phase,'completed');assert.equal(f.writes,1);}finally{gate.resolve({state:'missing'});disposeProfiles(a,p);}
});
test('root retirement owner: actual LibraryProvider durably captures playback and rehydrates before readiness',async()=>{
 const x=await executionOwnerFixture();let l,off;try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();l=livePlaybackProvider(x);let captured=false;off=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&runtime.isLibraryRuntimeTransitionActiveV1(x.f.target)){captured=true;l.library.recordPlayback(actualPlaybackInput());assert.equal(JSON.parse(x.f.root.get(payloadSlot)).events[0].currentTime,35);}});const raw=x.f.root.get(slot),writes=x.f.writes;assert.deepEqual(await liveArchive(x),retiredState);await x.p.h.settle();await l.h.settle();assert(captured);assert.equal(x.p.ctx.ready,true);assert.equal(l.library.progress.movie_51.currentTime,35);assert.equal(x.f.root.get(payloadSlot),null);assert.equal(x.f.root.get(archiveKeyFor(JSON.parse(raw).operationId)),raw);assert.equal(x.f.writes,writes);}finally{off?.();l?.h.dispose();x.dispose();}
});

// Phase 5D.3C.3B.2B: persisted startup replay and live retirement durability.
async function seedStartupPayload(f, r, operation=op, events=[payloadEvent(f)]) {
  await r.runFenced(p=>{for(const event of events)r.engine.appendDeferredPlaybackEventV1({...p,operationId:operation},event);});
}
test('durable startup: verified payload without active journal replays under both fences before ready, no Cloud',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r,op,[payloadEvent(f),payloadEvent(f,{eventId:'playback-event-002',profileId:null,observedAt:1100})]);const s=rebootStartup(f,r.persisted()),other=payloadRaw(s,f.otherId),reads=f.reads;let checked=false;s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':progress')){checked=true;assert(!s.runtime.canWriteLibraryV1(null));assert(!s.runtime.canWriteLibraryV1(f.target));assert(s.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target));}};assert.deepEqual(await s.run(),readyStartup('no-journal'));assert(checked);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(payloadProgress(s,null).lastPlayedAt,1100);assert.deepEqual(payloadRaw(s,f.otherId),other);assert.equal(s.root.get(payloadSlot),null);assert.equal(f.reads,reads);assert.equal(f.writes,0);
});
test('durable startup: retained completed reconciliation is not rolled back, no Cloud read',async()=>{
 const f=await completedRetirementFixture(),r=payloadRuntime(f),raw=r.root.get(slot);await seedStartupPayload(f,r);payloadStorage(r,f.target).set('savedOrder','["movie_2"]');const s=rebootStartup(f,r.persisted()),reads=f.reads;assert.deepEqual(await s.run(),readyStartup('completed-retained'));assert.equal(s.root.get(slot),raw);assert.equal(payloadStorage(s,f.target).get('savedOrder'),'["movie_2"]');assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(f.reads,reads);assert.equal(f.writes,1);
});
test('durable startup: pending approved reconciliation settles before replay, never writes Cloud again',async()=>{
 const f=fixture();await pendingStartup(f);const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),reads=f.reads;let replayed=false;s.fault=(when,k,v)=>{if(when==='before'&&k===payloadSlot&&v&&JSON.parse(v).sealed){replayed=true;assert.equal(JSON.parse(s.root.get(slot)).phase,'completed');}};assert.deepEqual(await s.run(),readyStartup('recovered'));assert(replayed);assert.equal(f.reads,reads+1);assert.equal(f.writes,1);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);
});
test('durable startup: unconfirmed Cloud leaves both journals and library untouched',async()=>{
 const f=fixture();await pendingStartup(f,'throw-before');const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),before=s.persisted();assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));assert.deepEqual(s.persisted(),before);assert.equal(f.writes,1);
});
test('durable startup: wrong account or operation does not mutate or read Cloud',async()=>{
 const f=fixture();await pendingStartup(f);const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),before=s.persisted(),reads=f.reads;s.identity=f.otherId;assert.deepEqual(await s.run(),blockedStartup('wrong-account'));s.identity=null;assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(s.persisted(),before);const wrong=payloadRuntime(f);await seedStartupPayload(f,wrong,payloadOp);const w=rebootStartup(f,wrong.persisted()),bad=w.persisted();assert.deepEqual(await w.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(w.persisted(),bad);assert.equal(f.reads,reads);
});
test('durable startup: partial cursor replay resumes after simulated restart, no duplicate history',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r,op,[payloadEvent(f),payloadEvent(f,{eventId:'playback-event-002',currentTime:70,observedAt:1200})]);const s=rebootStartup(f,r.persisted());s.fault=(when,k,v)=>{if(when==='after'&&k===payloadSlot&&v&&JSON.parse(v).cursor===1)throw Error('cursor acknowledgement');};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(payloadProgress(next,f.target).currentTime,70);assert.equal(JSON.parse(payloadStorage(next,f.target).get('history')).filter(h=>h.id===51).length,1);assert.equal(next.root.get(payloadSlot),null);
});
test('durable startup: lost removal acknowledgement retains verified terminal cursor for restart',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted());s.fault=(when,k,v)=>{if(when==='after'&&k===payloadSlot&&v===null)throw Error('remove acknowledgement');};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(JSON.parse(s.root.get(payloadSlot)).cursor,1);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(payloadProgress(next,f.target).currentTime,30);assert.equal(next.root.get(payloadSlot),null);
});
test('durable startup: queue drainage observes changed payload and does not replay',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),gate=epochDeferred(),q=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>gate.promise),run=s.run();try{assert(s.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target));const altered=JSON.parse(s.root.get(payloadSlot));altered.events[0].currentTime=78;s.root.set(payloadSlot,JSON.stringify(altered));const before=s.persisted();gate.resolve();await q;assert.deepEqual(await run,blockedStartup('deferred-write-failed'));assert.deepEqual(s.persisted(),before);assert.equal(f.reads,0);}finally{gate.resolve();}
});
test('durable startup: epoch invalidation during Cloud inspection keeps original pending evidence',async()=>{
 const f=fixture();await pendingStartup(f);const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),read=s.port.readCloudForTarget,before=s.persisted();s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);s.sessionValid=false;return response;};assert.deepEqual(await s.run(),blockedStartup('identity-changed'));assert.deepEqual(s.persisted(),before);assert.equal(f.writes,1);
});
test('durable startup: new verified activity admitted to unsealed recovered queue; legacy callback never runs',async()=>{
 const f=fixture();await pendingStartup(f);const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),read=s.port.readCloudForTarget;s.port.readCloudForTarget=async(...args)=>{assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f,{eventId:'playback-event-002',currentTime:70,observedAt:1200})));return read(...args);};assert.deepEqual(await s.run(),readyStartup('recovered'));assert.equal(payloadProgress(s,f.target).currentTime,70);assert.equal(s.root.get(payloadSlot),null);
});
test('durable retirement: playback at first fence publication is durably replayed after exact archive',async()=>{
 const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot),reads=f.reads,writes=f.writes;let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f)));assert.equal(JSON.parse(s.root.get(payloadSlot)).operationId,op);}});try{assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retiredState);assert(captured);assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);assert.equal(f.reads,reads);assert.equal(f.writes,writes);}finally{off();}
});
test('durable retirement: lost archive removal acknowledgement keeps payload; startup uses archived evidence without resubmitting',async()=>{
 const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot),reads=f.reads;let captured=false;s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op)&&!captured){captured=true;assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f)));}if(when==='after'&&k===slot)throw Error('remove ack lost');};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);assert.equal(s.root.get(slot),null);assert.equal(s.root.get(archiveKeyFor(op)),raw);assert.equal(JSON.parse(s.root.get(payloadSlot)).cursor,0);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(next.root.get(archiveKeyFor(op)),raw);assert.equal(payloadProgress(next,f.target).currentTime,30);assert.equal(f.reads,reads);
});
test('durable retirement: archive conflict retains activity evidence; startup never overwrites conflicting archive',async()=>{
 const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);let captured=false;s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op)&&!captured){captured=true;assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f)));s.root.set(archiveKeyFor(op),'unexpected archive');}};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);const next=rebootStartup(f,s.persisted()),before=next.persisted();assert.deepEqual(await next.run(),blockedStartup('invalid-journal'));assert.deepEqual(next.persisted(),before);
});

test('durable startup: external payload removal during Cloud verification restores last verified bytes under owner fence',async()=>{
 const f=fixture();await pendingStartup(f);const r=payloadRuntime(f);await seedStartupPayload(f,r);const s=rebootStartup(f,r.persisted()),read=s.port.readCloudForTarget,raw=s.root.get(payloadSlot),before=s.root.get(slot);s.port.readCloudForTarget=async(...args)=>{const response=await read(...args);s.root.remove(payloadSlot);return response;};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert.equal(s.root.get(payloadSlot),raw);assert.equal(s.root.get(slot),before);assert.equal(f.writes,1);assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));
});
test('durable startup: new event during sealed cursor replay cannot mix modes or erase original payload',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r);r.setFault((phase,key)=>{if(phase==='before'&&key.endsWith(':history'))throw Error('interrupted');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1({...p,operationId:op})));const s=rebootStartup(f,r.persisted()),before=s.persisted();let attempted=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!attempted&&s.runtime.isLibraryRuntimeTransitionActiveV1(f.target)){attempted=true;assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f,{eventId:'playback-event-002',observedAt:1200})),/DEFERRED_EVIDENCE_FAILED/);}});try{assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert(attempted);assert.deepEqual(s.persisted(),before);}finally{off();}
});
test('durable retirement: archival evidence changes during replay, no further writes or readiness',async()=>{
 const f=await completedRetirementFixture(),s=rebootStartup(f),raw=s.root.get(slot);let captured=false,changed=false;s.fault=(when,k)=>{if(when==='after'&&k===archiveKeyFor(op)&&!captured){captured=true;assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>payloadEvent(f)));}if(when==='after'&&k.endsWith(':progress')&&!changed){changed=true;s.root.set(archiveKeyFor(op),'unexpected archive during replay');}};assert.deepEqual(await s.engine.retireLiveCompletedReconciliationV1(liveRetirementPort(f,s),raw,true),retirementRecovery);assert(changed);assert.notEqual(s.root.get(payloadSlot),null);assert.equal(s.root.get(archiveKeyFor(op)),'unexpected archive during replay');const next=rebootStartup(f,s.persisted()),before=next.persisted();assert.deepEqual(await next.run(),blockedStartup('invalid-journal'));assert.deepEqual(next.persisted(),before);
});

// Actual LibraryProvider capture plus the real durable affinity planner.
test('root durable fidelity: real provider captures bounded metadata and replays verified preference instead of legacy callback',async()=>{
 const x=await executionOwnerFixture();let l;try{l=livePlaybackProvider(x);x.f.cached.set('sourceAffinityV1',JSON.stringify([{key:'movie:51',sourceId:'vidlink',updatedAt:1}]));let queued=false,at;x.a.store.readPortableProfile=async(...args)=>{if(!queued){queued=true;const input=actualPlaybackInput();input.sourceId='vixsrc';Object.assign(input.item,{vote_average:8.1,genre_ids:[18,28],original_language:'ko',first_air_date:'2025-02-30',token:'private-secret'});l.library.recordPlayback(input);const raw=x.f.root.get(payloadSlot),event=JSON.parse(raw).events[0];at=event.observedAt;assert.deepEqual(event.metadata,{releaseDate:'2025-01-01',voteAverage:8.1,genreIds:[18,28],originalLanguage:'ko'});assert(!raw.includes('private-secret'));assert(!raw.includes('private.example'));input.item.genre_ids.push(99);assert.equal(l.affinityWrites,0);}return x.nativeRead(...args);};assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();await l.h.settle();assert.equal(l.affinityWrites,0);assert.deepEqual(JSON.parse(x.f.cached.get('sourceAffinityV1')),[{key:'movie:51',sourceId:'vixsrc',updatedAt:at}]);assert.deepEqual(l.library.history[0].genre_ids,[18,28]);assert.equal(l.library.history[0].vote_average,8.1);assert.equal(l.library.history[0].release_date,'2025-01-01');assert.equal(l.library.history[0].first_air_date,undefined);assert.equal(x.p.ctx.isAdmissionOpen(),true);}finally{l?.h.dispose();x.dispose();}
});
test('root durable fidelity: archive owner applies affinity under both scopes without an extra Cloud write',async()=>{
 const x=await executionOwnerFixture();let l,off;try{assert.deepEqual(await x.run(),completedExecution);await x.p.h.settle();l=livePlaybackProvider(x);let captured=false,at;off=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&runtime.isLibraryRuntimeTransitionActiveV1(x.f.target)){captured=true;l.library.recordPlayback({...actualPlaybackInput(),sourceId:'vidlink'});at=JSON.parse(x.f.root.get(payloadSlot)).events[0].observedAt;}});const writes=x.f.writes;assert.deepEqual(await liveArchive(x),retiredState);await x.p.h.settle();await l.h.settle();assert(captured);assert.deepEqual(JSON.parse(x.f.cached.get('sourceAffinityV1')),[{key:'movie:51',sourceId:'vidlink',updatedAt:at}]);assert.equal(l.affinityWrites,0);assert.equal(x.f.writes,writes);assert.equal(x.p.ctx.ready,true);}finally{off?.();l?.h.dispose();x.dispose();}
});


test('live profile: journal-free Google startup owns first durable fence and publishes only after replay',async()=>{
 const f=fixture(),a=startupAccountFixture({accountId:f.target});await a.h.settle();let captured=false,raw;const off=runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&runtime.isLibraryRuntimeTransitionActiveV1(f.target)){captured=true;assert(runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>validSourceEvent(f)));raw=JSON.parse(f.root.get(payloadSlot));assert.equal(raw.schemaVersion,3);assert.match(raw.operationId,/^startup-/);}});const p=profileProviderFixture(a,f.root);try{await p.h.settle();assert(captured);assert.equal(p.ctx.ready,true);assert.equal(p.ctx.isAdmissionOpen(),true);assert.equal(JSON.parse(p.ctx.storage.get('progress')).movie_51.currentTime,30);assert.deepEqual(JSON.parse(p.ctx.storage.get('sourceAffinityV1')),[affinityEntry('movie:51','vixsrc',1000)]);assert.equal(f.root.get(payloadSlot),null);assert.equal(f.writes,0);}finally{off();disposeProfiles(a,p);}
});
test('live profile: pending Google startup captures fresh playback during actual Cloud reader before publication',async()=>{
 const f=fixture();await pendingStartup(f);const a=startupAccountFixture({accountId:f.target});await a.h.settle();const gate=epochDeferred();let entered=false;a.store.readPortableProfile=()=>{entered=true;assert(runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>validSourceEvent(f)));return gate.promise;};const p=profileProviderFixture(a,f.root);try{await p.h.settle();assert(entered);expectClosedProfile(p);assert.equal(JSON.parse(f.root.get(payloadSlot)).operationId,op);assert.equal(payloadProgress({root:f.root},f.target),undefined);gate.resolve({state:'found',profileJson:JSON.stringify(f.remote.profile),revisionTag:f.remote.revisionTag,remoteModifiedAt:1});await p.h.settle();assert.equal(p.ctx.ready,true);assert.equal(p.ctx.isAdmissionOpen(),true);assert.equal(JSON.parse(p.ctx.storage.get('progress')).movie_51.currentTime,30);assert.equal(f.root.get(payloadSlot),null);assert.equal(f.writes,1);}finally{gate.resolve({state:'missing'});disposeProfiles(a,p);}
});
test('root durable disconnect: actual AccountProvider lifecycle and LibraryProfileProvider create durable owner',async()=>{
 const f=fixture(),a=startupAccountFixture({accountId:f.target});await a.h.settle();const p=profileProviderFixture(a,f.root),modules=disconnectModules(cloudCoordinator);try{await p.h.settle();assert(p.ctx.ready);const epoch=a.epoch();let calls=0;const result=await a.ctx.runCloudAccountOperation(f.target,async current=>{const playback=p.ctx.createCloudDisconnectionPlayback();assert(playback);return modules.execute({profileId:f.target,isCurrent:current,playback,prepare:()=>modules.prepare(f.root,f.target,[]),revoke:async()=>{calls++;assert(runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>validSourceEvent(f)));assert.equal(JSON.parse(f.root.get(payloadSlot)).schemaVersion,3);}});});assert.equal(result.kind,'disconnected');assert.equal(calls,1);assert.equal(a.epoch(),epoch);assert.equal(p.ctx.isAdmissionOpen(),true);assert.equal(payloadProgress({root:f.root},f.target).currentTime,30);assert.equal(f.root.get(payloadSlot),null);}finally{disposeProfiles(a,p);}
});
test('root execution owner: failed deferred replay never opens ordinary admission or reports success',async()=>{const x=await executionOwnerFixture();try{let queued=false;x.a.store.readPortableProfile=async(...args)=>{if(!queued){queued=true;assert(runtime.deferLibraryWriteUntilTransitionReleasedV1(x.f.target,()=>{throw Error('private callback failure');}));}return x.nativeRead(...args);};const warn=console.warn;try{console.warn=()=>{};assert.deepEqual(await x.run(),{state:'recovery-required'});}finally{console.warn=warn;}await x.p.h.settle();expectClosedProfile(x.p);assert.equal(x.p.ctx.phase,'error');assert.equal(j(x.f).phase,'completed');assert.equal(x.f.root.get(deferredSlot),deferredBytes);}finally{x.dispose();}});

// Phase 5D.3C.3B.1: durable payload foundation, no live callback wiring.
const payloadSlot='phase5.libraryReconciliation.v1:deferred-unresolved';
const payloadOp='deferred-activity-operation-001';
function payloadEvent(f,overrides={}) {return {eventId:'playback-event-001',profileId:f.target,id:51,mediaType:'movie',title:'Private viewing title',year:2025,season:null,episode:null,posterPath:'/poster.jpg',backdropPath:null,seriesTitle:null,episodeTitle:null,currentTime:30,duration:100,evidence:'native-video-event',sessionId:'verified-playback-session',sourceId:'source1',sourceVariant:null,completionVerified:false,observedAt:1000,...overrides};}
function payloadRuntime(f,bytes=f.persisted()) {const r=rebootStartup(f,bytes);return {...r,runFenced:fn=>r.cloudCoordinator.runExclusivePortableProfileCloudTransition(f.target,lease=>fn({root:r.root,targetProfileId:f.target,operationId:payloadOp,assertFence(){lease.assertHeld();assert.ok(lease.scopes.includes('local')&&lease.scopes.includes('profile:'+f.target));}}),[null,f.target]),setFault:v=>{r.fault=v;}};}
function payloadStorage(r,profileId){return profiles.openReadyLibraryProfileV1(r.root,profileId).storage;}
function payloadRaw(r,profileId){const s=payloadStorage(r,profileId);return ['watched','history','progress'].map(k=>s.get(k));}
function payloadProgress(r,profileId,key='movie_51'){return JSON.parse(payloadStorage(r,profileId).get('progress')??'{}')[key];}
test('durable activity: append verified immutable event before acceptance, no library writes',async()=>{const f=fixture(),r=payloadRuntime(f),event=payloadEvent(f),before=payloadRaw(r,f.target);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,event);event.currentTime=90;assert.equal(JSON.parse(r.root.get(payloadSlot)).events[0].currentTime,30);});assert.deepEqual(payloadRaw(r,f.target),before);assert.equal(r.engine.inspectDeferredActivityEvidenceV1(r.root,f.target),'recoverable-payload');assert.deepEqual(r.engine.classifyStartupReconciliationV1(r.root,f.target),blockedStartup('deferred-write-failed'));assert.equal(f.writes,0);});
test('durable activity: duplicate ID exact retry is idempotent, conflicting retry blocked',async()=>{const f=fixture(),r=payloadRuntime(f),event=payloadEvent(f);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,event);const bytes=r.root.get(payloadSlot),n=r.events.length;r.engine.appendDeferredPlaybackEventV1(p,event);assert.equal(r.events.length,n);assert.throws(()=>r.engine.appendDeferredPlaybackEventV1(p,{...event,currentTime:31}),/DUPLICATE/);assert.equal(r.root.get(payloadSlot),bytes);});});
test('durable activity: legacy marker is not a payload and is never overwritten',async()=>{const f=fixture(),r=payloadRuntime(f),legacy='{"schemaVersion":1,"state":"unresolved-deferred-write"}';r.root.set(payloadSlot,legacy);assert.equal(r.engine.inspectDeferredActivityEvidenceV1(r.root,null),'historical-payload-unavailable');await r.runFenced(p=>{assert.throws(()=>r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f)));assert.throws(()=>r.engine.replayDeferredPlaybackEventsV1(p));});assert.equal(r.root.get(payloadSlot),legacy);});
test('durable activity: reject wrong scope, invalid evidence, URLs, unsafe numeric and extra payload fields',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>{for(const bad of [{profileId:f.otherId},{id:0},{currentTime:Infinity},{evidence:'opened-only'},{sessionId:''},{posterPath:'https://private.example/token'},{sourceId:'https://example'},{duration:-1},{rawUrl:'secret'},{season:2,episode:1}])assert.throws(()=>r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f,bad)),/INVALID_DEFERRED_EVENT/);});assert.equal(r.root.get(payloadSlot),null);});
test('durable activity: both runtime fences required even if caller falsely claims held',()=>{const f=fixture(),r=payloadRuntime(f);assert.throws(()=>r.engine.appendDeferredPlaybackEventV1({root:r.root,targetProfileId:f.target,operationId:payloadOp,assertFence(){}},payloadEvent(f)),/FENCE_REQUIRED/);assert.equal(r.root.get(payloadSlot),null);});
test('durable activity: verified event append lost acknowledgement retains payload for exact retry',async()=>{const f=fixture(),r=payloadRuntime(f),e=payloadEvent(f);r.setFault((phase,key)=>{if(phase==='after'&&key===payloadSlot)throw Error('lost ack');});await assert.rejects(r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,e)),/lost ack/);const fresh=payloadRuntime(f,r.persisted());await fresh.runFenced(p=>{fresh.engine.appendDeferredPlaybackEventV1(p,e);assert.equal(JSON.parse(fresh.root.get(payloadSlot)).events.length,1);assert.equal(fresh.engine.replayDeferredPlaybackEventsV1(p),'replayed');});assert.equal(payloadProgress(fresh,f.target).currentTime,30);});
test('durable activity: scoped ordered replay preserves independent and unrelated account data',async()=>{const f=fixture(),r=payloadRuntime(f),other=payloadRaw(r,f.otherId),my=payloadStorage(r,f.target).get('saved');await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f,{profileId:null}));r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f,{eventId:'playback-event-002',currentTime:55,observedAt:1100}));r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f,{eventId:'playback-event-003',currentTime:60,observedAt:1200}));assert.equal(r.engine.replayDeferredPlaybackEventsV1(p),'replayed');});assert.equal(payloadProgress(r,null).currentTime,30);assert.equal(payloadProgress(r,f.target).currentTime,60);assert.equal(payloadProgress(r,f.target).lastPlayedAt,1200);assert.equal(JSON.parse(payloadStorage(r,f.target).get('history')).filter(x=>x.id===51).length,1);assert.deepEqual(payloadRaw(r,f.otherId),other);assert.equal(payloadStorage(r,f.target).get('saved'),my);assert.equal(r.root.get(payloadSlot),null);assert.equal(f.writes,0);});
test('durable activity: verified episode completion preserves history and materializes Watched without stale progress',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f,{mediaType:'tv',season:2,episode:3,currentTime:100,completionVerified:true}));assert.equal(r.engine.replayDeferredPlaybackEventsV1(p),'replayed');});const s=payloadStorage(r,f.target),w=JSON.parse(s.get('watched')).tv_51_s2_e3;assert.equal(w.timestamp,1000);assert.equal(w.is_episode,true);assert.equal(payloadProgress(r,f.target,'tv_51_s2_e3'),undefined);assert.equal(JSON.parse(s.get('history'))[0].episode,3);});
test('durable activity: pending reconciliation blocks playback replay without changing evidence',async()=>{const f=fixture(),fresh=freshStartupRuntime(),a=f.prepare();f.writeMode='throw-before';assert.equal(await fresh.engine.executeLocalReconciliationV1(f.port,a.input,a.approval,a.evidence,op,'synthetic',20),'recovery-required');const r=payloadRuntime(f);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f));const bytes=r.persisted();assert.throws(()=>r.engine.replayDeferredPlaybackEventsV1(p),/RECONCILIATION_PENDING/);assert.deepEqual(r.persisted(),bytes);});});
test('durable activity: stale newer progress blocks replay rather than overwriting',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>{const e=payloadEvent(f);r.engine.appendDeferredPlaybackEventV1(p,e);const s=payloadStorage(r,f.target);s.set('progress',JSON.stringify({movie_51:{id:51,mediaType:'movie',lastPlayedAt:2000,currentTime:90,duration:100}}));const before=s.get('progress');assert.throws(()=>r.engine.replayDeferredPlaybackEventsV1(p),/CONFLICT/);assert.equal(s.get('progress'),before);assert.notEqual(r.root.get(payloadSlot),null);});});
test('durable activity: partial writes and lost acknowledgements resume exact planned bytes after restart',async()=>{for(const phase of ['before','after'])for(const field of ['watched','progress','history']){const f=fixture(),r=payloadRuntime(f);const e=payloadEvent(f,{completionVerified:field==='watched'});await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,e));r.setFault((when,key)=>{if(when===phase&&key.endsWith(':'+field))throw Error('interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)),/interruption/);assert.ok(JSON.parse(r.root.get(payloadSlot)).plan);const fresh=payloadRuntime(f,r.persisted());await fresh.runFenced(p=>assert.equal(fresh.engine.replayDeferredPlaybackEventsV1(p),'replayed'));assert.equal(JSON.parse(payloadStorage(fresh,f.target).get('history'))[0].lastPlayedAt,1000);assert.equal(fresh.root.get(payloadSlot),null);}});
test('durable activity: tampered planned after image cannot replay arbitrary bytes',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f)));r.setFault((phase,key)=>{if(phase==='before'&&key.endsWith(':history'))throw Error('interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));r.setFault(null);const j=JSON.parse(r.root.get(payloadSlot));j.plan.after.history='[]';r.root.set(payloadSlot,JSON.stringify(j));assert.equal(r.engine.inspectDeferredActivityEvidenceV1(r.root,f.target),'invalid-evidence');const bytes=r.persisted();await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)),/INVALID_DEFERRED_PLAN/);assert.deepEqual(r.persisted(),bytes);});
test('durable activity: committed cursor survives acknowledgement loss and verifies postimage before clearing',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f)));r.setFault((phase,key,value)=>{if(phase==='after'&&key===payloadSlot&&value&&JSON.parse(value).cursor===1)throw Error('lost cursor ack');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)),/lost cursor ack/);const fresh=payloadRuntime(f,r.persisted());const count=fresh.events.length;await fresh.runFenced(p=>assert.equal(fresh.engine.replayDeferredPlaybackEventsV1(p),'replayed'));assert.equal(fresh.events.length,count+1);const conflict=payloadRuntime(f,r.persisted());payloadStorage(conflict,f.target).set('history','[]');await assert.rejects(conflict.runFenced(p=>conflict.engine.replayDeferredPlaybackEventsV1(p)),/CONFLICT/);assert.notEqual(conflict.root.get(payloadSlot),null);});
test('durable activity: wrong operation and wrong account cannot inspect private payload or replay',async()=>{const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,payloadEvent(f));const before=r.persisted();assert.equal(r.engine.inspectDeferredActivityEvidenceV1(r.root,f.otherId),'wrong-account');assert.throws(()=>r.engine.replayDeferredPlaybackEventsV1({...p,operationId:'different-operation-001'}),/OWNER_MISMATCH/);assert.deepEqual(r.persisted(),before);});});

// Phase 5D.3C.3B.2A: actual confirmed-reconciliation coordinator and durable
// admission/finalization. No legacy callback may apply a durably accepted event.
function captureLivePayload(x,event=payloadEvent(x.f),scope=event.profileId){
 assert.equal(x.runtime.deferLibraryWriteUntilTransitionReleasedV1(scope,()=>assert.fail('duplicate legacy callback'),()=>event),true);
 return JSON.parse(x.f.root.get(payloadSlot));
}
test('live durable reconciliation: verified ordered payloads replay under both fences before release',async()=>{
 const x=await confirmedFixture(),f=x.f,read=x.port.store.read;let queued=false,releaseObservation=null;
 const before=payloadRaw({root:f.root},f.target),other=payloadRaw({root:f.root},f.otherId);
 const off=x.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(queued&&!x.runtime.isLibraryRuntimeTransitionActiveV1(f.target)){releaseObservation={marker:f.root.get(payloadSlot),time:payloadProgress({root:f.root},f.target)?.currentTime};}});
 x.port.store.read=async k=>{if(!queued){queued=true;const e=payloadEvent(f),j1=captureLivePayload(x,e);assert.equal(j1.operationId,op);e.currentTime=99;assert.equal(JSON.parse(f.root.get(payloadSlot)).events[0].currentTime,30);captureLivePayload(x,payloadEvent(f,{eventId:'playback-event-002',currentTime:70,observedAt:1200}));captureLivePayload(x,payloadEvent(f,{eventId:'playback-event-003',profileId:null,currentTime:55,observedAt:1300}));assert.deepEqual(payloadRaw({root:f.root},f.target),before);}return read(k);};
 try{assert.deepEqual(await x.run(),completedExecution);assert.deepEqual(releaseObservation,{marker:null,time:70});assert.equal(f.writes,1);assert.equal(payloadProgress({root:f.root},f.target).lastPlayedAt,1200);assert.equal(payloadProgress({root:f.root},null).currentTime,55);assert.deepEqual(payloadRaw({root:f.root},f.otherId),other);}finally{off();}
});
test('live durable reconciliation: Cloud restore replays verified episode completion with zero Cloud writes',async()=>{
 const x=await confirmedFixture('replace-local-with-cloud'),read=x.port.store.read;let queued=false;
 x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x,payloadEvent(x.f,{mediaType:'tv',season:2,episode:3,currentTime:100,completionVerified:true}));}return read(k);};
 assert.deepEqual(await x.run(),completedExecution);assert.equal(x.f.writes,0);const s=payloadStorage({root:x.f.root},x.f.target);assert.equal(JSON.parse(s.get('watched')).tv_51_s2_e3.timestamp,1000);assert.equal(payloadProgress({root:x.f.root},x.f.target,'tv_51_s2_e3'),undefined);assert.equal(JSON.parse(s.get('history'))[0].lastPlayedAt,1000);
});
test('live durable reconciliation: capture is available at the very first fence publication',async()=>{
 const x=await confirmedFixture();let admitted=false;const off=x.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!admitted&&x.runtime.isLibraryRuntimeTransitionActiveV1(null)){admitted=true;captureLivePayload(x,payloadEvent(x.f,{profileId:null}));}});try{assert.deepEqual(await x.run(),completedExecution);assert.ok(admitted);assert.equal(payloadProgress({root:x.f.root},null).currentTime,30);}finally{off();}
});
test('live durable reconciliation: stale remote before execution can settle accepted activity without a Cloud write',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x);}return {...await read(k),revisionTag:'changed'};};assert.deepEqual(await x.run(),{state:'blocked'});assert.equal(x.f.root.get(slot),null);assert.equal(x.f.root.get(payloadSlot),null);assert.equal(x.f.writes,0);assert.equal(payloadProgress({root:x.f.root},x.f.target).currentTime,30);
});
test('live durable reconciliation: pending Cloud conflict keeps exact accepted payload and refuses replay',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read;let queued=false,bytes;const before=payloadRaw({root:x.f.root},x.f.target);x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x);bytes=x.f.root.get(payloadSlot);}return read(k);};x.f.writeMode='conflict';assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.root.get(payloadSlot),bytes);assert.equal(j(x.f).phase,'cloud-pending');assert.deepEqual(payloadRaw({root:x.f.root},x.f.target),before);assert.equal(x.f.writes,1);assert.equal(freshStartupRuntime().engine.inspectDeferredActivityEvidenceV1(x.f.root,x.f.target),'recoverable-payload');
});
test('live durable reconciliation: malformed or mis-scoped capture cannot fall back to callbacks',async()=>{
 for(const event of [{currentTime:Infinity},{profileId:null}]){const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;assert.throws(()=>captureLivePayload(x,payloadEvent(x.f,event),x.f.target),/DEFERRED_EVIDENCE_FAILED/);}return read(k);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.writes,0);assert.equal(x.f.root.get(payloadSlot),deferredBytes);}
});
test('live durable reconciliation: marker and payload modes cannot mix in either order',async()=>{
 for(const legacyFirst of [true,false]){const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;const legacy=()=>x.runtime.deferLibraryWriteUntilTransitionReleasedV1(x.f.target,()=>{});if(legacyFirst){assert(legacy());assert.throws(()=>captureLivePayload(x),/DEFERRED_EVIDENCE_FAILED/);}else{captureLivePayload(x);assert.throws(legacy,/DEFERRED_EVIDENCE_FAILED/);}}return read(k);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.writes,0);assert.equal(x.engine.inspectDeferredActivityEvidenceV1(x.f.root,x.f.target),legacyFirst?'historical-payload-unavailable':'recoverable-payload');}
});
test('live durable reconciliation: exact duplicate event id is not replayed twice; conflicting duplicate retains evidence',async()=>{
 for(const conflict of [false,true]){const x=await confirmedFixture(),read=x.port.store.read;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;const e=payloadEvent(x.f);captureLivePayload(x,e);if(conflict)assert.throws(()=>captureLivePayload(x,{...e,currentTime:32}),/DEFERRED_EVIDENCE_FAILED/);else{captureLivePayload(x,e);assert.equal(JSON.parse(x.f.root.get(payloadSlot)).events.length,1);}}return read(k);};assert.deepEqual(await x.run(),conflict?{state:'recovery-required'}:completedExecution);if(conflict)assert.equal(JSON.parse(x.f.root.get(payloadSlot)).events.length,1);else assert.equal(JSON.parse(payloadStorage({root:x.f.root},x.f.target).get('history')).filter(h=>h.id===51).length,1);}
});
test('live durable reconciliation: lost append acknowledgement cannot be accepted but preserves recoverable bytes',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read,set=x.f.root.set;let queued=false,lost=false;x.f.root.set=(k,v)=>{set(k,v);if(k===payloadSlot&&!lost){lost=true;throw Error('lost acknowledgement');}};x.port.store.read=async k=>{if(!queued){queued=true;assert.throws(()=>captureLivePayload(x),/DEFERRED_EVIDENCE_FAILED/);}return read(k);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.writes,0);assert.equal(JSON.parse(x.f.root.get(payloadSlot)).events[0].currentTime,30);assert.equal(x.engine.inspectDeferredActivityEvidenceV1(x.f.root,x.f.target),'recoverable-payload');
});
test('live durable reconciliation: interrupted replay retains plan and can be explicitly resumed after module restart',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read,set=x.f.root.set;let queued=false;x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x);}return read(k);};x.f.root.set=(k,v)=>{if(k.endsWith(':history')&&JSON.parse(x.f.root.get(payloadSlot)||'null')?.sealed)throw Error('interrupted replay');set(k,v);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(j(x.f).phase,'completed');assert.ok(JSON.parse(x.f.root.get(payloadSlot)).plan);const r=payloadRuntime(x.f);await r.runFenced(p=>assert.equal(r.engine.replayDeferredPlaybackEventsV1({...p,operationId:op}),'replayed'));assert.equal(payloadProgress(r,x.f.target).currentTime,30);assert.equal(r.root.get(payloadSlot),null);assert.equal(x.f.writes,1);
});
test('live durable reconciliation: lost removal acknowledgement restores verified completed cursor, not initial queue',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read,remove=x.f.root.remove;let queued=false,lost=false;x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x);}return read(k);};x.f.root.remove=k=>{remove(k);if(k===payloadSlot&&!lost){lost=true;throw Error('lost remove ack');}};assert.deepEqual(await x.run(),{state:'recovery-required'});const j2=JSON.parse(x.f.root.get(payloadSlot));assert.equal(j2.cursor,1);assert.equal(j2.plan,null);const r=payloadRuntime(x.f);await r.runFenced(p=>assert.equal(r.engine.replayDeferredPlaybackEventsV1({...p,operationId:op}),'replayed'));assert.equal(payloadProgress(r,x.f.target).currentTime,30);
});
test('live durable reconciliation: external payload removal restores last verified admission evidence and blocks execution',async()=>{
 const x=await confirmedFixture(),read=x.port.store.read;let queued=false,bytes;x.port.store.read=async k=>{if(!queued){queued=true;captureLivePayload(x);bytes=x.f.root.get(payloadSlot);x.f.root.remove(payloadSlot);}return read(k);};assert.deepEqual(await x.run(),{state:'recovery-required'});assert.equal(x.f.root.get(payloadSlot),bytes);assert.equal(x.f.writes,0);
});


// Phase 5D.3C.3B.2C: schema-3 source affinity is part of the verified replay transaction.
const affinityKey='sourceAffinityV1';
const affinityEntry=(key,sourceId,updatedAt,variant)=>({key,sourceId,...(variant?{variant}:{}),updatedAt});
const rawAffinity=(r,profile)=>payloadStorage(r,profile).get(affinityKey);
const putAffinity=(r,profile,entries)=>payloadStorage(r,profile).set(affinityKey,JSON.stringify(entries));
const readAffinity=(r,profile)=>JSON.parse(rawAffinity(r,profile)??'[]');
const validSourceEvent=(f,overrides={})=>payloadEvent(f,{sourceId:'vixsrc',...overrides});
async function replayAffinity(f,r,events){return r.runFenced(p=>{for(const e of events)r.engine.appendDeferredPlaybackEventV1(p,e);return r.engine.replayDeferredPlaybackEventsV1(p);});}
test('durable fidelity: persist verified source preference in the same plan and original capture time',async()=>{
 const f=fixture(),r=payloadRuntime(f);putAffinity(r,f.target,[affinityEntry('movie:51','vidlink',900),affinityEntry('tv:51','cinesrc',700)]);const old=rawAffinity(r,f.target);let planChecked=false;
 await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f));assert.equal(rawAffinity(r,f.target),old);assert.equal(JSON.parse(r.root.get(payloadSlot)).schemaVersion,3);r.setFault((when,k)=>{if(when==='before'&&k.endsWith(':'+affinityKey)){const j=JSON.parse(r.root.get(payloadSlot));assert.equal(j.cursor,0);assert.equal(j.plan.before.sourceAffinityV1,old);assert.equal(JSON.parse(j.plan.after.sourceAffinityV1)[0].updatedAt,1000);assert(!r.runtime.canWriteLibraryV1(null));assert(!r.runtime.canWriteLibraryV1(f.target));planChecked=true;}});assert.equal(r.engine.replayDeferredPlaybackEventsV1(p),'replayed');});assert(planChecked);assert.deepEqual(readAffinity(r,f.target),[affinityEntry('movie:51','vixsrc',1000),affinityEntry('tv:51','cinesrc',700)]);const resolver=require('./helpers/animeModules.cjs').loader()('apps/mobile/src/features/library/sourceAffinity.ts');assert.deepEqual(resolver.resolveSourcePreference(payloadStorage(r,f.target),'movie',51,{},[]),{sourceId:'vixsrc'});assert.equal(f.writes,0);
});
test('durable fidelity: independent, target, movie and TV affinity remain separately scoped',async()=>{
 const f=fixture(),r=payloadRuntime(f);putAffinity(r,f.otherId,[affinityEntry('movie:51','vidlink',99)]);const other=rawAffinity(r,f.otherId);assert.equal(await replayAffinity(f,r,[validSourceEvent(f,{profileId:null}),validSourceEvent(f,{eventId:'playback-event-002',mediaType:'tv',season:2,episode:3,sourceId:'anilink',sourceVariant:'dub',observedAt:1100}),validSourceEvent(f,{eventId:'playback-event-003',sourceId:'vidlink',observedAt:1200})]),'replayed');assert.deepEqual(readAffinity(r,null),[affinityEntry('movie:51','vixsrc',1000)]);assert.deepEqual(readAffinity(r,f.target),[affinityEntry('movie:51','vidlink',1200),affinityEntry('tv:51','anilink',1100,'dub')]);assert.equal(rawAffinity(r,f.otherId),other);
});
test('durable fidelity: newer or equal-time affinity is preserved byte-exact, even if progress can replay',async()=>{
 for(const timestamp of [1000,2000]){const f=fixture(),r=payloadRuntime(f);const old=JSON.stringify([affinityEntry('movie:51','vidlink',timestamp)],null,2);payloadStorage(r,f.target).set(affinityKey,old);assert.equal(await replayAffinity(f,r,[validSourceEvent(f)]),'replayed');assert.equal(rawAffinity(r,f.target),old);assert.equal(payloadProgress(r,f.target).sourceId,'vixsrc');}
});
test('durable fidelity: unsupported, excluded and invalid anime preferences do not replace eligible affinity',async()=>{
 for(const [sourceId,sourceVariant] of [['local',null],['allmanga','sub'],['unknown',null],['aniembed','raw'],['anilink',null]]){const f=fixture(),r=payloadRuntime(f);putAffinity(r,f.target,[affinityEntry('movie:51','vidlink',900)]);const old=rawAffinity(r,f.target);assert.equal(await replayAffinity(f,r,[validSourceEvent(f,{sourceId,sourceVariant})]),'replayed');assert.equal(rawAffinity(r,f.target),old);}
});
test('durable fidelity: bounded capacity never evicts newer affinity to insert stale playback',async()=>{
 const f=fixture(),r=payloadRuntime(f);const entries=Array.from({length:200},(_,i)=>affinityEntry('movie:'+String(i+1000),'vidlink',2000+i));putAffinity(r,f.target,entries);const old=rawAffinity(r,f.target);assert.equal(await replayAffinity(f,r,[validSourceEvent(f)]),'replayed');assert.equal(rawAffinity(r,f.target),old);const next=payloadRuntime(f,r.persisted());assert.equal(await replayAffinity(f,next,[validSourceEvent(f,{observedAt:3000})]),'replayed');const saved=readAffinity(next,f.target);assert.equal(saved.length,200);assert.deepEqual(saved[0],affinityEntry('movie:51','vixsrc',3000));assert(!saved.some(e=>e.key==='movie:1000'));assert.deepEqual(saved.slice(1),entries.slice(1));
});
test('durable fidelity: malformed affinity is not discarded and blocks before collection writes',async()=>{
 for(const bad of ['{','[null]',JSON.stringify([affinityEntry('movie:51','vidlink',900),affinityEntry('movie:51','vixsrc',901)]),JSON.stringify([{...affinityEntry('movie:51','vidlink',900),url:'secret'}])]){const f=fixture(),r=payloadRuntime(f);payloadStorage(r,f.target).set(affinityKey,bad);const before=payloadRaw(r,f.target);await assert.rejects(replayAffinity(f,r,[validSourceEvent(f)]));assert.equal(rawAffinity(r,f.target),bad);assert.deepEqual(payloadRaw(r,f.target),before);assert.notEqual(r.root.get(payloadSlot),null);}
});
test('durable fidelity: before and after affinity-write interruptions recover the exact plan after restart',async()=>{
 for(const when of ['before','after']){const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((phase,key)=>{if(phase===when&&key.endsWith(':'+affinityKey))throw Error('affinity interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)),/affinity interruption/);const planned=JSON.parse(r.root.get(payloadSlot));assert.equal(planned.cursor,0);assert(planned.plan);const next=payloadRuntime(f,r.persisted());await next.runFenced(p=>assert.equal(next.engine.replayDeferredPlaybackEventsV1(p),'replayed'));assert.equal(rawAffinity(next,f.target),planned.plan.after.sourceAffinityV1);assert.equal(next.root.get(payloadSlot),null);assert.equal(JSON.parse(payloadStorage(next,f.target).get('history')).length,1);}
});
test('durable fidelity: conflicting external affinity after partial application never gets overwritten',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((when,key)=>{if(when==='before'&&key.endsWith(':'+affinityKey))throw Error('interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));const next=payloadRuntime(f,r.persisted());putAffinity(next,f.target,[affinityEntry('movie:51','vidlink',2500)]);const before=next.persisted();await assert.rejects(next.runFenced(p=>next.engine.replayDeferredPlaybackEventsV1(p)),/CONFLICT/);assert.deepEqual(next.persisted(),before);
});
test('durable fidelity: tampered affinity after-image is invalid and cannot authorize writes',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((when,key)=>{if(when==='before'&&key.endsWith(':'+affinityKey))throw Error('interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));r.setFault(null);const j=JSON.parse(r.root.get(payloadSlot));j.plan.after.sourceAffinityV1=JSON.stringify([affinityEntry('movie:51','vidlink',1000)]);r.root.set(payloadSlot,JSON.stringify(j));assert.equal(r.engine.inspectDeferredActivityEvidenceV1(r.root,f.target),'invalid-evidence');const before=r.persisted();await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)),/INVALID_DEFERRED_PLAN/);assert.deepEqual(r.persisted(),before);
});
test('durable fidelity: committed cursor verifies affinity before removing terminal evidence',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((when,k,v)=>{if(when==='after'&&k===payloadSlot&&v&&JSON.parse(v).cursor===1)throw Error('lost cursor acknowledgement');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));const next=payloadRuntime(f,r.persisted());assert.equal(JSON.parse(next.root.get(payloadSlot)).committed[0].raw.sourceAffinityV1,rawAffinity(next,f.target));putAffinity(next,f.target,[affinityEntry('movie:51','vidlink',2000)]);const before=next.persisted();await assert.rejects(next.runFenced(p=>next.engine.replayDeferredPlaybackEventsV1(p)),/CONFLICT/);assert.deepEqual(next.persisted(),before);
});
test('durable fidelity: unsealed schema-2 payload upgrades under startup fences and restores affinity',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r,op,[validSourceEvent(f)]);const j=JSON.parse(r.root.get(payloadSlot));j.schemaVersion=2;r.root.set(payloadSlot,JSON.stringify(j));const s=rebootStartup(f,r.persisted());assert.equal(s.engine.inspectDeferredActivityEvidenceV1(s.root,f.target),'recoverable-payload');let upgraded=false;s.fault=(when,k,v)=>{if(when==='before'&&k===payloadSlot&&v&&JSON.parse(v).sealed){assert.equal(JSON.parse(v).schemaVersion,3);upgraded=true;}};assert.deepEqual(await s.run(),readyStartup('no-journal'));assert(upgraded);assert.deepEqual(readAffinity(s,f.target),[affinityEntry('movie:51','vixsrc',1000)]);assert.equal(s.root.get(payloadSlot),null);assert.equal(f.writes,0);
});
test('durable fidelity: sealed schema-2 pending plan resumes original three keys without rewriting affinity',async()=>{
 const f=fixture(),r=payloadRuntime(f);putAffinity(r,f.target,[affinityEntry('movie:51','vidlink',900)]);const old=rawAffinity(r,f.target);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((when,key)=>{if(when==='before'&&key.endsWith(':history'))throw Error('legacy interruption');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));r.setFault(null);const j=JSON.parse(r.root.get(payloadSlot));j.schemaVersion=2;delete j.plan.before.sourceAffinityV1;delete j.plan.after.sourceAffinityV1;r.root.set(payloadSlot,JSON.stringify(j));const next=payloadRuntime(f,r.persisted());assert.equal(next.engine.inspectDeferredActivityEvidenceV1(next.root,f.target),'recoverable-payload');await next.runFenced(p=>assert.equal(next.engine.replayDeferredPlaybackEventsV1(p),'replayed'));assert.equal(rawAffinity(next,f.target),old);assert.equal(payloadProgress(next,f.target).currentTime,30);assert.equal(next.root.get(payloadSlot),null);
});
test('durable fidelity: validated metadata is copied immutably into History; arbitrary fields are rejected',async()=>{
 const f=fixture(),r=payloadRuntime(f),metadata={releaseDate:'2025-01-02',firstAirDate:'2025-02-03',voteAverage:7.5,genreIds:[18,28],originalLanguage:'ko'};await r.runFenced(p=>{for(const bad of [{streamUrl:'https://private.invalid'},{releaseDate:'2025-02-30'},{voteAverage:11},{genreIds:[18,18]},{originalLanguage:'https://x'}])assert.throws(()=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f,{metadata:bad})),/INVALID_DEFERRED_METADATA/);r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f,{metadata}));metadata.genreIds.push(99);assert.equal(r.engine.replayDeferredPlaybackEventsV1(p),'replayed');});const h=JSON.parse(payloadStorage(r,f.target).get('history'))[0];assert.equal(h.release_date,'2025-01-02');assert.equal(h.first_air_date,'2025-02-03');assert.equal(h.vote_average,7.5);assert.deepEqual(h.genre_ids,[18,28]);assert.equal(h.original_language,'ko');assert.equal(h.lastPlayedAt,1000);assert(!JSON.stringify(h).includes('private.invalid'));
});
test('durable fidelity: later samples preserve safe same-identity metadata and override only captured values',async()=>{
 const f=fixture(),r=payloadRuntime(f);const metadata={releaseDate:'2025-01-02',voteAverage:7.5,genreIds:[18,28],originalLanguage:'ko'};assert.equal(await replayAffinity(f,r,[validSourceEvent(f,{metadata}),validSourceEvent(f,{eventId:'playback-event-002',observedAt:1200,metadata:{voteAverage:8}})]),'replayed');const h=JSON.parse(payloadStorage(r,f.target).get('history'))[0];assert.equal(h.release_date,'2025-01-02');assert.equal(h.vote_average,8);assert.deepEqual(h.genre_ids,[18,28]);assert.equal(h.original_language,'ko');assert.equal(h.lastPlayedAt,1200);
});
test('durable fidelity: interrupted startup affinity write remains blocked then resumes through guarded startup',async()=>{
 const f=fixture(),r=payloadRuntime(f);await seedStartupPayload(f,r,op,[validSourceEvent(f)]);const s=rebootStartup(f,r.persisted());s.fault=(when,k)=>{if(when==='after'&&k.endsWith(':'+affinityKey))throw Error('lost affinity acknowledgement');};assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));const j=JSON.parse(s.root.get(payloadSlot));assert.equal(j.cursor,0);assert.equal(j.plan.after.sourceAffinityV1,rawAffinity(s,f.target));const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(rawAffinity(next,f.target),j.plan.after.sourceAffinityV1);assert.equal(next.root.get(payloadSlot),null);assert.equal(f.writes,0);
});
test('durable fidelity: append to an unsealed legacy queue upgrades atomically while retaining both events',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>{r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f));const j=JSON.parse(r.root.get(payloadSlot));j.schemaVersion=2;r.root.set(payloadSlot,JSON.stringify(j));r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f,{eventId:'playback-event-002',sourceId:'vidlink',observedAt:1200,metadata:{voteAverage:8}}));const next=JSON.parse(r.root.get(payloadSlot));assert.equal(next.schemaVersion,3);assert.deepEqual(next.events[0],j.events[0]);assert.equal(next.events.length,2);assert.equal(r.engine.replayDeferredPlaybackEventsV1(p),'replayed');});assert.deepEqual(readAffinity(r,f.target),[affinityEntry('movie:51','vidlink',1200)]);assert.equal(JSON.parse(payloadStorage(r,f.target).get('history'))[0].vote_average,8);
});
test('durable fidelity: legacy terminal cursor verifies three committed keys and preserves affinity untouched',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(p=>r.engine.appendDeferredPlaybackEventV1(p,validSourceEvent(f)));r.setFault((when,k,v)=>{if(when==='after'&&k===payloadSlot&&v&&JSON.parse(v).cursor===1)throw Error('lost legacy cursor');});await assert.rejects(r.runFenced(p=>r.engine.replayDeferredPlaybackEventsV1(p)));r.setFault(null);const j=JSON.parse(r.root.get(payloadSlot));j.schemaVersion=2;delete j.committed[0].raw.sourceAffinityV1;r.root.set(payloadSlot,JSON.stringify(j));putAffinity(r,f.target,[affinityEntry('movie:51','vidlink',900)]);const next=payloadRuntime(f,r.persisted()),old=rawAffinity(next,f.target);await next.runFenced(p=>assert.equal(next.engine.replayDeferredPlaybackEventsV1(p),'replayed'));assert.equal(rawAffinity(next,f.target),old);assert.equal(next.root.get(payloadSlot),null);
});

// Phase 5D.3C.3B.2D.1: root-owned durable admission at Google startup even
// with no preexisting payload. Exercise fresh runtimes for blocking cases.
async function seedFreshStartup(f,pending){
 const fresh=freshStartupRuntime(),a=f.prepare(),write=f.port.store.write;
 if(pending){f.writeMode='throw-after';f.port.store.write=async(...args)=>{try{return await write(...args);}finally{f.readMode='error';}};}
 try{assert.equal(await fresh.engine.executeLocalReconciliationV1(f.port,a.input,a.approval,a.evidence,op,'synthetic',20),pending?'recovery-required':'completed');}finally{f.port.store.write=write;f.readMode='normal';}
}
function freshAdmission(f,bytes=f.persisted()) {const s=rebootStartup(f,bytes);s.port.durableAdmission=true;return s;}
function admitStartup(s,f,event=validSourceEvent(f),scope=event.profileId) {
 assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(scope,()=>assert.fail('legacy callback executed'),()=>event));
 return JSON.parse(s.root.get(payloadSlot));
}
test('fresh startup durable admission: no journal and no activity drains without creating storage evidence',async()=>{
 const f=fixture(),s=freshAdmission(f),before=s.persisted(),gate=epochDeferred();const prior=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>gate.promise);const pending=s.run();await tickStartup();assert(s.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.target));assert(!s.runtime.isLibraryRuntimeTransitionActiveV1(f.target));gate.resolve();await prior;assert.deepEqual(await pending,readyStartup('no-journal'));assert.deepEqual(s.persisted(),before);assert.equal(f.reads,0);assert.equal(f.writes,0);
});
test('fresh startup durable admission: first publication captures both scopes before journal-free replay',async()=>{
 const f=fixture(),s=freshAdmission(f),other=payloadRaw(s,f.otherId);let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;const q=admitStartup(s,f);assert.equal(q.schemaVersion,3);assert.match(q.operationId,/^startup-/);admitStartup(s,f,validSourceEvent(f,{eventId:'playback-event-002',profileId:null,observedAt:1100}));assert.equal(payloadProgress(s,f.target),undefined);}});try{assert.deepEqual(await s.run(),readyStartup('no-journal'));assert(captured);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(payloadProgress(s,null).lastPlayedAt,1100);assert.deepEqual(JSON.parse(rawAffinity(s,f.target)),[affinityEntry('movie:51','vixsrc',1000)]);assert.deepEqual(payloadRaw(s,f.otherId),other);assert.equal(s.root.get(payloadSlot),null);assert.equal(f.reads,0);assert.equal(f.writes,0);}finally{off();}
});
test('fresh startup durable admission: pending journal binds first event to exact operation before Cloud read',async()=>{
 const f=fixture();await seedFreshStartup(f,true);const s=freshAdmission(f),read=s.port.readCloudForTarget;let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;assert.equal(admitStartup(s,f).operationId,op);}});s.port.readCloudForTarget=async(...args)=>{assert(captured);assert.equal(JSON.parse(s.root.get(payloadSlot)).cursor,0);assert.equal(payloadProgress(s,f.target),undefined);return read(...args);};try{assert.deepEqual(await s.run(),readyStartup('recovered'));assert.equal(JSON.parse(s.root.get(slot)).phase,'completed');assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);assert.equal(f.writes,1);}finally{off();}
});
test('fresh startup durable admission: offline Cloud preserves newly admitted payload for restart',async()=>{
 const f=fixture();await seedFreshStartup(f,true);const s=freshAdmission(f);s.port.readCloudForTarget=async()=>{admitStartup(s,f);throw Error('offline');};assert.deepEqual(await s.run(),blockedStartup('cloud-unconfirmed'));const raw=s.root.get(payloadSlot);assert.equal(JSON.parse(raw).cursor,0);assert.equal(payloadProgress(s,f.target),undefined);assert.equal(JSON.parse(s.root.get(slot)).phase,'cloud-pending');const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('recovered'));assert.equal(payloadProgress(next,f.target).currentTime,30);assert.equal(next.root.get(payloadSlot),null);assert.equal(f.writes,1);
});
test('fresh startup durable admission: completed journal remains exact and no Cloud read occurs',async()=>{
 const f=fixture();await seedFreshStartup(f,false);const s=freshAdmission(f),original=s.root.get(slot),reads=f.reads,writes=f.writes;let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;assert.equal(admitStartup(s,f).operationId,op);}});try{assert.deepEqual(await s.run(),readyStartup('completed-retained'));assert(captured);assert.equal(s.root.get(slot),original);assert.equal(s.root.get(payloadSlot),null);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(f.reads,reads);assert.equal(f.writes,writes);}finally{off();}
});
test('fresh startup durable admission: legacy callback cannot be accepted or cleared as successful recovery',async()=>{
 const f=fixture(),s=freshAdmission(f);let attempted=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!attempted&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){attempted=true;assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback')),/DEFERRED_EVIDENCE_FAILED/);}});try{assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert(attempted);assert.equal(s.root.get(payloadSlot),deferredBytes);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),blockedStartup('deferred-write-failed'));assert.equal(next.root.get(payloadSlot),deferredBytes);}finally{off();}
});
test('fresh startup durable admission: wrong profile event fails closed without applying guessed activity',async()=>{
 const f=fixture(),s=freshAdmission(f),other=payloadRaw(s,f.otherId);let attempted=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!attempted&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){attempted=true;assert.throws(()=>admitStartup(s,f,validSourceEvent(f,{profileId:f.otherId}),f.target),/DEFERRED_EVIDENCE_FAILED/);}});try{assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert(attempted);assert.deepEqual(payloadRaw(s,f.otherId),other);assert.equal(payloadProgress(s,f.target),undefined);assert.equal(s.root.get(payloadSlot),deferredBytes);}finally{off();}
});
test('fresh startup durable admission: journal changes during queue drainage are not accepted as another operation',async()=>{
 const f=fixture(),s=freshAdmission(f),gate=epochDeferred();const prior=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>gate.promise);const pending=s.run();await tickStartup();s.root.set(slot,'unexpected');gate.resolve();await prior;assert.deepEqual(await pending,blockedStartup('journal-changed'));assert.equal(s.root.get(slot),'unexpected');assert.equal(s.root.get(payloadSlot),null);assert.equal(f.reads,0);assert.equal(f.writes,0);
});
test('fresh startup durable admission: source affinity write interruption retains exact plan for restart',async()=>{
 const f=fixture(),s=freshAdmission(f);let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;admitStartup(s,f);}});s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':sourceAffinityV1'))throw Error('interrupted affinity');};try{assert.deepEqual(await s.run(),blockedStartup('deferred-write-failed'));assert(captured);const q=JSON.parse(s.root.get(payloadSlot));assert(q.sealed&&q.plan);assert.equal(q.cursor,0);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.deepEqual(JSON.parse(rawAffinity(next,f.target)),[affinityEntry('movie:51','vixsrc',1000)]);assert.equal(next.root.get(payloadSlot),null);}finally{off();}
});
test('fresh startup durable admission: signed-out startup without a journal remains read-only',async()=>{
 const f=fixture(),s=freshAdmission(f),before=s.persisted();s.identity=null;assert.deepEqual(await s.run(),readyStartup('no-journal'));assert.deepEqual(s.persisted(),before);assert.equal(f.reads,0);assert.equal(f.writes,0);
});

// Phase 5D.3C.3B.2D.2A: Drive revocation retains the verified Google
// identity; use real disconnection, transfer, schema-3 and fence code.
function disconnectModules(coordinator) {
 const {loader}=require('./helpers/animeModules.cjs'),load=loader({'../account/portableProfileCloudTransactionCoordinator':coordinator});
 return {execute:load('apps/mobile/src/features/library/libraryCloudDisconnection.ts').executeLibraryCloudDisconnectionV1,prepare:load('apps/mobile/src/features/library/librarySignOutPreparation.ts').prepareLibrarySignOutV1,transfer:load('apps/mobile/src/features/library/libraryContinuityTransfer.ts')};
}
function durableDisconnectFixture(f=fixture(),bytes=f.persisted()) {
 const s=rebootStartup(f,bytes),modules=disconnectModules(s.cloudCoordinator);let current=true,failures=0,revokes=0;
 const playback=s.engine.createCloudDisconnectionPlaybackOwnerV1(s.root,f.target,()=>current,()=>{failures++;});
 const run=(overrides={})=>modules.execute({profileId:f.target,isCurrent:()=>current,prepare:()=>modules.prepare(s.root,f.target,[]),revoke:async()=>{revokes++;},playback,...overrides});
 const admit=(event=validSourceEvent(f),scope=event.profileId)=>{assert(s.runtime.deferLibraryWriteUntilTransitionReleasedV1(scope,()=>assert.fail('legacy replay'),()=>event));return JSON.parse(s.root.get(payloadSlot));};
 return {f,s,modules,run,admit,playback,get failures(){return failures;},get revokes(){return revokes;},invalidate(){current=false;}};
}
test('durable disconnect: no activity means no journal and no collection writes',async()=>{
 const x=durableDisconnectFixture(),before=x.s.persisted();assert.deepEqual(await x.run(),{kind:'disconnected',saved:false,lateChanges:false});assert.deepEqual(x.s.persisted(),before);assert.equal(x.revokes,1);assert.equal(x.failures,0);assert.equal(await x.s.cloudCoordinator.runPortableProfileCloudTransaction(x.f.target,()=>17),17);
});
test('durable disconnect: first fence publication persists both scopes before revoke; releases only after verified replay',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x;let captured=false,release;const other=payloadRaw(s,f.otherId);const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;assert.match(x.admit().operationId,/^disconnect-/);x.admit(validSourceEvent(f,{profileId:null,eventId:'playback-event-002',observedAt:1200}));assert.equal(payloadProgress(s,f.target),undefined);}else if(captured&&!s.runtime.isLibraryRuntimeTransitionActiveV1(null))release=[s.root.get(payloadSlot),payloadProgress(s,f.target)?.currentTime];});try{assert.equal((await x.run()).kind,'disconnected');assert(captured);assert.deepEqual(release,[null,30]);assert.equal(payloadProgress(s,null).lastPlayedAt,1200);assert.deepEqual(JSON.parse(rawAffinity(s,f.target)),[affinityEntry('movie:51','vixsrc',1000)]);assert.deepEqual(payloadRaw(s,f.otherId),other);assert.equal(f.reads,0);assert.equal(f.writes,0);}finally{off();}
});
test('durable disconnect: selected copy stays exact while later playback remains in account',async()=>{
 const x=durableDisconnectFixture(),{s,f,modules}=x;const old=payloadRaw(s,f.target);const result=await x.run({prepare:()=>modules.prepare(s.root,f.target,['viewingActivity']),revoke:async()=>{assert.deepEqual(payloadRaw(s,null).slice(1),old.slice(1));x.admit();assert.equal(payloadProgress(s,f.target),undefined);}});assert.deepEqual(result,{kind:'disconnected',saved:true,lateChanges:true});assert.deepEqual(payloadRaw(s,null).slice(1),old.slice(1));assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);
});
test('durable disconnect: copy review never revokes and accepted activity still settles',async()=>{
 const x=durableDisconnectFixture(),{s,f,modules}=x;let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;x.admit();}});try{const result=await x.run({prepare:()=>modules.prepare(s.root,f.target,['myList'])});assert.equal(result.kind,'review');assert.equal(x.revokes,0);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);assert.equal(payloadStorage(s,null).get('savedOrder'),'["movie_1"]');}finally{off();}
});
test('durable disconnect: native revoke rejection retains copy and replays accepted event without another revoke',async()=>{
 const x=durableDisconnectFixture(),{s,f,modules}=x;let attempts=0;const result=await x.run({prepare:()=>modules.prepare(s.root,f.target,['viewingActivity']),revoke:async()=>{attempts++;x.admit();throw Error('native revoke rejected');}});assert.equal(result.kind,'failed');assert.match(result.message,/verified independent local copy was retained/);assert.equal(attempts,1);assert.equal(payloadProgress(s,f.target).currentTime,30);assert.equal(s.root.get(payloadSlot),null);assert.equal(x.failures,0);
});
test('durable disconnect: retained reconciliation operation remains exact; affinity interruption restarts locally',async()=>{
 const f=fixture();await seedFreshStartup(f,false);const x=durableDisconnectFixture(f),{s}=x,original=s.root.get(slot),reads=f.reads,writes=f.writes;const result=await x.run({revoke:async()=>{assert.equal(x.admit().operationId,op);s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':sourceAffinityV1'))throw Error('interrupted');};}});assert.equal(result.kind,'disconnected');assert.equal(result.playbackSaveFailed,true);assert.equal(x.failures,1);assert.equal(s.root.get(slot),original);const q=JSON.parse(s.root.get(payloadSlot));assert(q.sealed&&q.plan);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('completed-retained'));assert.equal(next.root.get(slot),original);assert.equal(next.root.get(payloadSlot),null);assert.deepEqual(JSON.parse(rawAffinity(next,f.target)),[affinityEntry('movie:51','vixsrc',1000)]);assert.equal(f.reads,reads);assert.equal(f.writes,writes);
});
test('durable disconnect: interrupted transfer recovers original local copy before unsealed playback replay',async()=>{
 const x=durableDisconnectFixture(),{s,f,modules}=x;const local=payloadStorage(s,null),before=local.get('savedOrder');const approval=modules.transfer.previewGoogleToLocalLibraryTransferV1(s.root,f.target,['myList']);let captured=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){captured=true;x.admit(validSourceEvent(f,{profileId:null}));}});try{let interrupted=false;s.fault=(when,k)=>{if(when==='before'&&k.includes(':local:')){if(k.endsWith(':savedOrder')){interrupted=true;throw Error('copy interrupted');}if(interrupted&&k.endsWith(':saved'))throw Error('rollback interrupted');}};const result=await x.run({prepare:()=>modules.prepare(s.root,f.target,['myList'],approval)});assert.equal(result.kind,'failed');assert.equal(x.revokes,0);assert.equal(x.failures,1);assert.equal(JSON.parse(local.get('phase5.libraryContinuity.v1:journal')).state,'pending');assert.equal(JSON.parse(s.root.get(payloadSlot)).sealed,false);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));const restored=payloadStorage(next,null);assert.equal(restored.get('savedOrder'),before);assert.equal(JSON.parse(restored.get('phase5.libraryContinuity.v1:journal')).state,'rolled-back');assert.equal(payloadProgress(next,null).currentTime,30);assert.equal(next.root.get(payloadSlot),null);assert.equal(f.reads,0);}finally{off();}
});
test('durable disconnect: wrong account cannot recover interrupted playback',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x;await x.run({revoke:async()=>{x.admit();s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':sourceAffinityV1'))throw Error('interrupted');};}});const bytes=s.persisted(),next=rebootStartup(f,bytes);next.identity=f.otherId;assert.deepEqual(await next.run(),blockedStartup('wrong-account'));assert.deepEqual(next.persisted(),bytes);assert.equal(f.reads,0);
});
test('durable disconnect: rejected legacy callback at first fence prevents revoke, latches and preserves evidence',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x;let attempted=false;const off=s.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!attempted&&s.runtime.isLibraryRuntimeTransitionActiveV1(null)){attempted=true;assert.throws(()=>s.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy replay')),/DEFERRED_EVIDENCE_FAILED/);}});try{assert.equal((await x.run()).kind,'failed');assert(attempted);assert.equal(x.revokes,0);assert.equal(x.failures,1);assert.equal(s.root.get(payloadSlot),deferredBytes);}finally{off();}
});
test('durable disconnect: lost removal acknowledgement retains terminal cursor for exact restart',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x;let lost=false;const result=await x.run({revoke:async()=>{x.admit();s.fault=(when,k,v)=>{if(!lost&&when==='after'&&k===payloadSlot&&v===null){lost=true;throw Error('lost ack');}};}});assert.equal(result.playbackSaveFailed,true);assert(lost);const q=JSON.parse(s.root.get(payloadSlot));assert(q.sealed);assert.equal(q.cursor,q.events.length);const next=rebootStartup(f,s.persisted());assert.deepEqual(await next.run(),readyStartup('no-journal'));assert.equal(JSON.parse(payloadStorage(next,f.target).get('history')).filter(x=>x.id===51).length,1);assert.equal(next.root.get(payloadSlot),null);
});
test('durable disconnect: pending reconciliation or existing unknown queue is not disconnection authority',async()=>{
 const f=fixture();await seedFreshStartup(f,true);const s=rebootStartup(f),before=s.persisted();assert.throws(()=>s.engine.createCloudDisconnectionPlaybackOwnerV1(s.root,f.target,()=>true,()=>assert.fail('unexpected latch')),/DISCONNECT_JOURNAL/);assert.deepEqual(s.persisted(),before);s.root.set(payloadSlot,'unknown evidence');assert.throws(()=>s.engine.createCloudDisconnectionPlaybackOwnerV1(s.root,f.target,()=>true,()=>assert.fail('unexpected latch')),/DEFERRED_WRITE_FAILED/);assert.equal(s.root.get(payloadSlot),'unknown evidence');
});
test('durable disconnect: stale account invalidation during revoke retains payload and never crosses profile scopes',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x;const result=await x.run({revoke:async()=>{x.admit();x.invalidate();}});assert.equal(result.kind,'disconnected');assert.equal(result.playbackSaveFailed,true);assert.equal(x.failures,1);assert.equal(JSON.parse(s.root.get(payloadSlot)).cursor,0);assert.equal(payloadProgress(s,f.target),undefined);assert.equal(payloadProgress(s,f.otherId),undefined);
});
test('durable disconnect: sealed plan cannot be resumed over an unexpected pending transfer',async()=>{
 const x=durableDisconnectFixture(),{s,f,modules}=x;await x.run({revoke:async()=>{x.admit();s.fault=(when,k)=>{if(when==='before'&&k.endsWith(':sourceAffinityV1'))throw Error('interrupted');};}});s.fault=null;const local=payloadStorage(s,null);const approval=modules.transfer.previewGoogleToLocalLibraryTransferV1(s.root,f.target,['myList']);modules.transfer.commitGoogleToLocalLibraryTransferV1(s.root,approval,approval.conflicts,'synthetic-transfer-op-01');const key='phase5.libraryContinuity.v1:journal';local.set(key,JSON.stringify({...JSON.parse(local.get(key)),state:'pending'}));const bytes=s.persisted(),next=rebootStartup(f,bytes);assert.deepEqual(await next.run(),blockedStartup('deferred-write-failed'));assert.deepEqual(next.persisted(),bytes);assert.equal(f.reads,0);
});
test('durable disconnect: journal mutation during prior Cloud drainage blocks native operation and preserves unexpected bytes',async()=>{
 const x=durableDisconnectFixture(),{s,f}=x,gate=epochDeferred();const queued=s.cloudCoordinator.runPortableProfileCloudTransaction(f.target,()=>gate.promise);const pending=x.run();await tickStartup();s.root.set(slot,'unexpected journal');gate.resolve();await queued;assert.equal((await pending).kind,'failed');assert.equal(x.revokes,0);assert.equal(x.failures,1);assert.equal(s.root.get(slot),'unexpected journal');assert.equal(s.root.get(payloadSlot),null);
});
test('root durable disconnect: unresolved replay closes actual root admission and denies another account operation',async()=>{
 const f=fixture(),fresh=rebootStartup(f),a=startupAccountFixture({accountId:f.target});await a.h.settle();const p=profileProviderFixture(a,fresh.root,{runtimeOverride:fresh}),modules=disconnectModules(fresh.cloudCoordinator);try{await p.h.settle();assert(p.ctx.ready);const old=p.ctx;const result=await a.ctx.runCloudAccountOperation(f.target,async current=>{const playback=p.ctx.createCloudDisconnectionPlayback();assert(playback);return modules.execute({profileId:f.target,isCurrent:current,playback,prepare:()=>modules.prepare(fresh.root,f.target,[]),revoke:async()=>{assert(fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.target,()=>assert.fail('legacy callback'),()=>validSourceEvent(f)));fresh.fault=(when,k)=>{if(when==='before'&&k.endsWith(':sourceAffinityV1'))throw Error('interrupted');};}});});assert.equal(result.kind,'disconnected');assert.equal(result.playbackSaveFailed,true);assert.equal(old.isAdmissionOpen(),false);await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(p.ctx.errorCode,'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED');await assert.rejects(a.ctx.runCloudAccountOperation(f.target,()=>assert.fail('ordinary operation admitted')),/ORION_ACCOUNT_TRANSITION_BUSY/);assert(JSON.parse(fresh.root.get(payloadSlot)).sealed);assert.equal(a.epoch().profileId,f.target);}finally{disposeProfiles(a,p);}
});

// Consolidated live secure sign-out and startup recovery: actual root providers,
// real handoff/checkpoint/coordinator and simulated secure storage.
test('retirement integration: root is mandatory for secure sign-out',async()=>{const a=startupAccountFixture();try{await a.h.settle();const before=a.raw;assert.equal((await a.ctx.signOut(a.id,()=>assert.fail('unowned preparation'))).kind,'failed');assert.equal(a.raw,before);assert(!a.events.includes('secure-delete'));}finally{a.h.dispose();}});
test('retirement integration: secure removal holds both scopes and settles receipt before publishing local admission',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});try{await p.h.settle();assert(p.ctx.ready);const original=p.ctx;const del=a.secure.deleteItemAsync;let checked=false;
 a.secure.deleteItemAsync=async k=>{if(k==='orion.mobile.account.session.v1'){checked=true;assert(a.receiptRaw);assert(fresh.runtime.isLibraryRuntimeTransitionActiveV1(a.id));assert(fresh.runtime.isLibraryRuntimeTransitionActiveV1(null));assert(!original.isAdmissionOpen());assert.throws(()=>a.epoch(),epochError);}return del(k);};
 const result=await a.ctx.signOut(a.id,noCopy);assert.equal(result.kind,'signed-out');assert(checked);assert.equal(a.receiptRaw,null);assert.equal(a.raw,null);assert(!original.canPersistRetiringPlayback());await p.settle();assert(p.ctx.ready);assert.equal(p.ctx.profileId,null);assert(!original.isAdmissionOpen());}finally{disposeProfiles(a,p);}
});
async function interruptedRetirement(mode){
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});try{await p.h.settle();assert(p.ctx.ready);const del=a.secure.deleteItemAsync;
 a.secure.deleteItemAsync=async k=>{if(k==='orion.mobile.account.session.v1'){if(mode==='lost-ack')await del(k);throw Error('simulated deletion interruption');}return del(k);};
 assert.equal((await a.ctx.signOut(a.id,noCopy)).kind,'failed');assert(a.receiptRaw);assert.throws(()=>a.epoch(),epochError);return {id:a.id,raw:a.raw,receipt:a.receiptRaw,root};}finally{disposeProfiles(a,p);}
}
for(const mode of ['throw-before','lost-ack'])test('retirement integration: restart resolves exact '+mode+' receipt without Cloud or library writes',async()=>{
 const saved=await interruptedRetirement(mode),fresh=freshStartupRuntime(),a=startupAccountFixture({accountId:saved.id,rawOverride:saved.raw,receiptOverride:saved.receipt,runtimeOverride:fresh});await a.h.settle();const p=profileProviderFixture(a,saved.root,{runtimeOverride:fresh});try{const before=[...saved.root.map];await p.h.settle();assert(p.ctx.ready);assert.equal(p.ctx.profileId,mode==='lost-ack'?null:saved.id);assert.equal(a.receiptRaw,null);assert.equal(a.raw,saved.raw);assert.deepEqual([...saved.root.map],before);assert(!a.events.some(e=>Array.isArray(e)));assert(!a.events.includes('secure-delete'));}finally{disposeProfiles(a,p);}
});
test('retirement integration: changed checkpoint on signed-out restart retains exact receipt and blocks local admission',async()=>{
 const saved=await interruptedRetirement('lost-ack'),fresh=freshStartupRuntime();profiles.openReadyLibraryProfileV1(saved.root,null).storage.set('saved','{}');const a=startupAccountFixture({accountId:saved.id,rawOverride:null,receiptOverride:saved.receipt,runtimeOverride:fresh});await a.h.settle();const p=profileProviderFixture(a,saved.root,{runtimeOverride:fresh});try{const before=[...saved.root.map];await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(a.receiptRaw,saved.receipt);assert.deepEqual([...saved.root.map],before);assert(!a.events.some(e=>Array.isArray(e)));}finally{disposeProfiles(a,p);}
});
test('retirement integration: replacement account cannot consume previous retirement receipt',async()=>{
 const saved=await interruptedRetirement('lost-ack'),fresh=freshStartupRuntime(),a=startupAccountFixture({receiptOverride:saved.receipt,runtimeOverride:fresh});await a.h.settle();const p=profileProviderFixture(a,saved.root,{runtimeOverride:fresh});try{const before=[...saved.root.map];await p.h.settle();expectClosedProfile(p);assert.equal(p.ctx.phase,'error');assert.equal(a.receiptRaw,saved.receipt);assert.deepEqual([...saved.root.map],before);assert(!a.events.some(e=>Array.isArray(e)));}finally{disposeProfiles(a,p);}
});
test('retirement integration: approved local copy is retained and first-fence playback settles only in original account',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});try{await p.h.settle();assert(p.ctx.ready);const old=p.ctx;setMy(old.storage,93);
 let captured=false;const off=fresh.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!captured&&fresh.runtime.isLibraryRuntimeTransitionActiveV1(a.id)){captured=true;assert(fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(a.id,()=>assert.fail('legacy callback'),()=>validSourceEvent({target:a.id})));}});
 const prep=disconnectModules(fresh.cloudCoordinator).prepare;try{assert.equal((await a.ctx.signOut(a.id,()=>prep(root,a.id,['myList']))).kind,'signed-out');}finally{off();}
 assert(captured);assert.equal(a.raw,null);assert.equal(a.receiptRaw,null);await p.settle();assert(p.ctx.ready);assert.equal(p.ctx.profileId,null);assert.equal(p.ctx.storage.get('saved'),old.storage.get('saved'));assert.equal(p.ctx.storage.get('history'),null);assert.equal(JSON.parse(old.storage.get('history')).length,1);
 }finally{disposeProfiles(a,p);}
});
test('retirement integration: replacement secure generation before handoff cannot be published as the old verified epoch',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});try{await p.h.settle();assert(p.ctx.ready);const replacement=JSON.stringify({...a.profile,connectedAt:a.profile.connectedAt+1});a.setRaw(replacement);assert.equal((await a.ctx.signOut(a.id,()=>assert.fail('unverified preparation'))).kind,'failed');assert.equal(a.raw,replacement);assert.throws(()=>a.epoch(),epochError);assert(!a.events.includes('secure-delete'));assert.equal(a.receiptRaw,null);}finally{disposeProfiles(a,p);}
});
test('retirement integration: late rejected playback during deletion blocks and preserves receipt rather than reporting sign-out success',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});try{await p.h.settle();assert(p.ctx.ready);const del=a.secure.deleteItemAsync;a.secure.deleteItemAsync=async k=>{if(k==='orion.mobile.account.session.v1'){assert.throws(()=>fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(a.id,()=>assert.fail('legacy callback'),()=>validSourceEvent({target:a.id})));}return del(k);};assert.equal((await a.ctx.signOut(a.id,noCopy)).kind,'failed');assert.equal(a.raw,null);assert(a.receiptRaw);assert(root.get(payloadSlot));assert.throws(()=>a.epoch(),epochError);assert(!a.events.includes('cache-clear'));}finally{disposeProfiles(a,p);}
});
test('retirement integration: lost receipt-cleanup acknowledgement requires restart; verified absence with no receipt reopens local admission',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});let id=a.id;try{await p.h.settle();assert(p.ctx.ready);const del=a.secure.deleteItemAsync;a.secure.deleteItemAsync=async k=>{await del(k);if(k==='orion.mobile.account.retirement.v1')throw Error('lost cleanup acknowledgement');};assert.equal((await a.ctx.signOut(a.id,noCopy)).kind,'failed');assert.equal(a.raw,null);assert.equal(a.receiptRaw,null);assert.throws(()=>a.epoch(),epochError);}finally{disposeProfiles(a,p);}
 const next=freshStartupRuntime(),b=startupAccountFixture({accountId:id,signedIn:false,runtimeOverride:next});await b.h.settle();const q=profileProviderFixture(b,root,{runtimeOverride:next});try{await q.h.settle();assert(q.ctx.ready);assert.equal(q.ctx.profileId,null);assert(!b.events.includes('secure-delete'));}finally{disposeProfiles(b,q);}
});

// Phase 5D.3C closure: actual root providers and real durable recovery, with
// explicitly acknowledged *marker-only* loss. No archive for a payload.
const historicalMarker='{"schemaVersion":1,"state":"unresolved-deferred-write"}';
const historicalArchivePrefix='phase5.libraryReconciliation.v1:acknowledged-marker:';
const historicalArchives=root=>[...root.map].filter(([k])=>k.startsWith(historicalArchivePrefix));
function assertMarkerOffer(p){expectClosedProfile(p);assert.equal(p.ctx.errorCode,'LIBRARY_STARTUP_HISTORICAL_PLAYBACK');assert.equal(typeof p.ctx.acknowledgeHistoricalMarker,'function');}
async function markerProvider({signedIn=true,root=bareProfileRoot(),accountId,rawOverride,receiptOverride,marker=historicalMarker}={}){
 const fresh=freshStartupRuntime();
 const a=startupAccountFixture({signedIn,accountId,rawOverride,receiptOverride,runtimeOverride:fresh});await a.h.settle();
 if(marker!==null)root.set(payloadSlot,marker);
 const p=profileProviderFixture(a,root,{runtimeOverride:fresh});await p.h.settle();return {fresh,a,p,root};
}
async function acknowledgeMarker(x){assertMarkerOffer(x.p);x.p.ctx.acknowledgeHistoricalMarker();await x.p.h.settle();}
for(const signedIn of [true,false])test('recovery closure: explicit marker archive and safe startup '+(signedIn?'Google':'independent'),async()=>{
 const root=bareProfileRoot(),id='marker-owner';const local=profiles.ensureLocalLibraryProfileV1(root).storage;setMy(local,79);
 if(signedIn){profiles.prepareGoogleLibraryProfileV1(root,id);profiles.finalizeGoogleLibraryProfileV1(root,id);setMy(profiles.openReadyLibraryProfileV1(root,id).storage,82);}
 const x=await markerProvider({signedIn,root,accountId:id});try{assertMarkerOffer(x.p);const before=[...root.map].filter(([k])=>k!==payloadSlot);assert.equal(historicalArchives(root).length,0);const stale=x.p.ctx.acknowledgeHistoricalMarker;
 const set=root.set;root.set=(k,v)=>{if(k.startsWith(historicalArchivePrefix)){assert(x.fresh.runtime.isLibraryRuntimeTransitionActiveV1(null));if(signedIn)assert(x.fresh.runtime.isLibraryRuntimeTransitionActiveV1(id));assert(!x.p.ctx.isAdmissionOpen());assert.equal(root.get(payloadSlot),historicalMarker);}set(k,v);};
 stale();stale();await x.p.h.settle();assert(x.p.ctx.ready);assert.equal(x.p.ctx.profileId,signedIn?id:null);assert.equal(root.get(payloadSlot),null);assert.equal(historicalArchives(root).length,1);assert.equal(historicalArchives(root)[0][1],historicalMarker);assert.deepEqual([...root.map].filter(([k])=>!k.startsWith(historicalArchivePrefix)),before);stale();await x.p.h.settle();assert.equal(historicalArchives(root).length,1);assert(!x.a.events.some(e=>Array.isArray(e)));
 }finally{disposeProfiles(x.a,x.p);}
});
test('recovery closure: malformed evidence has no acknowledgement path',async()=>{const x=await markerProvider({signedIn:false,marker:'{"schemaVersion":3}'});try{expectClosedProfile(x.p);assert.equal(x.p.ctx.acknowledgeHistoricalMarker,null);assert.equal(x.root.get(payloadSlot),'{"schemaVersion":3}');assert.equal(historicalArchives(x.root).length,0);}finally{disposeProfiles(x.a,x.p);}});
test('recovery closure: changed marker after offer is not archived or replayed',async()=>{const x=await markerProvider({signedIn:false});try{assertMarkerOffer(x.p);x.root.set(payloadSlot,'unknown replacement');x.p.ctx.acknowledgeHistoricalMarker();await x.p.h.settle();expectClosedProfile(x.p);assert.equal(x.root.get(payloadSlot),'unknown replacement');assert.equal(historicalArchives(x.root).length,0);}finally{disposeProfiles(x.a,x.p);}});
test('recovery closure: archive write acknowledgement loss retains original barrier',async()=>{const x=await markerProvider({signedIn:false});try{const set=x.root.set;x.root.set=(k,v)=>{set(k,v);if(k.startsWith(historicalArchivePrefix))throw Error('lost write acknowledgement');};await acknowledgeMarker(x);expectClosedProfile(x.p);assert.equal(x.root.get(payloadSlot),historicalMarker);assert.equal(historicalArchives(x.root).length,1);assert.equal(x.p.ctx.acknowledgeHistoricalMarker,null);}finally{disposeProfiles(x.a,x.p);}});
test('recovery closure: lost marker removal acknowledgement preserves archive and closes admission until restart',async()=>{const x=await markerProvider({signedIn:false});try{const remove=x.root.remove;x.root.remove=k=>{remove(k);if(k===payloadSlot)throw Error('lost removal acknowledgement');};await acknowledgeMarker(x);expectClosedProfile(x.p);assert.equal(x.root.get(payloadSlot),null);assert.equal(historicalArchives(x.root).length,1);x.root.remove=remove;}finally{disposeProfiles(x.a,x.p);}
 const y=await markerProvider({signedIn:false,root:x.root,marker:null});try{assert(y.p.ctx.ready);assert.equal(historicalArchives(y.root).length,1);}finally{disposeProfiles(y.a,y.p);}
});
test('recovery closure: wrong-account reconciliation remains blocked with original marker',async()=>{const f=fixture();await seedFreshStartup(f,false);assert.equal(j(f).phase,'completed');const root=bareProfileRoot();for(const [k,v] of f.persisted())root.set(k,v);const x=await markerProvider({root,accountId:f.otherId});try{const before=[...root.map];await acknowledgeMarker(x);expectClosedProfile(x.p);assert.deepEqual([...root.map],before);assert.equal(root.get(payloadSlot),historicalMarker);assert.equal(historicalArchives(x.root).length,0);}finally{disposeProfiles(x.a,x.p);}});
test('recovery closure: pending same-account reconciliation resumes only after explicit marker archive and Cloud readback',async()=>{const f=fixture();await seedFreshStartup(f,true);assert.equal(j(f).phase,'cloud-pending');const root=bareProfileRoot();for(const [k,v] of f.persisted())root.set(k,v);const x=await markerProvider({root,accountId:f.target});try{let reads=0;x.a.store.readPortableProfile=async()=>{reads++;assert.equal(root.get(payloadSlot),null);assert.equal(historicalArchives(root).length,1);assert(x.fresh.runtime.isLibraryRuntimeTransitionActiveV1(f.target));assert(!x.p.ctx.isAdmissionOpen());return {state:'found',profileJson:JSON.stringify(f.remote.profile),revisionTag:f.remote.revisionTag,remoteModifiedAt:1};};await acknowledgeMarker(x);assert(x.p.ctx.ready);assert.equal(reads,1);assert.equal(JSON.parse(root.get(slot)).phase,'completed');assert.equal(f.writes,1);assert.equal(historicalArchives(root).length,1);}finally{disposeProfiles(x.a,x.p);}});
for(const mode of ['throw-before','lost-ack'])test('recovery closure: retirement receipt plus historical marker '+mode+' requires verified checkpoint and explicit approval',async()=>{
 const saved=await interruptedRetirement(mode);const x=await markerProvider({root:saved.root,accountId:saved.id,rawOverride:saved.raw,receiptOverride:saved.receipt});try{assertMarkerOffer(x.p);assert.equal(x.a.receiptRaw,saved.receipt);const before=[...x.root.map].filter(([k])=>k!==payloadSlot);await acknowledgeMarker(x);assert(x.p.ctx.ready);assert.equal(x.p.ctx.profileId,mode==='lost-ack'?null:saved.id);assert.equal(x.a.receiptRaw,null);assert.equal(x.a.raw,saved.raw);assert.equal(x.root.get(payloadSlot),null);assert.deepEqual([...x.root.map].filter(([k])=>!k.startsWith(historicalArchivePrefix)),before);assert.equal(historicalArchives(x.root).length,1);assert(!x.a.events.includes('secure-delete'));}finally{disposeProfiles(x.a,x.p);}
});
test('recovery closure: changed retirement checkpoint cannot be bypassed by acknowledging marker',async()=>{const saved=await interruptedRetirement('lost-ack');profiles.openReadyLibraryProfileV1(saved.root,null).storage.set('saved','{}');const x=await markerProvider({root:saved.root,accountId:saved.id,rawOverride:null,receiptOverride:saved.receipt});try{const before=[...x.root.map];await acknowledgeMarker(x);expectClosedProfile(x.p);assert.equal(x.a.receiptRaw,saved.receipt);assert.deepEqual([...x.root.map],before);assert.equal(historicalArchives(x.root).length,0);}finally{disposeProfiles(x.a,x.p);}});
test('recovery closure: late writer under archival fence invalidates acknowledgement before removal',async()=>{const x=await markerProvider({signedIn:false});try{let attempted=false;const off=x.fresh.runtime.subscribeLibraryRuntimeTransitionsV1(()=>{if(!attempted&&x.fresh.runtime.isLibraryRuntimeTransitionActiveV1(null)){attempted=true;assert.throws(()=>x.fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(null,()=>assert.fail('legacy callback'),()=>validSourceEvent({target:null})));}});try{await acknowledgeMarker(x);}finally{off();}assert(attempted);expectClosedProfile(x.p);assert.equal(x.root.get(payloadSlot),historicalMarker);assert.equal(historicalArchives(x.root).length,0);}finally{disposeProfiles(x.a,x.p);}});

test('recovery closure: actual recovery presentation requires explicit confirmation and keeps restart failures scoped to their attempt',async t=>{
 const {hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness();let confirmed=0;let reloadAppAsync=async()=>{throw Error('synthetic reload unavailable');};const mod=require.resolve('../src/components/StorageUnavailableScreen.tsx');const prev=require.cache[mod],oldTSX=require.extensions['.tsx'],oldLoad=Module._load;
 let Screen;try{delete require.cache[mod];require.extensions['.tsx']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,f);const jsx=(type,props)=>({type,props});Module._load=function(request){if(request==='react')return h.react;if(request==='react/jsx-runtime')return {jsx,jsxs:jsx,Fragment:'Fragment'};if(request==='expo')return {reloadAppAsync:(...args)=>reloadAppAsync(...args)};if(request==='react-native')return {Pressable:'Pressable',ScrollView:'ScrollView',Text:'Text',View:'View',StyleSheet:{create:x=>x}};if(request==='../context/ThemeContext')return {useOrionTheme:()=>({theme:{}})};return oldLoad.apply(this,arguments);};Screen=require(mod).StorageUnavailableScreen;}finally{Module._load=oldLoad;if(oldTSX)require.extensions['.tsx']=oldTSX;else delete require.extensions['.tsx'];if(prev)require.cache[mod]=prev;else delete require.cache[mod];}
 const nodes=n=>n===null||n===undefined||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(nodes):[n,...nodes(n.props?.children)];const text=n=>typeof n==='string'?n:Array.isArray(n)?n.map(text).join(' '):n&&typeof n==='object'?text(n.props?.children):'';const button=label=>nodes(h.result).find(n=>n.type==='Pressable'&&text(n).includes(label));
 try{h.start(Screen,{errorCode:'LIBRARY_STARTUP_HISTORICAL_PLAYBACK',onAcknowledgeHistoricalMarker:()=>{confirmed++;}});assert(button('Review playback marker'));assert(!button('Acknowledge and archive marker'));button('Review playback marker').props.onPress();await h.settle();assert.equal(confirmed,0);button('Cancel').props.onPress();await h.settle();assert.equal(confirmed,0);assert(!button('Acknowledge and archive marker'));button('Review playback marker').props.onPress();await h.settle();button('Acknowledge and archive marker').props.onPress();await h.settle();assert.equal(confirmed,1);h.update({errorCode:'LIBRARY_STARTUP_DEFERRED_WRITE_FAILED',onAcknowledgeHistoricalMarker:()=>assert.fail('malformed payload action')});assert(!button('Review playback marker'));button('Restart and retry').props.onPress();await h.settle();assert.match(text(h.result),/couldn’t restart automatically/);assert(button('Restart and retry'));
  t.mock.timers.enable({apis:['setTimeout']});
  const pending=[];
  reloadAppAsync=()=>new Promise((_,reject)=>pending.push(reject));
  button('Restart and retry').props.onPress();
  await h.settle();
  assert.equal(button('Restarting…').props.disabled,true);
  t.mock.timers.tick(5000);
  await h.settle();
  button('Restart and retry').props.onPress();
  await h.settle();
  assert.equal(pending.length,2);
  pending[0](Error('first attempt reported failure after its timeout'));
  await h.settle();
  assert.equal(button('Restarting…').props.disabled,true);
  assert.doesNotMatch(text(h.result),/couldn’t restart automatically/);
  pending[1](Error('second attempt unavailable'));
  await h.settle();
  assert.match(text(h.result),/couldn’t restart automatically/);
  assert(button('Restart and retry'));
 }finally{h.dispose();}
});
test('recovery closure: actual late sign-out marker is resolved only after restart and explicit acknowledgement',async()=>{
 const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});let receipt;try{await p.h.settle();assert(p.ctx.ready);const del=a.secure.deleteItemAsync;a.secure.deleteItemAsync=async k=>{if(k==='orion.mobile.account.session.v1')assert.throws(()=>fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(a.id,()=>assert.fail('legacy callback'),()=>validSourceEvent({target:a.id})));return del(k);};assert.equal((await a.ctx.signOut(a.id,noCopy)).kind,'failed');assert.equal(a.raw,null);assert.equal(root.get(payloadSlot),historicalMarker);receipt=a.receiptRaw;assert(receipt);await p.settle();expectClosedProfile(p);assert.equal(p.ctx.acknowledgeHistoricalMarker,null);}finally{disposeProfiles(a,p);}
 const x=await markerProvider({root,accountId:a.id,rawOverride:null,receiptOverride:receipt,marker:null});try{await acknowledgeMarker(x);assert(x.p.ctx.ready);assert.equal(x.p.ctx.profileId,null);assert.equal(x.a.receiptRaw,null);assert.equal(root.get(payloadSlot),null);assert.equal(historicalArchives(root).length,1);assert(!x.a.events.includes('secure-delete'));}finally{disposeProfiles(x.a,x.p);}
});
test('recovery closure: valid wrong-account durable payload remains intact and cannot be acknowledged as a marker',async()=>{
 const f=fixture(),r=payloadRuntime(f);await r.runFenced(port=>r.engine.appendDeferredPlaybackEventV1(port,payloadEvent(f)));const root=bareProfileRoot();for(const [k,v] of r.persisted())root.set(k,v);const x=await markerProvider({root,accountId:f.otherId,marker:null});try{expectClosedProfile(x.p);assert.equal(x.p.ctx.acknowledgeHistoricalMarker,null);assert.equal(root.get(payloadSlot),r.root.get(payloadSlot));assert.equal(historicalArchives(root).length,0);}finally{disposeProfiles(x.a,x.p);}
});
test('recovery closure: completed same-account reconciliation is retained after marker acknowledgement',async()=>{
 const f=fixture();await seedFreshStartup(f,false);assert.equal(j(f).phase,'completed');const root=bareProfileRoot();for(const [k,v] of f.persisted())root.set(k,v);const x=await markerProvider({root,accountId:f.target});try{const before=[...root.map].filter(([k])=>k!==payloadSlot);await acknowledgeMarker(x);assert(x.p.ctx.ready);assert.equal(root.get(slot),f.root.get(slot));assert.equal(historicalArchives(root).length,1);assert.deepEqual([...root.map].filter(([k])=>!k.startsWith(historicalArchivePrefix)),before);assert(!x.a.events.some(e=>Array.isArray(e)));}finally{disposeProfiles(x.a,x.p);}
});

test('comparison diagnostics preserve nonportable independent/account activity guards and never expose raw values',async()=>{
 // Fresh runtime isolation is required: an earlier test deliberately sets the process latch.
 for(const [scope,ref] of [['local','LC-INDEPENDENT'],['cached','LC-ACCOUNT']]){
  const x=liveComparisonFixture();x.f[scope].set('history',JSON.stringify([{id:123,media_type:'movie',title:'PRIVATE_HISTORY',lastPlayedAt:123}]));
  const before=x.f.persisted();
  const fresh=loaderForComparisonDiagnostics();
  await assert.rejects(fresh.acquireLiveLibraryComparisonV1(x.port),e=>e.message==='LIBRARY_RECONCILIATION_COMPARISON_UNCONFIRMED'&&e.comparisonReference===ref&&!JSON.stringify(e).includes('PRIVATE_HISTORY'));assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);
 }
});
function loaderForComparisonDiagnostics(){const {loader}=require('./helpers/animeModules.cjs');return loader({'@orion/shared/types':Object.assign({},...typeModules.map(n=>loader()('packages/shared/src/types/'+n+'.ts')))})('apps/mobile/src/features/library/libraryReconciliationLocal.ts');}
test('comparison diagnostics preserve Cloud and recovery barriers without echoing backend errors',async()=>{
 const x=liveComparisonFixture(),fresh=loaderForComparisonDiagnostics();x.port.readCloud=async()=>{throw Error('PRIVATE_BACKEND_TOKEN');};await assert.rejects(fresh.acquireLiveLibraryComparisonV1(x.port),e=>e.comparisonReference==='LC-UNCONFIRMED'&&!JSON.stringify(e).includes('PRIVATE_BACKEND_TOKEN'));
 x.f.root.set('phase5.libraryReconciliation.v1:deferred-unresolved','private marker bytes');await assert.rejects(fresh.acquireLiveLibraryComparisonV1(x.port),e=>e.comparisonReference==='LC-RECOVERY');assert.equal(x.f.writes,0);
});


test('limited read-only comparison supports older unverified activity without changing local or Cloud data',async()=>{const x=liveComparisonFixture(),fresh=loaderForComparisonDiagnostics();x.f.cached.set('history',JSON.stringify([{id:123,media_type:'movie',title:'PRIVATE_HISTORY',lastPlayedAt:123}]));const before=x.f.persisted();const c=await fresh.acquireLiveLibraryComparisonV1(x.port,true);assert.equal(c.limitedPreview,'LC-ACCOUNT');assert.equal(c.localOnlyActivityCounts.account.history,1);assert.deepEqual(c.localOnlyActivityCounts.account.reasons,{'H-UNVERIFIED':1});assert.equal(fresh.isLiveLibraryComparisonCurrentV1(x.port,c),true);assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);const p=plan(c.input,'merge');if(p.state==='planned'){const result=await fresh.executeConfirmedLiveReconciliationV1(x.port,c,{targetProfileId:x.f.target,choice:'merge',inputEvidence:p.comparison.inputEvidence,replacementConfirmed:false},op,'fixture',20);assert.equal(result.state,'blocked');assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);}});

test('limited comparison never bypasses invalid saved title or malformed activity guards',async()=>{for(const mutate of [x=>x.f.cached.set('saved','{"movie_1":{"id":null}}'),x=>x.f.cached.set('history','[{"id":1,"media_type":"movie","portableVerified":true,"lastPlayedAt":0}]')]){const x=liveComparisonFixture(),fresh=loaderForComparisonDiagnostics();mutate(x);const before=x.f.persisted();await assert.rejects(fresh.acquireLiveLibraryComparisonV1(x.port,true),/COMPARISON_UNCONFIRMED/);assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);}});

function supersededPosition(id){return {schemaVersion:3,key:`movie_${id}`,mediaIdentity:{id,mediaType:'movie',title:'Synthetic position',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:10,duration:100,percent:10,portableVerified:true,startedAt:5,lastPlayedAt:10};}
test('unique watched-superseded positions allow full read-only comparison and preserve raw activity in merge',async()=>{
 const x=liveComparisonFixture(),f=x.f,fresh=loaderForComparisonDiagnostics();const watched=Object.fromEntries(Array.from({length:36},(_,i)=>[`movie_${i+100}`,my(i+100)]));const positions=Object.fromEntries(Array.from({length:36},(_,i)=>[`movie_${i+100}`,supersededPosition(i+100)]));
 f.cached.set('watched',JSON.stringify(watched));f.cached.set('progress',JSON.stringify(positions));const raw=f.cached.get('progress'),before=f.persisted();const c=await fresh.acquireLiveLibraryComparisonV1(x.port,true);
 assert.equal(c.limitedPreview,undefined);assert.equal(c.localOnlyActivityCounts.account.reasons['P-WATCHED'],36);assert.deepEqual(f.persisted(),before);assert.equal(f.writes,0);
 const a=f.prepare();assert.equal(await fresh.executeLocalReconciliationV1(f.port,a.input,a.approval,a.evidence,op,'synthetic',20),'completed');assert.equal(f.cached.get('progress'),raw);assert.equal(Object.keys(f.remote.profile.namespaces.progress.records).length,0);assert.equal(j(f).before.cached.progress,raw);
});
test('verified watched progress with an invalid timestamp still blocks reconciliation',async()=>{
 const x=liveComparisonFixture(),f=x.f,fresh=loaderForComparisonDiagnostics();
 f.cached.set('watched',JSON.stringify({movie_100:my(100)}));
 f.cached.set('progress',JSON.stringify({movie_100:{...supersededPosition(100),lastPlayedAt:0,startedAt:0}}));
 const before=f.persisted();
 await assert.rejects(fresh.acquireLiveLibraryComparisonV1(x.port,true),/COMPARISON_UNCONFIRMED/);
 assert.deepEqual(f.persisted(),before);
 assert.equal(f.writes,0);
});
test('watched-superseded records do not exempt unrelated unverified or duplicate progress',async()=>{
 const x=liveComparisonFixture(),f=x.f,fresh=loaderForComparisonDiagnostics();f.cached.set('watched',JSON.stringify({movie_100:my(100)}));const p=supersededPosition(100);f.cached.set('progress',JSON.stringify({movie_100:p,duplicate:p,movie_101:{...supersededPosition(101),portableVerified:false}}));const before=f.persisted();const c=await fresh.acquireLiveLibraryComparisonV1(x.port,true);assert.equal(c.limitedPreview,'LC-ACCOUNT');assert.deepEqual(f.persisted(),before);assert.equal(f.writes,0);const a=f.prepare();await assert.rejects(fresh.executeLocalReconciliationV1(f.port,a.input,a.approval,a.evidence,op,'synthetic',20),/NON_PORTABLE_ACTIVITY_REVIEW_REQUIRED/);
});
test('limited comparison identifies omitted activity by fixed aggregate reason without exposing record identities',async()=>{
 const x=liveComparisonFixture(),fresh=loaderForComparisonDiagnostics();
 const verified={id:812,media_type:'movie',title:'PRIVATE_TITLE',lastPlayedAt:10,portableVerified:true,poster_path:null,backdrop_path:null};
 x.f.cached.set('history',JSON.stringify([verified,{...verified,lastPlayedAt:20},{id:913,media_type:'movie',title:'PRIVATE_LEGACY'}, {title:'PRIVATE_IDENTITY'}]));
 x.f.cached.set('watched',JSON.stringify({movie_920:{id:920,media_type:'movie',title:'PRIVATE_WATCHED'}}));
 x.f.cached.set('progress',JSON.stringify({movie_920:{schemaVersion:3,key:'movie_920',mediaIdentity:{id:920,mediaType:'movie',title:'PRIVATE_PROGRESS',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:10,duration:100,percent:10,portableVerified:true,startedAt:5,lastPlayedAt:10}}));
 const before=x.f.persisted(),c=await fresh.acquireLiveLibraryComparisonV1(x.port,true);
 assert.equal(c.limitedPreview,'LC-ACCOUNT');assert.deepEqual(c.localOnlyActivityCounts.account,{history:3,progress:1,reasons:{'H-UNVERIFIED':1,'H-ID':1,'P-WATCHED':1,'H-DUPLICATE':1}});
 assert.doesNotMatch(JSON.stringify(c.localOnlyActivityCounts),/PRIVATE_|812|913|920/);
 assert.deepEqual(x.f.persisted(),before);assert.equal(x.f.writes,0);
});

test('Phase 5G new account keep separate requires a choice and leaves other scopes and checkpoints intact',async()=>{
  const fresh=freshStartupRuntime();
  const a=startupAccountFixture({accountId:'phase5g-new-account',runtimeOverride:fresh}),root=bareProfileRoot();
  const local=profiles.ensureLocalLibraryProfileV1(root).storage;setMy(local,81);
  profiles.prepareGoogleLibraryProfileV1(root,'phase5g-old-account');
  profiles.finalizeGoogleLibraryProfileV1(root,'phase5g-old-account');
  const old=profiles.openReadyLibraryProfileV1(root,'phase5g-old-account').storage;setMy(old,82);
  root.set(keys[0]+'phase5g-old-account','A-checkpoint');
  await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});
  try {
    await p.h.settle();expectClosedProfile(p);assert.throws(()=>profiles.openReadyLibraryProfileV1(root,a.id),/NOT_READY/);
    assert.equal(a.events.some(Array.isArray),false);
    const choose=p.ctx.chooseDeviceLibrary;choose('separate');choose('copy');
    await p.h.settle();assert(p.ctx.ready);assert.equal(p.ctx.storage.get('saved'),null);
    assert.equal(old.get('saved'),JSON.stringify({movie_82:my(82)}));
    assert.equal(local.get('saved'),JSON.stringify({movie_81:my(81)}));
    assert.equal(root.get(keys[0]+'phase5g-old-account'),'A-checkpoint');assert.equal(root.get(keys[0]+a.id),null);
    assert.equal(a.events.some(Array.isArray),false);
    const ready=p.ctx.storage.get('saved');p.h.dispose();
    const reopened=profileProviderFixture(a,root,{runtimeOverride:fresh});
    try { await reopened.h.settle();assert(reopened.ctx.ready);assert.equal(reopened.ctx.chooseDeviceLibrary,null);assert.equal(reopened.ctx.storage.get('saved'),ready); }
    finally {reopened.h.dispose();}
  } finally {disposeProfiles(a,p);}
});

test('Phase 5G changing the device snapshot after consent was offered requires another choice',async()=>{
  const fresh=freshStartupRuntime();
  const a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot(),local=profiles.ensureLocalLibraryProfileV1(root).storage;
  setMy(local,91);await a.h.settle();const p=profileProviderFixture(a,root,{runtimeOverride:fresh});
  try {await p.h.settle();const choose=p.ctx.chooseDeviceLibrary;setMy(local,92);choose('copy');await p.h.settle();
    expectClosedProfile(p);assert.equal(typeof p.ctx.chooseDeviceLibrary,'function');assert.throws(()=>profiles.openReadyLibraryProfileV1(root,a.id),/NOT_READY/);
    p.ctx.chooseDeviceLibrary('copy');await p.h.settle();assert(p.ctx.ready);assert.equal(p.ctx.storage.get('savedOrder'),'["movie_92"]');
  } finally {disposeProfiles(a,p);}
});

test('Phase 5G interrupted copy staging never admits a partial account or modifies the Device Library',()=>{
  const root=bareProfileRoot(),device=profiles.ensureLocalLibraryProfileV1(root).storage,accountId='phase5g-interrupted';
  setMy(device,95);const set=root.set;
  root.set=(key,value)=>{if(key.endsWith('google:'+accountId+':savedOrder'))throw Error('synthetic interruption');set(key,value);};
  assert.throws(()=>profiles.prepareGoogleLibraryProfileV1(root,accountId,'copy'),/interruption/);
  assert.throws(()=>profiles.openReadyLibraryProfileV1(root,accountId),/NOT_READY/);
  assert.equal(device.get('savedOrder'),'["movie_95"]');
  root.set=set;profiles.prepareGoogleLibraryProfileV1(root,accountId,'separate');
  profiles.finalizeGoogleLibraryProfileV1(root,accountId);
  assert.equal(profiles.openReadyLibraryProfileV1(root,accountId).storage.get('saved'),null);
  assert.equal(device.get('savedOrder'),'["movie_95"]');
});

test('Phase 5G offline edits change live local counts or activity and survive a fresh LibraryProvider mount',async()=>{
  const root=bareProfileRoot(),local=profiles.ensureLocalLibraryProfileV1(root).storage;
  const a=scopedWriterHarness(local,{isAdmissionOpen:()=>true}),read=()=>a.library;
  try {
    read().toggleSave(my(11));read().toggleSave(my(12));read().toggleSave(my(11));
    read().markWatched(my(21));read().markWatched(my(22));read().markUnwatched(my(21));
    read().recordPlayback(playbackInput);read().recordPlayback({...playbackInput,currentTime:41});
    read().recordPlayback({...playbackInput,item:{id:74,title:'Second'}});read().removeHistoryEntry('movie_74');
    await a.h.settle();
    assert.deepEqual(read().savedOrder,['movie_12']);assert.deepEqual(Object.keys(read().watched),['movie_22']);
    assert.deepEqual(read().history.map(entry=>entry.id),[73]);assert.equal(read().progress.movie_73.currentTime,41);
  } finally {a.h.dispose();}
  const b=scopedWriterHarness(local,{isAdmissionOpen:()=>true});
  try {
    assert.deepEqual(b.library.savedOrder,['movie_12']);assert.deepEqual(Object.keys(b.library.watched),['movie_22']);
    assert.deepEqual(b.library.history.map(entry=>entry.id),[73]);assert.equal(b.library.progress.movie_73.currentTime,41);
    assert.deepEqual(Object.keys(b.library.progress).sort(),['movie_73','movie_74']);
  } finally {b.h.dispose();}
});

test('Phase 5G returning account retains its namespace and explicitly settles qualified signed-out title removals',async()=>{
  const x=liveComparisonFixture(), f=x.f, fresh=loaderForComparisonDiagnostics();
  setMy(f.local,24);setMy(f.cached,24);f.remote={state:'found',revisionTag:'reconnected',profile:profileFromStorage(f.cached,f.target)};
  const writer=scopedWriterHarness(f.local,{isAdmissionOpen:()=>true});
  try {
    const owners=writer.load('apps/mobile/src/features/library/deviceLibraryRemovalIntent.ts');
    owners.rememberDeviceMyListBaselineV1(f.root,f.target,{saved:f.cached.get('saved'),savedOrder:f.cached.get('savedOrder')});
    writer.library.toggleSave(my(24));writer.library.toggleSave(my(25));await writer.h.settle();
    const device=f.local.get('saved');profiles.prepareGoogleLibraryProfileV1(f.root,f.target,'separate');
    assert.equal(f.cached.get('savedOrder'),'["movie_24"]');assert.equal(f.local.get('saved'),device);assert.equal(f.writes,0);
    assert.equal(owners.readDeviceRemovalEvidenceV1(f.root,f.otherId),null);
    const observed=await fresh.acquireLiveLibraryComparisonV1(x.port);assert.deepEqual(observed.input.deviceRemovals.map(item=>item.key),['movie_24']);
    assert.equal(plan(observed.input,'merge').records.myList.movie_24.deletedAt,null);
    const choice='merge-with-device-removals',proposal=plan(observed.input,choice);assert.equal(proposal.state,'planned');
    assert.equal(proposal.destructiveConfirmationRequired,true);
    assert.equal(Object.hasOwn(proposal.records.myList,'movie_24'),false);assert.equal(proposal.records.myList.movie_25.deletedAt,null);
    const run=confirmation=>fresh.executeConfirmedLiveReconciliationV1(
      {root:f.root,targetProfileId:f.target,assertAdmissionClosed(){},isSessionCurrent:()=>true,store:f.port.store},
      observed,{targetProfileId:f.target,choice,inputEvidence:proposal.comparison.inputEvidence,replacementConfirmed:confirmation},op,'fixture',20);
    assert.deepEqual(await run(false),{state:'blocked'});assert.equal(f.writes,0);
    assert.equal((await run(true)).state,'completed');
    assert.equal(f.writes,1);assert.equal(f.local.get('saved'),device);
    assert.equal(f.remote.profile.namespaces.myList.records.movie_24.deletedAt!==null,true);
    assert.deepEqual(owners.verifiedDeviceMyListRemovalsV1(owners.readDeviceRemovalEvidenceV1(f.root,f.target),f.target,
      {saved:f.local.get('saved'),savedOrder:f.local.get('savedOrder')}),[]);
  } finally {writer.h.dispose();}
});

test('Phase 5G metadata-only checkpoint refresh stays current and changed record evidence invalidates it',async()=>{
  const x=liveComparisonFixture(),f=x.f,fresh=loaderForComparisonDiagnostics();
  f.remote={state:'found',revisionTag:'metadata',profile:profileFromStorage(f.cached,f.target)};
  const {portableMyListPreviewSignatureV1,portableMyListNamespaceSignatureV1}=require(path.join(shared,'types/portableMyList.ts'));
  const key=keys[0]+f.target,checkpoint={
    schemaVersion:1,profileId:f.target,verifiedAt:10,
    localSignature:portableMyListPreviewSignatureV1(previewMy(JSON.parse(f.cached.get('saved')),JSON.parse(f.cached.get('savedOrder')))),
    cloudNamespaceSignature:portableMyListNamespaceSignatureV1(f.remote.profile),
  };
  f.root.set(key,JSON.stringify(checkpoint));const c=await fresh.acquireLiveLibraryComparisonV1(x.port);
  f.root.set(key,JSON.stringify({...checkpoint,verifiedAt:11}));
  assert.equal(fresh.isLiveLibraryComparisonCurrentV1(x.port,c),true);
  assert.equal(fresh.refreshLiveLibraryComparisonEvidenceV1(x.port,c).evidence.checkpoints[0],f.root.get(key));
  f.root.set(key,JSON.stringify({...checkpoint,verifiedAt:11,localSignature:'changed'}));
  assert.equal(fresh.isLiveLibraryComparisonCurrentV1(x.port,c),false);
  f.root.set(key,JSON.stringify(checkpoint));setMy(f.cached,39);assert.equal(fresh.isLiveLibraryComparisonCurrentV1(x.port,c),false);
});

test('Phase 5G Settings reads stored Watch and playback counts independently of saved titles and Continue Watching',()=>{
  const {loader}=require('./helpers/animeModules.cjs'),{hookHarness}=require('./helpers/playerHookHarness.cjs'),h=hookHarness();
  const jsx=(type,props)=>({type,props});let current={saved:{movie_2:{}},watched:{movie_3:{},movie_4:{}},history:[{}],progress:{movie_5:{},movie_6:{}}};
  const load=loader({react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    '../../context/LibraryContext':{useLibrary:()=>current},'../library/viewingStatePortableAdapter':activityPreview,'./AccountSyncDomainRow':{AccountSyncDomainRow:'AccountSyncDomainRow'}});
  const Component=load('apps/mobile/src/features/settings/LocalLibrarySettingsRows.tsx').LocalLibrarySettingsRows;
  h.start(Component,{});try {
    const rows=()=>h.result.props.children.map(child=>child.props);
    assert.deepEqual(rows().map(r=>r.summary),['1 title','2 stored entries\n0 movies · 0 exact episodes · 0 derived whole-series summaries · 2 unsupported entries','1 history entry · 2 stored playback positions']);
    assert.deepEqual(rows().map(r=>r.status),['Saved on this device','Saved on this device','Available offline']);
    assert.ok(rows().every(r=>!r.autoSync));
    current={...current,saved:{},history:[]};h.update({});
    assert.deepEqual(rows().map(r=>r.summary),['0 titles','2 stored entries\n0 movies · 0 exact episodes · 0 derived whole-series summaries · 2 unsupported entries','0 history entries · 2 stored playback positions']);
  } finally {h.dispose();}
});

test('Phase 5G actual sign-out to offline edits and same-account sign-in never overwrites the returning account scope',async()=>{
  const fresh=freshStartupRuntime(),a=startupAccountFixture({runtimeOverride:fresh}),root=bareProfileRoot();
  const local=profiles.ensureLocalLibraryProfileV1(root).storage;
  profiles.prepareGoogleLibraryProfileV1(root,a.id);profiles.finalizeGoogleLibraryProfileV1(root,a.id);
  const accountStorage=profiles.openReadyLibraryProfileV1(root,a.id).storage;
  setMy(accountStorage,201);setMy(local,201);
  await a.h.settle();
  const p=profileProviderFixture(a,root,{runtimeOverride:fresh});
  let writer;
  try {
    await p.h.settle();assert(p.ctx.ready);assert.equal(p.ctx.profileId,a.id);
    writer=scopedWriterHarness(local,{isAdmissionOpen:()=>p.ctx.isAdmissionOpen()});
    const intent=writer.load('apps/mobile/src/features/library/deviceLibraryRemovalIntent.ts');
    const prepare=writer.load('apps/mobile/src/features/library/librarySignOutPreparation.ts');
    const coverage=prepare.readLibraryPreservationCoverageV1(root,a.id);
    assert.equal((await a.ctx.signOut(a.id,()=>prepare.prepareLibrarySignOutV1(root,a.id,[],null,coverage))).kind,'signed-out');
    await p.settle();assert.equal(p.ctx.kind,'local');assert.equal(p.ctx.cloudEligible,false);
    writer.library.toggleSave(my(201));writer.library.toggleSave(my(202));await writer.h.settle();
    const offline=local.get('saved');
    assert.deepEqual(intent.verifiedDeviceMyListRemovalsV1(intent.readDeviceRemovalEvidenceV1(root,a.id),a.id,
      {saved:offline,savedOrder:local.get('savedOrder')}).map(item=>item.key),['movie_201']);
    await a.ctx.signIn();await p.settle();
    assert.equal(p.ctx.profileId,a.id);assert.equal(p.ctx.chooseDeviceLibrary,null);
    assert.equal(accountStorage.get('savedOrder'),'["movie_201"]');assert.equal(local.get('saved'),offline);
    assert.equal(a.events.some(Array.isArray),false);
  } finally {writer?.h.dispose();disposeProfiles(a,p);}
});

test('Library count presentation distinguishes 1,854 stored Watched entries and 54 stored positions from portable counts', async () => {
  const x = liveComparisonFixture();
  const { f } = x;
  const watched = {};
  const progress = {};
  for (let id = 1; id <= 90; id++) watched['movie_' + id] = my(id);
  for (let index = 0; index < 1690; index++) {
    const series = 1001 + index % 74;
    const episode = 1 + Math.floor(index / 74);
    watched['tv_' + series + '_s1_e' + episode] = {
      id: series, media_type: 'tv', is_episode: true, series_id: series, season_number: 1, episode_number: episode,
    };
  }
  for (let series = 1001; series <= 1074; series++) {
    watched['tv_' + series] = { id: series, media_type: 'tv', is_series_summary: true };
  }
  for (let id = 1; id <= 36; id++) progress['movie_' + id] = supersededPosition(id);
  for (let id = 91001; id <= 91018; id++) progress['movie_' + id] = supersededPosition(id);
  assert.deepEqual(activityPreview.summarizeMobileWatchedRecords(watched), {
    stored: 1854, movies: 90, episodes: 1690, seriesSummaries: 74, duplicates: 0, unsupported: 0,
  });
  for (const storage of [f.local, f.cached]) {
    storage.set('watched', JSON.stringify(watched));
    storage.set('progress', JSON.stringify(progress));
  }
  f.remote = { state: 'found', revisionTag: 'presentation-fixture', profile: profileFromStorage(f.cached, f.target) };
  const before = f.persisted();
  const snapshot = await loaderForComparisonDiagnostics().acquireLiveLibraryComparisonV1(x.port);
  const merged = plan(snapshot.input, 'merge');
  for (const scope of ['local', 'cached', 'cloud']) {
    assert.equal(merged.comparison.counts[scope].watched.active, 1780);
    assert.equal(merged.comparison.counts[scope].progress.active, 18);
  }
  assert.equal(snapshot.limitedPreview, undefined);
  assert.equal(snapshot.localOnlyActivityCounts.independent.reasons['P-WATCHED'], 36);
  assert.equal(snapshot.localOnlyActivityCounts.account.reasons['P-WATCHED'], 36);
  assert.deepEqual(f.persisted(), before);
  assert.equal(f.writes, 0);

  const { loader } = require('./helpers/animeModules.cjs');
  const { hookHarness } = require('./helpers/playerHookHarness.cjs');
  const local = hookHarness(), compare = hookHarness();
  const jsx = (type, props) => ({ type, props });
  const LocalRows = loader({
    react: local.react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '../../context/LibraryContext': { useLibrary: () => ({ saved: {}, watched, history: [], progress }) },
    '../library/viewingStatePortableAdapter': activityPreview,
    './AccountSyncDomainRow': { AccountSyncDomainRow: 'AccountSyncDomainRow' },
  })('apps/mobile/src/features/settings/LocalLibrarySettingsRows.tsx').LocalLibrarySettingsRows;
  const Dialog = loader({
    react: compare.react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Pressable: 'Pressable', View: 'View', Text: 'Text', StyleSheet: { create: x => x } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '../../components/OrionDialog': { OrionDialog: 'OrionDialog' },
    '../../context/ThemeContext': { useOrionTheme: () => ({ theme: { id: 'projector-silver', surface: '#fff', elevated: '#fafafa', text: '#111', textSecondary: '#444', accent: '#224488', border: '#ddd' } }) },
  })('apps/mobile/src/features/settings/LibraryReconciliationDialog.tsx').LibraryReconciliationDialog;
  try {
    local.start(LocalRows, {});
    compare.start(Dialog, {
      input: snapshot.input, localOnlyActivityCounts: snapshot.localOnlyActivityCounts,
      isComparisonCurrent: () => true, onReviewChoice: assert.fail, onDismiss: assert.fail,
    });
    const rows = local.result.props.children.map(row => row.props);
    const formatted = n => n.toLocaleString();
    assert.equal(rows[1].summary, formatted(1854) + ' stored entries\n90 movies · ' +
      formatted(1690) + ' exact episodes · 74 derived whole-series summaries');
    assert.match(rows[2].summary, /54 stored playback positions/);
    const nodes = uiNodes(compare.result);
    const labels = nodes.map(node => node.props.accessibilityLabel).filter(Boolean);
    assert.equal(labels.filter(label => /^Comparable watched movies and episodes, .*: 1780$/.test(label)).length, 3);
    assert.equal(labels.filter(label => /^Active comparable resume positions, .*: 18$/.test(label)).length, 3);
    const rendered = JSON.stringify(compare.result);
    assert.match(rendered, /Derived whole-series summaries stay on the device/);
    assert.match(rendered, /Watched records supersede .*36 Device-only positions and 36 Account positions.* in the comparison/);
  } finally {
    local.dispose();
    compare.dispose();
  }
});

test('Watched count breakdown classifies duplicate aliases and unsupported entries separately', () => {
  const watched = {
    movie_1: my(1),
    older_alias: my(1),
    invalid: {},
    tv_2: { id: 2, media_type: 'tv', derived_from_episodes: true },
  };
  assert.deepEqual(activityPreview.summarizeMobileWatchedRecords(watched), {
    stored: 4, movies: 1, episodes: 0, seriesSummaries: 1, duplicates: 1, unsupported: 1,
  });
  const projection = activityPreview.buildMobilePortableWatchedPreviewV1(watched);
  assert.deepEqual(Object.keys(projection.records), ['movie_1']);
  assert.deepEqual(projection.rejectedKeys, ['invalid']);
});

test('stored Watched breakdown validates identities before deduplication in either record order', () => {
  const exactEpisode = (id, season = 2, episode = 7) => ({
    id, series_id: id, is_episode: true, media_type: 'tv', season_number: season, episode_number: episode,
  });
  const entries = [
    ['movie_17', my(17)],
    ['movie_alias', my(' 17 ')],
    ['movie_invalid_alias', my([17])],
    ['episode_same_identifier', exactEpisode(17)],
    ['episode_alias', exactEpisode('17')],
    ['episode_other_season', exactEpisode(17, 3)],
    ['episode_other_number', exactEpisode(17, 2, 8)],
    ['episode_invalid_alias', exactEpisode([17])],
    ['episode_missing_number', { ...exactEpisode(17), episode_number: null }],
    ['series_summary', { id: 17, media_type: 'tv', is_series_summary: true }],
    ['derived_summary', { media_type: 'tv', derived_from_episodes: true }],
    ['whole_series_without_summary', { id: 17, media_type: 'tv' }],
    ['movie_null_id', my(null)],
    ['movie_missing_id', { media_type: 'movie' }],
    ['null_record', null],
  ];
  for (const items of [entries, [...entries].reverse()]) {
    const watched = Object.fromEntries(items);
    const counts = activityPreview.summarizeMobileWatchedRecords(watched);
    assert.deepEqual(counts, {
      stored: 15, movies: 1, episodes: 3, seriesSummaries: 2, duplicates: 2, unsupported: 7,
    });
    const accounted = counts.movies + counts.episodes + counts.seriesSummaries + counts.duplicates + counts.unsupported;
    assert.equal(accounted, Object.keys(watched).length);
    assert.equal(counts.stored - accounted, 0);
  }
});

async function signOutReviewUi() {
  const fresh = freshStartupRuntime();
  const account = startupAccountFixture({ runtimeOverride: fresh });
  const root = bareProfileRoot();
  const local = profiles.ensureLocalLibraryProfileV1(root).storage;
  profiles.prepareGoogleLibraryProfileV1(root, account.id);
  profiles.finalizeGoogleLibraryProfileV1(root, account.id);
  const accountStorage = profiles.openReadyLibraryProfileV1(root, account.id).storage;
  const setWatched = (storage, id) => storage.set('watched', JSON.stringify({ ['movie_' + id]: my(id) }));
  setWatched(local, 71);
  setWatched(accountStorage, 72);
  await account.h.settle();
  const profile = profileProviderFixture(account, root, { runtimeOverride: fresh });
  await profile.settle();
  assert.equal(profile.ctx.profileId, account.id);

  const { hookHarness } = require('./helpers/playerHookHarness.cjs');
  const { loader } = require('./helpers/animeModules.cjs');
  const h = hookHarness();
  const jsx = (type, props) => ({ type, props });
  const preparation = disconnectModules(fresh.cloudCoordinator).prepare;
  let dismissed = 0;
  let calls = 0;
  let verifications = 0;
  const load = loader({
    react: h.react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': { StyleSheet: { create: x => x }, Pressable: 'Pressable', Text: 'Text', View: 'View', ActivityIndicator: 'Spinner' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    '../../components/OrionDialog': { OrionDialog: 'Dialog' },
    '../../context/ThemeContext': { useOrionTheme: () => ({ theme: {} }) },
    '../../context/AccountContext': { useOrionAccount: () => ({
      ...account.ctx,
      signOut: (...args) => { calls++; return account.ctx.signOut(...args); },
    }) },
    '../account/LibraryProfileContext': { useOrionLibraryProfile: () => profile.ctx },
    '../../services/storageAdapter': { mmkvStorageAdapter: root },
    '../appearance/appearanceStudioContrast': { decorativePresentationBorder: () => '', studioReadableForeground: () => '' },
    '../library/libraryContinuityTransfer': { LIBRARY_TRANSFER_DOMAINS: ['myList', 'watched', 'viewingActivity'] },
    '../library/librarySignOutPreparation': { prepareLibrarySignOutV1: (...args) => {
      verifications++;
      assert.equal(args[0], root);
      assert.equal(args[1], account.id);
      assert(fresh.runtime.isLibraryRuntimeTransitionActiveV1(account.id));
      assert(fresh.runtime.isLibraryRuntimeTransitionActiveV1(null));
      return preparation(...args);
    } },
  });
  const props = { profileId: account.id, onDismiss: () => { dismissed++; } };
  h.start(load('apps/mobile/src/features/settings/LibrarySignOutDialog.tsx').LibrarySignOutDialog, props);
  const idle = async () => { await h.settle(); await profile.settle(); h.update(props); await h.settle(); };
  const action = label => {
    const button = h.result.props.actions.find(item => item.label === label);
    assert.ok(button, label);
    return button;
  };
  await h.settle();
  const startingEpoch = account.epoch();
  action('Save Watched & Sign Out').onPress();
  await idle();
  assert.notEqual(account.epoch(), startingEpoch);
  assert(profile.ctx.isAdmissionOpen());
  assert.equal(h.result.props.title, 'Review local collections');
  assert.equal(calls, 1);
  assert.equal(verifications, 1);
  const before = () => ({ stored: [...root.map], raw: account.raw, receipt: account.receiptRaw, deletions: account.events.filter(x => x === 'secure-delete').length });
  function startCheck() {
    const gate = epochDeferred();
    // Admit a tagged status operation through the real owner before confirming.
    // The separate Settings regression ensures new post-review refreshes are deferred.
    const flight = account.ctx.runCloudAccountOperation(account.id, () => gate.promise, 'drive-status');
    const outcome = flight.then(() => 'complete', () => 'failed');
    return { gate, outcome };
  }
  return {
    h, account, profile, fresh, root, local, accountStorage, setWatched, idle, action, before, startCheck,
    render: () => h.update(props),
    counts: () => ({ dismissed, calls, verifications }),
    progress: () => uiNodes(h.result).find(node => node.type?.name === 'LibraryOperationProgress'),
    alert: () => uiNodes(h.result).find(node => node.props.accessibilityRole === 'alert')?.props.children,
    dispose() { h.dispose(); disposeProfiles(account, profile); },
  };
}

test('Phase 5G sign-out wait: reviewed confirmation waits for Drive status and retires exactly once', async () => {
  const f = await signOutReviewUi();
  const { gate, outcome } = f.startCheck();
  try {
    const before = f.before();
    assert.ok(f.account.ctx.getPendingDriveStatusCheck(f.account.id));
    assert.equal(f.account.ctx.getPendingDriveStatusCheck('other-account'), null);
    const press = f.action('Replace & Sign Out').onPress;
    press(); press();
    await f.h.settle();
    assert.equal(f.h.result.props.title, 'Review local collections');
    assert.equal(f.action('Replace & Sign Out').disabled, true);
    const progress = f.progress();
    assert.equal(progress.type(progress.props).props.children[1].props.children, 'Waiting for the account check to finish…');
    assert.deepEqual(f.before(), before);
    assert.deepEqual(f.counts(), { calls: 1, verifications: 1, dismissed: 0 });
    gate.resolve({ authorized: true });
    assert.equal(await outcome, 'complete');
    await f.idle();
    assert.deepEqual(f.counts(), { calls: 2, verifications: 2, dismissed: 1 });
    assert.equal(f.before().deletions, 1);
    assert.equal(f.profile.ctx.profileId, null);
    assert.equal(f.local.get('watched'), f.accountStorage.get('watched'));
    assert.equal(f.account.receiptRaw, null);
    assert.equal(f.account.ctx.getPendingDriveStatusCheck(f.account.id), null);
    assert.equal(f.fresh.runtime.isLibraryRuntimeTransitionActiveV1(), false);
  } finally { gate.resolve(); f.dispose(); }
});

for (const failure of ['rejection', 'timeout']) {
  test('Phase 5G sign-out wait: authorization ' + failure + ' retains review for safe retry', async t => {
    const f = await signOutReviewUi();
    const { gate, outcome } = f.startCheck();
    try {
      if (failure === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] });
      const before = f.before();
      f.action('Replace & Sign Out').onPress();
      await f.h.settle();
      if (failure === 'timeout') t.mock.timers.tick(8000);
      else { gate.reject(Error('synthetic authorization rejection')); assert.equal(await outcome, 'failed'); }
      await f.h.settle();
      assert.match(f.alert(), failure === 'timeout' ? /taking longer/ : /couldn’t check the account/);
      assert.equal(f.h.result.props.title, 'Review local collections');
      assert.equal(f.action('Replace & Sign Out').disabled, false);
      assert.deepEqual(f.before(), before);
      if (failure === 'timeout') {
        assert.ok(f.account.ctx.getPendingDriveStatusCheck(f.account.id));
        gate.resolve({ authorized: true });
        await outcome;
        await f.h.settle();
        assert.deepEqual(f.before(), before);
      }
      assert.equal(f.account.ctx.getPendingDriveStatusCheck(f.account.id), null);
      f.action('Replace & Sign Out').onPress();
      await f.idle();
      assert.equal(f.before().deletions, 1);
      assert.deepEqual(f.counts(), { calls: 2, verifications: 2, dismissed: 1 });
    } finally { gate.resolve(); f.dispose(); }
  });
}

for (const invalidation of ['account owner', 'Library binding', 'dialog']) {
  test('Phase 5G sign-out wait: retired ' + invalidation + ' cannot continue', async () => {
    const f = await signOutReviewUi();
    const { gate, outcome } = f.startCheck();
    try {
      const before = f.before();
      f.action('Replace & Sign Out').onPress();
      await f.h.settle();
      if (invalidation === 'account owner') f.account.h.dispose();
      else if (invalidation === 'Library binding') f.profile.h.dispose();
      else f.h.dispose();
      gate.resolve({ authorized: true });
      await outcome;
      await f.h.settle();
      assert.deepEqual(f.before(), before);
      assert.deepEqual(f.counts(), { calls: 1, verifications: 1, dismissed: 0 });
      if (invalidation !== 'dialog') {
        assert.equal(f.h.result.props.title, 'Signing out of Google?');
        assert.match(f.alert(), /account or Library changed/);
      }
    } finally { gate.resolve(); f.dispose(); }
  });
}

test('Phase 5G sign-out wait: changed content requires fresh replacement review under the fence', async () => {
  const f = await signOutReviewUi();
  const { gate, outcome } = f.startCheck();
  try {
    f.action('Replace & Sign Out').onPress();
    await f.h.settle();
    f.setWatched(f.accountStorage, 73);
    const freshInputs = f.before();
    gate.resolve({ authorized: true });
    await outcome;
    await f.idle();
    assert.equal(f.h.result.props.title, 'Review local collections');
    assert.match(f.alert(), /library changed/i);
    assert.deepEqual(f.before(), freshInputs);
    assert.deepEqual(f.counts(), { calls: 2, verifications: 2, dismissed: 0 });
  } finally { gate.resolve(); f.dispose(); }
});

test('Phase 5G sign-out wait: distinct regular Cloud work drains and does not masquerade as Drive status', async () => {
  const f = await signOutReviewUi();
  const gate = epochDeferred();
  const flight = f.fresh.cloudCoordinator.runPortableProfileCloudTransaction(f.account.id, () => gate.promise);
  try {
    const before = f.before();
    assert.equal(f.account.ctx.getPendingDriveStatusCheck(f.account.id), null);
    f.action('Replace & Sign Out').onPress();
    await f.h.settle();
    assert.equal(f.progress().props.stage, 'checking');
    assert.deepEqual(f.before(), before);
    assert.equal(f.counts().verifications, 1);
    assert(f.fresh.cloudCoordinator.isPortableProfileCloudTransitionReserved(f.account.id));
    await assert.rejects(f.fresh.cloudCoordinator.runPortableProfileCloudTransaction(f.account.id,
      () => assert.fail('new sync admitted while sign-out drains')));
    gate.resolve();
    await flight;
    await f.idle();
    assert.equal(f.before().deletions, 1);
    assert.equal(f.account.receiptRaw, null);
  } finally { gate.resolve(); f.dispose(); }
});

for (const scope of ['local', 'account']) {
  test('Phase 5G sign-out wait: ' + scope + ' writer fence keeps review and denies sign-out until release', async () => {
    const f = await signOutReviewUi();
    const fence = f.fresh.runtime.beginLibraryRuntimeTransitionFenceV1(
      [scope === 'local' ? null : f.account.id], 'review-fence-fixture');
    try {
      const before = f.before();
      f.action('Replace & Sign Out').onPress();
      await f.h.settle();
      assert.match(f.alert(), /account or library is busy/i);
      assert.equal(f.h.result.props.title, 'Review local collections');
      assert.deepEqual(f.before(), before);
      assert.equal(f.counts().verifications, 1);
      fence.release();
      f.action('Replace & Sign Out').onPress();
      await f.idle();
      assert.equal(f.before().deletions, 1);
    } finally { fence.release(); f.dispose(); }
  });
}

test('Phase 5G sign-out wait: reconnecting verifies the account before any of three collection checkpoints', async () => {
  const f = await signOutReviewUi();
  try {
    f.action('Replace & Sign Out').onPress();
    await f.idle();
    assert.equal(f.profile.ctx.profileId, null);
    await f.account.ctx.signIn();
    await f.profile.settle();
    assert.equal(f.account.ctx.state.phase, 'signed-in');
    assert.equal(f.account.epoch().profileId, f.account.id);
    assert.equal(f.profile.ctx.profileId, f.account.id);
    assert.equal(f.profile.ctx.cloudEligible, true);
    for (const key of keys) assert.equal(f.root.get(key + f.account.id), null);
    assert(!f.account.events.some(event => Array.isArray(event) && event[0] === 'cloud-read'));
  } finally { f.dispose(); }
});

test('Phase 5G sign-out wait: deferred playback stays in the account and refreshes preservation evidence', async () => {
  const f = await signOutReviewUi();
  const { gate, outcome } = f.startCheck();
  let queued = false;
  const off = f.fresh.runtime.subscribeLibraryRuntimeTransitionsV1(() => {
    if (queued || !f.fresh.runtime.isLibraryRuntimeTransitionActiveV1(f.account.id)) return;
    queued = true;
    assert(f.fresh.runtime.deferLibraryWriteUntilTransitionReleasedV1(f.account.id,
      () => assert.fail('legacy callback'), () => validSourceEvent({ target: f.account.id })));
  });
  try {
    f.action('Replace & Sign Out').onPress();
    await f.h.settle();
    assert.equal(queued, false);
    assert.equal(f.local.get('history'), null);
    assert.equal(f.accountStorage.get('history'), null);
    gate.resolve({ authorized: true });
    await outcome;
    await f.idle();
    assert(queued);
    assert.equal(JSON.parse(f.accountStorage.get('history')).length, 1);
    assert.equal(f.local.get('history'), null);
    assert.match(f.alert(), /library changed/i);
    assert.equal(f.before().deletions, 0);
    assert.equal(f.account.receiptRaw, null);
    assert.equal(f.fresh.runtime.isLibraryRuntimeTransitionActiveV1(), false);
  } finally { off(); gate.resolve(); f.dispose(); }
});

test('Phase 5G sign-out wait: a later uncertain deletion retains recovery evidence and never retries', async () => {
  const f = await signOutReviewUi();
  const { gate, outcome } = f.startCheck();
  try {
    let attempts = 0;
    const remove = f.account.secure.deleteItemAsync;
    f.account.secure.deleteItemAsync = async key => {
      if (key === 'orion.mobile.account.session.v1') {
        attempts++;
        throw Error('simulated uncertain deletion');
      }
      return remove(key);
    };
    f.action('Replace & Sign Out').onPress();
    await f.h.settle();
    assert.equal(attempts, 0);
    assert.equal(f.account.receiptRaw, null);
    gate.resolve({ authorized: true });
    await outcome;
    await f.idle();
    assert.equal(attempts, 1);
    assert(f.account.receiptRaw);
    assert.match(f.alert(), /Restart Orion/);
    assert.throws(() => f.account.epoch(), epochError);
    assert.equal(f.profile.ctx.isAdmissionOpen(), false);
    assert.equal(f.fresh.runtime.isLibraryRuntimeTransitionActiveV1(), false);
    await assert.rejects(f.account.ctx.runCloudAccountOperation(f.account.id,
      () => assert.fail('unverified account admitted')), /ORION_ACCOUNT_TRANSITION_BUSY/);
    assert.equal(attempts, 1);
  } finally { gate.resolve(); f.dispose(); }
});

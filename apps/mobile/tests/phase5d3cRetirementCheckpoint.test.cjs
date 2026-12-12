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
let checkpoint,profiles,coordinator,runtime,transfer,receipt;
try{
  checkpoint=require('../src/features/account/accountRetirementCheckpoint.ts');
  profiles=require('../src/features/library/libraryProfileStorage.ts');
  coordinator=require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
  runtime=require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');
  transfer=require('../src/features/library/libraryContinuityTransfer.ts');
  receipt=require('../src/features/account/accountRetirementReceipt.ts');
}finally{Module._load=oldLoad;if(prior)require.extensions['.ts']=prior;else delete require.extensions['.ts'];}
const digest=checkpoint.retirementCheckpointSha256AsciiV1;
const expected=s=>crypto.createHash('sha256').update(s,'ascii').digest('hex');
const prepare=checkpoint.prepareSettledRetirementCheckpointV1,verify=checkpoint.verifySettledRetirementCheckpointV1;
test('retirement digest supports evidence beyond former 8M bound without changing v1 SHA-256',()=>{const s='a'.repeat(8_000_001);assert.equal(digest(s),expected(s));});
function fixture(){
  values=new Map([[sessionKey,JSON.stringify(profile)]]);calls=[];hook=null;
  const map=new Map(),writes=[];let owned=true,sealed=true,readHook=null;
  const root={get(k){readHook?.(k);return map.get(k)??null;},set(k,v){writes.push(k);map.set(k,v);},remove(k){writes.push(k);map.delete(k);}};
  const local=profiles.ensureLocalLibraryProfileV1(root).storage;
  profiles.prepareGoogleLibraryProfileV1(root,target);profiles.finalizeGoogleLibraryProfileV1(root,target);
  const cached=profiles.openReadyLibraryProfileV1(root,target).storage;
  const before=()=>writes.length;
  const run=(fn,scopes=[target,null])=>coordinator.runExclusivePortableProfileCloudTransition(target,lease=>fn({root,lease,profileId:target,connectedAt,assertOwnedIdentity(){if(!owned)throw Error('lost identity');},assertPlaybackSealed(){if(!sealed)throw Error('seal lost');}}),scopes);
  return {root,local,cached,run,before,map,loseIdentity(){owned=false;},loseSeal(){sealed=false;},setReadHook(h){readHook=h;}};
}
test('retirement SHA-256 matches standard empty, abc and long-message vectors',()=>{assert.equal(digest(''),'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');assert.equal(digest('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');assert.equal(digest('a'.repeat(1_000_000)),'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');});
test('retirement SHA-256 matches Node on padding boundaries and varied deterministic ASCII',()=>{for(const len of [1,55,56,57,63,64,65,119,120,121,127,128,129,1024,65537]){const s=Array.from({length:len},(_,i)=>String.fromCharCode((i*71+29)%128)).join('');assert.equal(digest(s),expected(s));}});
test('retirement digest rejects unescaped Unicode and over-capacity input',()=>{assert.throws(()=>digest('é'));assert.throws(()=>digest('x'.repeat(64_000_001)));});
test('settled retirement binds receipt to actual guarded dual-scope storage without library or session writes',async()=>{const f=fixture(),n=f.before();await f.run(async p=>{const r=await prepare(p);assert.equal(r.operationId,p.lease.operationId);assert.equal(r.profileId,target);assert.equal(r.connectedAt,connectedAt);verify(p,r);assert.equal((await receipt.observeAccountRetirementReceiptV1(p.assertOwnedIdentity)).state,'same-session');assert.equal(values.get(receiptKey),JSON.stringify(r));});assert.equal(f.before(),n);assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.deepEqual(calls.filter(x=>x[0]!=='get'),[['set',receiptKey]]);});
test('exact raw bytes, Unicode and null versus empty array cannot share checkpoint digest',async()=>{const f=fixture();f.local.set('history',JSON.stringify([{title:'日本語 😀 \\u65e5 \ud800'}]));await f.run(async p=>{const r=await prepare(p);verify(p,r);const v=f.local.get('history');f.local.set('history',v+' ');assert.throws(()=>verify(p,r));f.local.set('history',v);verify(p,r);f.cached.set('sourceAffinityV1','[]');assert.throws(()=>verify(p,r));});});
test('scope, session generation, operation ID and digest mismatches block verification',async()=>{const f=fixture();await f.run(async p=>{const r=await prepare(p);for(const patch of [{profileId:'other'},{connectedAt:connectedAt+1},{operationId:'retirement-other-op-0001'},{checkpointSha256:'0'.repeat(64)}])assert.throws(()=>verify(p,{...r,...patch}));});});
test('checkpoint includes all five raw collections, both affinity keys, both manifests and sync checkpoints',async()=>{const f=fixture();await f.run(async p=>{const r=await prepare(p);for(const k of ['saved','savedOrder','history','watched','progress','sourceAffinityV1'])for(const store of [f.local,f.cached]){const v=store.get(k);store.set(k,['savedOrder','history','sourceAffinityV1'].includes(k)?'[]':'{}');assert.throws(()=>verify(p,r));if(v===null)store.remove(k);else store.set(k,v);}for(const k of ['myList','watched','viewingActivity']){const key='p8.'+k+'SyncCheckpoint.v1:'+target;f.root.set(key,'changed');assert.throws(()=>verify(p,r));f.root.remove(key);}for(const k of [...f.map.keys()].filter(x=>x.startsWith('p8.libraryProfile.v1:manifest:'))){const v=f.root.get(k);f.root.set(k,v+' ');assert.throws(()=>verify(p,r));f.root.set(k,v);}verify(p,r);});});
test('missing or malformed ready profile fails without implicit preparation',async()=>{const f=fixture();f.root.remove('p8.libraryProfile.v1:manifest:google:'+target);const n=f.before();await f.run(async p=>assert.rejects(prepare(p)));assert.equal(f.before(),n);assert(!values.has(receiptKey));});
test('retirement checkpoint refuses a legacy deferred marker and any active journal',async()=>{const f=fixture();for(const k of ['phase5.libraryReconciliation.v1:deferred-unresolved','phase5.libraryReconciliation.v1:journal']){f.root.set(k,'{}');await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));f.root.remove(k);}});
test('checkpoint refuses an interrupted verified local transfer before any receipt write',async()=>{const f=fixture();f.cached.set('saved',JSON.stringify({movie_1:{id:1,media_type:'movie',title:'Title'}}));const plan=transfer.previewGoogleToLocalLibraryTransferV1(f.root,target,['myList']);transfer.commitGoogleToLocalLibraryTransferV1(f.root,plan,plan.conflicts,'transfer-fixture-00001');const key='phase5.libraryContinuity.v1:journal';const j=JSON.parse(f.local.get(key));f.local.set(key,JSON.stringify({...j,state:'pending'}));assert.equal(transfer.observeLocalLibraryTransferV1(f.root).pending,true);await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));});
test('completed local transfer bytes are bound without recovery or deletion',async()=>{const f=fixture();f.cached.set('saved',JSON.stringify({movie_1:{id:1,media_type:'movie',title:'Title'}}));const plan=transfer.previewGoogleToLocalLibraryTransferV1(f.root,target,['myList']);transfer.commitGoogleToLocalLibraryTransferV1(f.root,plan,plan.conflicts,'transfer-fixture-00001');const key='phase5.libraryContinuity.v1:journal';const n=f.before();await f.run(async p=>{const r=await prepare(p);verify(p,r);assert.equal(f.before(),n);f.local.remove(key);assert.throws(()=>verify(p,r));});});
test('lost live identity or unsealed playback blocks preparation before secure mutation',async()=>{for(const lose of ['loseIdentity','loseSeal']){const f=fixture();f[lose]();await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));assert.equal(calls.length,0);}});
test('single-scope lease cannot establish retirement checkpoint',async()=>{const f=fixture();await f.run(async p=>assert.rejects(prepare(p)),[target]);assert(!values.has(receiptKey));});
test('changed storage during secure session read blocks receipt preparation',async()=>{const f=fixture();hook=(op,k,commit)=>{const result=commit();if(op==='get'&&k===sessionKey)f.cached.set('progress','{}');return result;};await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));});
test('late seal invalidation during secure receipt write preserves evidence and reports failure',async()=>{const f=fixture();hook=(op,k,commit)=>{const result=commit();if(op==='set'&&k===receiptKey)f.loseSeal();return result;};await f.run(async p=>assert.rejects(prepare(p)));assert(values.has(receiptKey));assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.deepEqual(calls.filter(x=>x[0]!=='get'),[['set',receiptKey]]);});
test('secure replacement account prevents checkpoint receipt from being prepared',async()=>{const f=fixture();values.set(sessionKey,JSON.stringify({...profile,connectedAt:connectedAt+1}));await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));});
test('checkpoint verifies same bytes with a new dual lease without granting authentication',async()=>{const f=fixture();let r;await f.run(async p=>{r=await prepare(p);});values.delete(sessionKey);await f.run(async p=>{assert.notEqual(p.lease.operationId,r.operationId);verify(p,r);f.loseIdentity();assert.throws(()=>verify(p,r));});assert(values.has(receiptKey));});
test('unstable raw collection reads prevent preparation before secure mutation',async()=>{const f=fixture();let n=0;f.setReadHook(k=>{if(k==='p8.libraryProfile.v1:data:google:'+target+':saved')f.map.set(k,JSON.stringify({sequence:++n}));});await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));});
test('receipt digest matches independent Node SHA-256 over exact specified checkpoint encoding',async()=>{const f=fixture();f.cached.set('history',JSON.stringify([{title:'é 😀'}]));await f.run(async p=>{const r=await prepare(p);const raw=store=>Object.fromEntries(['saved','savedOrder','history','watched','progress'].map(k=>[k,store.get(k)]));const scopeEvidence=[{profileId:null,manifest:f.root.get('p8.libraryProfile.v1:manifest:local'),affinity:f.local.get('sourceAffinityV1')},{profileId:target,manifest:f.root.get('p8.libraryProfile.v1:manifest:google:'+target),affinity:f.cached.get('sourceAffinityV1')}];const data={schemaVersion:1,kind:'settled-retirement-checkpoint',profileId:target,connectedAt,operationId:r.operationId,evidence:{targetProfileId:target,independent:raw(f.local),cached:raw(f.cached),checkpoints:[null,null,null]},scopeEvidence,transfer:null};const ascii=JSON.stringify(data).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));assert.equal(r.checkpointSha256,expected(ascii));});});
test('released writer lease cannot verify a checkpoint',async()=>{const f=fixture();let port,r;await f.run(async p=>{port=p;r=await prepare(p);});assert.throws(()=>verify(port,r));assert(values.has(receiptKey));});
test('malformed affinity container is rejected before secure mutation',async()=>{const f=fixture();for(const bad of ['{}','null','broken']){f.cached.set('sourceAffinityV1',bad);await f.run(async p=>assert.rejects(prepare(p)));assert(!values.has(receiptKey));}});
test('lost receipt write acknowledgement never deletes secure session or evidence',async()=>{const f=fixture();hook=(op,k,commit)=>{const result=commit();if(op==='set'&&k===receiptKey)throw Error('ack lost');return result;};await f.run(async p=>assert.rejects(prepare(p)));assert(values.has(receiptKey));assert.equal(values.get(sessionKey),JSON.stringify(profile));assert.deepEqual(calls.filter(x=>x[0]!=='get'),[['set',receiptKey]]);});

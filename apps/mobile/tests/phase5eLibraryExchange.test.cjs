'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {loader}=require('./helpers/animeModules.cjs');
const sharedLoad=loader();
const types=Object.assign({},...['portableProfile','portableMyList','portableWatchedSync','portableViewingActivity','portableViewingState'].map(n=>sharedLoad('packages/shared/src/types/'+n+'.ts')));
const load=loader({'@orion/shared/types':types}), base='apps/mobile/src/features/library/';
const F=load(base+'libraryExchangeFormat.ts'),T=load(base+'libraryExchangeTransaction.ts'), P=load(base+'libraryProfileStorage.ts'), R=load(base+'libraryRuntimeTransitionCoordinator.ts');
const item=(id,title='Title '+id)=>({id,media_type:'movie',title,poster_path:'/poster.jpg',token:'PRIVATE_TOKEN',overview:'local-only'});
const empty=()=>Object.fromEntries(F.EXCHANGE_KEYS.map(k=>[k,null]));
const raw=(ids=[1,2])=>({...empty(),saved:JSON.stringify(Object.fromEntries(ids.map(i=>['movie_'+i,item(i)]))),savedOrder:JSON.stringify(ids.map(i=>'movie_'+i))});
const exchange=(ids=[1,2])=>F.createLibraryExchangeV1(raw(ids),'my-list').text;
const plan=(before,ids=[2,3],mode='merge')=>F.planLibraryExchangeImportV1(before,exchange(ids),['myList'],mode);
let sequence=0;
function fixture(profileId=null){const map=new Map(),writes=[];let fault=()=>{};
 const root={get:k=>map.get(k)??null,set(k,v){fault(k,v);writes.push(k);map.set(k,v);},remove(k){fault(k,null);writes.push(k);map.delete(k);}};
 const local=P.ensureLocalLibraryProfileV1(root).storage;let storage=local;
 if(profileId!==null){P.prepareGoogleLibraryProfileV1(root,profileId);P.finalizeGoogleLibraryProfileV1(root,profileId);storage=P.openReadyLibraryProfileV1(root,profileId).storage;}
 for(const [k,v] of Object.entries(raw()))if(v!==null)storage.set(k,v);
 const run=fn=>{const lease=R.beginLibraryRuntimeTransitionFenceV1(profileId===null?[null]:[profileId,null],'exchange-test-'+(++sequence));try{return fn(lease);}finally{lease.release();}};
 return {map,root,local,storage,run,writes,setFault:f=>fault=f};}
test('full, filtered and individual shares preserve exact selected order and exclude private metadata',()=>{for(const keys of [undefined,['movie_2','movie_1'],['movie_2'],[]]){const result=F.createLibraryExchangeV1(raw(),'my-list',keys);const file=F.decodeLibraryExchangeV1(result.text);assert.deepEqual(file.myList.map(v=>v.mediaId),keys===undefined?[1,2]:keys.map(k=>Number(k.slice(6))));assert.doesNotMatch(result.text,/PRIVATE_TOKEN|overview|token/);assert.equal(file.history.length,0);}});
test('invalid and duplicate share selection cannot expand scope',()=>{for(const keys of [['movie_3'],['movie_1','movie_1']])assert.throws(()=>F.createLibraryExchangeV1(raw(),'my-list',keys));});
test('portable backup carries supported watched, history, progress and source preference',()=>{const r={...raw(),watched:JSON.stringify({movie_3:item(3)}),history:JSON.stringify([{...item(4),lastPlayedAt:200,portableVerified:true}]),sourceAffinityV1:JSON.stringify([{key:'tv:62715',sourceId:'aniembed',variant:'dub',updatedAt:100,token:'PRIVATE_TOKEN'}])};const result=F.createLibraryExchangeV1(r,'personal-backup'),file=F.decodeLibraryExchangeV1(result.text);assert.equal(file.watched.length,1);assert.equal(file.history.length,1);assert.equal(file.affinity[0].variant,'dub');assert.doesNotMatch(result.text,/PRIVATE_TOKEN/);});
test('strict format rejects unsupported version, extra fields, unsafe artwork, duplicate keys and oversize',()=>{const text=exchange();for(const bad of [text.replace('v4.1.0','v4.2.0'),text.replace('"kind":','"extra":true,"kind":'),text.replace('/poster.jpg','https://evil.invalid/token'),text.replace('"kind":','"kind":"my-list","kind":'),text+' ', 'x'.repeat(F.MAX_EXCHANGE_LENGTH+1)])assert.throws(()=>F.decodeLibraryExchangeV1(bad));});
test('my-list cannot carry private viewing collections or select other import domains',()=>{const text=exchange();const f=JSON.parse(text);f.affinity=[{key:'tv:1',sourceId:'aniembed',variant:'dub',updatedAt:10}];assert.throws(()=>F.decodeLibraryExchangeV1(JSON.stringify(f)));assert.throws(()=>F.planLibraryExchangeImportV1(raw(),text,['watched'],'replace'));});
test('merge preserves existing saved metadata and order, adds new titles only',()=>{const before=raw(),p=plan(before);const saved=JSON.parse(p.after.saved);assert.deepEqual(JSON.parse(p.after.savedOrder),['movie_1','movie_2','movie_3']);assert.deepEqual(saved.movie_2,item(2));assert.equal(saved.movie_3.token,undefined);for(const k of F.EXCHANGE_KEYS.slice(2))assert.equal(p.after[k],before[k]);});
test('explicit replace only affects selected saved collection',()=>{const before={...raw(),watched:JSON.stringify({movie_4:item(4)})};const p=plan(before,[3],'replace');assert.deepEqual(JSON.parse(p.after.savedOrder),['movie_3']);assert.deepEqual(Object.keys(JSON.parse(p.after.saved)),['movie_3']);assert.equal(p.after.watched,before.watched);});
test('empty selection, duplicates and unknown modes reject before mutation',()=>{for(const [s,m] of [[[],'merge'],[['myList','myList'],'merge'],[['myList'],'auto']])assert.throws(()=>F.planLibraryExchangeImportV1(raw(),exchange(),s,m));});
test('local import commits exact verified data and clears journal',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));assert.equal(f.run(l=>T.commitLibraryExchangeV1(f.root,null,l,p,()=>{})),'committed');assert.deepEqual(F.captureExchangeRaw(f.storage),p.after);assert.equal(f.root.get(T.LIBRARY_IMPORT_JOURNAL_V1),null);});
test('Google scoped import leaves independent library unchanged',()=>{const f=fixture('fixture-A'),before=F.captureExchangeRaw(f.local),p=plan(F.captureExchangeRaw(f.storage));assert.equal(f.run(l=>T.commitLibraryExchangeV1(f.root,'fixture-A',l,p,()=>{})),'committed');assert.deepEqual(F.captureExchangeRaw(f.local),before);assert.deepEqual(F.captureExchangeRaw(f.storage),p.after);});
test('stale preview or changed plan never publishes journal',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));f.storage.set('savedOrder','[]');const n=f.writes.length;assert.equal(f.run(l=>T.commitLibraryExchangeV1(f.root,null,l,p,()=>{})),'stale');assert.equal(f.writes.length,n);});
test('failed mid-write retains journal; exact startup rollback restores preimages',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));f.setFault(k=>{if(k.endsWith(':savedOrder'))throw Error('injected');});assert.throws(()=>f.run(l=>T.commitLibraryExchangeV1(f.root,null,l,p,()=>{})));assert(f.root.get(T.LIBRARY_IMPORT_JOURNAL_V1));f.setFault(()=>{});assert.equal(f.run(l=>T.recoverLibraryExchangeV1(f.root,null,l,()=>{})),'rolled-back');assert.deepEqual(F.captureExchangeRaw(f.storage),p.before);});
test('committed journal survives lost cleanup and startup verifies exact postimages',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));f.setFault((k,v)=>{if(k===T.LIBRARY_IMPORT_JOURNAL_V1&&v===null)throw Error('injected');});assert.throws(()=>f.run(l=>T.commitLibraryExchangeV1(f.root,null,l,p,()=>{})));f.setFault(()=>{});assert.equal(f.run(l=>T.recoverLibraryExchangeV1(f.root,null,l,()=>{})),'committed');assert.deepEqual(F.captureExchangeRaw(f.storage),p.after);});
test('unknown bytes and wrong profile cannot consume interrupted import evidence',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));f.setFault(k=>{if(k.endsWith(':savedOrder'))throw Error('injected');});assert.throws(()=>f.run(l=>T.commitLibraryExchangeV1(f.root,null,l,p,()=>{})));f.setFault(()=>{});const j=f.root.get(T.LIBRARY_IMPORT_JOURNAL_V1);f.storage.set('savedOrder','["movie_9"]');assert.throws(()=>f.run(l=>T.recoverLibraryExchangeV1(f.root,null,l,()=>{})));assert.equal(f.root.get(T.LIBRARY_IMPORT_JOURNAL_V1),j);assert.throws(()=>f.run(l=>T.recoverLibraryExchangeV1(f.root,'other',l,()=>{})));assert.equal(f.storage.get('savedOrder'),'["movie_9"]');});
test('released writer scope and wrong scope reject import before writes',()=>{const f=fixture(),p=plan(F.captureExchangeRaw(f.storage));let saved;f.run(l=>saved=l);assert.throws(()=>T.commitLibraryExchangeV1(f.root,null,saved,p,()=>{}));assert.throws(()=>f.run(l=>T.commitLibraryExchangeV1(f.root,'other',l,p,()=>{})));assert.equal(f.root.get(T.LIBRARY_IMPORT_JOURNAL_V1),null);});
test('portable progress and history round trip without invented playback source or session evidence',()=>{const r={...raw(),history:JSON.stringify([{...item(4),lastPlayedAt:200,portableVerified:true}]),progress:JSON.stringify({movie_4:{schemaVersion:3,key:'movie_4',mediaIdentity:{id:4,mediaType:'movie',title:'Title 4',year:null,season:null,episode:null},presentation:{posterPath:'/poster.jpg',backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:20,duration:100,percent:20,sourceId:null,evidence:null,sessionId:null,portableVerified:true,startedAt:100,lastPlayedAt:200,completed:false}})};const exp=F.createLibraryExchangeV1(r,'personal-backup');assert.equal(F.decodeLibraryExchangeV1(exp.text).progress.length,1);const p=F.planLibraryExchangeImportV1(empty(),exp.text,['viewingActivity'],'merge');const progress=JSON.parse(p.after.progress).movie_4;assert.equal(progress.currentTime,20);assert.equal(progress.sourceId,null);assert.equal(progress.sessionId,null);assert.equal(progress.portableVerified,true);assert.equal(JSON.parse(p.after.history)[0].currentTime,20);assert.equal(p.after.saved,null);});
test('native prebuild plugin is idempotent and limits file-provider scope and MIME handlers',async()=>{const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');const prev=Module._load;const mocks={withMainApplication(c,fn){c.application=fn(c.application);return c;},withAndroidManifest(c,fn){c.manifest=fn(c.manifest);return c;},withDangerousMod(c,[platform,fn]){assert.equal(platform,'android');c.danger=fn;return c;}};let plugin;try{Module._load=function(id,...args){return id==='@expo/config-plugins'?mocks:prev.call(this,id,...args);};plugin=require('../plugins/withOrionLibraryExchange.js');}finally{Module._load=prev;}const c={application:{modResults:{contents:'package com.okali.orion\nimport foo\nPackageList(this).packages.apply {\n}' }},manifest:{modResults:{manifest:{application:[{activity:[{$:{'android:name':'.MainActivity'}}]}]}}}};plugin(c);plugin(c);assert.equal(c.application.modResults.contents.split('add(OrionLibraryExchangePackage())').length,2);const app=c.manifest.modResults.manifest.application[0];assert.equal(app.provider.length,1);assert.equal(app.provider[0].$['android:exported'],'false');assert.equal(app.activity[0]['intent-filter'].length,2);assert(app.activity[0]['intent-filter'].every(x=>x.data[0].$['android:mimeType']===F.EXCHANGE_MIME));const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'orion-exchange-'));try{await c.danger({modRequest:{platformProjectRoot:tmp}});const xml=fs.readFileSync(path.join(tmp,'app/src/main/res/xml/orion_library_share_paths.xml'),'utf8');assert.match(xml,/cache-path/);assert.match(xml,/orion-library-share\//);assert.doesNotMatch(xml,/external-path|root-path|files-path/);assert(fs.existsSync(path.join(tmp,'app/src/main/java/com/okali/orion/libraryexchange/OrionLibraryExchangeModule.kt')));}finally{fs.rmSync(tmp,{recursive:true,force:true});}});

test('read-only single and filtered shares never read unrelated private storage or saved ordering',()=>{
 const f=fixture(),reads=[];const storage={get:k=>{reads.push(k);if(k!=='saved')throw Error('private legacy activity');return f.storage.get(k);},set(){assert.fail('write');},remove(){assert.fail('remove');}};
 for(const keys of [['movie_2'],['movie_2','movie_1']]){reads.length=0;const result=F.createLibraryExchangeV1(F.captureExchangeExportRaw(storage,'my-list',keys),'my-list',keys);assert.deepEqual(reads,['saved']);assert.deepEqual(F.decodeLibraryExchangeV1(result.text).myList.map(x=>x.mediaId),keys.map(x=>Number(x.slice(6))));}
});
test('entire My List shares without touching unrelated watched, history, progress or affinity',()=>{
 const f=fixture(),reads=[];const storage={get:k=>{reads.push(k);if(!['saved','savedOrder'].includes(k))throw Error('private');return f.storage.get(k);},set(){assert.fail('write');},remove(){assert.fail('remove');}};
 const result=F.createLibraryExchangeV1(F.captureExchangeExportRaw(storage,'my-list'),'my-list');assert.deepEqual(reads,['saved','savedOrder']);assert.equal(F.decodeLibraryExchangeV1(result.text).myList.length,2);
 assert.equal(F.createLibraryExchangeV1({...raw(),history:'not JSON',progress:'bad'},'my-list').counts.myList,2);assert.throws(()=>F.validateExchangeRaw({...raw(),history:'not JSON'}));
});
test('unsafe optional artwork is omitted from outbound copy, not from storage; inbound strict format unchanged',()=>{
 const r=raw(),saved=JSON.parse(r.saved);saved.movie_1.poster_path='https://private.invalid/secret-token';saved.movie_2.backdrop_path='//private.invalid/file';r.saved=JSON.stringify(saved);const before=JSON.stringify(r);
 const result=F.createLibraryExchangeV1(r,'my-list'),file=F.decodeLibraryExchangeV1(result.text);assert.equal(file.myList[0].posterPath,null);assert.equal(file.myList[1].backdropPath,null);assert.equal(result.metadataOmitted,2);assert.equal(result.omitted,0);assert.equal(JSON.stringify(r),before);assert.doesNotMatch(result.text,/private|secret-token/);assert.throws(()=>F.decodeLibraryExchangeV1(result.text.replace('"posterPath":null','"posterPath":"https://private.invalid/secret-token"')));
});
test('invalid selected title identity fails safely without disclosing keys or raw data',()=>{
 const r=raw(),saved=JSON.parse(r.saved);saved.movie_1.id=999;r.saved=JSON.stringify(saved);assert.throws(()=>F.createLibraryExchangeV1(r,'my-list'),e=>F.libraryExchangeReference(e)==='LX-TITLE');assert.throws(()=>F.createLibraryExchangeV1(r,'my-list',['movie_1']),e=>F.libraryExchangeReference(e)==='LX-TITLE');assert.equal(F.createLibraryExchangeV1(r,'my-list',['movie_2']).counts.myList,1);assert.equal(F.libraryExchangeReference(Error('private raw library secret')),'LX-PREPARE');
});
test('read-only export discloses unsupported legacy records and retains valid activity on a populated synthetic library',()=>{
 const ids=Array.from({length:225},(_,i)=>i+1),r=raw(ids);const w=Object.fromEntries(Array.from({length:1780},(_,i)=>['movie_'+(i+1000),item(i+1000)]));w['legacy-record']={id:null,token:'PRIVATE_TOKEN'};r.watched=JSON.stringify(w);r.history=JSON.stringify(Array.from({length:102},(_,i)=>({...item(4000+i),lastPlayedAt:1000+i,portableVerified:i!==0})));r.sourceAffinityV1=JSON.stringify([{key:'tv:62715',sourceId:'aniembed',variant:'dub',updatedAt:100},{key:'tv:62715',sourceId:'aniembed',variant:'sub',updatedAt:200}]);
 const before=JSON.stringify(r),result=F.createLibraryExchangeV1(r,'personal-backup'),file=F.decodeLibraryExchangeV1(result.text);assert.equal(file.myList.length,225);assert.equal(file.watched.length,1780);assert.equal(file.history.length,101);assert.equal(file.affinity.length,1);assert.equal(file.affinity[0].variant,'sub');assert.ok(result.omitted>=3);assert.equal(JSON.stringify(r),before);assert.doesNotMatch(result.text,/PRIVATE_TOKEN/);assert.throws(()=>F.validateExchangeRaw(r));
});
test('malformed backup collection is blocked with a fixed domain reference and never treated as empty',()=>{
 for(const [key,reference] of [['watched','LX-WATCHED'],['history','LX-HISTORY'],['progress','LX-PROGRESS'],['sourceAffinityV1','LX-AFFINITY']]){const r={...raw(),[key]:'private malformed'};assert.throws(()=>F.createLibraryExchangeV1(r,'personal-backup'),e=>F.libraryExchangeReference(e)===reference);}
 assert.throws(()=>F.createLibraryExchangeV1({...raw(),watched:'{"__proto__":{}}'},'personal-backup'),e=>F.libraryExchangeReference(e)==='LX-WATCHED');
});


test('large rich local metadata no longer hits the portable file limit; output and journal limits remain bounded',()=>{const r=raw(),w=Object.fromEntries(Array.from({length:1780},(_,i)=>['movie_'+(i+100),{...item(i+100),overview:'x'.repeat(2800)}]));r.watched=JSON.stringify(w);assert.ok(r.watched.length>F.MAX_EXCHANGE_LENGTH*2);const before=r.watched;const output=F.createLibraryExchangeV1(r,'personal-backup');assert.equal(F.decodeLibraryExchangeV1(output.text).watched.length,1780);assert.ok(Buffer.byteLength(output.text)<F.MAX_EXCHANGE_LENGTH);assert.equal(r.watched,before);F.validateExchangeRaw(r);const p=F.planLibraryExchangeImportV1(r,exchange(),'myList'.split(','),'merge');assert.equal(p.after.watched,before);assert.throws(()=>F.createLibraryExchangeV1({...r,watched:'x'.repeat(F.MAX_EXCHANGE_RAW_LENGTH+1)},'personal-backup'),e=>F.libraryExchangeReference(e)==='LX-STORAGE-SIZE');});

test('sharing filenames identify titles, filters and backup dates with the same extension',()=>{const file=F.decodeLibraryExchangeV1(exchange());const one={...file,myList:[{...file.myList[0],title:'Interstellar',year:2014}]};assert.equal(F.exchangeFilename(one,'title'),'Interstellar (2014).orion.json');assert.equal(F.exchangeFilename(file),'Orion - My List (2 Titles).orion.json');assert.equal(F.exchangeFilename(file,'filtered','TV & Anime - Watched'),'Orion - My List - TV & Anime - Watched (2 Titles).orion.json');assert.equal(F.exchangeFilename({...file,kind:'personal-backup'},'all','',new Date('2026-12-09T00:00:00Z')),'Orion - Library Backup - 2026-12-09.orion.json');});

test('title filenames preserve Unicode, sanitize traversal and reserved names, and bound UTF-8 bytes',()=>{const file=F.decodeLibraryExchangeV1(exchange());const named=title=>F.exchangeFilename({...file,myList:[{...file.myList[0],title,year:null}]},'title');assert.equal(named('進撃の巨人'),'進撃の巨人.orion.json');assert.equal(named('CON'),'Orion - CON.orion.json');assert.doesNotMatch(named('../bad\\name:with?controls\u202e'),/[\\/:?\u202e]/);assert.ok(!named('..').startsWith('.'));assert.ok(Buffer.byteLength(named('🎬'.repeat(300)))<=180);assert.match(named('🎬'.repeat(300)),/\.orion\.json$/);});

test('strict incoming portable record count remains bounded and has a distinct outgoing reference',()=>{const r=raw();r.watched=JSON.stringify(Object.fromEntries(Array.from({length:5001},(_,i)=>['movie_'+(i+100),item(i+100)])));assert.throws(()=>F.createLibraryExchangeV1(r,'personal-backup'),e=>F.libraryExchangeReference(e)==='LX-RECORD-LIMIT');});

test('received titles gain Shared provenance without relabeling existing saved titles or leaking origin into shares',()=>{
 const before=raw([1,2]),p=plan(before,[2,3]),saved=JSON.parse(p.after.saved);
 assert.equal(saved.movie_2.sharedFromOrion,undefined);assert.equal(saved.movie_3.sharedFromOrion,true);assert.equal(saved.movie_2.token,'PRIVATE_TOKEN');
 const again=plan(p.after,[2,3]);assert.equal(again.after.saved,p.after.saved);assert.equal(again.after.savedOrder,p.after.savedOrder);
 const outgoing=F.createLibraryExchangeV1(p.after,'my-list');assert.doesNotMatch(outgoing.text,/sharedFromOrion|"shared"|PRIVATE_TOKEN/);
 const forged=JSON.parse(outgoing.text);forged.myList[0].shared=true;assert.throws(()=>F.decodeLibraryExchangeV1(JSON.stringify(forged)));
});
test('personal backup preserves received-title provenance while old backups remain readable',()=>{
 const received=plan(raw([1]),[2]).after;const backup=F.createLibraryExchangeV1(received,'personal-backup');const decoded=F.decodeLibraryExchangeV1(backup.text);
 assert.equal(decoded.myList[0].shared,undefined);assert.equal(decoded.myList[1].shared,true);
 for(const mode of ['merge','replace']){const restored=F.planLibraryExchangeImportV1(raw([2]),backup.text,['myList'],mode);assert.equal(JSON.parse(restored.after.saved).movie_2.sharedFromOrion,true);}
 const legacy=F.createLibraryExchangeV1(raw(),'personal-backup');assert.equal(F.decodeLibraryExchangeV1(legacy.text).myList[0].shared,undefined);
 const malformed=JSON.parse(backup.text);malformed.myList[1].shared=false;assert.throws(()=>F.decodeLibraryExchangeV1(JSON.stringify(malformed)));
});
test('Shared survives portable My List Cloud enrollment and restore; verified marker absence clears stale local origin',()=>{
 const adapter=load(base+'myListPortableAdapter.ts');const received=plan(raw([1]),[2]).after;
 const preview=types.buildPortableMyListPreviewV1(JSON.parse(received.saved),JSON.parse(received.savedOrder));
 const opts={profileId:'fixture',updatedBy:'fixture',now:10};const cloud=types.buildPortableMyListEnrollmentProfileV1(null,preview,opts);
 const remote=types.buildPortableMyListPreviewFromProfileV1(cloud);assert.deepEqual(remote,preview);assert.equal(remote.records.movie_2.shared,true);
 const restored=adapter.buildLocalMyListSnapshotV1(remote);assert.equal(restored.saved.movie_2.sharedFromOrion,true);assert.equal(restored.saved.movie_1.sharedFromOrion,undefined);
 const unshared=types.buildPortableMyListPreviewV1(JSON.parse(raw([1,2]).saved),['movie_1','movie_2']);
 const clean=adapter.buildLocalMyListSnapshotV1(unshared,restored.saved);assert.equal(clean.saved.movie_2.sharedFromOrion,undefined);assert.equal(restored.saved.movie_2.sharedFromOrion,true);
 assert.notEqual(types.portableMyListPreviewSignatureV1(unshared),types.portableMyListPreviewSignatureV1(preview));
});
test('Shared collection is a subset that composes with existing media and ordering filters',()=>{
 const sort=load(base+'librarySort.ts');const stories=[{...item(1,'Zulu'),sharedFromOrion:true},{...item(2,'Alpha'),sharedFromOrion:true},{...item(3,'Beta'),media_type:'tv',sharedFromOrion:true},item(4,'Not shared')];
 assert.deepEqual(sort.filterMobileLibraryCollection(stories,'my-list'),stories);const shared=sort.filterMobileLibraryCollection(stories,'shared');assert.deepEqual(shared.map(v=>v.id),[1,2,3]);assert.deepEqual(sort.sortMobileLibraryItems(sort.filterMobileLibraryItems(shared,'movie'),'title').map(v=>v.id),[2,1]);assert.equal(stories.length,4);
 assert.equal(F.exchangeFilename(F.decodeLibraryExchangeV1(exchange()),'filtered','Shared - Movies'),'Orion - Shared - Movies (2 Titles).orion.json');
});

test('Shared survives current-version My List steady state changes and verified removal',()=>{
 const adapter=load(base+'myListPortableAdapter.ts'),received=plan(raw([1]),[2]).after;
 const preview=types.buildPortableMyListPreviewV1(JSON.parse(received.saved),JSON.parse(received.savedOrder));
 const opts={profileId:'fixture',updatedBy:'fixture',now:10};
 const cloud=types.buildPortableMyListEnrollmentProfileV1(null,preview,opts);
 const restored=adapter.buildLocalMyListSnapshotV1(types.buildPortableMyListPreviewFromProfileV1(cloud));
 const reordered=types.buildPortableMyListPreviewV1(restored.saved,['movie_2','movie_1']);
 const next=types.buildPortableMyListSteadyStateProfileV1(cloud,reordered,{...opts,now:20});
 assert.equal(types.buildPortableMyListPreviewFromProfileV1(next).records.movie_2.shared,true);
 assert.equal(types.portableMyListActiveMatchesPreviewV1(next,reordered),true);
 assert.equal(types.portableMyListActiveMatchesPreviewV1(next,preview),false);
 const without=types.buildPortableMyListPreviewV1({movie_1:restored.saved.movie_1},['movie_1']);
 const removed=types.buildPortableMyListSteadyStateProfileV1(next,without,{...opts,now:30});
 assert.equal(removed.namespaces.myList.records.movie_2.value,null);
 assert.equal(types.buildPortableMyListPreviewFromProfileV1(removed).records.movie_2,undefined);
});

test('backup separates watched-superseded positions from other exclusions without changing storage',()=>{
 const watched={movie_4:item(4)}, position={schemaVersion:3,key:'movie_4',mediaIdentity:{id:4,mediaType:'movie',title:'Title 4',year:null,season:null,episode:null},presentation:{posterPath:null,backdropPath:null,seriesTitle:null,episodeTitle:null},currentTime:20,duration:100,percent:20,sourceId:null,evidence:null,sessionId:null,portableVerified:true,startedAt:100,lastPlayedAt:200,completed:false};
 const r={...raw(),watched:JSON.stringify(watched),progress:JSON.stringify({movie_4:position}),history:JSON.stringify([{id:6,media_type:'movie',title:'Unverified'}])};const before=JSON.stringify(r),result=F.createLibraryExchangeV1(r,'personal-backup');assert.equal(result.supersededPositions,1);assert.equal(result.omitted,2);assert.equal(F.decodeLibraryExchangeV1(result.text).progress.length,0);assert.equal(JSON.stringify(r),before);
});
test('manual selection exports exactly chosen mixed-media stories without private activity',()=>{
 const r=raw([1,2]);const saved=JSON.parse(r.saved);saved.tv_3={id:3,media_type:'tv',name:'Series Three',poster_path:'/series.jpg'};r.saved=JSON.stringify(saved);r.savedOrder=JSON.stringify(['movie_1','movie_2','tv_3']);r.watched=JSON.stringify({movie_1:item(1)});
 const f=F.decodeLibraryExchangeV1(F.createLibraryExchangeV1(r,'my-list',['tv_3','movie_2']).text);
 assert.deepEqual(f.myList.map(v=>[v.mediaType,v.mediaId]),[['tv',3],['movie',2]]);assert.equal(f.watched.length,0);assert.equal(f.history.length,0);assert.equal(F.exchangeFilename(f,'selected'),'Orion - Selected (2 Titles).orion.json');
});
test('progress deadlines and stage ceilings remain bounded and extend by five-second windows',()=>{
 const P=load(base+'libraryExchangeProgress.ts');assert.equal(P.exchangeProgressDeadline(100,100),5100);assert.equal(P.exchangeProgressDeadline(100,5200),10100);assert.equal(P.exchangeProgressDeadline(100,10200),15100);
 let shown=0;for(let now=0;now<20000;now+=50){const next=P.exchangeProgressAt(now,0,80,shown);assert.ok(next>=shown&&next<=80);shown=next;}assert.equal(shown,80);
 const finish={from:shown,at:20000,end:25000};for(let now=20000;now<=25000;now+=50){const next=P.exchangeProgressAt(now,0,100,shown,finish);assert.ok(next>=shown&&next<=100);shown=next;}assert.equal(shown,100);
});
test('external content routes are intercepted without rewriting ordinary deep links',()=>{
 const {redirectSystemPath}=load('apps/mobile/app/+native-intent.tsx');assert.equal(redirectSystemPath({path:'content://com.example.provider/library',initial:true}),'/library');assert.equal(redirectSystemPath({path:'content://com.example.provider/library',initial:false}),'/library');assert.equal(redirectSystemPath({path:'orion://media/42',initial:false}),'orion://media/42');assert.equal(redirectSystemPath({path:'/library',initial:false}),'/library');
});
test('manual selection requests copy exact keys; selection events carry no IDs',()=>{
 const S=load(base+'libraryExchangeRequest.ts');let observed=null;const unsubscribe=S.subscribeLibraryExchangeRequests(()=>{observed=S.takeLibraryExchangeRequest();});const keys=['movie_2','tv_3'];S.requestLibraryExchange({kind:'selected',keys});keys.push('movie_9');assert.deepEqual(observed,{kind:'selected',keys:['movie_2','tv_3']});unsubscribe();
 const events=[];S.signalLibrarySelection('start');const stop=S.subscribeLibrarySelection(v=>events.push(v));S.signalLibrarySelection('shared');stop();assert.deepEqual(events,['start','shared']);S.signalLibrarySelection('start');S.clearPendingLibrarySelection();const stop2=S.subscribeLibrarySelection(v=>events.push(v));stop2();assert.deepEqual(events,['start','shared']);
});

test('selection toolbar height is ephemeral and only its current owner can clear it',()=>{
 const S=load(base+'libraryExchangeRequest.ts'),events=[],a={},b={};const stop=S.subscribeLibrarySelectionToolbar(v=>events.push(v));
 S.publishLibrarySelectionToolbar(a,60);S.publishLibrarySelectionToolbar(a,60);S.publishLibrarySelectionToolbar(b,80);S.publishLibrarySelectionToolbar(a,0);S.publishLibrarySelectionToolbar(b,0);S.publishLibrarySelectionToolbar(b,NaN);stop();
 assert.deepEqual(events,[0,60,80,0]);const later=[];const stop2=S.subscribeLibrarySelectionToolbar(v=>later.push(v));stop2();assert.deepEqual(later,[0]);
});

test('Library import owns one transaction and one monotonic presentation across a slow verification', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000});
  const {hookHarness}=require('./helpers/playerHookHarness.cjs'), h=hookHarness();
  const jsx=(type,props)=>({type,props});
  const memory=raw(), session={};
  const storage={get:key=>memory[key]??null,set(){assert.fail('UI wrote directly');},remove(){assert.fail('UI deleted data');}};
  let transactionCount=0, finish, reads=0, incomingEvent;
  const profile={ready:true,storage,session,isAdmissionOpen:()=>true,importLibrary:()=>{
    transactionCount++;
    return new Promise(resolve=>{finish=resolve;});
  }};
  const module={takeIncoming:async()=>++reads===1?exchange([3]):reads===2?exchange([4]):null};
  const loadDialog=loader({
    react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    'react-native':{Platform:{OS:'android'},NativeModules:{OrionLibraryExchange:module},
      AppState:{addEventListener:()=>({remove(){}})},
      DeviceEventEmitter:{addListener(name,listener){assert.equal(name,'OrionLibraryIncoming');incomingEvent=listener;return {remove(){}};}}},
    '@orion/shared/api':{imgUrl:()=>null},'@orion/shared/types':types,
    'expo-router':{useRouter:()=>({})},'@expo/vector-icons':{Ionicons:'Ionicons'},
    '../../components/OrionDialog':{OrionDialog:'OrionDialog'},
    '../../context/ThemeContext':{useOrionTheme:()=>({theme:{},preferences:{},systemReducedMotion:true})},
    '../../context/LibraryContext':{useLibrary:()=>({saved:JSON.parse(memory.saved),savedOrder:JSON.parse(memory.savedOrder),watched:{}})},
    '../../context/NetworkContext':{useNetworkStatus:()=>({remoteReady:false})},
    '../account/LibraryProfileContext':{useOrionLibraryProfile:()=>profile},
  });
  const Dialog=loadDialog(base+'LibraryExchangeDialog.tsx').LibraryExchangeDialog;
  const {requestLibraryExchange}=loadDialog(base+'libraryExchangeRequest.ts');
  const action=label=>h.result.props.actions.find(a=>a.label===label).onPress;
  const values=[];
  const progress=node=>Array.isArray(node)?node.map(progress).find(v=>v!==undefined):
    typeof node?.props?.shown==='number'?node.props.shown:undefined;
  const advance=async ms=>{
    for(let elapsed=0;elapsed<ms;elapsed+=100){
      t.mock.timers.tick(100);await h.settle();
      const v=progress(h.result.props.children);
      if(v!==undefined)values.push(v);
    }
  };
  try {
    h.start(Dialog);await h.settle();
    assert.equal(h.result.props.title,'A story shared with you');
    const add=action('Add to My List');add();add();
    await advance(6200);
    assert.equal(transactionCount,1);
    assert.ok(values.length>0&&values.every(v=>v<100));
    incomingEvent();await h.settle();
    assert.equal(reads,1,'incoming event must not dispatch a second operation while progress owns the dialog');
    finish('committed');await h.settle();
    await advance(2900);
    assert.equal(h.result.props.title,'Your stories');
    await advance(1000);
    assert.equal(h.result.props.title,'Added to your Library');
    assert.equal(transactionCount,1);
    assert.ok(values.includes(100));
    assert.ok(values.every((v,i)=>v>=0&&v<=100&&(i===0||v>=values[i-1])));
    assert.equal(reads,1,'incoming file must not replace the completion presentation');
    action('Done')();await h.settle();
    assert.equal(reads,2);
    assert.equal(h.result.props.title,'A story shared with you');
    action('Cancel')();
    await h.settle();
    const {read}=require('./helpers/animeModules.cjs');
    const settings=read('apps/mobile/app/(tabs)/settings.tsx');
    const library=read(base+'LibraryScreen.tsx');
    assert.match(settings, /case 'account':[\s\S]*?accessibilityLabel="Library management" onPress=\{\(\) => requestLibraryExchange\(\{kind:'menu'\}\)\}/);
    assert.match(library, /guideLeading=\{activeTab === 'saved'[^\n]+accessibilityLabel="Library management" onPress=\{\(\) => requestLibraryExchange\(\{kind:'menu',collection,/);
    for (const request of [{kind:'menu'}, {kind:'menu',collection:'my-list',filteredKeys:['movie_1'],filterLabel:'Movies'}]) {
      requestLibraryExchange(request);
      await h.settle();
      assert.equal(h.result.props.title,'Library management');
      assert.deepEqual(h.result.props.actions.map(next=>next.label), ['Share stories','Export Library','Import Library','Cancel']);
      action('Cancel')();
      await h.settle();
    }
    assert.equal(transactionCount,1);
  }finally{h.dispose();}
});

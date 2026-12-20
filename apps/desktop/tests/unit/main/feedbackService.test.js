const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createFeedbackStore}=require('../../../src/main/feedback/store');
const {createFeedbackService}=require('../../../src/main/feedback/service');
const {validateDraft}=require('../../../src/main/feedback/model');
function encryptedStore(){
  const key=crypto.randomBytes(32),dir=fs.mkdtempSync(path.join(os.tmpdir(),'orion-feedback-test-')),filePath=path.join(dir,'feedback-v1.bin');
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,cipher.update(text),cipher.final(),cipher.getAuthTag()]);},decryptString:bytes=>{const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString();}};
  return {filePath,safeStorage,store:createFeedbackStore({filePath,safeStorage})};
}
const problem={type:'problem',area:'Settings',subject:'A controlled check',message:'A safe fake report body',severity:'Annoying',includeDiagnostics:true,includePrevious:false};
const accepted=(suffix='A')=>new Response(JSON.stringify({accepted:true,feedbackId:'ORN-FB-'+suffix.repeat(24),followupToken:'b'.repeat(64)}),{headers:{'Content-Type':'application/json'}});
test('Feedback rejects plaintext fallback and stores drafts atomically outside renderer storage',()=>{
  const fixture=encryptedStore();const store=fixture.store;
  const service=createFeedbackService({store,version:'4.0.0',device:'Windows 11'});service.begin({area:'Settings',online:true});service.saveDraft(problem);
  assert.ok(!fs.readFileSync(fixture.filePath).includes(Buffer.from(problem.message)));
  const restarted=createFeedbackService({store:createFeedbackStore(fixture),version:'4.0.0',device:'Windows 11'});
  assert.equal(restarted.get().draft.message,problem.message);assert.equal(restarted.preview().severity,'Annoying');
  assert.throws(()=>createFeedbackStore({filePath:fixture.filePath,safeStorage:{isEncryptionAvailable:()=>false}}).read(),/ENCRYPTION_UNAVAILABLE/);
  assert.throws(()=>createFeedbackStore({filePath:fixture.filePath,safeStorage:{...fixture.safeStorage,getSelectedStorageBackend:()=> 'basic_text'}}).read(),/ENCRYPTION_UNAVAILABLE/);
});
test('uncertain retry and restart reuse a frozen body; double-click sends once; follow-up token stays private',async()=>{
  const fixture=encryptedStore(),bodies=[];let fail=true,finish;
  const fetchImpl=async(_url,options)=>{bodies.push(options.body);if(fail)throw Error('private network details');return new Promise(done=>finish=done);};
  let service=createFeedbackService({store:fixture.store,version:'4.0.0',device:'Windows 11',fetchImpl,enabled:true});
  service.begin({area:'Settings',online:true});service.saveDraft(problem);service.event('Settings','CONTROLLED_FAILURE');
  await assert.rejects(service.send(),/UNCONFIRMED/);assert.equal(service.get().draft.frozen,true);assert.equal(service.get().draft.privateBody,undefined);
  assert.throws(()=>service.saveDraft({...problem,message:'changed'}),/FROZEN/);
  fail=false;service=createFeedbackService({store:createFeedbackStore(fixture),version:'4.0.0',device:'Windows 11',fetchImpl,enabled:true});
  const first=service.send(),second=service.send();assert.equal(first,second);finish(accepted());await first;
  assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);
  const body=JSON.parse(bodies[0]);assert.equal(body.platform,'windows');assert.equal(body.diagnostics.events[0].code,'CONTROLLED_FAILURE');
  assert.equal(service.get().draft,null);assert.equal(service.get().receipts[0].followupToken,undefined);
  service.followup('ORN-FB-'+'A'.repeat(24));assert.equal(service.get().draft.parentToken,undefined);assert.equal(service.get().draft.parentId,'ORN-FB-'+'A'.repeat(24));
});
test('Feedback supports all types and bounds receipts to 50 without leaking diagnostics on ideas or general messages',async()=>{
  const bodies=[];let count=0;const service=createFeedbackService({store:encryptedStore().store,version:'4.0.0',device:'Windows 11',enabled:true,fetchImpl:async(_url,options)=>{bodies.push(JSON.parse(options.body));return new Response(JSON.stringify({accepted:true,feedbackId:'ORN-FB-'+(++count).toString(16).toUpperCase().padStart(24,'0'),followupToken:'c'.repeat(64)}));}});
  for(let index=0;index<52;index++){service.begin({area:'Music Planet',online:true});service.saveDraft({...problem,type:index%2?'general':'idea',area:'Music Planet',includeDiagnostics:true,usefulness:'A helpful change'});await service.send();}
  assert.equal(service.get().receipts.length,50);assert.ok(bodies.every(body=>body.diagnostics===undefined&&body.severity===undefined));assert.ok(bodies.every(body=>body.area==='Music Planet'));
});
test('Feedback validates bounded renderer input and never accepts renderer follow-up credentials',()=>{
  assert.throws(()=>validateDraft({...problem,parentToken:'private'}),/INVALID/);
  assert.throws(()=>validateDraft({...problem,subject:'Injected\nsubject'}),/INVALID/);
  assert.equal(validateDraft({...problem,replyEmail:'unfinished@'}).replyEmail,'unfinished@');
  assert.throws(()=>validateDraft({...problem,message:'x'.repeat(6001)}),/INVALID/);
});

test('a full bounded History and maximum screenshot still persist the frozen retry across restart',async()=>{
  const fixture=encryptedStore(),seed=fixture.store.read();
  seed.receipts=Array.from({length:50},(_,index)=>({feedbackId:'ORN-FB-'+index.toString(16).toUpperCase().padStart(24,'0'),followupToken:'b'.repeat(64),at:Date.now(),type:'idea',area:'Other',subject:'s'.repeat(120),message:'m'.repeat(6000),usefulness:'u'.repeat(3000)}));fixture.store.save(seed);
  const service=createFeedbackService({store:fixture.store,version:'4.0.0',device:'Windows',enabled:true,fetchImpl:async()=>{throw Error('offline');}});
  service.begin({area:'Settings'});service.saveDraft(problem);service.screenshot('/9j/'+ 'A'.repeat(959996));
  await assert.rejects(service.send(),/UNCONFIRMED/);
  const restarted=createFeedbackService({store:createFeedbackStore(fixture),version:'4.0.0',device:'Windows'});
  assert.equal(restarted.get().draft.frozen,true);assert.equal(restarted.get().receipts.length,50);assert.equal(restarted.get().draft.screenshot.length,960000);
});

test('previous-session diagnostic events require explicit inclusion and internal session ownership never leaves storage',()=>{
  const fixture=encryptedStore();let service=createFeedbackService({store:fixture.store,version:'4.0.0',device:'Windows'});
  service.begin({area:'Settings'});service.saveDraft(problem);service.event('Settings','PREVIOUS_CONTROLLED_FAILURE');service.stop();
  service=createFeedbackService({store:createFeedbackStore(fixture),version:'4.0.0',device:'Windows'});
  service.event('Settings','CURRENT_CONTROLLED_FAILURE');
  assert.deepEqual(service.preview().diagnostics.events.map(e=>e.code),['CURRENT_CONTROLLED_FAILURE']);
  service.saveDraft({...problem,includePrevious:true});
  assert.deepEqual(service.preview().diagnostics.events.map(e=>e.code),['PREVIOUS_CONTROLLED_FAILURE','CURRENT_CONTROLLED_FAILURE']);
  assert.ok(service.preview().diagnostics.events.every(e=>!Object.hasOwn(e,'sessionKey')));
});

test('diagnostics include only known provider identities rather than arbitrary renderer supplied strings',()=>{
  const service=createFeedbackService({store:encryptedStore().store,version:'4.0.0',device:'Windows'});service.begin({area:'Settings'});service.saveDraft(problem);
  service.event('Settings','SOURCE_FAILED','aniembed');service.event('Settings','SOURCE_FAILED','arbitrary-lowercase-value');
  const events=service.preview().diagnostics.events;assert.equal(events[0].provider,'aniembed');assert.equal(events[1].provider,undefined);
});


test('a failed frozen-state write prevents every network attempt until storage recovers',async()=>{
 const fixture=encryptedStore();let fail=false,requests=0;
 const store={read:()=>fixture.store.read(),save:value=>{if(fail&&value.draft?.frozen)throw Error('STORAGE_UNAVAILABLE');return fixture.store.save(value);}};
 const service=createFeedbackService({store,version:'4.0.0',device:'Windows',enabled:true,fetchImpl:async()=>{requests++;return accepted();}});
 service.begin({area:'Settings'});service.saveDraft(problem);fail=true;
 await assert.rejects(service.send(),/STORAGE_UNAVAILABLE/);await assert.rejects(service.send(),/STORAGE_UNAVAILABLE/);assert.equal(requests,0);
 fail=false;await service.send();assert.equal(requests,1);assert.equal(service.get().receipts.length,1);
});
test('a failed receipt write retains the accepted frozen identity for an idempotent retry',async()=>{
 const fixture=encryptedStore(),bodies=[];let failReceipt=true;
 const store={read:()=>fixture.store.read(),save:value=>{if(failReceipt&&value.draft===null&&value.receipts.length){failReceipt=false;throw Error('STORAGE_UNAVAILABLE');}return fixture.store.save(value);}};
 const service=createFeedbackService({store,version:'4.0.0',device:'Windows',enabled:true,fetchImpl:async(_url,options)=>{bodies.push(options.body);return accepted();}});
 service.begin({area:'Settings'});service.saveDraft(problem);await assert.rejects(service.send(),/UNCONFIRMED/);
 assert.equal(service.get().draft.frozen,true);assert.equal(service.get().receipts.length,0);await service.send();
 assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);assert.equal(service.get().receipts.length,1);
});

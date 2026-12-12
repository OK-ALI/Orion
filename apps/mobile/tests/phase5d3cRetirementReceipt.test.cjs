'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const sessionKey = 'orion.mobile.account.session.v1';
const receiptKey = 'orion.mobile.account.retirement.v1';
const profile = {schemaVersion:1,provider:'google',accountId:'synthetic-account-A',email:'a@example.invalid',connectedAt:1000};
const input = {profileId:profile.accountId,connectedAt:profile.connectedAt,operationId:'retirement-operation-0001',checkpointSha256:'a'.repeat(64)};
function fixture() {
  const values = new Map([[sessionKey,JSON.stringify(profile)]]), calls=[];
  const platform = {OS:'android'};
  let hook = null, closed = true;
  const secure = {
    async getItemAsync(key) {calls.push(['get',key]);return hook ? hook('get',key,()=>values.get(key)??null) : values.get(key)??null;},
    async setItemAsync(key,value) {calls.push(['set',key]);const commit=()=>values.set(key,value);if(hook)await hook('set',key,commit);else commit();},
    async deleteItemAsync(key) {calls.push(['delete',key]);const commit=()=>values.delete(key);if(hook)await hook('delete',key,commit);else commit();},
  };
  const paths=['../src/features/account/accountRetirementReceipt.ts','../src/features/account/accountSessionStore.ts'].map(x=>require.resolve(x));
  const cached=paths.map(x=>require.cache[x]), oldLoad=Module._load, oldTs=require.extensions['.ts'];
  let api;
  try {
    paths.forEach(x=>delete require.cache[x]);
    require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
    Module._load=function(name,...rest){if(name==='react-native')return {Platform:platform};if(name==='expo-secure-store')return secure;return oldLoad.call(this,name,...rest);};
    api=require(paths[0]);
  }finally{
    Module._load=oldLoad;if(oldTs)require.extensions['.ts']=oldTs;else delete require.extensions['.ts'];
    paths.forEach((x,i)=>{if(cached[i])require.cache[x]=cached[i];else delete require.cache[x];});
  }
  const guard=()=>{if(!closed)throw Error('ownership lost');};
  return {api,values,calls,platform,guard,setHook(h){hook=h;},open(){closed=false;},prepare:(data=input)=>api.prepareAccountRetirementReceiptV1(data,guard),observe:()=>api.observeAccountRetirementReceiptV1(guard),clear:(receipt,outcome)=>api.clearAccountRetirementReceiptV1(receipt,outcome,guard),setSession(p){if(p===null)values.delete(sessionKey);else values.set(sessionKey,JSON.stringify(p));},writes:()=>calls.filter(x=>x[0]!=='get')};
}
test('retirement receipt is exact, compact, identity-bound and contains no session credentials',async()=>{const f=fixture();const r=await f.prepare();assert(Object.isFrozen(r));assert.deepEqual(r,{schemaVersion:1,state:'prepared-retirement',...input});assert.equal(f.values.get(receiptKey),JSON.stringify(r));assert.deepEqual(f.writes(),[['set',receiptKey]]);assert.equal(f.values.get(sessionKey),JSON.stringify(profile));assert.equal((await f.observe()).state,'same-session');});
test('receipt preparation rejects a different or absent secure account',async()=>{for(const p of [null,{...profile,accountId:'other'}]){const f=fixture();f.setSession(p);await assert.rejects(f.prepare());assert.deepEqual(f.writes(),[]);}});
test('same profile replacement session cannot prepare or classify the earlier receipt',async()=>{const f=fixture();const r=await f.prepare();f.setSession({...profile,connectedAt:1001});assert.equal((await f.observe()).state,'blocked');await assert.rejects(f.clear(r,'aborted-same-session'));assert.equal(f.values.get(receiptKey),JSON.stringify(r));const g=fixture();g.setSession({...profile,connectedAt:1001});await assert.rejects(g.prepare());assert.deepEqual(g.writes(),[]);});
test('receipt preparation rejects malformed identifiers and digest before any write',async()=>{for(const bad of [{profileId:' x '},{profileId:'x'.repeat(257)},{operationId:'bad'},{connectedAt:-1},{connectedAt:1.1},{checkpointSha256:'z'.repeat(64)}]){const f=fixture();await assert.rejects(f.prepare({...input,...bad}));assert.deepEqual(f.writes(),[]);}});
test('existing receipt is never overwritten, even by identical preparation',async()=>{const f=fixture();const r=await f.prepare();await assert.rejects(f.prepare());assert.equal(f.values.get(receiptKey),JSON.stringify(r));assert.deepEqual(f.writes(),[['set',receiptKey]]);});
test('lost preparation write acknowledgement leaves evidence intact and does not report success',async()=>{const f=fixture();f.setHook((op,k,commit)=>{const value=commit();if(op==='set'&&k===receiptKey)throw Error('ack lost');return value;});await assert.rejects(f.prepare());assert(f.values.has(receiptKey));f.setHook(null);assert.equal((await f.observe()).state,'same-session');});
test('failed preparation readback rejects and preserves unexpected receipt bytes',async()=>{const f=fixture();f.setHook((op,k,commit)=>{const v=commit();if(op==='set'&&k===receiptKey)f.values.set(k,'unknown');return v;});await assert.rejects(f.prepare());assert.equal(f.values.get(receiptKey),'unknown');assert.equal((await f.observe()).state,'blocked');});
test('lost checkpoint guard during secure write blocks success, never rolls back receipt',async()=>{const f=fixture();f.setHook((op,k,commit)=>{const v=commit();if(op==='set'&&k===receiptKey)f.open();return v;});await assert.rejects(f.prepare());assert(f.values.has(receiptKey));assert.deepEqual(f.writes(),[['set',receiptKey]]);});
test('verified session absence is distinct from invalid or unreadable session evidence',async()=>{const f=fixture();const r=await f.prepare();f.setSession(null);assert.deepEqual(await f.observe(),{state:'session-absent',receipt:r});f.values.set(sessionKey,'{}');assert.equal((await f.observe()).state,'blocked');f.values.delete(sessionKey);f.setHook((op,k,read)=>{if(k===sessionKey)throw Error('secure read failure');return read();});assert.equal((await f.observe()).state,'blocked');assert.equal(f.values.get(receiptKey),JSON.stringify(r));});
test('malformed, noncanonical and unknown receipt fields block without mutation',async()=>{const f=fixture();const r=await f.prepare();for(const raw of ['{}','null',JSON.stringify({...r,extra:'unsafe'}),JSON.stringify(r,null,2),JSON.stringify(r).replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1')]){f.values.set(receiptKey,raw);assert.equal((await f.observe()).state,'blocked');assert.equal(f.values.get(receiptKey),raw);}assert.deepEqual(f.writes(),[['set',receiptKey]]);});
test('receipt observation rejects a foreign account and receipt mutation during read',async()=>{const f=fixture();await f.prepare();f.setSession({...profile,accountId:'foreign'});assert.equal((await f.observe()).state,'blocked');f.setSession(profile);f.setHook((op,k,read)=>{const v=read();if(k===sessionKey)f.values.set(receiptKey,'changed');return v;});assert.equal((await f.observe()).state,'blocked');assert.equal(f.values.get(receiptKey),'changed');});
test('signed-out settlement clears only exact receipt after guard verification',async()=>{const f=fixture();const r=await f.prepare();f.setSession(null);await f.clear(r,'settled-signed-out');assert(!f.values.has(receiptKey));assert.deepEqual(f.writes(),[['set',receiptKey],['delete',receiptKey]]);assert.equal((await f.observe()).state,'none');});
test('aborted retirement clears only with same session and exact local settlement guard',async()=>{const f=fixture();const r=await f.prepare();await f.clear(r,'aborted-same-session');assert.equal(f.values.get(sessionKey),JSON.stringify(profile));assert.equal((await f.observe()).state,'none');});
test('cleanup rejects wrong outcome, stale receipt and open admission',async()=>{const f=fixture();const r=await f.prepare();await assert.rejects(f.clear(r,'settled-signed-out'));await assert.rejects(f.clear({...r,checkpointSha256:'b'.repeat(64)},'aborted-same-session'));f.open();await assert.rejects(f.clear(r,'aborted-same-session'));assert.equal(f.values.get(receiptKey),JSON.stringify(r));assert.deepEqual(f.writes(),[['set',receiptKey]]);});
test('lost deletion acknowledgement is failure, not implicit retry or recreation',async()=>{const f=fixture();const r=await f.prepare();f.setSession(null);f.setHook((op,k,commit)=>{const v=commit();if(op==='delete')throw Error('ack lost');return v;});await assert.rejects(f.clear(r,'settled-signed-out'));assert(!f.values.has(receiptKey));assert.deepEqual(f.writes(),[['set',receiptKey],['delete',receiptKey]]);});
test('overlapping receipt operations are refused while a secure call is pending',async()=>{const f=fixture();let release;const pending=new Promise(r=>release=r);let delayed=false;f.setHook(async(op,k,read)=>{if(op==='get'&&k===sessionKey&&!delayed){delayed=true;await pending;}return read();});const first=f.prepare();assert.equal((await f.observe()).state,'blocked');await assert.rejects(f.prepare());release();await first;assert.deepEqual(f.writes(),[['set',receiptKey]]);});
test('web or open admission does not masquerade as verified signed-out evidence',async()=>{const f=fixture();f.platform.OS='web';assert.equal((await f.observe()).state,'blocked');await assert.rejects(f.prepare());assert.deepEqual(f.calls,[]);f.platform.OS='android';f.open();assert.equal((await f.observe()).state,'blocked');assert.deepEqual(f.calls,[]);});
test('final receipt recheck catches mutation during last secure-session verification',async()=>{const f=fixture();let n=0;f.setHook((op,k,read)=>{const v=read();if(op==='get'&&k===sessionKey&&++n===3)f.values.set(receiptKey,'changed');return v;});await assert.rejects(f.prepare());assert.equal(f.values.get(receiptKey),'changed');});
test('final observation and cleanup rechecks reject a replacement receipt',async()=>{const f=fixture();const r=await f.prepare();let n=0;f.setHook((op,k,read)=>{const v=read();if(op==='get'&&k===sessionKey&&++n===2)f.values.set(receiptKey,'changed');return v;});assert.equal((await f.observe()).state,'blocked');f.values.set(receiptKey,JSON.stringify(r));f.setSession(null);n=0;f.setHook((op,k,read)=>{const v=read();if(op==='get'&&k===sessionKey&&++n===3)f.values.set(receiptKey,'replacement');return v;});await assert.rejects(f.clear(r,'settled-signed-out'));assert.equal(f.values.get(receiptKey),'replacement');});

const test=require('node:test'),assert=require('node:assert/strict');
const {createSourceHealthStore}=require('../../../src/main/player/sources/healthStore');
const cooling=()=>{let time=1000;const store=createSourceHealthStore({now:()=>time});
 const record=(state,sourceId='vidlink',mediaType='tv')=>store.record({sourceId,mediaType,state});
 record('degraded');time=2000;const failure=record('failed');
 return {store,record,setTime:value=>{time=value;},deadline:failure.cooldownUntil};};
test('checking and startup warnings retain the cooldown deadline established by failures',()=>{
 const fixture=cooling();fixture.setTime(60000);
 assert.equal(fixture.record('checking').cooldownUntil,fixture.deadline);
 fixture.setTime(120000);assert.equal(fixture.record('slow').cooldownUntil,fixture.deadline);
 fixture.setTime(fixture.deadline+1);assert.equal(fixture.store.isCoolingDown('vidlink','tv'),false);
});
test('checking an expired provider does not create a fresh cooldown without a new failure',()=>{
 const fixture=cooling();fixture.setTime(fixture.deadline+1);
 assert.equal(fixture.record('checking').cooldownUntil,fixture.deadline);
 assert.equal(fixture.store.isCoolingDown('vidlink','tv'),false);
 assert.equal(fixture.store.get('vidlink','tv').consecutiveFailures,2);
});
test('a newly failed attempt renews the bounded cooldown from that failure',()=>{
 const fixture=cooling();fixture.setTime(90000);
 const failed=fixture.record('degraded');assert.equal(failed.cooldownUntil,90000+300000);
 assert.equal(failed.consecutiveFailures,3);assert.equal(failed.lastFailureAt,90000);
});
test('verified healthy playback clears cooling and the next checking event keeps it cleared',()=>{
 const fixture=cooling();fixture.setTime(5000);const healthy=fixture.record('ready');
 assert.equal(healthy.cooldownUntil,null);assert.equal(healthy.consecutiveFailures,0);
 fixture.setTime(6000);assert.equal(fixture.record('checking').cooldownUntil,null);
 assert.equal(fixture.store.isCoolingDown('vidlink','tv'),false);
});
test('manual checking preserves source and media-type isolation of the failure history',()=>{
 const fixture=cooling();fixture.setTime(60000);
 fixture.record('checking','vidlink','movie');fixture.record('ready','vixsrc','tv');
 assert.equal(fixture.store.get('vidlink','tv').cooldownUntil,fixture.deadline);
 assert.equal(fixture.store.isCoolingDown('vidlink','tv'),true);
 assert.equal(fixture.store.isCoolingDown('vidlink','movie'),false);
 assert.equal(fixture.store.isCoolingDown('vixsrc','tv'),false);
});

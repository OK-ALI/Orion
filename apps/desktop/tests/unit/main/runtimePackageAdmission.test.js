const test=require('node:test'),assert=require('node:assert/strict');
const {verifyRuntimePackage,REQUIRED,PUBLIC_CONFIG}=require('../../../scripts/verify-runtime-package.cjs');
const entries=[...REQUIRED.map(name=>'node_modules/'+name+'/package.json'),'index.js','src/main/bootstrap.js','src/preload/index.js','dist/index.html','node_modules/@orion/shared/src/smartConnectProtocol.cjs'];
const config=PUBLIC_CONFIG.map(key=>key+'=synthetic-installed-client-fixture').join('\n');
test('packaging rejects missing native dependencies before startup and private configuration before distribution',()=>{
  assert.equal(verifyRuntimePackage(entries,()=>config).runtimeDependencies,8);
  assert.throws(()=>verifyRuntimePackage(entries.filter(file=>!file.includes('qrcode')),()=>config),/qrcode/);
  assert.throws(()=>verifyRuntimePackage(entries,()=>config+'\nBREVO_API_KEY=<fixture>'),/allowlist/);
  assert.throws(()=>verifyRuntimePackage(entries,()=>config+'\nORION_SUBDL_API_KEY=<fixture>'),/allowlist/);
});

const fs=require('node:fs');
const REQUIRED=['qrcode','bonjour-service','@orion/shared','@peculiar/x509','music-metadata','chokidar','ws','reflect-metadata'];
const PUBLIC_CONFIG=['VITE_TMDB_READ_TOKEN','ORION_GOOGLE_CLIENT_ID','ORION_GOOGLE_CLIENT_SECRET'];
function verifyRuntimePackage(entries,read){
  const files=new Set(entries.map(value=>value.replace(/\\/g,'/').replace(/^\//,'')));
  const missing=REQUIRED.filter(name=>!files.has('node_modules/'+name+'/package.json'));
  if(missing.length)throw Error('Missing packaged runtime dependencies: '+missing.join(', '));
  for(const file of ['index.js','src/main/bootstrap.js','src/preload/index.js','dist/index.html','node_modules/@orion/shared/src/smartConnectProtocol.cjs'])if(!files.has(file))throw Error('Missing packaged entry: '+file);
  const fields=String(read('.env')).split(/\r?\n/).map(line=>line.match(/^\s*([A-Z0-9_]+)\s*=/)?.[1]).filter(Boolean);
  if(fields.length!==PUBLIC_CONFIG.length||fields.some(key=>!PUBLIC_CONFIG.includes(key))||PUBLIC_CONFIG.some(key=>!fields.includes(key)))throw Error('Packaged configuration is not the approved installed-client allowlist');
  return {runtimeDependencies:REQUIRED.length,publicConfigurationFields:fields.length};
}
if(require.main===module){try{const archive=process.argv[2];if(!archive||!fs.existsSync(archive))throw Error('Provide the built app.asar');const asar=require('@electron/asar');console.log(JSON.stringify(verifyRuntimePackage(asar.listPackage(archive),file=>asar.extractFile(archive,file).toString('utf8'))));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={verifyRuntimePackage,REQUIRED,PUBLIC_CONFIG};

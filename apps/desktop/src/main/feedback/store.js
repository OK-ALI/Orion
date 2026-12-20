const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
function createFeedbackStore({filePath,safeStorage}) {
  let cached=null;
  const available=()=>safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  function read() {
    if(!available())throw Error('ENCRYPTION_UNAVAILABLE');
    if(cached)return structuredClone(cached);
    if(!fs.existsSync(filePath))return {schema:1,clientId:crypto.randomUUID(),draft:null,receipts:[],events:[],previousSession:null};
    try {
      if(fs.statSync(filePath).size>3_500_000)throw Error();
      const value=JSON.parse(safeStorage.decryptString(fs.readFileSync(filePath)));
      if(value?.schema!==1 || !/^[a-f0-9-]{36}$/i.test(value.clientId) || !Array.isArray(value.receipts) || value.receipts.length>50 || !Array.isArray(value.events))throw Error();
      cached=value;return structuredClone(value);
    } catch {throw Error('STORAGE_UNAVAILABLE');}
  }
  function save(value) {
    if(!available())throw Error('ENCRYPTION_UNAVAILABLE');
    const raw=JSON.stringify(value);if(raw.length>3_000_000)throw Error('STORAGE_UNAVAILABLE');
    const encrypted=safeStorage.encryptString(raw);
    fs.mkdirSync(path.dirname(filePath),{recursive:true});
    const temp=filePath+'.'+crypto.randomUUID()+'.tmp';
    let fd;
    try {fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,encrypted);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;fs.renameSync(temp,filePath);cached=structuredClone(value);}
    finally {if(fd!=null)fs.closeSync(fd);if(fs.existsSync(temp))fs.unlinkSync(temp);}
    return structuredClone(value);
  }
  return {read,save};
}
module.exports={createFeedbackStore};

const {app,ipcMain,safeStorage,dialog,nativeImage}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createFeedbackStore}=require('./store');
const {createFeedbackService}=require('./service');
let service=null;
const pending=[];
function getService() {
  if(!service){service=createFeedbackService({store:createFeedbackStore({filePath:path.join(app.getPath('userData'),'feedback-v1.bin'),safeStorage}),
    version:app.getVersion(),device:('Windows '+os.release()).replace(/[^a-zA-Z0-9 ._-]/g,'').slice(0,100)});
    for(const value of pending.splice(0))service.event(value.area,value.code,value.provider);}
  return service;
}
function recordSourceFailure(value) {
  if(!['failed','degraded','slow'].includes(value?.state))return;
  const event={area:value.mediaType==='anime'?'Anime':'Player',code:'SOURCE_'+value.state.toUpperCase(),provider:value.sourceId};
  try{getService().event(event.area,event.code,event.provider);}catch{pending.push(event);if(pending.length>120)pending.shift();}
}
function register(getMainWindow) {
  const handle=(channel,action)=>ipcMain.handle(channel,async(event,...args)=>{
    const window=getMainWindow();
    if(!window || window.isDestroyed() || event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame)return {ok:false,error:'DENIED'};
    try{return {ok:true,data:await action(getService(),...args)};}
    catch(error){return {ok:false,error:['ENCRYPTION_UNAVAILABLE','STORAGE_UNAVAILABLE','INVALID','REQUIRED','FROZEN','DRAFT_EXISTS','INVALID_REFERENCE','NOT_READY','RATE_LIMITED','EXPIRED','BUSY'].includes(error.message)?error.message:'UNCONFIRMED'};}
  });
  handle('feedback:state',service=>service.get());
  handle('feedback:begin',(service,context)=>service.begin(context));
  handle('feedback:draft',(service,draft)=>service.saveDraft(draft));
  handle('feedback:discard',service=>service.discard());
  handle('feedback:preview',service=>service.preview());
  handle('feedback:send',service=>service.send());
  handle('feedback:followup',(service,id)=>service.followup(id));
  handle('feedback:screenshot:remove',service=>service.screenshot(null));
  handle('feedback:screenshot:choose',async service=>{
    if(service.get().draft?.frozen)throw Error('FROZEN');
    const selected=await dialog.showOpenDialog(getMainWindow(),{title:'Choose a screenshot',properties:['openFile'],filters:[{name:'Images',extensions:['jpg','jpeg','png','webp']}]});
    if(selected.canceled||selected.filePaths.length!==1)return service.get();
    const file=selected.filePaths[0],stat=await fs.promises.stat(file);
    if(!stat.isFile()||stat.size>10*1024*1024)throw Error('INVALID');
    let image=nativeImage.createFromPath(file);const size=image.getSize();
    if(image.isEmpty()||size.width*size.height>32_000_000)throw Error('INVALID');
    if(Math.max(size.width,size.height)>1600)image=image.resize(size.width>size.height?{width:1600}:{height:1600});
    let bytes=image.toJPEG(75);
    if(bytes.length>720000)bytes=image.resize({width:Math.min(image.getSize().width,1000)}).toJPEG(60);
    if(bytes.length>720000)throw Error('INVALID');
    return service.screenshot(bytes.toString('base64'));
  });
  app.on('before-quit',()=>{try{service?.stop();}catch{}});
}
module.exports={register,recordSourceFailure};

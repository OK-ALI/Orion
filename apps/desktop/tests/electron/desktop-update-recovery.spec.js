const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {test,expect,_electron:electron}=require('@playwright/test');const desktop=path.resolve(__dirname,'../..');
test('official recovery survives check and verification failures without installing an unverified update',async({},testInfo)=>{
 test.setTimeout(60000);const profile=fs.mkdtempSync(path.join(os.tmpdir(),'orion-update-recovery-'));let app,page;
 const report={scope:'Production UI with explicitly mocked official release responses and browser opening; no update artifact downloaded or installed',cases:[],errors:[]};
 try{
  app=await electron.launch({...(process.env.ORION_QUALIFICATION_EXE?{executablePath:process.env.ORION_QUALIFICATION_EXE}:{}),args:[...(process.env.ORION_QUALIFICATION_EXE?[]:[desktop]),'--orion-electron-test','--user-data-dir='+profile],timeout:30000});page=await app.firstWindow();
  expect(path.resolve(await app.evaluate(({app})=>app.getPath('userData')))).toBe(path.resolve(profile));page.on('pageerror',e=>report.errors.push(e.name));
  await app.evaluate(({BrowserWindow,shell})=>{globalThis.__officialUpdateLinks=[];shell.openExternal=async url=>{globalThis.__officialUpdateLinks.push(url);};for(const w of BrowserWindow.getAllWindows()){w.showInactive();w.webContents.setBackgroundThrottling(false);w.setSize(1000,720);w.webContents.setZoomFactor(1.25);}});
  await page.waitForFunction(()=>!!window.electron?.getAppVersion);await page.evaluate(()=>{localStorage.setItem('orion.desktop.welcome.major.v1',JSON.stringify({schema:1,major:4}));localStorage.setItem('orion_google_auth_skipped','true');localStorage.setItem('orion.sidebar.cinema.mode','pinned');});await page.reload();await page.locator('main').waitFor();
  await app.evaluate(({session,net})=>{
   globalThis.__qualificationUpdateChecks=0;globalThis.__qualificationUpdateAvailable=false;
   session.defaultSession.protocol.handle('https',request=>{
    const url=new URL(request.url),headers={'content-type':'application/json','access-control-allow-origin':'*'};
    if(url.origin==='https://api.github.com'&&url.pathname==='/repos/OK-ALI/Orion/releases'){
     globalThis.__qualificationUpdateChecks++;
     if(!globalThis.__qualificationUpdateAvailable)return new Response('{}',{status:503,headers});
     return new Response(JSON.stringify([{tag_name:'v4.1',name:'Orion Desktop 4.1.0',prerelease:false,draft:false,published_at:'2026-10-17T00:00:00Z',html_url:'https://github.com/OK-ALI/Orion/releases/tag/v4.1',body:'## Test fixture',assets:[{name:'Orion.Setup.4.1.0.exe',browser_download_url:'https://github.com/OK-ALI/Orion/releases/download/v4.1.0/Orion.Setup.4.1.0.exe',size:123},{name:'orion-release-integrity-v2.json',browser_download_url:'https://github.com/OK-ALI/Orion/releases/download/v4.1.0/orion-release-integrity-v2.json',size:20}]}]),{headers});
    }
    if(url.origin==='https://github.com'&&url.pathname==='/OK-ALI/Orion/releases/download/v4.1.0/orion-release-integrity-v2.json')return new Response(JSON.stringify({schemaVersion:2,algorithm:'Ed25519',payload:'invalid',signature:'invalid'}),{headers});
    return net.fetch(request,{bypassCustomProtocolHandlers:true});
   });
  });
  const checks=()=>app.evaluate(()=>globalThis.__qualificationUpdateChecks);
  await page.locator('.sidebar-item').filter({hasText:/^Settings$/}).click();const generalLink=page.getByRole('link',{name:/Open official update page/});await expect(generalLink).toHaveAttribute('href','https://github.com/OK-ALI/Orion/releases');const before=await checks();await generalLink.click();expect(await checks()).toBe(before);expect(await app.evaluate(()=>globalThis.__officialUpdateLinks)).toEqual(['https://github.com/OK-ALI/Orion/releases']);report.cases.push({name:'Failed check exposes only official downloads; link does not repeat the check',status:'PASS'});
  await app.evaluate(()=>globalThis.__qualificationUpdateAvailable=true);await page.getByRole('button',{name:'Try again',exact:true}).click();await page.getByRole('main').getByRole('button',{name:'View Update',exact:true}).click();await expect(page.getByText("We couldn't verify this update. Nothing was installed.",{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Download & install',exact:true})).toBeDisabled();
  const recovery=page.getByRole('link',{name:/Open official update page/}).last();await expect(recovery).toHaveAttribute('href','https://github.com/OK-ALI/Orion/releases/tag/v4.1');const box=await recovery.boundingBox(),viewport=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(viewport.w+1);expect(box.y+box.height).toBeLessThanOrEqual(viewport.h+1);
  const count=await checks();await recovery.click();expect(await checks()).toBe(count);expect((await app.evaluate(()=>globalThis.__officialUpdateLinks)).at(-1)).toBe('https://github.com/OK-ALI/Orion/releases/tag/v4.1');expect(await page.evaluate(()=>window.electron.getUpdateTransaction())).toBeNull();report.cases.push({name:'Unverified release stays blocked; compact recovery link fits and cannot start installation',status:'PASS'});
  await app.evaluate(({shell})=>{shell.openExternal=async()=>{throw Error('Controlled browser failure');};});await recovery.click();await expect(page.getByRole('status').filter({hasText:'Your browser could not open.'})).toContainText('https://github.com/OK-ALI/Orion/releases/tag/v4.1');expect(await checks()).toBe(count);report.cases.push({name:'Native browser failure returns a safe result and leaves a copyable official URL',status:'PASS'});
  await page.waitForTimeout(250);const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'));fs.writeFileSync(testInfo.outputPath('update-recovery-native.png'),Buffer.from(png,'base64'));expect(report.errors).toEqual([]);
 }catch(e){report.failed=e.message.slice(0,500);report.updateText=await page?.getByText('Orion Updates',{exact:true}).locator('..').innerText().catch(()=>null);throw e;}finally{fs.writeFileSync(testInfo.outputPath('update-recovery.json'),JSON.stringify(report,null,2));await app?.close();}
});

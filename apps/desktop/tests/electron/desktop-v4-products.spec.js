const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {test,expect,_electron:electron}=require('@playwright/test');
const desktop=path.resolve(__dirname,'../..');
async function launch(profile){
  const app=await electron.launch({...(process.env.ORION_QUALIFICATION_EXE?{executablePath:process.env.ORION_QUALIFICATION_EXE}:{}),args:[...(process.env.ORION_QUALIFICATION_EXE?[]:[desktop]),'--orion-electron-test','--user-data-dir='+profile],timeout:30000});
  const page=await app.firstWindow();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>{w.webContents.setBackgroundThrottling(false);w.showInactive();}));
  await page.waitForFunction(()=>!!window.electron?.feedbackState);
  await page.evaluate(()=>{localStorage.setItem('orion.desktop.welcome.major.v1',JSON.stringify({schema:1,major:4}));localStorage.setItem('orion.sidebar.cinema.mode','pinned');localStorage.setItem('orion.sidebar.music.mode','pinned');localStorage.setItem('orion_google_auth_skipped','true');});
  await page.reload();await page.waitForTimeout(1600);
  const skip=page.getByRole('button',{name:'Skip / Use Offline',exact:true});if(await skip.isVisible().catch(()=>false))await skip.click();
  return {app,page};
}
test('v4 Feedback drafts survive native encrypted restart; both-world utility and offline Mobile notes stay usable',async({},testInfo)=>{
  test.setTimeout(120000);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'orion-v4-products-'));let app,page;
  const evidence={scope:'Isolated Electron production components; no production email sent',cases:[],pageErrors:0};
  const record=(name,observed)=>evidence.cases.push({name,status:'PASS',observed});
  try{
    ({app,page}=await launch(profile));page.on('pageerror',()=>evidence.pageErrors++);
    expect(path.resolve(await app.evaluate(({app})=>app.getPath('userData')))).toBe(path.resolve(profile));
    await page.getByRole('button',{name:'Feedback Center',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Feedback Center'})).toBeVisible();
    await page.getByLabel('Title',{exact:true}).fill('Desktop draft restart check');
    await page.getByLabel('What happened?',{exact:true}).fill('A safe local-only report. This test does not send email.');
    await page.getByLabel('Severity',{exact:true}).selectOption('Blocking');
    await page.getByRole('button',{name:'View included information'}).click();
    await expect(page.getByText('Severity: Blocking',{exact:true})).toBeVisible();
    await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
    record('Feedback native draft and severity preview','Title/message/severity saved through validated main-process IPC');
    const image=path.join(profile,'selected-test-image.png');fs.copyFileSync(path.join(desktop,'public/icon.png'),image);
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},image);
    await page.getByRole('button',{name:'Choose screenshot',exact:true}).click();
    await expect(page.getByAltText('Screenshot selected for this report')).toBeVisible();
    expect(await page.getByAltText('Screenshot selected for this report').getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    await page.getByRole('button',{name:'Remove screenshot',exact:true}).click();await expect(page.getByAltText('Screenshot selected for this report')).toHaveCount(0);
    record('Screenshot explicit review/removal','Explicit synthetic file choice is normalized to JPEG in main, reviewed and removed; no automatic capture');
    await page.getByLabel('Reply email · optional',{exact:true}).fill('unfinished@');
    await expect.poll(()=>page.evaluate(async()=>{const result=await window.electron.feedbackState();return result.data?.draft?.replyEmail;})).toBe('unfinished@');
    expect(fs.readFileSync(path.join(profile,'feedback-v1.bin')).includes(Buffer.from('Desktop draft restart check'))).toBe(false);
    await page.screenshot({path:testInfo.outputPath('feedback-draft.png')});
    await app.close();({app,page}=await launch(profile));page.on('pageerror',()=>evidence.pageErrors++);
    await page.getByRole('button',{name:'Feedback Center',exact:true}).click();await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Desktop draft restart check');
    await expect(page.getByLabel('What happened?',{exact:true})).toHaveValue('A safe local-only report. This test does not send email.');
    await page.getByLabel('What happened?',{exact:true}).fill('Edited safe draft after restart; no email sent.');
    await expect(page.getByLabel('Severity',{exact:true})).toHaveValue('Blocking');await expect(page.getByLabel('Reply email · optional',{exact:true})).toHaveValue('unfinished@');
    record('Draft restart','Encrypted draft including unfinished optional email survives a new Electron process');
    await page.getByRole('button',{name:'Back',exact:true}).last().click();
    await page.getByRole('button',{name:'Enter Music Planet',exact:true}).click();await expect(page.getByRole('heading',{name:'Music Planet',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Feedback Center',exact:true}).click();await expect(page.getByRole('heading',{name:'Feedback Center'})).toBeVisible();
    await expect(page.locator('.app-shell')).toHaveClass(/music-world/);await page.getByRole('button',{name:'Back',exact:true}).last().click();await expect(page.getByRole('heading',{name:'Music Planet',exact:true})).toBeVisible();
    record('Both-world return','Feedback retains Music Planet world and returns through normal navigation');
    await page.getByRole('button',{name:'Return to Cinema',exact:true}).click();
    await page.route('https://api.github.com/**',route=>route.abort('internetdisconnected'));
    await page.locator('.sidebar-item').filter({hasText:/^Get Orion Mobile$/}).click();
    await page.getByRole('button',{name:/View Release Notes/}).click();
    await expect(page.getByRole('dialog')).toBeVisible();await expect(page.getByText('Orion Mobile 4.0.0',{exact:true})).toBeVisible();
    const scroller=page.locator('.feedback-dialog-content');await scroller.hover();await page.mouse.wheel(0,1500);
    await expect(page.getByRole('button',{name:'Close dialog',exact:true})).toBeVisible();await expect(page.getByText('Orion Mobile 4.0.0',{exact:true})).toBeVisible();
    await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('button',{name:/View Release Notes/})).toBeFocused();
    record('Mobile offline notes','Bundled published notes scroll with fixed version/close and Escape restores focus; app-local GitHub requests blocked only');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1000,720));
    await page.screenshot({path:testInfo.outputPath('mobile-notes-entry-small.png')});
    expect(evidence.pageErrors).toBe(0);
  }catch(error){evidence.cases.push({name:'Current smoke step',status:'FAIL',observed:error.message.slice(0,400)});if(page)await page.screenshot({path:testInfo.outputPath('failure.png')}).catch(()=>{});throw error;}
  finally{fs.writeFileSync(testInfo.outputPath('qualification.json'),JSON.stringify(evidence,null,2));await app?.close();}
});

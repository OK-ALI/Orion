const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {test,expect,_electron:electron}=require('@playwright/test');
const desktop=path.resolve(__dirname,'../..');
test('v4 additions retain spacing, bounds and keyboard flow at compact, scaled and large sizes',async({},testInfo)=>{
  test.setTimeout(120000);const profile=fs.mkdtempSync(path.join(os.tmpdir(),'orion-v4-presentation-'));
  const evidence={scope:'Isolated Electron production UI; no email submitted',cases:[],pageErrors:[]};let app,page;
  async function assertBackClear(){const overlap=await page.evaluate(()=>{const back=document.querySelector('.feedback-page-header>button')?.getBoundingClientRect(),orb=document.querySelector('.search-orb')?.getBoundingClientRect();if(!back||!orb||!orb.width)return false;return Math.min(back.right,orb.right)>Math.max(back.left,orb.left)&&Math.min(back.bottom,orb.bottom)>Math.max(back.top,orb.top);});expect(overlap).toBe(false);}
  async function activateSidebar(label){const sidebar=page.locator('.sidebar'),item=sidebar.locator('.sidebar-item').filter({hasText:new RegExp('^'+label+'$')});if(!await sidebar.evaluate(el=>el.classList.contains('pinned-open'))){await page.locator('.sidebar-collapsed-rail').hover();await expect(sidebar).toHaveClass(/peeking/);}await item.hover();await item.click();}
  async function bounds(selector){return page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,overflow:node.scrollWidth-node.clientWidth};}));}
  try{
    app=await electron.launch({...(process.env.ORION_QUALIFICATION_EXE?{executablePath:process.env.ORION_QUALIFICATION_EXE}:{}),args:[...(process.env.ORION_QUALIFICATION_EXE?[]:[desktop]),'--orion-electron-test','--user-data-dir='+profile],timeout:30000});page=await app.firstWindow();
    expect(path.resolve(await app.evaluate(({app})=>app.getPath('userData')))).toBe(path.resolve(profile));
    page.on('pageerror',e=>evidence.pageErrors.push(e.name));
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>{w.webContents.setBackgroundThrottling(false);w.showInactive();}));
    await page.waitForFunction(()=>!!window.electron?.feedbackState);
    await page.evaluate(()=>{localStorage.setItem('orion.desktop.welcome.major.v1',JSON.stringify({schema:1,major:4}));localStorage.setItem('orion_google_auth_skipped','true');});
    for(const scenario of [
      {name:'compact-light-large-text',width:1000,height:720,zoom:1.25,font:'lg',theme:'light',mode:'pinned',motion:1,profile:'efficiency'},
      {name:'medium-dark-auto-rail',width:1280,height:800,zoom:1,font:'normal',theme:'dark',mode:'auto',motion:0,profile:'balanced'},
      {name:'large-amoled-auto-rail',width:1920,height:1080,zoom:1.15,font:'lg',theme:'amoled',mode:'auto',motion:1,profile:'quality'}
    ]){
      await page.evaluate(s=>{localStorage.setItem('orion_theme',JSON.stringify(s.theme));localStorage.setItem('orion_fontSize',JSON.stringify(s.font));localStorage.setItem('orion_performanceProfile',JSON.stringify(s.profile));localStorage.setItem('orion_reduceAnimations',JSON.stringify(s.motion));localStorage.setItem('orion.sidebar.cinema.mode',s.mode);localStorage.setItem('orion.sidebar.music.mode',s.mode);},scenario);
      await page.reload();await page.waitForTimeout(1200);
      await app.evaluate(({BrowserWindow},s)=>{const w=BrowserWindow.getAllWindows()[0];w.setSize(s.width,s.height);w.webContents.setZoomFactor(s.zoom);},scenario);
      await page.emulateMedia({reducedMotion:scenario.motion?'reduce':'no-preference'});
      const skip=page.getByRole('button',{name:'Skip / Use Offline',exact:true});if(await skip.isVisible().catch(()=>false))await skip.click();
      await page.locator('.sidebar').hover();await page.getByRole('button',{name:'Feedback Center',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Feedback Center',exact:true})).toBeVisible();await assertBackClear();
      for(const label of ['Suggest a Feature','General Feedback','Report a Problem']){
        await page.getByRole('button',{name:label,exact:true}).click();
        await expect(page.getByLabel('Title',{exact:true})).toBeVisible();
        const viewport=await page.evaluate(()=>innerWidth);
        for(const r of await bounds('.feedback-page,.feedback-card,.feedback-type-options button,.feedback-card input:not([type=checkbox]),.feedback-card textarea,.feedback-card select')){
          expect(r.left).toBeGreaterThanOrEqual(-1);expect(r.right).toBeLessThanOrEqual(viewport+1);expect(r.width).toBeGreaterThan(32);expect(r.overflow).toBeLessThanOrEqual(2);
        }
      }
      await page.getByRole('button',{name:'View included information'}).click();
      await expect(page.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
      await page.keyboard.press('Control+f');await expect(page.getByRole('dialog')).toHaveCount(1);await expect(page.getByPlaceholder(/Search movies, series and people/)).toHaveCount(0);
      const dialog=page.getByRole('dialog');const box=await dialog.boundingBox(),viewport=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));
      evidence.cases.push({name:scenario.name+'-dialog-metrics',metrics:await dialog.evaluate(el=>({background:getComputedStyle(el).backgroundColor,overflow:el.scrollWidth-el.clientWidth,rect:el.getBoundingClientRect().toJSON(),header:el.querySelector('header').getBoundingClientRect().toJSON(),close:el.querySelector('header button').getBoundingClientRect().toJSON(),viewport:{width:innerWidth,height:innerHeight}}))});
      expect(await dialog.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
      expect(await page.evaluate(()=>{const orb=document.querySelector('.search-orb'),r=orb?.getBoundingClientRect();if(!r||!r.width)return true;return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.feedback-dialog-backdrop');})).toBe(true);
      expect(box.x).toBeGreaterThanOrEqual(0);expect(box.y).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(viewport.w+1);expect(box.y+box.height).toBeLessThanOrEqual(viewport.h+1);
      await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'Close',exact:true})).toBeFocused();await page.keyboard.press('Tab');await expect(page.getByRole('button',{name:'Close dialog',exact:true})).toBeFocused();
      await page.screenshot({path:testInfo.outputPath(scenario.name+'-diagnostics.png')});await page.keyboard.press('Escape');
      await expect(page.getByRole('button',{name:'View included information'})).toBeFocused();
      await activateSidebar('Get Orion Mobile');
      await page.route('https://api.github.com/**',route=>route.abort('internetdisconnected'));
      const notes=page.getByRole('button',{name:/View Release Notes/});await notes.click();await expect(page.getByText('Orion Mobile 4.0.0',{exact:true})).toBeVisible();
      const headerBefore=await page.locator('.feedback-dialog header').boundingBox();
      await page.locator('.feedback-dialog-content').evaluate(el=>{el.scrollTop=el.scrollHeight;});await page.waitForTimeout(150);
      const headerAfter=await page.locator('.feedback-dialog header').boundingBox();expect(headerAfter.y).toBeCloseTo(headerBefore.y,0);
      expect(await page.locator('.feedback-dialog-content').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
      await expect(page.getByRole('button',{name:'Close dialog',exact:true})).toBeVisible();
      await page.screenshot({path:testInfo.outputPath(scenario.name+'-notes.png')});
      const nativeCapture=await app.evaluate(async({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0],image=await w.capturePage();return {png:image.toPNG().toString('base64'),bounds:w.getContentBounds(),size:image.getSize(),scales:image.getScaleFactors(),zoom:w.webContents.getZoomFactor()};});
      fs.writeFileSync(testInfo.outputPath(scenario.name+'-notes-native.png'),Buffer.from(nativeCapture.png,'base64'));delete nativeCapture.png;evidence.cases.push({name:scenario.name+'-capture',metrics:nativeCapture});
      await page.keyboard.press('Escape');await expect(notes).toBeFocused();
      await activateSidebar('Settings');
      const desktopNotes=page.getByRole('button',{name:/View Release Notes/});await desktopNotes.click();
      await expect(page.getByRole('dialog').locator('.eyebrow')).toHaveText('Orion Desktop 4.0.0');await page.keyboard.press('Escape');await expect(desktopNotes).toBeFocused();
      await page.locator('.sidebar').hover();await page.getByRole('button',{name:'Enter Music Planet',exact:true}).focus();await page.keyboard.press('Enter');await expect(page.getByRole('heading',{name:'Music Planet',exact:true})).toBeVisible();
      await page.locator('.sidebar').hover();await page.getByRole('button',{name:'Feedback Center',exact:true}).click();await expect(page.getByRole('heading',{name:'Feedback Center',exact:true})).toBeVisible();await expect(page.locator('.app-shell')).toHaveClass(/music-world/);await assertBackClear();
      for(const r of await bounds('.feedback-page,.feedback-card,.feedback-page-header button')){expect(r.left).toBeGreaterThanOrEqual(-1);expect(r.right).toBeLessThanOrEqual(await page.evaluate(()=>innerWidth)+1);}
      const musicCapture=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'));fs.writeFileSync(testInfo.outputPath(scenario.name+'-music-feedback-native.png'),Buffer.from(musicCapture,'base64'));
      await page.getByRole('button',{name:'Back',exact:true}).last().click();await expect(page.getByRole('heading',{name:'Music Planet',exact:true})).toBeVisible();await page.locator('.sidebar').hover();await page.getByRole('button',{name:'Return to Cinema',exact:true}).focus();await page.keyboard.press('Enter');
      evidence.cases.push({name:scenario.name,status:'PASS',observed:'All three forms fit without horizontal clipping; diagnostic dialog stays within viewport; focus traps/restores; offline Mobile notes scroll independently with fixed heading/close.'});
    }
    expect(evidence.pageErrors).toHaveLength(0);
  }catch(error){evidence.failed=error.message.slice(0,500);await page?.screenshot({path:testInfo.outputPath('failure.png')}).catch(()=>{});throw error;}
  finally{fs.writeFileSync(testInfo.outputPath('presentation.json'),JSON.stringify(evidence,null,2));await app?.close();}
});

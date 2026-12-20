import {afterEach,expect,it,vi} from 'vitest';
import {checkForUpdates} from '../../../src/renderer/shared/utils/updates';
afterEach(()=>vi.unstubAllGlobals());
it('retains a future Desktop release when verification fails, keeping installation blocked and its recovery version available',async()=>{
 const base='https://github.com/OK-ALI/Orion/releases';
 vi.stubGlobal('window',{electron:{getAppVersion:vi.fn().mockResolvedValue('4.0.0'),getUpdateTransaction:vi.fn().mockResolvedValue(null)}});
 vi.stubGlobal('fetch',vi.fn(async url=>({ok:true,json:async()=>String(url).startsWith('https://api.github.com/')?[{tag_name:'v4.1.0',name:'Orion Desktop 4.1.0',prerelease:false,draft:false,published_at:'2026-10-17T00:00:00Z',html_url:base+'/tag/v4.1.0',body:'## Fixture',assets:[{name:'Orion.Setup.4.1.0.exe',browser_download_url:base+'/download/v4.1.0/Orion.Setup.4.1.0.exe',size:123},{name:'orion-release-integrity-v2.json',browser_download_url:base+'/download/v4.1.0/orion-release-integrity-v2.json',size:20}]}]:{schemaVersion:2,algorithm:'Ed25519',payload:'invalid',signature:'invalid'}})));
 const result=await checkForUpdates('stable');expect(result).toMatchObject({hasUpdate:true,latest:'4.1.0',integrity:{status:'invalid',byFormat:{exe:{ok:false}}}});
});

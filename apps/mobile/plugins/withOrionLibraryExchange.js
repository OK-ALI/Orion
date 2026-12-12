const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('@expo/config-plugins');
const MIME = 'application/vnd.orion.library+json';
const provider = 'com.okali.orion.libraryexchange.OrionLibraryFileProvider';
const packageClass = 'com.okali.orion.libraryexchange.OrionLibraryExchangePackage';
module.exports = function withOrionLibraryExchange(config) {
  config = withMainApplication(config, next => {
    let s = next.modResults.contents;
    if (!s.includes('import '+packageClass)) {
      const at=s.indexOf('import ');if(at<0)throw Error('Orion library exchange: missing imports');
      s=s.slice(0,at)+'import '+packageClass+'\n'+s.slice(at);
    }
    if(!s.includes('add(OrionLibraryExchangePackage())')) {
      const pattern=/PackageList\(this\)\.packages\.apply\s*\{/;
      if(pattern.test(s))s=s.replace(pattern,m=>m+'\n          add(OrionLibraryExchangePackage())');
      else if(s.includes('PackageList(this).packages'))s=s.replace('PackageList(this).packages','PackageList(this).packages.apply {\n          add(OrionLibraryExchangePackage())\n        }');
      else throw Error('Orion library exchange: missing package list');
    }
    next.modResults.contents=s;return next;
  });
  config=withAndroidManifest(config,next=>{
    const app=next.modResults.manifest.application?.[0];
    if(!app)throw Error('Orion library exchange: missing application');
    const activity=app.activity?.find(a=>a.$['android:name']==='.MainActivity'||a.$['android:name']==='com.okali.orion.MainActivity');
    if(!activity)throw Error('Orion library exchange: missing MainActivity');
    app.provider??=[];
    if(!app.provider.some(p=>p.$['android:name']===provider))app.provider.push({$: {'android:name':provider,'android:authorities':'${applicationId}.orion.library.files','android:exported':'false','android:grantUriPermissions':'true'},'meta-data':[{$:{'android:name':'android.support.FILE_PROVIDER_PATHS','android:resource':'@xml/orion_library_share_paths'}}]});
    activity['intent-filter']??=[];
    for(const action of ['android.intent.action.VIEW','android.intent.action.SEND']){
      if(!activity['intent-filter'].some(f=>f.action?.some(a=>a.$['android:name']===action)&&f.data?.some(d=>d.$['android:mimeType']===MIME)))
        activity['intent-filter'].push({action:[{$:{'android:name':action}}],category:[{$:{'android:name':'android.intent.category.DEFAULT'}}],data:[{$:{'android:mimeType':MIME}}]});
    }
    return next;
  });
  return withDangerousMod(config,['android',async next=>{
    const base=path.join(next.modRequest.platformProjectRoot,'app','src','main');
    const java=path.join(base,'java','com','okali','orion','libraryexchange');fs.mkdirSync(java,{recursive:true});
    fs.copyFileSync(path.join(__dirname,'OrionLibraryExchangeModule.kt'),path.join(java,'OrionLibraryExchangeModule.kt'));
    const xml=path.join(base,'res','xml');fs.mkdirSync(xml,{recursive:true});
    fs.writeFileSync(path.join(xml,'orion_library_share_paths.xml'),'<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android"><cache-path name="orion_library_share" path="orion-library-share/" /></paths>\n');
    return next;
  }]);
};

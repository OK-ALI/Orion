'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { AndroidConfig } = require('@expo/config-plugins');
const icon = require('../plugins/orionAppIconAndroid.cjs');
const library = require('../plugins/orionLibraryExchangeAndroid.cjs');
const resources = require('../plugins/orion-app-icon-resources/contract.json');
const app = path.resolve(__dirname, '..');
const android = path.join(app, 'android');
const moduleRoot = path.join(app, 'modules/orion-app-icon');
const kotlin = path.join(moduleRoot, 'android/src/main/java/expo/modules/orionappicon');
const manifestIo = AndroidConfig.Manifest;
const manifestFile = path.join('app', 'src', 'main', 'AndroidManifest.xml');
const applicationFile = path.join('app', 'src', 'main', 'java', 'com', 'okali', 'orion', 'MainApplication.kt');
const libraryPaths = path.join('app', 'src', 'main', 'res', 'xml', 'orion_library_share_paths.xml');
const mime = 'application/vnd.orion.library+json';

const read = rel => fs.readFileSync(path.join(app, rel), 'utf8');
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const appNode = document => document.manifest.application[0];
const activity = document => appNode(document).activity.find(node => node.$['android:name'] === '.MainActivity');

async function manifest() {
  const document = await manifestIo.readAndroidManifestAsync(path.join(android, manifestFile));
  const aliases = appNode(document)['activity-alias'];
  if (aliases?.length) {
    icon.configureManifest(document); // Verify the reused tree before reconstructing the clean fixture.
    activity(document)['intent-filter'].unshift(structuredClone(aliases[0]['intent-filter'][0]));
    delete appNode(document)['activity-alias'];
  }
  return document;
}

async function fixture(t) {
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root, 'orion-stage3b-fixture-'));
  t.after(() => {
    const resolved = fs.realpathSync(dir);
    assert.equal(path.dirname(resolved).toLowerCase(), root.toLowerCase());
    assert.match(path.basename(resolved), /^orion-stage3b-fixture-/);
    fs.rmSync(resolved, { recursive: true });
  });
  const mf = path.join(dir, manifestFile);
  const app = path.join(dir, applicationFile);
  fs.mkdirSync(path.dirname(mf), { recursive: true });
  fs.mkdirSync(path.dirname(app), { recursive: true });
  await manifestIo.writeAndroidManifestAsync(mf, await manifest());
  fs.copyFileSync(path.join(android, applicationFile), app);
  return dir;
}

test('six aliases share the exact activity, Orion label and staged mipmap keys', async () => {
  const base = await manifest();
  const next = icon.configureManifest(structuredClone(base));
  const ids = ['classic', 'nebula', 'minimal', 'layer', 'orbit', 'infinity'];
  assert.deepEqual(resources.identities.map(item => item.id), ids);
  const aliases = appNode(next)['activity-alias'];
  assert.deepEqual(aliases.map(alias => alias.$['android:name']),
    ids.map(id => 'com.okali.orion.Launcher' + id[0].toUpperCase() + id.slice(1)));
  aliases.forEach((alias, index) => {
    const attrs = alias.$;
    assert.equal(attrs['android:targetActivity'], 'com.okali.orion.MainActivity');
    assert.equal(attrs['android:label'], '@string/app_name');
    assert.equal(attrs['android:icon'], '@mipmap/orion_app_icon_' + ids[index]);
    assert.equal(attrs['android:enabled'], String(index === 0));
    assert.equal(attrs['android:exported'], 'true');
    assert.deepEqual(alias['intent-filter'], [{
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    }]);
  });
  const expected = structuredClone(base);
  activity(expected)['intent-filter'].shift();
  delete appNode(next)['activity-alias'];
  assert.deepEqual(next, expected);
});

test('clean manifest transforms are idempotent and commute with Library Exchange', async () => {
  const original = await manifest();
  const iconFirst = structuredClone(original);
  icon.configureManifest(iconFirst);
  library.configureManifest(iconFirst);
  const libraryFirst = structuredClone(original);
  library.configureManifest(libraryFirst);
  icon.configureManifest(libraryFirst);
  assert.deepEqual(iconFirst, libraryFirst);
  const snapshot = structuredClone(libraryFirst);
  icon.configureManifest(libraryFirst);
  library.configureManifest(libraryFirst);
  assert.deepEqual(libraryFirst, snapshot);
  const imports = activity(snapshot)['intent-filter'].filter(item => item.data?.some(part => part.$['android:mimeType'] === mime));
  assert.deepEqual(imports.map(item => item.action[0].$['android:name']).sort(),
    ['android.intent.action.SEND', 'android.intent.action.VIEW']);
  const provider = appNode(snapshot).provider.find(node => node.$['android:name'].endsWith('.OrionLibraryFileProvider'));
  assert.deepEqual(provider.$, {
    'android:name': 'com.okali.orion.libraryexchange.OrionLibraryFileProvider',
    'android:authorities': '${applicationId}.orion.library.files',
    'android:exported': 'false', 'android:grantUriPermissions': 'true',
  });
});

test('reused Android tree composes both preparations and writes a byte-stable 103-resource set', async t => {
  const dir = await fixture(t);
  await library.prepareLibraryExchangeAndroid(dir, manifestIo);
  await icon.prepareAppIconAndroid(dir, manifestIo);
  const watch = [manifestFile, applicationFile, libraryPaths, ...resources.files.map(row => path.join('app/src/main/res', row.path))];
  assert.equal(resources.files.length, 103);
  for (const row of resources.files) {
    const data = fs.readFileSync(path.join(dir, 'app/src/main/res', row.path));
    assert.equal(data.length, row.bytes);
    assert.equal(sha(data), row.sha256);
  }
  const before = watch.map(file => sha(fs.readFileSync(path.join(dir, file))));
  await icon.prepareAppIconAndroid(dir, manifestIo);
  await library.prepareLibraryExchangeAndroid(dir, manifestIo);
  assert.deepEqual(watch.map(file => sha(fs.readFileSync(path.join(dir, file)))), before);
  assert.match(fs.readFileSync(path.join(dir, applicationFile), 'utf8'), /add\(OrionLibraryExchangePackage\(\)\)/);
  assert.match(fs.readFileSync(path.join(dir, libraryPaths), 'utf8'), /path="orion-library-share\/"/);
});

test('fails closed on conflicting alias defaults and an unexpected direct launcher', async () => {
  const original = await manifest();
  const conflict = icon.configureManifest(structuredClone(original));
  appNode(conflict)['activity-alias'][1].$['android:enabled'] = 'true';
  assert.throws(() => icon.configureManifest(conflict), /changed alias manifest/);
  const extra = structuredClone(original);
  appNode(extra).activity[1]['intent-filter'] = [activity(extra)['intent-filter'][0]];
  assert.throws(() => icon.configureManifest(extra), /unexpected launcher activity/);
});

test('a generated resource collision stops before writing the manifest or other resources', async t => {
  const dir = await fixture(t);
  const target = path.join(dir, 'app/src/main/res', resources.files.at(-1).path);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'unexpected');
  const original = fs.readFileSync(path.join(dir, manifestFile));
  await assert.rejects(() => icon.prepareAppIconAndroid(dir, manifestIo), /resource collision/);
  assert.deepEqual(fs.readFileSync(path.join(dir, manifestFile)), original);
  assert.equal(fs.readFileSync(target, 'utf8'), 'unexpected');
  assert.equal(fs.existsSync(path.join(dir, 'app/src/main/res', resources.files[0].path)), false);
});

test('native source uses fixed aliases, one atomic API and private journal on a serial worker', () => {
  const native = file => fs.readFileSync(path.join(kotlin, file), 'utf8');
  const engine = native('LauncherIconEngine.kt');
  for (const { id, suffix } of resources.identities) assert.ok(engine.includes('("' + id + '", "' + suffix + '")'));
  const adapter = native('AndroidLauncherIconPlatform.kt');
  assert.match(adapter, /Build\.VERSION_CODES\.TIRAMISU/);
  assert.equal((adapter.match(/setComponentEnabledSettings\(/g) ?? []).length, 1);
  assert.doesNotMatch(adapter, /setComponentEnabledSetting\(|setApplicationEnabledSetting\(|createContextAsUser\(/);
  assert.match(adapter, /DISALLOW_APPS_CONTROL/);
  assert.match(adapter, /FLAG_SUSPENDED/);
  assert.match(native('FileLauncherJournal.kt'), /context\.noBackupFilesDir/);
  assert.match(native('FileLauncherJournal.kt'), /stream\.fd\.sync\(\)/);
  assert.match(native('OrionAppIconModule.kt'), /newSingleThreadExecutor/);
  assert.match(native('OrionAppIconPackage.kt'), /createApplicationLifecycleListeners/);
  assert.match(native('OrionAppIconPackage.kt'), /createReactActivityLifecycleListeners/);
  const config = JSON.parse(fs.readFileSync(path.join(moduleRoot, 'expo-module.config.json'), 'utf8'));
  assert.deepEqual(config.android.modules, ['expo.modules.orionappicon.OrionAppIconModule']);
});

test('clean and reused preparation have hooks and the launcher release gate follows Library Exchange', () => {
  const config = JSON.parse(read('app.json'));
  assert.ok(config.expo.plugins.includes('./plugins/withOrionLibraryExchange'));
  assert.ok(config.expo.plugins.includes('./plugins/withOrionAppIcon'));
  const standalone = read('scripts/build-android-standalone.cjs');
  assert.ok(standalone.indexOf('orionLibraryExchangeAndroid.cjs') < standalone.indexOf('orionAppIconAndroid.cjs'));
  assert.match(standalone, /Unable to prepare Android App Icon/);
  const release = read('scripts/build-android-release.cjs');
  assert.match(release, /verifySigning\(releaseApk\);[\s\S]*verify-library-exchange-apk\.py[\s\S]*verify-app-icon-apk\.py[\s\S]*fs\.copyFileSync\(releaseApk, distributionApk\)/);
});

test('One UI follow-up requests a separate package event without changing the selected alias', () => {
  const pathFromModule = 'modules/orion-app-icon/android/src/main/';
  const manifest = read(pathFromModule + 'AndroidManifest.xml');
  assert.match(manifest, /<package android:name="com\.sec\.android\.app\.launcher"\s*\/>/);
  assert.match(manifest, /<receiver\s+android:name="expo\.modules\.orionappicon\.OrionLauncherRefreshMarker"\s+android:enabled="false"\s+android:exported="false"\s*\/>/);
  const adapter = fs.readFileSync(path.join(kotlin, 'AndroidLauncherIconPlatform.kt'), 'utf8');
  assert.match(adapter, /OneUiLauncherRefresh\.open[\s\S]+setComponentEnabledSettings\(batch\)[\s\S]+requestFollowUp[\s\S]+state\.single == selected/);
  const refresh = fs.readFileSync(path.join(kotlin, 'OneUiLauncherRefresh.kt'), 'utf8');
  assert.match(refresh, /Build\.MANUFACTURER\.equals\("samsung"/);
  assert.match(refresh, /activityInfo\?\.packageName != ONE_UI_HOME/);
  assert.match(refresh, /Intent\.EXTRA_UID[\s\S]+EXTRA_CHANGED_COMPONENT_NAME_LIST/);
  assert.match(refresh, /aliasEvent\.await[\s\S]+stillSelected\(\)[\s\S]+setComponentEnabledSetting\(marker, next, FLAGS\)[\s\S]+markerEvent\.await/);
  assert.equal((refresh.match(/setComponentEnabledSetting\(/g) ?? []).length, 1);
  assert.doesNotMatch(refresh, /sendBroadcast\(|startActivity\(|setApplicationEnabledSetting\(/);
  assert.match(read('scripts/verify-app-icon-apk.py'), /verify_refresh_marker\(manifest\)/);
});

'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AndroidConfig } = require('@expo/config-plugins');
const {
  configureManifest,
  configureMainApplication,
  prepareLibraryExchangeAndroid,
} = require('../plugins/orionLibraryExchangeAndroid.cjs');

const MIME = 'application/vnd.orion.library+json';
const PROVIDER = 'com.okali.orion.libraryexchange.OrionLibraryFileProvider';
const native = fs.readFileSync(path.join(__dirname, '../plugins/OrionLibraryExchangeModule.kt'), 'utf8');
const originalManifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET"/>
  <application android:name=".MainApplication" android:theme="@style/AppTheme">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
      <intent-filter>
        <action android:name="android.intent.action.VIEW"/>
        <category android:name="android.intent.category.BROWSABLE"/>
        <data android:scheme="orion"/>
      </intent-filter>
    </activity>
    <activity android:name=".PlayerActivity" android:exported="false"/>
    <provider android:name="androidx.core.content.FileProvider" android:authorities="com.okali.orion.orion-downloads"
      android:exported="false" android:grantUriPermissions="true"/>
    <meta-data android:name="expo.modules.updates.ENABLED" android:value="false" tools:replace="android:value"/>
  </application>
</manifest>`;
const originalApplication = [
  'package com.okali.orion', '', 'import com.facebook.react.PackageList', '',
  'class MainApplication {', '  val packages =', '    PackageList(this).packages.apply {',
  '      add(OrionUpdatePackage())', '    }', '}', '',
].join('\r\n');
const androidFixture = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-exchange-packaging-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const android = path.join(dir, 'android');
  const main = path.join(android, 'app/src/main');
  const manifest = path.join(main, 'AndroidManifest.xml');
  const kotlin = path.join(main, 'java/com/okali/orion/MainApplication.kt');
  fs.mkdirSync(path.dirname(kotlin), { recursive: true });
  fs.writeFileSync(manifest, originalManifest);
  fs.writeFileSync(kotlin, originalApplication);
  return { android, main, manifest, kotlin };
};

test('standalone helper repairs missing R6-style native integration and is byte-idempotent', async t => {
  const p = androidFixture(t);
  const before = await AndroidConfig.Manifest.readAndroidManifestAsync(p.manifest);
  const command = () => spawnSync(process.execPath,
    [path.join(__dirname, '../plugins/orionLibraryExchangeAndroid.cjs'), p.android], { encoding: 'utf8' });
  const repaired = command();
  assert.equal(repaired.status, 0, repaired.stderr);
  assert.match(repaired.stdout, /Library Exchange prerequisites verified/);
  const after = await AndroidConfig.Manifest.readAndroidManifestAsync(p.manifest);
  const app = after.manifest.application[0];
  const previous = before.manifest.application[0];
  assert.deepEqual(after.manifest['uses-permission'], before.manifest['uses-permission']);
  assert.deepEqual(app.activity[1], previous.activity[1]);
  assert.deepEqual(app['meta-data'], previous['meta-data']);
  assert.deepEqual(app.activity[0]['intent-filter'].slice(0, 2), previous.activity[0]['intent-filter']);
  const added = app.activity[0]['intent-filter'].slice(2);
  assert.deepEqual(added.map(item => item.action[0].$['android:name']).sort(),
    ['android.intent.action.SEND', 'android.intent.action.VIEW']);
  assert.ok(added.every(item => item.data[0].$['android:mimeType'] === MIME));
  assert.deepEqual(app.provider[0], previous.provider[0]);
  assert.deepEqual(app.provider[1].$, {
    'android:name': PROVIDER, 'android:authorities': '${applicationId}.orion.library.files',
    'android:exported': 'false', 'android:grantUriPermissions': 'true',
  });
  const kotlin = fs.readFileSync(p.kotlin, 'utf8');
  assert.match(kotlin, /import com\.okali\.orion\.libraryexchange\.OrionLibraryExchangePackage\r\n/);
  assert.match(kotlin, /add\(OrionLibraryExchangePackage\(\)\)\r\n\s*add\(OrionUpdatePackage\(\)\)/);
  const paths = path.join(p.main, 'res/xml/orion_library_share_paths.xml');
  const compiledInput = path.join(p.main, 'java/com/okali/orion/libraryexchange/OrionLibraryExchangeModule.kt');
  assert.equal(fs.readFileSync(compiledInput, 'utf8'), native);
  assert.match(fs.readFileSync(paths, 'utf8'), /<cache-path name="orion_library_share" path="orion-library-share\/"\s*\/>/);
  const watch = [p.manifest, p.kotlin, paths, compiledInput];
  const bytes = watch.map(file => fs.readFileSync(file));
  const twice = command();
  assert.equal(twice.status, 0, twice.stderr);
  assert.deepEqual(watch.map(file => fs.readFileSync(file)), bytes);
});

test('manifest integration rejects collisions, unsafe grants and duplicate filters', async t => {
  const p = androidFixture(t);
  const source = await AndroidConfig.Manifest.readAndroidManifestAsync(p.manifest);
  function ready() { return configureManifest(structuredClone(source)); }
  const unsafe = ready();
  unsafe.manifest.application[0].provider.at(-1).$['android:exported'] = 'true';
  assert.throws(() => configureManifest(unsafe), /conflicting Library Exchange provider/);
  const collision = ready();
  collision.manifest.application[0].provider.push({ $: {
    'android:name': 'anything.Else', 'android:authorities': 'com.okali.orion.orion.library.files',
  } });
  assert.throws(() => configureManifest(collision), /conflicting Library Exchange provider/);
  const duplicate = ready();
  const filters = duplicate.manifest.application[0].activity[0]['intent-filter'];
  filters.push(structuredClone(filters.at(-1)));
  assert.throws(() => configureManifest(duplicate), /duplicate Library Exchange intent filter/);
  const widened = ready();
  widened.manifest.application[0].activity[0]['intent-filter'].at(-1).data.push({ $: { 'android:mimeType': '*/*' } });
  assert.throws(() => configureManifest(widened), /conflicting Library Exchange intent filter/);
});

test('unsupported application registration stops preparation without touching the generated inputs', async t => {
  const p = androidFixture(t);
  fs.writeFileSync(p.kotlin, originalApplication.replace('PackageList(this).packages', 'unrecognizedHost()'));
  await assert.rejects(prepareLibraryExchangeAndroid(p.android, AndroidConfig.Manifest), /unsupported or ambiguous/);
  assert.equal(fs.readFileSync(p.manifest, 'utf8'), originalManifest);
  assert.equal(fs.existsSync(path.join(p.main, 'res/xml/orion_library_share_paths.xml')), false);
  const plain = originalApplication.replace('PackageList(this).packages.apply {\r\n      add(OrionUpdatePackage())\r\n    }',
    'PackageList(this).packages,');
  const configured = configureMainApplication(plain);
  assert.match(configured, /PackageList\(this\)\.packages\.apply \{\r\n\s+add\(OrionLibraryExchangePackage\(\)\)\r\n\s*},/);
  assert.equal(configureMainApplication(configured), configured);
});

test('native source confines chooser files, MIME, read grants and stale cleanup to the shared cache', () => {
  const share = native.slice(native.indexOf('@ReactMethod fun share('), native.indexOf('@ReactMethod fun takeIncoming('));
  assert.match(native, /override fun getName\(\) = "OrionLibraryExchange"/);
  assert.match(native, /intent\.type != MIME[\s\S]*Intent\.ACTION_VIEW -> intent\.data[\s\S]*Intent\.ACTION_SEND -> intent\.getParcelableExtra<Uri>\(Intent\.EXTRA_STREAM\)[\s\S]*uri\?\.takeIf \{ it\.scheme == "content" \}/);
  assert.match(native, /if \(result != Activity\.RESULT_OK\) \{ p\.resolve\(null\); return \}/);
  assert.match(share, /File\(context\.cacheDir, "orion-library-share"\)/);
  assert.match(share, /cache\.listFiles\(\)\?\.filter \{ it\.isDirectory && System\.currentTimeMillis\(\) - it\.lastModified\(\) > 86_400_000L \}\?\.forEach \{ it\.deleteRecursively\(\) \}/);
  assert.equal((share.match(/deleteRecursively/g) ?? []).length, 1);
  assert.match(share, /File\(cache, UUID\.randomUUID\(\)\.toString\(\)\)/);
  assert.match(share, /file\.readBytes\(\)\.contentEquals\(content\)/);
  assert.match(share, /FileProvider\.getUriForFile\(context, context\.packageName \+ "\.orion\.library\.files", file\)/);
  assert.match(share, /Intent\(Intent\.ACTION_SEND\)\.setType\(MIME\)\.putExtra\(Intent\.EXTRA_STREAM, uri\)/);
  assert.match(share, /setClipData\(ClipData\.newRawUri\(name, uri\)\)/);
  assert.match(share, /addFlags\(Intent\.FLAG_GRANT_READ_URI_PERMISSION\)/);
  assert.doesNotMatch(share, /FLAG_GRANT_WRITE_URI_PERMISSION|Uri\.fromFile|startActivityForResult/);
  assert.match(share, /startActivity\(Intent\.createChooser\(intent, "Share Orion library"\)\); promise\.resolve\(true\)/);
});

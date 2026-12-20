'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const contract = require('./orion-app-icon-resources/contract.json');

const source = path.join(__dirname, 'orion-app-icon-resources');
const MAIN = 'android.intent.action.MAIN';
const LAUNCHER = 'android.intent.category.LAUNCHER';
const attribute = name => ({ $: { 'android:name': name } });
const launcherFilter = { action: [attribute(MAIN)], category: [attribute(LAUNCHER)] };

function requireContract(value, message) {
  if (!value) throw new Error('Orion App Icon: ' + message);
}

function aliases() {
  return contract.identities.map(({ id, suffix, icon }) => ({
    $: {
      'android:name': contract.package + '.' + suffix,
      'android:targetActivity': contract.target,
      'android:label': '@string/app_name',
      'android:icon': '@mipmap/' + icon,
      'android:enabled': String(id === contract.default),
      'android:exported': 'true',
    },
    'intent-filter': [structuredClone(launcherFilter)],
  }));
}

function isLauncher(filter) {
  return filter.category?.some(entry => entry.$?.['android:name'] === LAUNCHER);
}

function isExactLauncher(filter) {
  const { $: attrs = {}, ...parts } = filter;
  return !Object.keys(attrs).length && isDeepStrictEqual(parts, launcherFilter);
}

function configureManifest(document) {
  const manifest = document.manifest;
  requireContract(manifest && (!manifest.$?.package || manifest.$.package === contract.package),
    'unexpected package');
  requireContract(manifest.application?.length === 1, 'expected one application');
  const app = manifest.application[0];
  const activities = app.activity ?? [];
  const targets = activities.filter(entry => ['.MainActivity', contract.target].includes(entry.$?.['android:name']));
  requireContract(targets.length === 1 && targets[0].$['android:exported'] === 'true' &&
    ['', 'true'].includes(targets[0].$['android:enabled'] ?? ''), 'MainActivity missing, disabled or not exported');
  const main = targets[0];
  requireContract(!activities.some(entry => entry !== main && entry['intent-filter']?.some(isLauncher)),
    'unexpected launcher activity');
  const filters = main['intent-filter'] ?? [];
  const launchers = filters.filter(isLauncher);
  const previousAliases = app['activity-alias'] ?? [];
  const expected = aliases();
  if (previousAliases.length) {
    requireContract(!launchers.length && isDeepStrictEqual(previousAliases, expected),
      'partial, conflicting or changed alias manifest');
    return document;
  }
  requireContract(launchers.length === 1 && isExactLauncher(launchers[0]), 'unexpected direct launcher filter');
  main['intent-filter'] = filters.filter(filter => filter !== launchers[0]);
  app['activity-alias'] = expected;
  return document;
}

function expectedFiles() {
  const files = ['drawable/orion_app_icon_background.xml'];
  for (const { icon } of contract.identities) {
    for (const suffix of ['', '_round']) {
      files.push('mipmap-anydpi-v26/' + icon + suffix + '.xml');
      for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
        files.push('mipmap-' + density + '/' + icon + suffix + '.png');
      }
    }
    for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      files.push('drawable-' + density + '/' + icon + '_foreground.png');
    }
  }
  return files.sort();
}

function materializeNativeFiles(androidDirectory) {
  const dest = path.join(androidDirectory, 'app', 'src', 'main', 'res');
  requireContract(isDeepStrictEqual(contract.files.map(item => item.path).sort(), expectedFiles()),
    'staged resource inventory differs');
  const payloads = contract.files.map(item => {
    const content = fs.readFileSync(path.join(source, item.path));
    requireContract(content.length === item.bytes && crypto.createHash('sha256').update(content).digest('hex') === item.sha256,
      'staged resource bytes differ: ' + item.path);
    const target = path.join(dest, item.path);
    const existing = fs.existsSync(target);
    requireContract(!existing || fs.readFileSync(target).equals(content), 'resource collision: ' + item.path);
    return { target, content, existing };
  });
  for (const { target, content, existing } of payloads) {
    if (!existing) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, { flag: 'wx' });
    }
    requireContract(fs.readFileSync(target).equals(content), 'prepared resource bytes differ: ' + target);
  }
}

async function prepareAppIconAndroid(androidDirectory, manifestIo) {
  const manifestPath = path.join(androidDirectory, 'app', 'src', 'main', 'AndroidManifest.xml');
  const document = await manifestIo.readAndroidManifestAsync(manifestPath);
  const before = structuredClone(document);
  configureManifest(document);
  materializeNativeFiles(androidDirectory);
  if (!isDeepStrictEqual(document, before)) {
    await manifestIo.writeAndroidManifestAsync(manifestPath, document);
  }
  requireContract(isDeepStrictEqual(await manifestIo.readAndroidManifestAsync(manifestPath), document),
    'prepared manifest differs from expected');
}

module.exports = { configureManifest, materializeNativeFiles, prepareAppIconAndroid };

if (require.main === module) {
  const { AndroidConfig } = require('@expo/config-plugins');
  const target = process.argv[2];
  if (!target) throw new Error('Android project directory is required');
  prepareAppIconAndroid(path.resolve(target), AndroidConfig.Manifest)
    .then(() => console.log('[Android] Orion launcher aliases and resources verified.'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

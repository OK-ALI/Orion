'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const MIME = 'application/vnd.orion.library+json';
const NATIVE_PACKAGE = 'com.okali.orion.libraryexchange';
const PROVIDER = NATIVE_PACKAGE + '.OrionLibraryFileProvider';
const AUTHORITY = '${applicationId}.orion.library.files';
const RESOLVED_AUTHORITY = 'com.okali.orion.orion.library.files';
const PACKAGE_IMPORT = 'import ' + NATIVE_PACKAGE + '.OrionLibraryExchangePackage';
const PACKAGE_REGISTRATION = 'add(OrionLibraryExchangePackage())';
const SOURCE_NAME = 'OrionLibraryExchangeModule.kt';
const FILE_PATHS = '<?xml version="1.0" encoding="utf-8"?>\n'
  + '<paths xmlns:android="http://schemas.android.com/apk/res/android"><cache-path name="orion_library_share" path="orion-library-share/" /></paths>\n';

function requireContract(condition, message) {
  if (!condition) throw new Error('Orion Library Exchange: ' + message);
}

function configureManifest(document) {
  const apps = document.manifest?.application;
  requireContract(apps?.length === 1, 'expected exactly one Android application');
  const app = apps[0];
  const activities = app.activity?.filter(({ $ }) =>
    $?.['android:name'] === '.MainActivity' || $?.['android:name'] === 'com.okali.orion.MainActivity');
  requireContract(activities?.length === 1, 'expected exactly one MainActivity');
  const activity = activities[0];

  const provider = {
    $: {
      'android:name': PROVIDER,
      'android:authorities': AUTHORITY,
      'android:exported': 'false',
      'android:grantUriPermissions': 'true',
    },
    'meta-data': [{
      $: {
        'android:name': 'android.support.FILE_PROVIDER_PATHS',
        'android:resource': '@xml/orion_library_share_paths',
      },
    }],
  };
  const existing = (app.provider ?? []).filter(({ $ }) =>
    $?.['android:name'] === PROVIDER
    || String($?.['android:authorities'] ?? '').split(';').some(value =>
      [AUTHORITY, RESOLVED_AUTHORITY].includes(value.trim())));
  requireContract(
    existing.length === 0 || (existing.length === 1 && isDeepStrictEqual(existing[0], provider)),
    'conflicting Library Exchange provider declaration',
  );

  const actions = ['android.intent.action.VIEW', 'android.intent.action.SEND'];
  const filters = activity['intent-filter'] ?? [];
  const exchangeFilters = filters.filter(filter =>
    filter.data?.some(({ $ }) => $?.['android:mimeType'] === MIME));
  const expected = actions.map(action => ({
    action: [{ $: { 'android:name': action } }],
    category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
    data: [{ $: { 'android:mimeType': MIME } }],
  }));
  const missing = expected.filter(filter => {
    const matches = exchangeFilters.filter(existingFilter => isDeepStrictEqual(existingFilter, filter));
    requireContract(matches.length <= 1, 'duplicate Library Exchange intent filter');
    return matches.length === 0;
  });
  requireContract(exchangeFilters.length === expected.length - missing.length,
    'conflicting Library Exchange intent filter');

  if (!existing.length) (app.provider ??= []).push(provider);
  if (missing.length) (activity['intent-filter'] ??= []).push(...missing);
  return document;
}

function configureMainApplication(contents) {
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  const packageLists = [...contents.matchAll(/^([ \t]*)PackageList\(this\)\.packages(?:[ \t]*\.apply[ \t]*(\{))?[ \t]*(,?)[ \t]*(?=\r?$)/gm)];
  requireContract(packageLists.length === 1, 'unsupported or ambiguous MainApplication package list');
  const list = packageLists[0];
  const [, indent, block, comma] = list;
  const imports = [...contents.matchAll(/^[ \t]*import[ \t]+com\.okali\.orion\.libraryexchange\.OrionLibraryExchangePackage[ \t]*\r?$/gm)];
  const registrations = [...contents.matchAll(/^[ \t]*add\([ \t]*OrionLibraryExchangePackage\(\)[ \t]*\)[ \t]*\r?$/gm)];
  requireContract(imports.length < 2 && registrations.length < 2, 'duplicate package import or registration');

  if (registrations.length) {
    const closing = new RegExp('^' + indent + '\\}[ \\t]*,?[ \\t]*\\r?$', 'gm');
    closing.lastIndex = list.index + list[0].length;
    const end = block && closing.exec(contents);
    requireContract(end && registrations[0].index > list.index && registrations[0].index < end.index,
      'Library Exchange package registration is outside the generated package list');
  } else {
    const registration = newline + indent + '  ' + PACKAGE_REGISTRATION;
    const replacement = block ? list[0] + registration
      : indent + 'PackageList(this).packages.apply {' + registration + newline + indent + '}' + comma;
    contents = contents.slice(0, list.index) + replacement + contents.slice(list.index + list[0].length);
  }
  if (!imports.length) {
    const firstImport = /^import[ \t]/m.exec(contents);
    requireContract(firstImport, 'MainApplication has no imports');
    contents = contents.slice(0, firstImport.index) + PACKAGE_IMPORT + newline + contents.slice(firstImport.index);
  }
  return contents;
}

function writeIfDifferent(target, content) {
  if (fs.existsSync(target) && fs.readFileSync(target).equals(content)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function materializeNativeFiles(androidDirectory) {
  const main = path.join(androidDirectory, 'app', 'src', 'main');
  const files = [
    [path.join(main, 'java', 'com', 'okali', 'orion', 'libraryexchange', SOURCE_NAME),
      fs.readFileSync(path.join(__dirname, SOURCE_NAME))],
    [path.join(main, 'res', 'xml', 'orion_library_share_paths.xml'), Buffer.from(FILE_PATHS)],
  ];
  for (const [target, content] of files) {
    writeIfDifferent(target, content);
    requireContract(fs.readFileSync(target).equals(content), 'generated bytes differ for ' + path.basename(target));
  }
}

async function prepareLibraryExchangeAndroid(androidDirectory, manifestIo) {
  const main = path.join(androidDirectory, 'app', 'src', 'main');
  const manifestPath = path.join(main, 'AndroidManifest.xml');
  const applicationPath = path.join(main, 'java', 'com', 'okali', 'orion', 'MainApplication.kt');
  const manifest = await manifestIo.readAndroidManifestAsync(manifestPath);
  const manifestBefore = structuredClone(manifest);
  const application = fs.readFileSync(applicationPath, 'utf8');
  configureManifest(manifest);
  const configuredApplication = configureMainApplication(application);

  if (!isDeepStrictEqual(manifestBefore, manifest)) {
    await manifestIo.writeAndroidManifestAsync(manifestPath, manifest);
  }
  writeIfDifferent(applicationPath, Buffer.from(configuredApplication));
  materializeNativeFiles(androidDirectory);

  const manifestAfter = await manifestIo.readAndroidManifestAsync(manifestPath);
  requireContract(isDeepStrictEqual(manifestAfter, manifest), 'generated manifest does not match the prepared contract');
  requireContract(fs.readFileSync(applicationPath, 'utf8') === configuredApplication,
    'generated package registration did not persist');
}

module.exports = { configureManifest, configureMainApplication, materializeNativeFiles, prepareLibraryExchangeAndroid };

if (require.main === module) {
  const androidDirectory = process.argv[2];
  const { AndroidConfig } = require('@expo/config-plugins');
  if (!androidDirectory) throw new Error('Android project directory is required');
  prepareLibraryExchangeAndroid(path.resolve(androidDirectory), AndroidConfig.Manifest)
    .then(() => console.log('[Android] Library Exchange prerequisites verified.'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

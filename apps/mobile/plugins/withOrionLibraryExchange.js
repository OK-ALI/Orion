'use strict';

const { withAndroidManifest, withDangerousMod, withMainApplication } = require('@expo/config-plugins');
const {
  configureManifest,
  configureMainApplication,
  materializeNativeFiles,
} = require('./orionLibraryExchangeAndroid.cjs');

module.exports = function withOrionLibraryExchange(config) {
  config = withMainApplication(config, next => {
    next.modResults.contents = configureMainApplication(next.modResults.contents);
    return next;
  });
  config = withAndroidManifest(config, next => {
    configureManifest(next.modResults);
    return next;
  });
  return withDangerousMod(config, ['android', async next => {
    materializeNativeFiles(next.modRequest.platformProjectRoot);
    return next;
  }]);
};

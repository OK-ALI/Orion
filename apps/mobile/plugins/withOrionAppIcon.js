'use strict';

const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const { configureManifest, materializeNativeFiles } = require('./orionAppIconAndroid.cjs');

module.exports = function withOrionAppIcon(config) {
  config = withAndroidManifest(config, next => {
    configureManifest(next.modResults);
    return next;
  });
  return withDangerousMod(config, ['android', async next => {
    materializeNativeFiles(next.modRequest.platformProjectRoot);
    return next;
  }]);
};

const { createRunOncePlugin, withAndroidManifest } = require('expo/config-plugins');
const pkg = require('../package.json');

const packages = [
  'com.google.android.apps.nbu.paisa.user',
  'com.phonepe.app',
  'net.one97.paytm',
  'com.dreamplug.androidapp',
  'in.org.npci.upiapp',
  'in.amazon.mShop.android.shopping',
];

function withPaymentAppQueries(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest.queries ??= [];
    let queries = manifest.queries[0];
    if (!queries) {
      queries = { package: [] };
      manifest.queries.push(queries);
    }
    queries.package ??= [];
    for (const name of packages) {
      if (!queries.package.some((entry) => entry.$['android:name'] === name)) {
        queries.package.push({ $: { 'android:name': name } });
      }
    }
    return config;
  });
}

module.exports = createRunOncePlugin(withPaymentAppQueries, 'withPaymentAppQueries', pkg.version);

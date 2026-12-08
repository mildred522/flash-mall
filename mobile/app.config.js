const local = process.env.FLASH_MALL_ALLOW_LOCAL_HTTP === '1';
module.exports = {
  name: 'Flash Mall',
  slug: 'flash-mall-mobile',
  version: '0.1.0',
  orientation: 'portrait',
  ios: {
    bundleIdentifier: 'com.flashmall.mobile',
    ...(local ? {infoPlist: {NSAppTransportSecurity: {NSAllowsLocalNetworking: true}}} : {}),
  },
  android: {package: 'com.flashmall.mobile'},
  plugins: [
    'expo-secure-store',
    ...(local ? [['expo-build-properties', {android: {usesCleartextTraffic: true}}]] : []),
  ],
};

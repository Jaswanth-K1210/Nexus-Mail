// iOS widget extension, generated into the Xcode project by @bacons/apple-targets on prebuild.
// Shares the app's App Group so it can read the device token the app saves (src/storage.ts).
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'NexusWidget',
  displayName: 'Nexus Mail',
  deploymentTarget: '17.0', // Button(intent:) for ticking tasks
  frameworks: ['SwiftUI', 'WidgetKit', 'AppIntents'],
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
  colors: {
    $accent: { light: '#1A73E8', dark: '#8AB4F8' },
    $widgetBackground: { light: '#FFFFFF', dark: '#1E1F22' },
  },
});

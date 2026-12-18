const baseRuntimeFiles = ['main.mjs', 'package.json', 'preload.cjs', 'input-controls.mjs', 'windows-input.mjs', 'connection-settings.mjs', 'ui', 'ui/overlay.html', 'ui/overlay.js', 'ui/overlay.css', 'ui/connection.html', 'ui/connection.js', 'ui/connection.css', 'native'];
const runtimeFiles = new Set([...baseRuntimeFiles, 'native/mac-input.node', 'native/windows-input.exe']);
const relativeName = file => file.replace(/^[/\\]/, '').replaceAll('\\', '/');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require('node:path');

module.exports = {
  packagerConfig: {
    asar: { unpack: '**/*.{node,exe}' },
    executableName: 'PigPig',
    icon: join(__dirname, 'assets', 'pigpig'),
    appBundleId: 'dev.interview-pig.desktop',
    appCategoryType: 'public.app-category.education',
    darwinDarkModeSupport: true,
    // A reproducible local build uses an ad-hoc identity. Replace this with a
    // Developer ID identity and configure osxNotarize for public distribution.
    osxSign: {
      identity: '-',
      identityValidation: false,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      continueOnError: false,
      // Ad-hoc identities have no Team ID for hardened library validation.
      // Developer ID distribution builds should enable hardenedRuntime again.
      optionsForFile: () => ({ hardenedRuntime: false }),
    },
    extendInfo: {
      LSMinimumSystemVersion: '14.2',
      CFBundleDisplayName: 'PigPig',
      NSMicrophoneUsageDescription: 'PigPig使用麦克风转写你的发言，可在工作台随时停止。',
      NSAudioCaptureUsageDescription: 'PigPig使用系统音频转写面试官的发言，可在工作台随时停止。',
      NSScreenCaptureUsageDescription: 'PigPig在你选择屏幕后采集系统音频，或在你主动截图时读取屏幕。',
    },
    prune: false,
    ignore: file => file !== '' && !runtimeFiles.has(relativeName(file)),
    // The pinned Electron npm package carries the official release checksums.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    download: { checksums: require('electron/checksums.json') },
  },
  makers: [{ name: '@electron-forge/maker-zip', platforms: ['win32', 'darwin'] }],
  hooks: {
    generateAssets: async (_config, platform, arch) => {
      const { buildDesktopAssets } = await import('../scripts/build-desktop-assets.mjs');
      await buildDesktopAssets(platform, arch);
    },
    postPackage: async (_config, { outputPaths, platform }) => {
      const { listPackage } = await import('@electron/asar');
      const { join } = await import('node:path');
      for (const output of outputPaths) {
        const resources = platform === 'darwin'
          ? join(output, 'PigPig.app', 'Contents', 'Resources')
          : join(output, 'resources');
        const files = listPackage(join(resources, 'app.asar')).map(relativeName);
        const nativeFile = platform === 'darwin' ? 'native/mac-input.node' : platform === 'win32' ? 'native/windows-input.exe' : null;
        const allowed = new Set([...baseRuntimeFiles, ...(nativeFile ? [nativeFile] : [])]);
        const required = [...allowed].filter(file => nativeFile || !file.startsWith('native'));
        if (files.some(file => !allowed.has(file)) || required.some(file => !files.includes(file))) {
          throw new Error('The desktop archive contains files outside its runtime allowlist.');
        }
      }
    },
  },
};

const runtimeFiles = new Set(['main.mjs', 'package.json', 'preload.cjs']);
const relativeName = file => file.replace(/^[/\\]/, '');

module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'interview-pig',
    prune: false,
    ignore: file => file !== '' && !runtimeFiles.has(relativeName(file)),
    // The pinned Electron npm package carries the official release checksums.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    download: { checksums: require('electron/checksums.json') },
  },
  makers: [{ name: '@electron-forge/maker-zip', platforms: ['win32'] }],
  hooks: {
    postPackage: async (_config, { outputPaths }) => {
      const { listPackage } = await import('@electron/asar');
      const { join } = await import('node:path');
      for (const output of outputPaths) {
        const files = listPackage(join(output, 'resources', 'app.asar')).map(relativeName);
        if (files.length !== runtimeFiles.size || files.some(file => !runtimeFiles.has(file))) {
          throw new Error('The desktop archive contains files outside its runtime allowlist.');
        }
      }
    },
  },
};

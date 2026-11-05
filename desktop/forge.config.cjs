module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'interview-pig',
    // The pinned Electron npm package carries the official release checksums.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    download: { checksums: require('electron/checksums.json') },
  },
  makers: [{ name: '@electron-forge/maker-zip', platforms: ['win32'] }],
};

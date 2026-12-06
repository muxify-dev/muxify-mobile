// The fingerprint says when the Debug app needs a new build (e2e/native_build.py).
// modules/tailnet builds TailnetKit.xcframework from go/ at pod install: hash the
// Go sources and the script that builds it, not the built framework.
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  ignorePaths: ['modules/tailnet/ios/TailnetKit.xcframework/**/*'],
  extraSources: [
    { type: 'dir', filePath: 'modules/tailnet/go', reasons: ['tailnetGo'] },
    { type: 'file', filePath: 'modules/tailnet/build.sh', reasons: ['tailnetGo'] },
  ],
};

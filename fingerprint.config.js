// The fingerprint says when the Debug app needs a new build (e2e/native_build.py).
// modules/tailnet builds TailnetKit.xcframework from go/ at pod install: hash the
// Go sources and the script that builds it, not the built framework. modules/voice-typing
// builds TinyASR from a commit that its build.sh pins, so the script alone says it.
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  ignorePaths: ['modules/tailnet/ios/TailnetKit.xcframework/**/*', 'modules/voice-typing/ios/CTinyASR.xcframework/**/*'],
  extraSources: [
    { type: 'dir', filePath: 'modules/tailnet/go', reasons: ['tailnetGo'] },
    { type: 'file', filePath: 'modules/tailnet/build.sh', reasons: ['tailnetGo'] },
    { type: 'file', filePath: 'modules/voice-typing/build.sh', reasons: ['tinyASR'] },
  ],
};

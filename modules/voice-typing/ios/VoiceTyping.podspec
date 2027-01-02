# The recognizer is built, not committed: build it when it is missing or older
# than the script that pins it.
xcframework = File.join(__dir__, 'CTinyASR.xcframework')
build = File.join(__dir__, '..', 'build.sh')
if !File.exist?(xcframework) || File.mtime(build) > File.mtime(xcframework)
  system(build) or raise 'modules/voice-typing/build.sh failed (needs Rust and Xcode)'
end

Pod::Spec.new do |s|
  s.name = 'VoiceTyping'
  s.version = '1.0.0'
  s.summary = 'On-device voice typing for the Muxify Composer'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/muxify-dev/muxify-mobile'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.vendored_frameworks = 'CTinyASR.xcframework'
  s.frameworks = 'AVFoundation', 'CryptoKit'
  s.swift_version = '5.9'
end

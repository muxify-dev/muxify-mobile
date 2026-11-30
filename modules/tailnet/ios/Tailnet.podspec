# The Go node is built, not committed: build it when it is missing or older
# than its sources.
xcframework = File.join(__dir__, 'TailnetKit.xcframework')
sources = Dir[File.join(__dir__, '..', 'go', '*.{go,mod,sum}')] + [File.join(__dir__, '..', 'build.sh')]
if !File.exist?(xcframework) || sources.any? { |f| File.mtime(f) > File.mtime(xcframework) }
  system(File.join(__dir__, '..', 'build.sh')) or raise 'modules/tailnet/build.sh failed (needs Go and Xcode)'
end

Pod::Spec.new do |s|
  s.name = 'Tailnet'
  s.version = '1.0.0'
  s.summary = 'In-app Tailscale node (tsnet) for Muxify'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/muxify-dev/muxify-mobile'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.vendored_frameworks = 'TailnetKit.xcframework'
  s.frameworks = 'CoreFoundation', 'Security', 'SystemConfiguration', 'Network'
  s.libraries = 'resolv'
  s.swift_version = '5.9'
end

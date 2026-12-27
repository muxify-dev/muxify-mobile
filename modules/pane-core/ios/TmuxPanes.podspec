Pod::Spec.new do |s|
  s.name = 'TmuxPanes'
  s.version = '1.0.0'
  s.summary = 'Muxify tmux protocol and keys'
  s.license = { :type => 'Proprietary' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/muxify-dev/muxify'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => 'https://github.com/muxify-dev/muxify.git', :commit => File.read(File.join(__dir__, 'core.commit')).strip }
  s.static_framework = true
  s.dependency 'PaneCore'
  s.source_files = 'core/Sources/TmuxPanes/**/*.swift'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = { 'OTHER_SWIFT_FLAGS' => '$(inherited) -package-name MuxifyPanes' }
end

Pod::Spec.new do |s|
  s.name = 'MuxifyPaneCore'
  s.version = '1.0.0'
  s.summary = 'Muxify Mobile bridge to the shared Pane package'
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/muxify-dev/muxify-mobile'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoLibghostty'
  s.dependency 'PaneCore'
  s.dependency 'TmuxPanes'
  s.source_files = '*.swift'
  s.swift_version = '5.9'
end

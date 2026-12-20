Pod::Spec.new do |s|
  s.name = 'RowPress'
  s.version = '1.0.0'
  s.summary = 'Muxify SwiftUI modifiers that turn a drawn list row grey while it is pressed'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/evgeny/muxify'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoUI'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
end

Pod::Spec.new do |s|
  s.name = 'WebProxy'
  s.version = '1.0.0'
  s.summary = 'Muxify SOCKS5 proxy that the Web View loads its pages through'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/evgeny/muxify'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
end

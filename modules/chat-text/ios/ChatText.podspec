Pod::Spec.new do |s|
  s.name = 'ChatText'
  s.version = '1.0.0'
  s.summary = 'Muxify Chat View text hit testing'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Muxify'
  s.homepage = 'https://github.com/muxify-dev/muxify-mobile'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.source_files = '**/*.mm'
  install_modules_dependencies(s)
end

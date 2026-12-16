Pod::Spec.new do |s|
  s.name = 'PrivateAIDictation'
  s.version = '0.1.0'
  s.summary = 'On-device speech-to-text for the Private AI composer.'
  s.author = 'Private AI'
  s.homepage = 'https://github.com/rickkdev/private-ai-mobile'
  s.source = { :git => 'https://github.com/rickkdev/private-ai-mobile.git' }
  s.platform = :ios, '15.1'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Speech'
  s.source_files = '**/*.swift'
end

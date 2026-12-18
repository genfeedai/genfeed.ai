Pod::Spec.new do |s|
  s.name = 'GenfeedDeviceCheck'
  s.version = '1.0.0'
  s.summary = 'Apple DeviceCheck tokens for the Genfeed image trial'
  s.homepage = 'https://genfeed.ai'
  s.license = 'AGPL-3.0'
  s.author = 'Genfeed'
  s.source = { :git => 'https://github.com/genfeedai/genfeed.ai.git' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'DeviceCheck'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
end

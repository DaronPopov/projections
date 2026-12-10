require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "react-native-device-toolkit"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://example.com/react-native-device-toolkit"
  s.license      = "MIT"
  s.authors      = "Device Toolkit contributors"
  s.platforms    = { :ios => "15.1" }
  s.source       = { :git => "https://example.com/react-native-device-toolkit.git", :tag => "#{s.version}" }
  s.source_files = "ios/**/*.{h,m,mm,swift}", "cpp/**/*.{h,cpp}"

  install_modules_dependencies(s)
end

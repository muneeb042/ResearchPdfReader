# Adds the touch test to a copy of the Xcode project on the build machine.
require 'xcodeproj'
project = Xcodeproj::Project.open('ios/App/App.xcodeproj')
app = project.targets.find { |t| t.name == 'App' }
test = project.new_target(:ui_test_bundle, 'ReadingTests', :ios, '16.0')
test.add_dependency(app)
file = project.new_group('ReadingTests').new_file(File.expand_path('tests/apps/ReadingTests.swift'))
test.add_file_references([file])
test.build_configurations.each do |c|
  c.build_settings.merge!('PRODUCT_BUNDLE_IDENTIFIER' => 'app.marginalia.reader.tests', 'PRODUCT_NAME' => '$(TARGET_NAME)', 'TEST_TARGET_NAME' => 'App', 'SWIFT_VERSION' => '5.0',
                          'GENERATE_INFOPLIST_FILE' => 'YES', 'TARGETED_DEVICE_FAMILY' => '1,2', 'CODE_SIGNING_ALLOWED' => 'NO')
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.add_test_target(test)
scheme.set_launch_target(app)
scheme.save_as(project.path, 'Reading', true)

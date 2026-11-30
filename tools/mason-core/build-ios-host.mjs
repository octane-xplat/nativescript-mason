import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { workspaceRoot } from './sources.mjs';
import { nativeSource, restoreStagedIosReferences } from './native-sources.mjs';
import { projectIosDeviceTestHost, iosDeviceTestApp } from './ios-device-test-host.mjs';
import { iosSourceRoot, iosHostFiles, projectIosSource, backgroundGlyphProtocol } from './ios-sources.mjs';
import { replaceOnce } from './swift-source.mjs';

const device = process.argv.includes('--device');
const sdk = device ? 'iphoneos' : 'iphonesimulator';
const suffix = device ? '-device' : '';
const derived = resolve(workspaceRoot, `tmp/mason-core-ios-derived${suffix}`);
const stage = resolve(workspaceRoot, `tmp/mason-core-ios-host${suffix}`);
const project = resolve(stage, 'Mason.xcodeproj');
const originalProject = resolve(iosSourceRoot, '../Mason.xcodeproj');
const artifactRoot = resolve(workspaceRoot, 'dist/native/mason-core/ios');
const engine = resolve(artifactRoot, device ? 'aarch64-apple-ios/libMasonCore.a' : 'aarch64-apple-ios-sim/libMasonCore.a');
const tests = process.argv.includes('--tests');
const fontHeaders = resolve(workspaceRoot, 'tmp/mason-core-ios-packages/artifacts/font-manager/FontManager/FontManager.xcframework', device ? 'ios-arm64' : 'ios-arm64_x86_64-simulator', 'Headers');
const signedTests = tests && device;
const signingTeam = process.env.MASON_CORE_IOS_SIGNING_TEAM;
const physicalDevice = process.env.MASON_CORE_IOS_DEVICE;
const testBundleId = signedTests ? 'org.octanexplat.mason.smoothcorners.tests' : 'org.nativescript.mason.MasonTests';
if (signedTests && (!signingTeam || !physicalDevice)) throw new Error('Physical tests require MASON_CORE_IOS_SIGNING_TEAM and MASON_CORE_IOS_DEVICE.');
if (!existsSync(engine)) throw new Error('Build nativescript-mason-core:build.native.ios first.');
rmSync(stage, { recursive: true, force: true });
mkdirSync(resolve(stage, 'include'), { recursive: true });

function write(name, text) {
  const filename = resolve(stage, name);
  mkdirSync(dirname(filename), { recursive: true });
  writeFileSync(filename, text);
}

for (const name of iosHostFiles) {
  let source = projectIosSource(name);
  if (name === 'Background.swift') source += '\n' + backgroundGlyphProtocol;
  write(`Mason/${name}`, source);
}
write('Mason/Mason.h', readFileSync(resolve(iosSourceRoot, 'Mason.h'), 'utf8').replaceAll('MasonVersion', 'MasonCoreVersion'));
write('Mason/include/mason_native.h', readFileSync(resolve(artifactRoot, 'include/mason_native.h'), 'utf8'));
write('Mason/module.modulemap', 'framework module MasonCore {\n  umbrella header "Mason.h"\n  export *\n  module * { export * }\n}\n');
write('pre-build.sh', '#!/bin/sh\nset -eu\n# Core engine archives and headers are provided by the independent engine build.\n');

let pbx = restoreStagedIosReferences(readFileSync(resolve(originalProject, 'project.pbxproj'), 'utf8'));
// Remove optional sources from the generated project only. File references may
// remain for provenance; none participates in a build phase.
const keep = new Set(iosHostFiles.map((filename) => basename(filename)));
const fontManagerVersion = JSON.parse(readFileSync(resolve(workspaceRoot, 'packages/nativescript-mason-core/package.json'), 'utf8')).dependencies['@nativescript/font-manager'];
const fontManagerMinimum = pbx.match(/(repositoryURL = "https:\/\/github\.com\/NativeScript\/font-manager";\s*requirement = \{\s*kind = upToNextMajorVersion;\s*)minimumVersion = [\d.]+;/);
if (!fontManagerMinimum) throw new Error('Missing FontManager minimum version in the Xcode project.');
pbx = replaceOnce(pbx, fontManagerMinimum[0], `${fontManagerMinimum[1]}minimumVersion = ${fontManagerVersion};`);
if (tests) {
  keep.add('CoreLayoutInteropTests.swift');
  if (signedTests) { keep.add('AppDelegate.swift'); write('MasonDemo/AppDelegate.swift', iosDeviceTestApp); }
  const originalTests = readFileSync(resolve(iosSourceRoot, '../MasonTests/CoreLayoutInteropTests.swift'), 'utf8').replace('@testable import Mason', '@testable import MasonCore');
  write('MasonTests/CoreLayoutInteropTests.swift', originalTests + '\n' + readFileSync(resolve(workspaceRoot, 'tools/mason-core/ios-host-tests.swift'), 'utf8'));
}
pbx = pbx.split('\n').filter((line) => {
  // Swift imports use the pinned package's headers. Its static objects belong
  // to the consuming app, never to the MasonCore archive.
  if (/^\s+[A-F0-9]+ \/\* FontManager in Frameworks \*\/,\s*$/.test(line)) return false;
  const source = line.match(/^\s+[A-F0-9]+ \/\* (\S+) in Sources \*\/,\s*$/);
  return !source || keep.has(source[1]);
}).join('\n');
pbx = pbx.replace(/\s*"OTHER_LDFLAGS\[[^\n]+\]" = \([\s\S]*?\);/g, '');
pbx = pbx.replaceAll('MACH_O_TYPE = mh_dylib;', 'MACH_O_TYPE = staticlib;');
if (tests) {
  // The XCTest bundle is the final host and links the external library once.
  const settings = `PRODUCT_BUNDLE_IDENTIFIER = ${testBundleId};
                ${signedTests ? 'BUNDLE_LOADER = "$(TEST_HOST)"; TEST_HOST = "$(BUILT_PRODUCTS_DIR)/MasonDemo.app/$(BUNDLE_EXECUTABLE_FOLDER_PATH)/MasonDemo";' : ''}
                SWIFT_INCLUDE_PATHS = ("$(inherited)", "${fontHeaders}");
                LIBRARY_SEARCH_PATHS = ("$(inherited)", "${resolve(fontHeaders, '..')}");
                OTHER_LDFLAGS = ("$(inherited)", "-lFontManager", "-liconv", "-lresolv");`;
  const key = 'PRODUCT_BUNDLE_IDENTIFIER = org.nativescript.mason.MasonTests;';
  if (!pbx.includes(key)) throw new Error('Missing native test bundle configuration.');
  pbx = pbx.replaceAll(key, settings);
}

pbx = pbx.replaceAll('MODULEMAP_FILE = "";', `MODULEMAP_FILE = "${resolve(stage, 'Mason/module.modulemap')}";
                PRODUCT_MODULE_NAME = MasonCore;
                BUILD_LIBRARY_FOR_DISTRIBUTION = YES;
                SWIFT_SERIALIZE_DEBUGGING_OPTIONS = NO;
                OTHER_LIBTOOLFLAGS = ("$(inherited)", "${engine}");
                SWIFT_INCLUDE_PATHS = ("$(inherited)", "${fontHeaders}");
                OTHER_LDFLAGS = ("$(inherited)", "${engine}", "-ObjC", "-liconv", "-lresolv");`);
pbx = pbx.replaceAll('PRODUCT_NAME = "$(TARGET_NAME:c99extidentifier)";', 'PRODUCT_NAME = MasonCore;');
pbx = pbx.replaceAll('PRODUCT_BUNDLE_IDENTIFIER = org.nativescript.mason.Mason;', 'PRODUCT_BUNDLE_IDENTIFIER = org.nativescript.mason.MasonCore;');
pbx = pbx.replaceAll('Mason.framework', 'MasonCore.framework');
if (signedTests) pbx = projectIosDeviceTestHost(pbx);
write('Mason.xcodeproj/project.pbxproj', pbx);
for (const name of ['xcshareddata/xcschemes/Mason.xcscheme', 'project.xcworkspace/contents.xcworkspacedata', 'project.xcworkspace/xcshareddata/swiftpm/Package.resolved']) {
  const filename = resolve(project, name);
  mkdirSync(dirname(filename), { recursive: true });
  const original = readFileSync(resolve(originalProject, name), 'utf8');
  if (name.endsWith('Package.resolved')) {
    const lock = JSON.parse(original);
    const fontManager = lock.pins.find(({ identity }) => identity === 'font-manager');
    if (!fontManager || fontManagerVersion !== '1.0.20') throw new Error('Review the independent Core FontManager pin.');
    fontManager.state = { revision: '7d8c22f131be27658997e4a3dc0b35d364ee8054', version: fontManagerVersion };
    writeFileSync(filename, JSON.stringify(lock, null, 2) + '\n');
  } else {
    writeFileSync(filename, original.replaceAll('Mason.framework', 'MasonCore.framework'));
  }
}

// The original shell phase invokes this script as an executable.
const chmod = spawnSync('chmod', ['+x', resolve(stage, 'pre-build.sh')], { stdio: 'inherit' });
if (chmod.error) throw chmod.error;
if (chmod.status !== 0) process.exit(chmod.status ?? 1);
const args = [
  '-project', project, '-scheme', 'Mason', '-configuration', tests ? 'Debug' : 'Release',
  '-sdk', sdk, '-destination', signedTests ? `platform=iOS,id=${physicalDevice}` : device ? 'generic/platform=iOS' : 'generic/platform=iOS Simulator',
  '-derivedDataPath', derived,
  '-clonedSourcePackagesDirPath', resolve(workspaceRoot, 'tmp/mason-core-ios-packages'),
  '-disableAutomaticPackageResolution', '-onlyUsePackageVersionsFromResolvedFile',
  'ENABLE_CODE_COVERAGE=NO', 'CLANG_COVERAGE_MAPPING=NO',
  'ARCHS=arm64', 'ONLY_ACTIVE_ARCH=YES', `CODE_SIGNING_ALLOWED=${signedTests ? 'YES' : 'NO'}`,
  ...(signedTests ? [`DEVELOPMENT_TEAM=${signingTeam}`, 'CODE_SIGN_STYLE=Automatic'] : []),
  ...(signedTests && process.env.MASON_CORE_IOS_PROVISIONING_UPDATES === '1' ? ['-allowProvisioningUpdates'] : []),
  tests ? 'build-for-testing' : 'build',
];
if (!existsSync(fontHeaders)) {
  const resolution = spawnSync('xcodebuild', [...args.slice(0, -1), '-resolvePackageDependencies'], { cwd: workspaceRoot, stdio: 'inherit' });
  if (resolution.error) throw resolution.error;
  if (resolution.status !== 0) process.exit(resolution.status ?? 1);
  if (!existsSync(fontHeaders)) throw new Error('Pinned FontManager package did not provide its native headers.');
}
const result = spawnSync('xcodebuild', args, { cwd: workspaceRoot, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const configuration = tests ? 'Debug' : 'Release';
const products = resolve(derived, 'Build/Products', `${configuration}-${sdk}`);
const output = resolve(workspaceRoot, 'dist/native/mason-core/ios-host', ...(device ? ['device'] : []), configuration.toLowerCase());
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(resolve(products, 'MasonCore.framework'), resolve(output, 'MasonCore.framework'), { recursive: true });
// Native SDK clients link the same external library as the NativeScript plugin.
// This SDK-only copy is not included in the npm plugin.
mkdirSync(resolve(output, 'dependencies/FontManager'), { recursive: true });
copyFileSync(resolve(fontHeaders, '../libFontManager.a'), resolve(output, 'dependencies/FontManager/libFontManager.a'));
// SwiftPM resource bundles are siblings of the framework in Xcode's products.
// Export them explicitly so consumers never reach back into our build tree.
const resourceBundles = readdirSync(products).filter((name) => name.endsWith('.bundle')).sort();
if (!resourceBundles.includes('SDWebImage_SDWebImage.bundle')) throw new Error('Missing SDWebImage resource bundle.');
for (const name of resourceBundles) cpSync(resolve(products, name), resolve(output, 'resources', name), { recursive: true });
const include = resolve(output, 'include');
mkdirSync(include, { recursive: true });
const headerFilter = (filename) => statSync(filename).isDirectory() || filename.endsWith('.h');
cpSync(fontHeaders, resolve(include, 'FontManager'), { recursive: true, dereference: true, filter: headerFilter });
cpSync(resolve(workspaceRoot, 'tmp/mason-core-ios-packages/checkouts/SDWebImage/SDWebImage/include/SDWebImage'), resolve(include, 'SDWebImage'), { recursive: true, dereference: true, filter: headerFilter });
writeFileSync(resolve(include, 'module.modulemap'), `module FontManager { umbrella "FontManager" export * module * { export * } }
module SDWebImage { umbrella "SDWebImage" export * module * { export * } }
`);
copyFileSync(resolve(workspaceRoot, 'LICENSE'), resolve(output, 'LICENSE'));
copyFileSync(resolve(workspaceRoot, 'LICENSE-LISSE'), resolve(output, 'LICENSE-LISSE'));
for (const [checkout, name] of [['font-manager', 'FontManager'], ['SDWebImage', 'SDWebImage']]) {
  copyFileSync(resolve(workspaceRoot, 'tmp/mason-core-ios-packages/checkouts', checkout, 'LICENSE'), resolve(output, `${name}.LICENSE`));
}
copyFileSync(resolve(project, 'project.xcworkspace/xcshareddata/swiftpm/Package.resolved'), resolve(output, 'Package.resolved'));
const hash = (filename) => createHash('sha256').update(readFileSync(filename)).digest('hex');
const sources = iosHostFiles.map((name) => ({
  name, originalSha256: hash(nativeSource('ios', name)), projectedSha256: hash(resolve(stage, 'Mason', name)),
}));
const manifest = {
  platform: device ? 'iOS' : 'iOS Simulator', architecture: 'arm64', configuration,
  linkage: 'static', sharedNativeDependencies: ['FontManager'],
  qualification: 'Core-only native framework build; native client verification and target-specific application execution are separate checks.',
  nativeFrameworkSha256: hash(resolve(output, 'MasonCore.framework/MasonCore')),
  engineSha256: hash(engine), dependencyLockSha256: hash(resolve(output, 'Package.resolved')),
  retainedDependencies: ['FontManager', 'SDWebImage'],
  resourceBundles,
  sources,
};
writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(tests ? 'Built the core-only iOS foreign-view test bundle; execution is still required.' : `Compiled core-only ${device ? 'iOS device' : 'iOS simulator'} host; target-specific consumer qualification is separate.`);

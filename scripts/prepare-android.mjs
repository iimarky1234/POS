import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distIndex = path.join(root, 'dist', 'index.html');
const androidDir = path.join(root, 'android');
const capBin = path.resolve(root, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const buildGradlePath = path.join(androidDir, 'app', 'build.gradle');
const packageJsonPath = path.join(root, 'package.json');

if (!fs.existsSync(distIndex)) {
  throw new Error('dist/index.html not found. Run "npm run build:client" first.');
}

const addedAndroid = !fs.existsSync(androidDir);
if (addedAndroid) {
  execFileSync(process.execPath, [capBin, 'add', 'android'], { cwd: root, stdio: 'inherit' });
}

execFileSync(process.execPath, [capBin, 'sync', 'android'], { cwd: root, stdio: 'inherit' });

const iconSourceResDir = path.join(root, 'build', 'android', 'res');
const androidResDir = path.join(androidDir, 'app', 'src', 'main', 'res');
let copiedIcons = 0;
if (fs.existsSync(iconSourceResDir)) {
  const entries = fs.readdirSync(iconSourceResDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('mipmap-')) continue;
    const srcDir = path.join(iconSourceResDir, entry.name);
    const dstDir = path.join(androidResDir, entry.name);
    fs.mkdirSync(dstDir, { recursive: true });
    for (const file of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      fs.copyFileSync(path.join(srcDir, file.name), path.join(dstDir, file.name));
      copiedIcons += 1;
    }
  }
}

const launcherBgPath = path.join(androidResDir, 'values', 'ic_launcher_background.xml');
fs.mkdirSync(path.dirname(launcherBgPath), { recursive: true });
const whiteBgXml = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`;
if (fs.existsSync(launcherBgPath)) {
  const existing = fs.readFileSync(launcherBgPath, 'utf8');
  const bgColorPattern = /(<color\s+name="ic_launcher_background">)[^<]*(<\/color>)/;
  const updated = bgColorPattern.test(existing)
    ? existing.replace(bgColorPattern, '$1#FFFFFF$2')
    : whiteBgXml;
  if (updated !== existing) {
    fs.writeFileSync(launcherBgPath, updated, 'utf8');
  }
} else {
  fs.writeFileSync(launcherBgPath, whiteBgXml, 'utf8');
}

const manifest = fs.readFileSync(manifestPath, 'utf8');
const manifestEol = manifest.includes('\r\n') ? '\r\n' : '\n';
let patchedManifest = manifest;
let cleartextStatus = 'already present';
if (!patchedManifest.includes('android:usesCleartextTraffic')) {
  const appTagPattern = /<application\b([^>]*)>/;
  if (!appTagPattern.test(patchedManifest)) {
    throw new Error(`Could not find <application> tag in ${manifestPath}`);
  }
  patchedManifest = patchedManifest.replace(appTagPattern, (_match, attrs) => {
    if (attrs.includes(manifestEol)) {
      const indentMatch = attrs.match(/(?:\r?\n)([ \t]+)android:/);
      const indent = indentMatch ? indentMatch[1] : '        ';
      return `<application${attrs}${manifestEol}${indent}android:usesCleartextTraffic="true">`;
    }
    return `<application${attrs} android:usesCleartextTraffic="true">`;
  });
  cleartextStatus = 'injected';
}

const cameraAdditions = [];
if (!patchedManifest.includes('android.permission.CAMERA')) {
  cameraAdditions.push('    <uses-permission android:name="android.permission.CAMERA" />');
}
if (!patchedManifest.includes('android.hardware.camera')) {
  cameraAdditions.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}

let cameraStatus = 'already present';
if (cameraAdditions.length > 0) {
  if (!patchedManifest.includes('</manifest>')) {
    throw new Error(`Could not find </manifest> tag in ${manifestPath}`);
  }
  const block = cameraAdditions.join(manifestEol);
  patchedManifest = patchedManifest.replace(
    /[ \t]*<\/manifest>/,
    (closing) => `${manifestEol}${block}${manifestEol}${closing}`
  );
  cameraStatus = cameraAdditions.length === 2 ? 'injected' : 'updated';
}

if (patchedManifest !== manifest) {
  fs.writeFileSync(manifestPath, patchedManifest, 'utf8');
}

const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
const version = String(pkg.version ?? '0.0.0').trim();
const versionMatch = version.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
const major = Number(versionMatch?.[1] ?? 0);
const minor = Number(versionMatch?.[2] ?? 0);
const patch = Number(versionMatch?.[3] ?? 0);
const versionCode = Math.max(1, major * 10000 + minor * 100 + patch);

const buildGradle = fs.readFileSync(buildGradlePath, 'utf8');
const versionCodePattern = /\bversionCode\s+\d+/;
const versionNamePattern = /\bversionName\s+"[^"]*"/;
if (!versionCodePattern.test(buildGradle)) {
  throw new Error(`Could not find versionCode in ${buildGradlePath}`);
}
if (!versionNamePattern.test(buildGradle)) {
  throw new Error(`Could not find versionName in ${buildGradlePath}`);
}

const patchedGradle = buildGradle
  .replace(versionCodePattern, `versionCode ${versionCode}`)
  .replace(versionNamePattern, `versionName "${version}"`);

let gradleStatus = 'already up to date';
if (patchedGradle !== buildGradle) {
  fs.writeFileSync(buildGradlePath, patchedGradle, 'utf8');
  gradleStatus = 'updated';
}

console.log(
  `[prepare-android] ${addedAndroid ? 'added & synced' : 'synced'} android/ | icons=${copiedIcons} | cleartext=${cleartextStatus} | camera=${cameraStatus} | gradle=${gradleStatus} (versionName="${version}", versionCode=${versionCode})`
);

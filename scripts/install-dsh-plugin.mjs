import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const profileArgIdx = process.argv.indexOf('--profile');
const profileName = profileArgIdx >= 0 && process.argv[profileArgIdx + 1]
  ? process.argv[profileArgIdx + 1]
  : 'desktop';

const srcDir = path.resolve(__dirname, '..', 'dsh-plugin', 'dsh-murasa-notifier');
const profileDir = path.join(os.homedir(), '.dsh', 'profiles', profileName);
const localDir = path.join(profileDir, 'local-plugins', 'dsh-murasa-notifier');
const nmDir = path.join(profileDir, 'node_modules', 'dsh-murasa-notifier');
const pkgPath = path.join(profileDir, 'package.json');

if (!fs.existsSync(profileDir)) {
  console.error(`DeepSeek Harness profile not found at: ${profileDir}`);
  process.exit(1);
}

// Store durable local package copy (survives pnpm installs from DSH Plugin Market) + mirror into node_modules
fs.mkdirSync(localDir, { recursive: true });
fs.cpSync(srcDir, localDir, { recursive: true, force: true });
fs.mkdirSync(nmDir, { recursive: true });
fs.cpSync(srcDir, nmDir, { recursive: true, force: true });

if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.dependencies = pkg.dependencies || {};
  pkg.dependencies['dsh-murasa-notifier'] = 'file:./local-plugins/dsh-murasa-notifier';
  pkg.dsh = pkg.dsh || {};
  pkg.dsh.profile = pkg.dsh.profile || {};
  pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
  if (!pkg.dsh.profile.bundles.includes('dsh-murasa-notifier')) {
    pkg.dsh.profile.bundles.push('dsh-murasa-notifier');
  }
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

console.log(`Installed dsh-murasa-notifier plugin into DeepSeek Harness profile "${profileName}":\n  ${localDir}\n  ${nmDir}`);
console.log('Restart DeepSeek Harness to activate.');

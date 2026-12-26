import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(__dirname, '..', 'antigravity-plugin', 'captain-murasa-notifier');
const dst = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'captain-murasa-notifier');

fs.mkdirSync(dst, { recursive: true });
fs.cpSync(src, dst, { recursive: true, force: true });
console.log(`Installed captain-murasa-notifier plugin to:\n  ${dst}`);

// usage: npm run genkey                 -> new admin key
//        npm run genkey -- user vip-1   -> new normal key with label "vip-1"
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'keys.json');
const role = process.argv[2] === 'user' ? 'user' : 'admin';
const label = process.argv[3] || role;

const key = 'noir-' + crypto.randomBytes(16).toString('hex');
const hash = crypto.createHash('sha256').update(key).digest('hex');
let db = {};
if (fs.existsSync(file)) {
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { db = {}; }
}
db[hash] = { label, role, active: true };
fs.writeFileSync(file, JSON.stringify(db, null, 2), 'utf8');

console.log(`\nNew ${role} key (label: ${label}):\n\n  ${key}\n\nSaved to: ${file}\nRestart is NOT needed.\n`);

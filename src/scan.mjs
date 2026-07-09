// scan.mjs — find + read local project config files. NO network, NO DB.
// Everything is optional: missing files are simply absent from the result.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ENV_FILES = ['.env', '.env.local'];
const PLAIN_FILES = ['schema.prisma', 'package.json', 'vercel.json', 'netlify.toml'];

// Tiny .env parser (zero deps). Handles `export KEY=`, quotes, comments, blanks.
// Splits on the first `=` only, so URLs containing `=` in the query survive.
export function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

// Locate drizzle.config.{ts,js,mjs,cjs,json,...} without a glob dependency.
function findDrizzleConfig(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  return entries.find((f) => /^drizzle\.config\.[a-z0-9]+$/i.test(f)) || null;
}

function safeRead(path) {
  try {
    if (!existsSync(path)) return null;
    if (!statSync(path).isFile()) return null;
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// Returns { dir, files: {name: content}, env: {KEY: VALUE}, envSources: {KEY: file},
//           drizzleConfigName, pkg }
export function scan(dir) {
  const files = {};
  const env = {};
  const envSources = {};

  for (const name of ENV_FILES) {
    const content = safeRead(join(dir, name));
    if (content == null) continue;
    files[name] = content;
    const parsed = parseEnv(content);
    for (const [k, v] of Object.entries(parsed)) {
      // First file to define a key wins (.env before .env.local in list order).
      if (!(k in env)) {
        env[k] = v;
        envSources[k] = name;
      }
    }
  }

  for (const name of PLAIN_FILES) {
    const content = safeRead(join(dir, name));
    if (content != null) files[name] = content;
  }

  const drizzleConfigName = findDrizzleConfig(dir);
  if (drizzleConfigName) {
    const content = safeRead(join(dir, drizzleConfigName));
    if (content != null) files[drizzleConfigName] = content;
  }

  let pkg = null;
  if (files['package.json']) {
    try {
      pkg = JSON.parse(files['package.json']);
    } catch {
      pkg = null; // malformed package.json → treated as absent for dep detection
    }
  }

  return { dir, files, env, envSources, drizzleConfigName, pkg };
}

// detect.mjs — host fingerprints, URL parsing, ORM detection. Pure static, no I/O.

// Tolerant Postgres URL parser. Deliberately regex-based (not `new URL`) so that
// passwords with special characters can't throw, and so we never need to decode
// or retain credentials — we only keep host / port / query.
export function parsePgUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.match(
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^@/]*@)?([^:/?#\s]+)(?::(\d+))?(?:\/[^?#]*)?(?:\?([^#\s]*))?/
  );
  if (!m) return null;
  const host = m[1];
  const port = m[2] ? Number(m[2]) : null;
  const queryString = m[3] || '';
  const query = {};
  if (queryString) {
    for (const pair of queryString.split('&')) {
      if (!pair) continue;
      const i = pair.indexOf('=');
      const k = i === -1 ? pair : pair.slice(0, i);
      const v = i === -1 ? '' : pair.slice(i + 1);
      query[k.toLowerCase()] = v;
    }
  }
  return {
    raw,
    host,
    port,
    queryString,
    query,
    fingerprint: fingerprintHost(host, port),
  };
}

// Classify a host/port into a provider + connection kind using the static anchors
// from the research. `kind`: 'pooler-txn' | 'pooler-session' | 'direct' | 'pooled' | null
export function fingerprintHost(host, port) {
  const h = (host || '').toLowerCase();
  const fp = {
    provider: 'other',
    kind: null,
    isPooler: false,
    isTransactionPooler: false,
  };
  if (!h) return fp;

  // --- Supabase ---
  if (h.endsWith('.pooler.supabase.com')) {
    fp.provider = 'supabase';
    fp.isPooler = true;
    if (port === 6543) {
      fp.kind = 'pooler-txn';
      fp.isTransactionPooler = true;
    } else if (port === 5432) {
      fp.kind = 'pooler-session';
    } else {
      // Unknown port on a pooler host — treat as transaction pooler (default 6543).
      fp.kind = 'pooler-txn';
      fp.isTransactionPooler = true;
    }
    return fp;
  }
  if (/^db\.[a-z0-9]+\.supabase\.co$/.test(h)) {
    fp.provider = 'supabase';
    fp.kind = 'direct';
    return fp;
  }
  if (h.endsWith('.supabase.co') || h.endsWith('.supabase.com')) {
    fp.provider = 'supabase';
    fp.kind = h.includes('pooler') ? 'pooled' : 'direct';
    fp.isPooler = h.includes('pooler');
    return fp;
  }

  // --- Neon ---
  if (h.endsWith('.neon.tech') || h.includes('neon.tech')) {
    fp.provider = 'neon';
    if (h.includes('-pooler')) {
      fp.kind = 'pooled';
      fp.isPooler = true;
      fp.isTransactionPooler = true; // Neon pooled endpoint is PgBouncer (transaction).
    } else {
      fp.kind = 'direct';
    }
    return fp;
  }

  return fp;
}

// ORM detection. Prisma if schema.prisma OR @prisma/client / prisma dep.
// Drizzle if drizzle-orm dep OR a drizzle.config.* file.
export function detectOrm(scanResult) {
  const deps = collectDeps(scanResult.pkg);
  const prisma =
    !!scanResult.files['schema.prisma'] ||
    'prisma' in deps ||
    '@prisma/client' in deps;
  const drizzle = 'drizzle-orm' in deps || !!scanResult.drizzleConfigName;
  return { prisma, drizzle };
}

export function collectDeps(pkg) {
  if (!pkg) return {};
  return {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}),
    ...(pkg.peerDependencies || {}),
  };
}

// Parse the Prisma `datasource` block for env var names behind url / directUrl.
// Returns { urlEnv, directUrlEnv, hasDirectUrl } or null if no datasource block.
export function parsePrismaDatasource(prismaText) {
  if (!prismaText) return null;
  const block = prismaText.match(/datasource\s+\w+\s*\{([\s\S]*?)\}/);
  if (!block) return null;
  const body = block[1];
  const urlMatch = body.match(/(?:^|\n)\s*url\s*=\s*env\(\s*["']([^"']+)["']\s*\)/);
  const directMatch = body.match(
    /(?:^|\n)\s*directUrl\s*=\s*env\(\s*["']([^"']+)["']\s*\)/
  );
  return {
    urlEnv: urlMatch ? urlMatch[1] : null,
    directUrlEnv: directMatch ? directMatch[1] : null,
    hasDirectUrl: !!directMatch,
  };
}

// Detect serverless deployment markers (files or deps).
export function detectServerless(scanResult) {
  const markers = [];
  if (scanResult.files['vercel.json']) markers.push('vercel.json');
  if (scanResult.files['netlify.toml']) markers.push('netlify.toml');
  const deps = collectDeps(scanResult.pkg);
  for (const name of Object.keys(deps)) {
    if (name.startsWith('@vercel/')) markers.push(`dep:${name}`);
  }
  if ('next' in deps) markers.push('dep:next');
  return markers;
}

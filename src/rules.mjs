// rules.mjs — R1..R4. Each rule returns a finding or null (not applicable).
// Levels: 'error' | 'warn' | 'info' | 'pass'. Honesty rule: never emit 'pass'
// for anything we cannot verify statically (Drizzle prepare:false, the actual
// connection_limit value). Those become 'warn' / "confirm manually".
import {
  parsePgUrl,
  parsePrismaDatasource,
  detectOrm,
  detectServerless,
} from './detect.mjs';

const DOCS = {
  R1: 'https://www.npmjs.com/package/pg-serverless-doctor#r1',
  R2: 'https://www.npmjs.com/package/pg-serverless-doctor#r2',
  R3: 'https://www.npmjs.com/package/pg-serverless-doctor#r3',
  R4: 'https://www.npmjs.com/package/pg-serverless-doctor#r4',
};

const HEDGE =
  'If you are on PgBouncer >=1.21 / newer Supavisor (prepared statements supported), ' +
  'you may instead need to REMOVE pgbouncer=true — version-dependent, not statically checkable.';

// Build the shared analysis context once.
export function buildContext(scanResult) {
  const orm = detectOrm(scanResult);
  const serverless = detectServerless(scanResult);
  const datasource = parsePrismaDatasource(scanResult.files['schema.prisma']);

  const databaseUrl = parsePgUrl(scanResult.env.DATABASE_URL);
  const directUrl = parsePgUrl(scanResult.env.DIRECT_URL);

  // Resolve the URL that the Prisma datasource `url` points at, via env.
  let prismaUrl = null;
  if (datasource && datasource.urlEnv) {
    prismaUrl = parsePgUrl(scanResult.env[datasource.urlEnv]);
  }

  return { scanResult, orm, serverless, datasource, databaseUrl, directUrl, prismaUrl };
}

export function runRules(ctx) {
  const findings = [];
  for (const rule of [R1, R2, R3, R4]) {
    const f = rule(ctx);
    if (f) findings.push(f);
  }
  return findings;
}

// R1 — Transaction pooler without prepared-statement handling.
function R1(ctx) {
  const url = ctx.databaseUrl;
  if (!url || !url.fingerprint.isTransactionPooler) return null;

  const where = `.env DATABASE_URL → ${url.host}${url.port ? ':' + url.port : ''}`;
  const hasPgbouncer = url.query.pgbouncer === 'true';

  if (ctx.orm.prisma) {
    if (!hasPgbouncer) {
      return {
        id: 'R1',
        level: 'error',
        title: 'transaction pooler without pgbouncer=true',
        where,
        fix:
          'Prisma over a transaction pooler must disable prepared statements: append ' +
          '`?pgbouncer=true` to DATABASE_URL. ' +
          HEDGE,
        docs: DOCS.R1,
      };
    }
    return {
      id: 'R1',
      level: 'pass',
      title: 'transaction pooler + pgbouncer=true set',
      where,
      fix: HEDGE,
      docs: DOCS.R1,
    };
  }

  if (ctx.orm.drizzle) {
    return {
      id: 'R1',
      level: 'warn',
      title: 'pooler detected; confirm prepare:false in client code',
      where,
      fix:
        'Drizzle over a transaction pooler needs `postgres(url, { prepare: false })` ' +
        '(postgres.js) — this lives in runtime client code and is NOT visible to a static ' +
        'check, so confirm it manually. ' +
        HEDGE,
      docs: DOCS.R1,
    };
  }

  // Pooler in use but ORM unknown.
  return {
    id: 'R1',
    level: 'warn',
    title: 'transaction pooler detected; prepared statements must be disabled',
    where,
    fix:
      'Disable prepared statements for this transaction pooler (Prisma: `?pgbouncer=true`; ' +
      'postgres.js: `{ prepare: false }`). ' +
      HEDGE,
    docs: DOCS.R1,
  };
}

// R2 — Prisma migrations through the pooler, no directUrl.
function R2(ctx) {
  if (!ctx.orm.prisma || !ctx.datasource) return null;
  const url = ctx.prismaUrl;
  if (!url || !url.fingerprint.isPooler) return null;

  const where = `schema.prisma datasource url (${url.host})`;
  const hasDirectInSchema = ctx.datasource.hasDirectUrl;
  const hasDirectInEnv = !!ctx.scanResult.env.DIRECT_URL;

  if (hasDirectInSchema && hasDirectInEnv) {
    return {
      id: 'R2',
      level: 'pass',
      title: 'pooled url + directUrl configured for migrations',
      where,
      fix: '',
      docs: DOCS.R2,
    };
  }

  const missing = [];
  if (!hasDirectInSchema) missing.push('`directUrl = env("DIRECT_URL")` in schema.prisma');
  if (!hasDirectInEnv) missing.push('`DIRECT_URL` in your .env');

  return {
    id: 'R2',
    level: 'error',
    title: 'pooled url for migrations, DIRECT_URL missing',
    where,
    fix:
      'migrate / db pull / introspection break through a transaction pooler. Add a direct ' +
      'connection (host :5432, no pooler): set ' +
      missing.join(' and ') +
      '.',
    docs: DOCS.R2,
  };
}

// R3 — Serverless + direct connection, no connection_limit.
function R3(ctx) {
  const url = ctx.databaseUrl;
  if (!url || url.fingerprint.kind !== 'direct') return null;
  if (ctx.serverless.length === 0) return null;

  const where = `.env DATABASE_URL → ${url.host}${url.port ? ':' + url.port : ''} (serverless: ${ctx.serverless.join(', ')})`;
  const hasLimit = 'connection_limit' in url.query;

  if (hasLimit) {
    return {
      id: 'R3',
      level: 'pass',
      title: 'direct connection on serverless with connection_limit set',
      where,
      fix: 'Value not statically verified — confirm connection_limit fits your provider budget.',
      docs: DOCS.R3,
    };
  }

  return {
    id: 'R3',
    level: 'warn',
    title: 'serverless + direct connection, no connection_limit',
    where,
    fix:
      'Each serverless invocation opens its own connection → risk of `FATAL: too many ' +
      'connections` / Prisma `P2024`. Use the pooler endpoint, or add `?connection_limit=1` ' +
      'to DATABASE_URL.',
    docs: DOCS.R3,
  };
}

// R4 (optional, INFO) — Neon direct host without sslmode/connect_timeout.
function R4(ctx) {
  const url = ctx.databaseUrl;
  if (!url || url.fingerprint.provider !== 'neon' || url.fingerprint.kind !== 'direct') {
    return null;
  }

  const where = `.env DATABASE_URL → ${url.host}`;
  const hasSsl = (url.query.sslmode || '').toLowerCase() === 'require';
  const hasTimeout = 'connect_timeout' in url.query;

  if (hasSsl && hasTimeout) {
    return {
      id: 'R4',
      level: 'pass',
      title: 'neon direct: sslmode + connect_timeout set',
      where,
      fix: '',
      docs: DOCS.R4,
    };
  }

  const missing = [];
  if (!hasSsl) missing.push('sslmode=require');
  if (!hasTimeout) missing.push('connect_timeout=15');

  return {
    id: 'R4',
    level: 'info',
    title: 'neon direct: missing ' + missing.join(' / '),
    where,
    fix: 'Append `?' + missing.join('&') + '` to DATABASE_URL for reliable cold-start connects.',
    docs: DOCS.R4,
  };
}

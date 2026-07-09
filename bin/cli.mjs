#!/usr/bin/env node
// pg-serverless-doctor — static diagnostics for serverless Postgres config.
// Trust barrier zero: reads local files only. No network, no DB, no credentials.
import { resolve } from 'node:path';
import { scan } from '../src/scan.mjs';
import { buildContext, runRules } from '../src/rules.mjs';
import { reportHuman, reportJson, exitCode } from '../src/report.mjs';

const HELP = `pg-serverless-doctor v0.1.0

Statically diagnoses serverless Postgres connection/pooling misconfigs.
Reads local config files only — NO network, NO database connection, NO credentials sent.

USAGE
  npx pg-serverless-doctor [path] [options]

ARGS
  path            Project directory to scan (default: current directory)

OPTIONS
  --json          Machine-readable output for CI
  -h, --help      Show this help

SCANS (all optional)
  .env  .env.local  schema.prisma  drizzle.config.*  package.json  vercel.json  netlify.toml

RULES
  R1  transaction pooler without pgbouncer=true / prepare:false   (ERROR / WARN)
  R2  Prisma pooled url for migrations, DIRECT_URL missing        (ERROR)
  R3  serverless + direct connection, no connection_limit         (WARN)
  R4  Neon direct host without sslmode / connect_timeout          (INFO)

EXIT CODE  non-zero if any ERROR is found.
`;

function parseArgs(argv) {
  const opts = { json: false, help: false, path: null };
  for (const arg of argv) {
    if (arg === '--json') opts.json = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\n`);
      process.exit(2);
    } else if (opts.path == null) opts.path = arg;
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }

  const dir = resolve(opts.path || process.cwd());
  const scanResult = scan(dir);
  const ctx = buildContext(scanResult);
  const findings = runRules(ctx);

  if (opts.json) {
    process.stdout.write(reportJson(ctx, findings) + '\n');
  } else {
    process.stdout.write(reportHuman(ctx, findings) + '\n');
  }

  process.exit(exitCode(findings));
}

main();

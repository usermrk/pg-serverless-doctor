// report.mjs — human + JSON output. Tiny zero-dep ANSI color helper.

const WAITLIST = 'https://github.com/usermrk/pg-serverless-doctor/discussions';

const useColor =
  process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';

function paint(code, s) {
  return useColor ? `\x1b[${code}m${s}\x1b[0m` : s;
}
const c = {
  red: (s) => paint('31', s),
  yellow: (s) => paint('33', s),
  blue: (s) => paint('34', s),
  green: (s) => paint('32', s),
  gray: (s) => paint('90', s),
  bold: (s) => paint('1', s),
};

const LEVEL = {
  error: { symbol: '✖', color: c.red, label: 'ERROR' }, // ✖
  warn: { symbol: '⚠', color: c.yellow, label: 'WARN' }, // ⚠
  info: { symbol: 'ℹ', color: c.blue, label: 'INFO' }, // ℹ
  pass: { symbol: '✓', color: c.green, label: 'PASS' }, // ✓
};

export function countLevels(findings) {
  const counts = { error: 0, warn: 0, info: 0, pass: 0 };
  for (const f of findings) counts[f.level] = (counts[f.level] || 0) + 1;
  return counts;
}

export function reportHuman(ctx, findings) {
  const lines = [];
  lines.push(
    c.bold('🔎 pg-serverless-doctor') +
      c.gray('  (static scan — no DB connection, no credentials sent)')
  );

  const scanned = Object.keys(ctx.scanResult.files);
  lines.push(
    c.gray('   scanned: ' + (scanned.length ? scanned.join(', ') : '(no config files found)'))
  );
  const orm = [];
  if (ctx.orm.prisma) orm.push('Prisma');
  if (ctx.orm.drizzle) orm.push('Drizzle');
  lines.push(c.gray('   orm: ' + (orm.length ? orm.join(' + ') : 'none detected')));
  lines.push('');

  if (findings.length === 0) {
    lines.push(c.gray('   No applicable rules fired. Nothing to diagnose from these files.'));
  }

  for (const f of findings) {
    const meta = LEVEL[f.level];
    const idTitle = `${meta.label.padEnd(5)} ${f.id}  ${f.title}`;
    lines.push(`${meta.color(meta.symbol)} ${meta.color(idTitle)}`);
    lines.push(c.gray(`      where: ${f.where}`));
    if (f.fix) {
      const label = f.level === 'pass' ? 'Note:' : 'Fix:';
      lines.push(`      ${c.bold(label)} ${f.fix}`);
    }
    if (f.docs) lines.push(c.gray(`      docs: ${f.docs}`));
    lines.push('');
  }

  const counts = countLevels(findings);
  const summary =
    `${counts.error} error${counts.error === 1 ? '' : 's'}, ` +
    `${counts.warn} warning${counts.warn === 1 ? '' : 's'}, ` +
    `${counts.info} info, ${counts.pass} pass`;
  lines.push(c.bold(summary));
  lines.push('');
  lines.push(
    c.gray('Full fixes + provider×runtime templates → Pro pack waitlist: ') + WAITLIST
  );

  return lines.join('\n');
}

export function reportJson(ctx, findings) {
  const counts = countLevels(findings);
  return JSON.stringify(
    {
      tool: 'pg-serverless-doctor',
      version: '0.1.0',
      dir: ctx.scanResult.dir,
      scanned: Object.keys(ctx.scanResult.files),
      orm: ctx.orm,
      serverlessMarkers: ctx.serverless,
      findings: findings.map((f) => ({
        id: f.id,
        level: f.level,
        title: f.title,
        where: f.where,
        fix: f.fix,
        docs: f.docs,
      })),
      summary: counts,
      waitlist: WAITLIST,
    },
    null,
    2
  );
}

// Exit code: non-zero if any ERROR present.
export function exitCode(findings) {
  return findings.some((f) => f.level === 'error') ? 1 : 0;
}

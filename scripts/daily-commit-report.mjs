#!/usr/bin/env node
// Report per-day quality commit counts for the issue #141 tracking window.
// This is a reporting tool only: it never creates commits.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const qualityScript = path.join(scriptDir, 'commit-quality.sh');
const defaultYear = new Date().getUTCFullYear();

let year = defaultYear;
let rev = 'HEAD';

function usage() {
  console.log('Usage: node scripts/daily-commit-report.mjs [--year YYYY] [--rev REV]');
}

for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg === '--year' || arg === '--rev') {
    const value = process.argv[i + 1];
    if (!value) {
      console.error(`Missing value for ${arg}`);
      usage();
      process.exit(2);
    }
    i += 1;
    if (arg === '--year') {
      year = value;
    } else {
      rev = value;
    }
  } else if (arg === '--help' || arg === '-h') {
    usage();
    process.exit(0);
  } else {
    console.error(`Unknown argument: ${arg}`);
    usage();
    process.exit(2);
  }
}

if (!/^\d{4}$/.test(String(year))) {
  console.error(`Invalid year: ${year}`);
  process.exit(2);
}

function git(args, options = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

function nextDay(dateString) {
  const [y, m, d] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + 1));
  return date.toISOString().slice(0, 10);
}

function commitSubject(sha) {
  return git(['log', '-1', '--format=%s', sha]).trim();
}

function isQualityCommit(sha) {
  const result = spawnSync('bash', [qualityScript, '--commit', sha], {
    encoding: 'utf8',
  });
  return { ok: result.status === 0, output: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}

let headSha;
try {
  headSha = git(['rev-parse', '--verify', `${rev}^{commit}`]).trim();
} catch {
  console.error(`Cannot resolve rev '${rev}'. Nothing to report.`);
  process.exit(1);
}

const dates = [`${year}-12-18`, `${year}-12-19`, `${year}-12-20`];
console.log(`Quality commit report for ${rev} (${headSha.slice(0, 7)}), target: 5/day`);
console.log('Merge commits are excluded and never counted.\n');

let allPassed = true;
for (const date of dates) {
  const end = nextDay(date);
  const hashes = git([
    'log',
    '--no-merges',
    `--since=${date}T00:00:00Z`,
    `--until=${end}T00:00:00Z`,
    '--format=%H',
    headSha,
  ])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const quality = [];
  const rejected = [];
  for (const sha of hashes) {
    const result = isQualityCommit(sha);
    if (result.ok) {
      quality.push({ sha, subject: commitSubject(sha) });
    } else {
      rejected.push({ sha, subject: commitSubject(sha), reason: result.output });
    }
  }

  const status = quality.length >= 5 ? 'PASS' : 'NEEDS WORK';
  if (quality.length < 5) {
    allPassed = false;
  }
  console.log(`${date}: ${quality.length} quality commit(s) - ${status}`);
  for (const item of quality) {
    console.log(`  counted  ${item.sha.slice(0, 7)} ${item.subject}`);
  }
  for (const item of rejected) {
    console.log(`  rejected ${item.sha.slice(0, 7)} ${item.subject}`);
    if (item.reason) {
      console.log(`           ${item.reason.split('\n').join('\n           ')}`);
    }
  }
}

process.exit(allPassed ? 0 : 1);

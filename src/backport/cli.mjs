#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs as nodeParseArgs } from 'node:util';
import { diffForBackport } from './diff.mjs';

const USAGE = 'Usage: ui-backport --before <expanded.design.json> --after <edited.design.json> --out <candidates.json>';

function readJson(p) {
  return JSON.parse(readFileSync(resolve(p), 'utf8').replace(/^\uFEFF/, ''));
}

export function parseCliArgs(argv) {
  const errors = [];
  try {
    const { values, positionals } = nodeParseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        before: { type: 'string' },
        after: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    if (positionals.length > 0) errors.push(`unexpected arguments: ${positionals.join(' ')}`);
    if (!values.help) {
      for (const r of ['before', 'after', 'out']) if (!values[r]) errors.push(`--${r} is required`);
    }
    return { ...values, errors };
  } catch (err) {
    return { help: false, errors: [err.message] };
  }
}

export function main(argv = process.argv.slice(2), options = {}) {
  const args = parseCliArgs(argv);
  if (args.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (args.errors.length) { process.stderr.write(`${args.errors.join('; ')}\n${USAGE}\n`); return 2; }
  const result = diffForBackport(readJson(args.before), readJson(args.after), options);
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(resolve(args.out), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify({ ok: true, deltaCount: result.deltaCount, out: resolve(args.out) }, null, 2)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`);
    process.exitCode = 1;
  }
}

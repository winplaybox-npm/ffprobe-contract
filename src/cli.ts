#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { formatText } from './format.js';
import { parseFfprobe } from './parse.js';
import type { MediaContract } from './types.js';
import { validate } from './validate.js';

const USAGE = `Usage: ffprobe-contract --contract <contract.json> [probe.json ...]   (reads stdin when no file or "-")

Produce probe JSON with: ffprobe -v error -print_format json -show_streams -show_format <media>

Options:
  --contract <file>   JSON media contract (required)
  --format text|json  Output format (default text)
  -h, --help

Exit codes: 0 all inputs satisfy the contract, 1 violations, 2 usage/parse error.
`;

export interface CliIo {
  out(s: string): void;
  err(s: string): void;
  stdin(): string;
}
const stdio: CliIo = {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
  stdin: () => readFileSync(0, 'utf8'),
};

export function main(argv: string[], io: CliIo = stdio): number {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { contract: { type: 'string' }, format: { type: 'string', default: 'text' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch (e) {
    io.err(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = args;
  if (values.help) {
    io.out(USAGE);
    return 0;
  }
  if (!values.contract || (values.format !== 'text' && values.format !== 'json')) {
    io.err(USAGE);
    return 2;
  }
  try {
    const contract = JSON.parse(readFileSync(values.contract, 'utf8')) as MediaContract;
    const inputs = positionals.length ? positionals : ['-'];
    const results = inputs.map((file) => {
      const raw = file === '-' ? io.stdin() : readFileSync(file, 'utf8');
      return { file: file === '-' ? 'stdin' : file, ...validate(parseFfprobe(raw), contract) };
    });
    if (values.format === 'json') io.out(`${JSON.stringify(results, null, 2)}\n`);
    else for (const r of results) io.out(formatText(r, r.file));
    return results.every((r) => r.ok) ? 0 : 1;
  } catch (e) {
    io.err(`ffprobe-contract: ${(e as Error).message}\n`);
    return 2;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) process.exitCode = main(process.argv.slice(2));

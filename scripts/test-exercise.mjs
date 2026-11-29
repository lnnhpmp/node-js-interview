#!/usr/bin/env node
/**
 * Run the tests for one exercise.
 *
 *   npm run test:ex -- 01              # your tests (starter.test.ts)
 *   npm run test:ex -- 01 --solution   # reference tests against the solution
 *   npm run test:ex -- 01 --watch
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const id = args.find((a) => /^\d+$/.test(a));
const root = join(import.meta.dirname, '..', 'src', 'exercises');
const folder = id && readdirSync(root).find((name) => name.startsWith(id.padStart(2, '0')));

if (!folder) {
  console.error('Usage: npm run test:ex -- <exercise number> [--solution] [--watch]');
  process.exit(1);
}

const file = join(root, folder, args.includes('--solution') ? 'solution.test.ts' : 'starter.test.ts');
const flags = ['--test', ...(args.includes('--watch') ? ['--watch'] : []), file];
const result = spawnSync('npx', ['tsx', ...flags], { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status ?? 1);

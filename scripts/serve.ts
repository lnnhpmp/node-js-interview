/**
 * Run an exercise's API on a real port so you can curl it.
 *
 *   npm run serve -- 01              # your starter
 *   npm run serve -- 01 --solution   # reference solution
 *   npm run serve -- 01 --port 4000
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Router } from '../src/shared/http.ts';
import { listen } from '../src/shared/server.ts';

const args = process.argv.slice(2);
const id = args.find((a) => /^\d+$/.test(a));
const useSolution = args.includes('--solution');
const portFlag = args.indexOf('--port');
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : 3000;

const root = join(import.meta.dirname, '..', 'src', 'exercises');
const folder = readdirSync(root).find((name) => id !== undefined && name.startsWith(id.padStart(2, '0')));
if (!folder) {
  console.error(`Usage: npm run serve -- <exercise number> [--solution] [--port 3000]`);
  process.exit(1);
}

const file = join(root, folder, useSolution ? 'solution.ts' : 'starter.ts');
const mod = (await import(pathToFileURL(file).href)) as { createApp?: () => Router };
if (typeof mod.createApp !== 'function') {
  console.error(`${folder} does not export createApp(): it is a library exercise, use the tests.`);
  process.exit(1);
}

console.log(`Serving ${folder}/${useSolution ? 'solution' : 'starter'}.ts`);
listen(mod.createApp(), port);

// Packs this package, installs the tarball in an empty directory the way a
// user does, and speaks to the installed server over stdio. Run after
// `npm run build`: it packs the dist/ that is there.
//
// colregs and colregs-engine float on `#main` in package.json, so an install
// that resolved them itself would get upstream code this repo never tested.
// They ship inside the tarball instead (`bundleDependencies`); this checks
// that they do, and that the result starts and answers.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const npm = (args, cwd) =>
  execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'colregs-mcp-package-'));
try {
  npm(['pack', '--ignore-scripts', '--pack-destination', dir], root);
  const { version, bundleDependencies } = readJson(join(root, 'package.json'));
  writeFileSync(join(dir, 'package.json'), '{"name":"clean-install","version":"0.0.0"}\n');
  npm(['install', join(dir, `colregs-mcp-${version}.tgz`), '--no-audit', '--no-fund'], dir);

  const installed = readJson(join(dir, 'node_modules/.package-lock.json')).packages;
  const fetched = Object.keys(installed).filter((k) => installed[k].resolved?.startsWith('git'));
  if (fetched.length > 0) throw new Error(`fetched from git at install: ${fetched.join(', ')}`);

  const server = join(dir, 'node_modules/colregs-mcp');
  for (const name of bundleDependencies) {
    const shipped = readJson(join(server, 'node_modules', name, 'package.json')).version;
    const tested = readJson(join(root, 'node_modules', name, 'package.json')).version;
    if (shipped !== tested) throw new Error(`${name}: shipped ${shipped}, tested ${tested}`);
  }

  const client = new Client({ name: 'check-package', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(server, 'dist/cli.js')] }),
  );
  const fact = {
    'fact:propulsion': 'propulsion:sail',
    'fact:position': 'position:underway',
    'fact:making_way': true,
    'fact:length_m': 12,
  };
  for (const call of [
    { name: 'evaluate', arguments: { circumstances: { self: { fact } } } },
    { name: 'rule_text', arguments: { cite: '25(b)' } },
  ]) {
    const res = await client.callTool(call);
    if (res.isError) throw new Error(`${call.name}: ${JSON.stringify(res.content).slice(0, 400)}`);
  }
  await client.close();
  console.log(`colregs-mcp ${version}: clean install starts and answers`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

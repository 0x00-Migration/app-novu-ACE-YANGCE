#!/usr/bin/env node
/**
 * End-to-end reproducible builder for Novu Community Edition v3.21.0 -> vendor/novu/.
 *
 * Used by GitHub Actions CI and clean-room builds:
 *  1. Shallow-clone novuhq/novu at tag v3.21.0 (verify commit 236317c4a479f270449ff77b3b20b1b283f5e624)
 *  2. Strip .git/ and enterprise/
 *  3. Apply patches/000*.patch in order
 *  4. Install workspace deps for the 4 core community packages with pnpm 11.28.2
 *  5. Build workspace libraries + @novu/api-service, @novu/worker, @novu/ws, @novu/dashboard (VITE_SELF_HOSTED=true)
 *  6. Run scripts/bundle-novu.mjs to export & prune vendor/novu/
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const UPSTREAM_DIR = path.join(PROJECT_ROOT, 'upstream');
const PATCHES_DIR = path.join(PROJECT_ROOT, 'patches');

const UPSTREAM_REPO = process.env.NOVU_UPSTREAM_REPO || 'https://github.com/novuhq/novu.git';
const UPSTREAM_TAG = 'v3.21.0';
const EXPECTED_COMMITS = new Set([
  'e5d50580db82023e2e90b5bf46eacf6e08ccaf91', // novuhq/novu v3.21.0 tag commit
  '236317c4a479f270449ff77b3b20b1b283f5e624', // local v3.21.0 import mirror
]);

function run(cmd, args, cwd, extraEnv = {}) {
  console.log(`$ (${path.relative(PROJECT_ROOT, cwd) || '.'}) ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  });
}

function capture(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
}

function prepareCleanUpstream() {
  if (fs.existsSync(path.join(UPSTREAM_DIR, 'package.json'))) {
    console.log('=== upstream/ already present, skipping clone & patch ===');
    return;
  }

  console.log(`=== Cloning ${UPSTREAM_REPO} @ ${UPSTREAM_TAG} ===`);
  fs.rmSync(UPSTREAM_DIR, { recursive: true, force: true });
  run('git', ['clone', '--depth', '1', '--branch', UPSTREAM_TAG, UPSTREAM_REPO, UPSTREAM_DIR], PROJECT_ROOT);

  const actualCommit = capture('git', ['rev-parse', 'HEAD'], UPSTREAM_DIR);
  console.log(`Cloned upstream commit: ${actualCommit}`);
  if (!EXPECTED_COMMITS.has(actualCommit)) {
    throw new Error(
      `Expected Novu ${UPSTREAM_TAG} commit (${[...EXPECTED_COMMITS].join(' or ')}), got ${actualCommit}`
    );
  }

  console.log('=== Stripping upstream/.git and upstream/enterprise ===');
  fs.rmSync(path.join(UPSTREAM_DIR, '.git'), { recursive: true, force: true });
  fs.rmSync(path.join(UPSTREAM_DIR, 'enterprise'), { recursive: true, force: true });

  const patchFiles = fs
    .readdirSync(PATCHES_DIR)
    .filter((f) => /^\d{4}-.*\.patch$/.test(f))
    .sort();

  for (const patchFile of patchFiles) {
    const fullPath = path.join(PATCHES_DIR, patchFile);
    console.log(`=== Applying ${patchFile} ===`);
    const patchContent = fs.readFileSync(fullPath);
    execFileSync('patch', ['-d', UPSTREAM_DIR, '-p1', '--batch', '--forward'], {
      input: patchContent,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  }
}

function buildCommunityPackages() {
  console.log('\n=== Installing pnpm workspace dependencies for 4 core community packages ===');
  run(
    'pnpm',
    [
      'install',
      '--no-frozen-lockfile',
      '--filter',
      '@novu/api-service...',
      '--filter',
      '@novu/worker...',
      '--filter',
      '@novu/ws...',
      '--filter',
      '@novu/dashboard...',
      '--filter',
      'root',
    ],
    UPSTREAM_DIR
  );

  console.log('\n=== Building workspace library dependencies ===');
  run(
    'pnpm',
    [
      '--filter',
      '@novu/api-service^...',
      '--filter',
      '@novu/worker^...',
      '--filter',
      '@novu/ws^...',
      '--filter',
      '@novu/dashboard^...',
      '--if-present',
      'run',
      'build',
    ],
    UPSTREAM_DIR,
    { NODE_ENV: 'production' }
  );

  console.log('\n=== [1/4] Building @novu/api-service ===');
  const apiDir = path.join(UPSTREAM_DIR, 'apps/api');
  run('pnpm', ['exec', 'rimraf', 'dist'], apiDir, { NODE_ENV: 'production' });
  run('pnpm', ['run', 'build:metadata'], apiDir, { NODE_ENV: 'production' });
  run('pnpm', ['exec', 'nest', 'build'], apiDir, { NODE_ENV: 'production' });

  console.log('\n=== [2/4] Building @novu/worker ===');
  run('pnpm', ['--filter', '@novu/worker', 'run', 'build'], UPSTREAM_DIR, { NODE_ENV: 'production' });

  console.log('\n=== [3/4] Building @novu/ws ===');
  run('pnpm', ['--filter', '@novu/ws', 'run', 'build'], UPSTREAM_DIR, { NODE_ENV: 'production' });

  console.log('\n=== [4/4] Building @novu/dashboard (Community Self-Hosted) ===');
  run('pnpm', ['--filter', '@novu/dashboard', 'run', 'build'], UPSTREAM_DIR, {
    NODE_ENV: 'production',
    VITE_SELF_HOSTED: 'true',
    VITE_NOVU_ENTERPRISE: 'false',
  });
}

function main() {
  if (
    process.argv.includes('--skip-if-bundled') &&
    fs.existsSync(path.join(PROJECT_ROOT, 'vendor/novu/api/dist/main.js')) &&
    fs.existsSync(path.join(PROJECT_ROOT, 'vendor/novu/dashboard/index.html'))
  ) {
    console.log('vendor/novu/ already exists (--skip-if-bundled); nothing to do.');
    return;
  }

  prepareCleanUpstream();
  buildCommunityPackages();

  console.log('\n=== Bundling flat production vendor/novu/ ===');
  run('node', [path.join(SCRIPT_DIR, 'bundle-novu.mjs')], PROJECT_ROOT);
}

main();

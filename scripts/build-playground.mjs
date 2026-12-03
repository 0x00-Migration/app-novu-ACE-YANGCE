#!/usr/bin/env node
/**
 * Bundle src/playground/main.tsx (which mounts real @novu/react <Inbox />)
 * into vendor/novu/dashboard/_playground/ as a local static IIFE bundle
 * so it runs cleanly in both standalone Bun and Dopame OS libacde WebView.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const UPSTREAM_DIR = path.join(PROJECT_ROOT, 'upstream');
const PLAYGROUND_SRC = path.join(PROJECT_ROOT, 'src', 'playground');
const OUT_DIR = path.join(PROJECT_ROOT, 'vendor', 'novu', 'dashboard', '_playground');

function resolveBunBin() {
  if (typeof globalThis.Bun !== 'undefined' && process.execPath) return process.execPath;
  const candidates = [
    process.env.BUN_BIN,
    path.join(process.env.HOME || '', '.bun/bin/bun'),
    'bun',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore' });
      return c;
    } catch {
      // next
    }
  }
  throw new Error('Could not find bun binary to bundle playground');
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const bunBin = resolveBunBin();
  const entry = path.join(PLAYGROUND_SRC, 'main.tsx');
  const outJs = path.join(OUT_DIR, 'playground.js');

  // Resolve react, react-dom, and @novu/react from upstream/apps/dashboard/node_modules
  const dashboardNodeModules = path.join(UPSTREAM_DIR, 'apps', 'dashboard', 'node_modules');
  const rootNodeModules = path.join(UPSTREAM_DIR, 'node_modules');
  const nodePath = [dashboardNodeModules, rootNodeModules].join(path.delimiter);

  console.log(`=== Bundling /_playground with @novu/react -> ${path.relative(PROJECT_ROOT, outJs)} ===`);
  execFileSync(
    bunBin,
    [
      'build',
      entry,
      '--outfile',
      outJs,
      '--target=browser',
      '--format=iife',
      '--production',
      '--minify',
    ],
    {
      cwd: path.join(UPSTREAM_DIR, 'apps', 'dashboard'),
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NODE_PATH: nodePath,
      },
    }
  );

  fs.copyFileSync(path.join(PLAYGROUND_SRC, 'index.html'), path.join(OUT_DIR, 'index.html'));
  fs.copyFileSync(path.join(PLAYGROUND_SRC, 'styles.css'), path.join(OUT_DIR, 'playground.css'));
  const actionsSrc = path.join(PROJECT_ROOT, 'src', 'acde-actions.js');
  if (fs.existsSync(actionsSrc)) {
    fs.copyFileSync(actionsSrc, path.join(OUT_DIR, 'acde-actions.js'));
  }

  const stat = fs.statSync(outJs);
  console.log(`=== Playground bundled cleanly: ${(stat.size / 1024).toFixed(1)} KB ===`);
}

main();

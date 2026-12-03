#!/usr/bin/env node
/**
 * Reproducible flat production packager for Novu Community Edition -> vendor/novu/{api,worker,ws,dashboard}.
 *
 * Steps:
 *  1. pnpm --filter <pkg> deploy --legacy --prod for @novu/api-service, @novu/worker, @novu/ws
 *  2. Copy compiled dist/ + env templates into each deployed service
 *  3. Rewrite hardcoded monorepo-relative paths in vendor/novu/api/dist/metadata.js
 *  4. Deduplicate the 3 virtual .pnpm stores into a single shared vendor/novu/.pnpm
 *  5. Prune non-essential / V8-incompatible / macOS / build-only native .node packages & non-runtime bloat
 *  6. Verify 0 bcrypt and 0 blocked V8 .node binaries remain
 *  7. Copy apps/dashboard/dist (excluding *.map source maps) into vendor/novu/dashboard
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const UPSTREAM_DIR = path.join(PROJECT_ROOT, 'upstream');
const OUT_ROOT = path.join(PROJECT_ROOT, 'vendor', 'novu');

const SERVICES = [
  { key: 'api', filter: '@novu/api-service', appDir: 'apps/api' },
  { key: 'worker', filter: '@novu/worker', appDir: 'apps/worker' },
  { key: 'ws', filter: '@novu/ws', appDir: 'apps/ws' },
];

// Native / platform / non-runtime packages inside .pnpm safe to prune for Dopame OS Linux x86_64 + Bun
const PRUNE_PNPM_PREFIXES = [
  '@datadog+pprof@',
  '@esbuild+',
  '@img+sharp-darwin-',
  '@img+sharp-libvips-darwin-',
  '@img+sharp-win32-',
  '@msgpackr-extract+',
  '@newrelic+fn-inspect@',
  '@newrelic+native-metrics@',
  '@next+swc-',
  '@playwright+',
  '@rolldown+binding-',
  '@sentry+node-cpu-profiler@',
  '@swc+core-',
  '@ts-morph+',
  'bcrypt@',
  'esbuild@',
  'fsevents@',
  'lightningcss-',
  'next@',
  'playwright-core@',
  'playwright@',
  'typescript@',
];

const PRUNE_DIRECT_PATHS = [
  '@datadog/pprof',
  '@msgpackr-extract',
  '@newrelic/fn-inspect',
  '@newrelic/native-metrics',
  '@sentry/node-cpu-profiler',
  'bcrypt',
  'fsevents',
];

function run(cmd, args, cwd) {
  console.log(`$ (${path.relative(PROJECT_ROOT, cwd) || '.'}) ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'production',
    },
  });
}

function copyDirSync(src, dst, options = {}) {
  const { skipMaps = false } = options;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (skipMaps && entry.name.endsWith('.map')) continue;
    if (entry.isDirectory()) {
      copyDirSync(srcPath, dstPath, options);
    } else if (entry.isSymbolicLink()) {
      const target = fs.readlinkSync(srcPath);
      fs.symlinkSync(target, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function findFiles(dir, predicate, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      findFiles(full, predicate, results);
    } else if (entry.isFile() && predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function mergeDirEntries(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (!fs.existsSync(d) && !isSymlink(d)) {
      fs.renameSync(s, d);
    } else if (entry.isDirectory() && !entry.isSymbolicLink() && fs.statSync(d).isDirectory()) {
      mergeDirEntries(s, d);
    }
  }
}

function isSymlink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Deduplicate vendor/novu/{api,worker,ws}/node_modules/.pnpm into a single shared
 * vendor/novu/.pnpm store and symlink each service's node_modules/.pnpm -> ../../.pnpm.
 */
function deduplicateSharedPnpm() {
  const sharedPnpm = path.join(OUT_ROOT, '.pnpm');
  fs.mkdirSync(sharedPnpm, { recursive: true });

  for (const svc of SERVICES) {
    const nm = path.join(OUT_ROOT, svc.key, 'node_modules');
    const localPnpm = path.join(nm, '.pnpm');
    if (!fs.existsSync(localPnpm) || isSymlink(localPnpm)) continue;

    for (const entry of fs.readdirSync(localPnpm, { withFileTypes: true })) {
      const srcPath = path.join(localPnpm, entry.name);
      const dstPath = path.join(sharedPnpm, entry.name);
      if (entry.name === 'node_modules') {
        mergeDirEntries(srcPath, dstPath);
      } else if (!fs.existsSync(dstPath) && !isSymlink(dstPath)) {
        fs.renameSync(srcPath, dstPath);
      }
    }

    fs.rmSync(localPnpm, { recursive: true, force: true });
    fs.symlinkSync('../../.pnpm', localPnpm);
    console.log(`  [${svc.key}] deduplicated node_modules/.pnpm -> ../../.pnpm`);
  }
}

function pruneSharedStoreAndServices() {
  const sharedPnpm = path.join(OUT_ROOT, '.pnpm');
  let removedDirs = 0;
  let removedFiles = 0;

  if (fs.existsSync(sharedPnpm)) {
    for (const entry of fs.readdirSync(sharedPnpm)) {
      if (entry === 'node_modules') continue;
      const shouldPrune =
        PRUNE_PNPM_PREFIXES.some((prefix) => entry.startsWith(prefix)) ||
        entry.includes('darwin') ||
        entry.includes('win32');
      if (shouldPrune) {
        fs.rmSync(path.join(sharedPnpm, entry), { recursive: true, force: true });
        removedDirs++;
      }
    }

    // Remove non-runtime type declarations, source maps, and leftover non-Linux .node files
    const trimFiles = findFiles(sharedPnpm, (_full, name) => {
      return (
        name.endsWith('.map') ||
        name.endsWith('.d.ts') ||
        name.endsWith('.d.mts') ||
        name.endsWith('.d.cts') ||
        name.endsWith('.tsbuildinfo') ||
        name.endsWith('.node')
      );
    });
    for (const file of trimFiles) {
      const lower = file.toLowerCase();
      if (lower.endsWith('.node')) {
        const isAllowedLinuxNapi =
          lower.includes('sharp-linux-x64') || lower.includes('sharp-linuxmusl-x64');
        if (isAllowedLinuxNapi) continue;
      }
      fs.rmSync(file, { force: true });
      removedFiles++;
    }
  }

  for (const svc of SERVICES) {
    const nm = path.join(OUT_ROOT, svc.key, 'node_modules');
    for (const rel of PRUNE_DIRECT_PATHS) {
      const full = path.join(nm, rel);
      if (fs.existsSync(full) || isSymlink(full)) {
        fs.rmSync(full, { recursive: true, force: true });
        removedDirs++;
      }
    }
  }

  console.log(`  [prune] removed ${removedDirs} dirs + ${removedFiles} non-runtime/native files`);
}

/**
 * Remove any symlink inside vendor/novu whose resolved target escapes vendor/novu
 * (e.g. sibling workspace symlinks hoisted by pnpm --legacy back into upstream/)
 * or points to a pruned/missing target.
 */
function removeEscapingAndDanglingSymlinks(dir = OUT_ROOT, stats = { escaping: 0, dangling: 0 }) {
  if (!fs.existsSync(dir)) return stats;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(full);
      const resolved = path.resolve(path.dirname(full), linkTarget);
      if (!resolved.startsWith(OUT_ROOT + path.sep) && resolved !== OUT_ROOT) {
        fs.rmSync(full, { force: true });
        stats.escaping++;
      } else if (!fs.existsSync(resolved)) {
        fs.rmSync(full, { force: true });
        stats.dangling++;
      }
    } else if (entry.isDirectory()) {
      removeEscapingAndDanglingSymlinks(full, stats);
    }
  }
  return stats;
}

function rewriteApiMetadata(apiDistDir) {
  const metadataPath = path.join(apiDistDir, 'metadata.js');
  if (!fs.existsSync(metadataPath)) {
    throw new Error(`Missing expected file: ${metadataPath}`);
  }
  let content = fs.readFileSync(metadataPath, 'utf8');
  const replacements = [
    ['../../../packages/shared/dist', '../node_modules/@novu/shared/dist'],
    ['../../../libs/application-generic/build', '../node_modules/@novu/application-generic/build'],
    ['../../../libs/dal/dist', '../node_modules/@novu/dal/dist'],
  ];

  let totalReplaced = 0;
  for (const [from, to] of replacements) {
    const parts = content.split(from);
    if (parts.length > 1) {
      totalReplaced += parts.length - 1;
      content = parts.join(to);
    }
  }

  const leftover = content.match(/\.\.\/\.\.\/\.\.\/(?:packages|libs)\/[^"']+/g);
  if (leftover && leftover.length > 0) {
    throw new Error(`Unrewritten monorepo paths remain in metadata.js: ${leftover.slice(0, 5).join(', ')}`);
  }

  fs.writeFileSync(metadataPath, content, 'utf8');
  console.log(`  [api] rewrote ${totalReplaced} monorepo-relative paths in dist/metadata.js`);
}

function copyEnvTemplates(appSrcDir, targetDistDir) {
  const mapping = [
    ['.example.env', '.env'],
    ['.env.development', '.env.development'],
    ['.env.production', '.env.production'],
  ];
  for (const [srcName, dstName] of mapping) {
    const srcPath = path.join(appSrcDir, srcName);
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, path.join(targetDistDir, dstName));
    }
  }
}

function main() {
  const optimizeOnly = process.argv.includes('--optimize-only');
  const shouldRebuild = process.argv.includes('--rebuild');

  if (!optimizeOnly) {
    if (!fs.existsSync(UPSTREAM_DIR)) {
      throw new Error(`Upstream directory not found: ${UPSTREAM_DIR}`);
    }

    if (shouldRebuild) {
      console.log('=== Rebuilding @novu/api-service, @novu/worker, @novu/ws ===');
      run('pnpm', ['exec', 'rimraf', 'dist'], path.join(UPSTREAM_DIR, 'apps/api'));
      run('pnpm', ['run', 'build:metadata'], path.join(UPSTREAM_DIR, 'apps/api'));
      run('pnpm', ['exec', 'nest', 'build'], path.join(UPSTREAM_DIR, 'apps/api'));
      run('pnpm', ['--filter', '@novu/worker', 'run', 'build'], UPSTREAM_DIR);
      run('pnpm', ['--filter', '@novu/ws', 'run', 'build'], UPSTREAM_DIR);
    }

    fs.rmSync(OUT_ROOT, { recursive: true, force: true });
    fs.mkdirSync(OUT_ROOT, { recursive: true });

    for (const svc of SERVICES) {
      console.log(`\n=== Packaging ${svc.filter} -> vendor/novu/${svc.key} ===`);
      const targetDir = path.join(OUT_ROOT, svc.key);
      const srcDistDir = path.join(UPSTREAM_DIR, svc.appDir, 'dist');
      const srcAppSrcDir = path.join(UPSTREAM_DIR, svc.appDir, 'src');

      if (!fs.existsSync(path.join(srcDistDir, 'main.js'))) {
        throw new Error(`Missing built artifact: ${path.join(srcDistDir, 'main.js')}`);
      }

      try {
        run(
          'pnpm',
          ['--filter', svc.filter, 'deploy', '--legacy', '--prod', '--offline', '--ignore-scripts', targetDir],
          UPSTREAM_DIR
        );
      } catch {
        console.log(`  [${svc.key}] --offline deploy missed store entry, retrying with --prefer-offline...`);
        fs.rmSync(targetDir, { recursive: true, force: true });
        run(
          'pnpm',
          ['--filter', svc.filter, 'deploy', '--legacy', '--prod', '--prefer-offline', '--ignore-scripts', targetDir],
          UPSTREAM_DIR
        );
      }

      const dstDistDir = path.join(targetDir, 'dist');
      copyDirSync(srcDistDir, dstDistDir, { skipMaps: true });
      copyEnvTemplates(srcAppSrcDir, dstDistDir);

      if (svc.key === 'api') {
        rewriteApiMetadata(dstDistDir);
      }
    }

    console.log('\n=== Packaging @novu/dashboard -> vendor/novu/dashboard ===');
    const dashboardSrc = path.join(UPSTREAM_DIR, 'apps/dashboard/dist');
    const dashboardDst = path.join(OUT_ROOT, 'dashboard');
    if (!fs.existsSync(path.join(dashboardSrc, 'index.html'))) {
      throw new Error(`Missing dashboard build: ${path.join(dashboardSrc, 'index.html')}`);
    }
    copyDirSync(dashboardSrc, dashboardDst, { skipMaps: true });

    console.log('\n=== Bundling /_playground Inbox Playground -> vendor/novu/dashboard/_playground ===');
    run(process.execPath, [path.join(SCRIPT_DIR, 'build-playground.mjs')], PROJECT_ROOT);
  }

  console.log('\n=== Deduplicating shared .pnpm store & pruning bloat ===');
  deduplicateSharedPnpm();
  pruneSharedStoreAndServices();
  const symStats = removeEscapingAndDanglingSymlinks();
  console.log(
    `  [symlinks] removed ${symStats.escaping} escaping symlinks + ${symStats.dangling} dangling symlinks`
  );

  const allRemainingNode = findFiles(OUT_ROOT, (_full, name) => name.endsWith('.node'));
  const bcryptHits = findFiles(OUT_ROOT, (full) =>
    /(?:^|\/)bcrypt(?:@|\/|$)/.test(full) && !full.includes('bcryptjs')
  );
  console.log('\n=== Final vendor/novu Audit ===');
  console.log(`  Total remaining .node files: ${allRemainingNode.length}`);
  console.log(`  Native bcrypt occurrences:   ${bcryptHits.length}`);
  if (bcryptHits.length > 0) {
    throw new Error(`Found forbidden native bcrypt files: ${bcryptHits.slice(0, 5).join(', ')}`);
  }
  console.log('=== Bundle complete ===');
}

main();

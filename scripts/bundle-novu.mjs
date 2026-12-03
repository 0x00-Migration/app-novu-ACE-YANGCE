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
    ['../../../packages/shared/dist', '../../node_modules/@novu/shared/dist'],
    ['../../../libs/application-generic/build', '../../node_modules/@novu/application-generic/build'],
    ['../../../libs/dal/dist', '../../node_modules/@novu/dal/dist'],
    ['"../node_modules/@novu/shared/dist', '"../../node_modules/@novu/shared/dist'],
    ['"../node_modules/@novu/application-generic/build', '"../../node_modules/@novu/application-generic/build'],
    ['"../node_modules/@novu/dal/dist', '"../../node_modules/@novu/dal/dist'],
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

/**
 * List package entries directly inside a node_modules directory (handles both unscoped and @scope/pkg).
 */
function listNodeModulesEntries(nmDir) {
  const entries = [];
  if (!fs.existsSync(nmDir)) return entries;
  for (const dirent of fs.readdirSync(nmDir, { withFileTypes: true })) {
    if (dirent.name === '.pnpm' || dirent.name === '.bin' || dirent.name === '.modules.yaml') continue;
    const full = path.join(nmDir, dirent.name);
    if (dirent.name.startsWith('@') && dirent.isDirectory() && !dirent.isSymbolicLink()) {
      for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
        entries.push({
          pkgName: `${dirent.name}/${sub.name}`,
          fullPath: path.join(full, sub.name),
          isSymlink: sub.isSymbolicLink(),
        });
      }
    } else {
      entries.push({
        pkgName: dirent.name,
        fullPath: full,
        isSymlink: dirent.isSymbolicLink(),
      });
    }
  }
  return entries;
}

/**
 * Copy a directory tree without following or creating symlinks (real files & dirs only).
 */
function copyRealDirSync(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.bin') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copyRealDirSync(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function readPkgVersion(pkgDir, fallback) {
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    if (typeof pj.version === 'string' && pj.version) return pj.version;
  } catch {
    // ignore
  }
  return fallback;
}

/**
 * Convert vendor/novu/.pnpm symlink DAG into a flat hoisted vendor/novu/node_modules/
 * with ZERO symlinks (materializing only genuine version conflicts locally under their parent).
 *
 * Eliminates the exponential symlink fan-out (6,900+ pnpm symlinks -> 1.95M glob paths)
 * that breaks zip-based artifact packaging (actions/upload-artifact) and preserves full
 * Node/Bun module resolution across api, worker, and ws.
 */
function flattenPnpmToHoistedNodeModules() {
  const sharedPnpm = path.join(OUT_ROOT, '.pnpm');
  const hoistedNm = path.join(OUT_ROOT, 'node_modules');
  if (!fs.existsSync(sharedPnpm)) {
    console.log('  [hoist] vendor/novu/.pnpm already flattened; skipping');
    return;
  }

  // 1. Index every real package instance inside vendor/novu/.pnpm/<entry>/node_modules/<pkgName>
  const realDirToId = new Map(); // resolved realDir -> id ("pnpmEntry::pkgName")
  const instances = new Map(); // id -> { id, pnpmEntry, pkgName, version, realDir, deps: Map<depName, targetId> }
  const byPkgVersion = new Map(); // pkgName -> Map<version, id[]>

  for (const pnpmEntry of fs.readdirSync(sharedPnpm)) {
    if (pnpmEntry === 'node_modules') continue;
    const entryNm = path.join(sharedPnpm, pnpmEntry, 'node_modules');
    if (!fs.existsSync(entryNm)) continue;
    for (const item of listNodeModulesEntries(entryNm)) {
      if (item.isSymlink) continue;
      if (!fs.statSync(item.fullPath).isDirectory()) continue;
      const realDir = fs.realpathSync(item.fullPath);
      const version = readPkgVersion(realDir, pnpmEntry);
      const id = `${pnpmEntry}::${item.pkgName}`;
      realDirToId.set(realDir, id);
      instances.set(id, {
        id,
        pnpmEntry,
        pkgName: item.pkgName,
        version,
        realDir,
        deps: new Map(),
      });
      if (!byPkgVersion.has(item.pkgName)) byPkgVersion.set(item.pkgName, new Map());
      const vMap = byPkgVersion.get(item.pkgName);
      if (!vMap.has(version)) vMap.set(version, []);
      vMap.get(version).push(id);
    }
  }

  const resolveSymlinkToId = (linkPath) => {
    try {
      const real = fs.realpathSync(linkPath);
      return realDirToId.get(real) || null;
    } catch {
      return null;
    }
  };

  // 2. Record dependency edges & reference weights grouped by (pkgName, version)
  const versionWeights = new Map(); // `${pkgName}@${version}` -> weight
  const addVerWeight = (pkgName, version, delta) => {
    const k = `${pkgName}@${version}`;
    versionWeights.set(k, (versionWeights.get(k) || 0) + delta);
  };

  for (const inst of instances.values()) {
    const entryNm = path.join(sharedPnpm, inst.pnpmEntry, 'node_modules');
    for (const item of listNodeModulesEntries(entryNm)) {
      if (!item.isSymlink) continue;
      const targetId = resolveSymlinkToId(item.fullPath);
      if (targetId && targetId !== inst.id) {
        inst.deps.set(item.pkgName, targetId);
        const targetInst = instances.get(targetId);
        if (targetInst) addVerWeight(targetInst.pkgName, targetInst.version, 1);
      }
    }
  }

  const serviceDeps = new Map(); // svc.key -> Map<depName, targetId>
  for (const svc of SERVICES) {
    const nm = path.join(OUT_ROOT, svc.key, 'node_modules');
    const deps = new Map();
    for (const item of listNodeModulesEntries(nm)) {
      if (!item.isSymlink) continue;
      const targetId = resolveSymlinkToId(item.fullPath);
      if (targetId) {
        deps.set(item.pkgName, targetId);
        const targetInst = instances.get(targetId);
        if (targetInst) addVerWeight(targetInst.pkgName, targetInst.version, 100);
      }
    }
    serviceDeps.set(svc.key, deps);
  }

  // 3. Pick one primary (hoisted) version per pkgName
  const primaryVersionByPkg = new Map(); // pkgName -> version
  const primaryIdByPkg = new Map(); // pkgName -> representative id
  for (const [pkgName, vMap] of byPkgVersion.entries()) {
    let bestVer = null;
    let bestWeight = -1;
    for (const [ver] of vMap.entries()) {
      const w = versionWeights.get(`${pkgName}@${ver}`) || 0;
      if (w > bestWeight) {
        bestWeight = w;
        bestVer = ver;
      }
    }
    if (bestVer !== null) {
      primaryVersionByPkg.set(pkgName, bestVer);
      primaryIdByPkg.set(pkgName, vMap.get(bestVer)[0]);
    }
  }

  // 4. Populate vendor/novu/node_modules/ with primary versions (copy real files, zero symlinks)
  fs.rmSync(hoistedNm, { recursive: true, force: true });
  fs.mkdirSync(hoistedNm, { recursive: true });

  const materializeConflictingDeps = (parentTargetDir, depMap, visibleVersions, ancestors, depth = 0) => {
    if (depth > 8) return 0;
    let nestedCount = 0;
    const childVisible = new Map(visibleVersions);
    const toRecurse = [];
    for (const [depName, targetId] of depMap.entries()) {
      const depInst = instances.get(targetId);
      if (!depInst) continue;
      if (visibleVersions.get(depName) === depInst.version) continue;
      const verKey = `${depInst.pkgName}@${depInst.version}`;
      if (ancestors.has(verKey)) continue;

      const destDir = path.join(parentTargetDir, 'node_modules', depName);
      if (fs.existsSync(destDir)) continue;
      copyRealDirSync(depInst.realDir, destDir);
      nestedCount++;
      childVisible.set(depName, depInst.version);
      toRecurse.push({ destDir, depInst, verKey });
    }
    for (const { destDir, depInst, verKey } of toRecurse) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(verKey);
      nestedCount += materializeConflictingDeps(destDir, depInst.deps, childVisible, nextAncestors, depth + 1);
    }
    return nestedCount;
  };

  let hoistedCount = 0;
  let nestedConflictCount = 0;

  for (const [pkgName, primaryVer] of primaryVersionByPkg.entries()) {
    const id = primaryIdByPkg.get(pkgName);
    const inst = instances.get(id);
    if (!inst) continue;
    const destDir = path.join(hoistedNm, pkgName);
    copyRealDirSync(inst.realDir, destDir);
    hoistedCount++;

    // Merge deps across all peer-variants of this same (pkgName, primaryVer)
    const mergedDeps = new Map();
    for (const variantId of byPkgVersion.get(pkgName).get(primaryVer) || []) {
      const vInst = instances.get(variantId);
      if (!vInst) continue;
      for (const [depName, targetId] of vInst.deps.entries()) {
        if (!mergedDeps.has(depName)) mergedDeps.set(depName, targetId);
      }
    }
    nestedConflictCount += materializeConflictingDeps(
      destDir,
      mergedDeps,
      primaryVersionByPkg,
      new Set([`${pkgName}@${primaryVer}`]),
      0
    );
  }

  // 5. Rewrite each service's node_modules (remove all symlinks, keep only genuine version overrides)
  let serviceOverrideCount = 0;
  for (const svc of SERVICES) {
    const svcDir = path.join(OUT_ROOT, svc.key);
    const svcNm = path.join(svcDir, 'node_modules');
    const deps = serviceDeps.get(svc.key) || new Map();

    fs.rmSync(svcNm, { recursive: true, force: true });
    const svcVisible = new Map(primaryVersionByPkg);
    const svcToRecurse = [];
    for (const [depName, targetId] of deps.entries()) {
      const depInst = instances.get(targetId);
      if (!depInst) continue;
      if (primaryVersionByPkg.get(depName) === depInst.version) continue;
      const destDir = path.join(svcNm, depName);
      copyRealDirSync(depInst.realDir, destDir);
      serviceOverrideCount++;
      svcVisible.set(depName, depInst.version);
      svcToRecurse.push({ destDir, depInst });
    }
    for (const { destDir, depInst } of svcToRecurse) {
      nestedConflictCount += materializeConflictingDeps(
        destDir,
        depInst.deps,
        svcVisible,
        new Set([`${depInst.pkgName}@${depInst.version}`]),
        0
      );
    }
  }

  // 6. Remove shared .pnpm store completely
  fs.rmSync(sharedPnpm, { recursive: true, force: true });
  console.log(
    `  [hoist] flattened .pnpm -> vendor/novu/node_modules (${hoistedCount} hoisted, ${nestedConflictCount} version-conflict copies, ${serviceOverrideCount} service overrides, 0 symlinks)`
  );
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

      // Strip non-runtime source & e2e test directories copied by pnpm deploy (including api/e2e/enterprise)
      for (const nonRuntimeDir of ['e2e', 'src', 'tests', '__tests__']) {
        fs.rmSync(path.join(targetDir, nonRuntimeDir), { recursive: true, force: true });
      }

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

  console.log('\n=== Deduplicating shared .pnpm store, pruning bloat & flattening symlinks ===');
  deduplicateSharedPnpm();
  pruneSharedStoreAndServices();
  const symStats = removeEscapingAndDanglingSymlinks();
  console.log(
    `  [symlinks] removed ${symStats.escaping} escaping symlinks + ${symStats.dangling} dangling symlinks`
  );
  flattenPnpmToHoistedNodeModules();
  rewriteApiMetadata(path.join(OUT_ROOT, 'api', 'dist'));

  const remainingSymlinks = [];
  (function walkSymlinks(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) remainingSymlinks.push(full);
      else if (entry.isDirectory()) walkSymlinks(full);
    }
  })(OUT_ROOT);

  const allRemainingNode = findFiles(OUT_ROOT, (_full, name) => name.endsWith('.node'));
  const bcryptHits = findFiles(OUT_ROOT, (full) =>
    /(?:^|\/)bcrypt(?:@|\/|$)/.test(full) && !full.includes('bcryptjs')
  );
  console.log('\n=== Final vendor/novu Audit ===');
  console.log(`  Total remaining symlinks:    ${remainingSymlinks.length}`);
  console.log(`  Total remaining .node files: ${allRemainingNode.length}`);
  console.log(`  Native bcrypt occurrences:   ${bcryptHits.length}`);
  if (remainingSymlinks.length > 0) {
    throw new Error(`Unexpected symlinks remain in vendor/novu: ${remainingSymlinks.slice(0, 5).join(', ')}`);
  }
  if (bcryptHits.length > 0) {
    throw new Error(`Found forbidden native bcrypt files: ${bcryptHits.slice(0, 5).join(', ')}`);
  }
  console.log('=== Bundle complete ===');
}

main();

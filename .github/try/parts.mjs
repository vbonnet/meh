// parts.mjs <folder for results> [quick|clippy|build|rust|extensions|chrome]: every part of meh's `mise test`, one after another, going on when one fails.
// `mise test` starts many parts at once and stops at the first failure. On 4 processors that makes small tests run out
// of time, and main has a few tests that always fail here. What to run comes from meh's own scripts/checks.mjs. The few
// commands that file keeps to itself are repeated below, and this refuses to run if they changed there.
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, resolve } from 'node:path';

const root = process.cwd();
const out = resolve(process.argv[2]);
const only = process.argv.slice(3);
const checks = await import(resolve(root, 'scripts/checks.mjs'));
const { tellSkipped } = await import(resolve(root, 'scripts/skipped.mjs'));
const source = readFileSync(resolve(root, 'scripts/checks.mjs'), 'utf8');
for (const line of [
  "const NEXTEST = ['cargo', 'nextest', 'run', '--locked', '--workspace', '--all-targets'];",
  "const WINDOWS = ['--locked', '-p', APP, '--target', 'x86_64-pc-windows-gnu'];",
  "const REFUSES_WARNINGS = { CARGO_BUILD_WARNINGS: 'deny' };",
  "const ONLY_A_MAC_BUILDS = [APP, 'meh-app-web', 'meh-phone', 'meh-speech'];",
  "const COSTS_OR_MEASURES = '/(^|::)real(_github)?::|::how_fast$/';",
  "const lint = ['cargo-zigbuild', 'clippy', '--locked', '--workspace', ...without, '--all-targets', '--target', 'aarch64-apple-darwin'];",
  "await run('mehd for a Mac', ['scripts/mehd.sh', 'target/linked', 'darwin-arm64']);",
  "['--run-ignored', 'all', '-E', `(${which}) - test(${COSTS_OR_MEASURES})`]",
  "[...NEXTEST, '--test-threads', `${AT_ONCE}`, ...chosen], { MEH_TESTS_SKIPPED_GO_IN: list }",
]) if (!source.includes(line)) { console.log(`scripts/checks.mjs changed, so bring parts.mjs up to date. It no longer has:\n${line}`); process.exit(2); }

mkdirSync(out, { recursive: true });
const summary = resolve(out, 'parts');
if (!only.length) rmSync(summary, { force: true });
const say = (line) => { console.log(line); appendFileSync(summary, `${line}\n`); };
let failed = 0;
let group = 'quick';
function part(name, command, env = {}) {
  if (only.length && !only.includes(group) && !only.some((word) => name.includes(word))) return;
  const began = Date.now();
  const log = resolve(out, `${name.replaceAll(/[^A-Za-z0-9]+/g, '-')}.log`);
  const into = openSync(log, 'w');
  const { status, signal } = spawnSync(command[0], command.slice(1), { cwd: root, stdio: ['ignore', into, into], env: { ...process.env, ...env } });
  closeSync(into);
  const took = `${((Date.now() - began) / 1000).toFixed(0)} s`;
  if (status === 0) say(`  ok    ${name}  ${took}`);
  else { failed++; say(`FAILED  ${name}  ${took}, ${signal ?? `exit code ${status}`}. See ${log}`); }
}
const strict = { CARGO_BUILD_WARNINGS: 'deny' };
const without = ['meh-app', 'meh-app-web', 'meh-phone', 'meh-speech'].flatMap((name) => ['--exclude', name]);
const nextest = ['cargo', 'nextest', 'run', '--locked', '--workspace', '--all-targets'];
const zig = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' }).stdout.trim();

for (const [name, command] of checks.quickCheckSpecs()) part(name, command);
const isOnAMac = process.platform === 'darwin';
if (!isOnAMac) part('the real agents', ['scripts/agents-for-tests.sh']);
group = 'clippy';
part('clippy', checks.LINT.split(' '), strict);
group = 'build';
part('tests built', [...nextest, '--no-run']);
group = 'others';
if (!isOnAMac) part('clippy for Windows', ['cargo', 'clippy', '--locked', '-p', 'meh-app', '--target', 'x86_64-pc-windows-gnu', '--all-targets'], strict);
if (!isOnAMac) part('clippy for a Mac', ['cargo-zigbuild', 'clippy', '--locked', '--workspace', ...without, '--all-targets', '--target', 'aarch64-apple-darwin'], { ...strict, CARGO_ZIGBUILD_ZIG_PATH: zig });
if (!isOnAMac) part('mehd for a Mac', ['scripts/mehd.sh', 'target/linked', 'darwin-arm64']);
const which = checks.andWhatUsesThem(checks.cratesHere());
const skipped = resolve(out, 'skipped');
rmSync(skipped, { force: true });
const threads = Math.max(1, Math.floor(availableParallelism() / 2));
group = 'rust';
const share = process.env.TRY_SHARE ? ['--partition', `hash:${process.env.TRY_SHARE}`] : [];
part('Rust tests', [...nextest, ...share, '--test-threads', `${threads}`, ...(isOnAMac ? ['-E', which] : ['--run-ignored', 'all', '-E', `(${which}) - test(/(^|::)real(_github)?::|::how_fast$/)`])], { MEH_TESTS_SKIPPED_GO_IN: skipped });
const free = Number(spawnSync('df', ['-Pk', root], { encoding: 'utf8' }).stdout.trim().split('\n').pop().split(/\s+/)[3]) >> 20;
if (free < 11) say(`only ${free} GB of disk left. The tests of both simulator extensions fail below 10`);
group = 'extensions';
for (const name of checks.extensionsToTest(undefined, !isOnAMac)) part(`the extension ${name}`, ['sh', '-c', `exec node --test extensions/${name}/test/*.test.mjs`]);
group = 'chrome';
part('conversation in a browser', ['npm', '--prefix', 'web/conversation', 'run', 'test:browser']);
if (!only.length || only.includes('rust')) tellSkipped(skipped);
if (!only.length || only.includes('chrome')) say(isOnAMac ? 'not here: Android Kotlin, the real agents and the iPhone app' : 'not here: Android Kotlin, which needs the Android SDK, and what only a Mac builds (the Mac app and the iPhone app)');
process.exitCode = failed ? 1 : 0;

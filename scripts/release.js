'use strict';

// Cuts a release of the extension: validates the version, runs the gates, moves the
// Unreleased changelog section to its dated heading, commits and tags it, publishes to
// GitHub and watches the release workflow.
//
// Mirrors the release script of the Vortex_Fallout76 repository:
//
//   npm run release           full flow; asks for confirmation (use --yes in automation)
//   npm run release -- --dry-run    prints the plan without changing anything
//   npm run release:check     validation plus the gates, without publishing anything
//
// The release commit is `release: <version>` and the tag is `v<version>`. Pushing the
// tag triggers .github/workflows/release.yml, which re-runs the gates, publishes the
// GitHub release from the CHANGELOG section and submits the signed build to AMO.
//
// Re-running after a partial publish resumes at the publish step when the tag and the
// release commit are already in place.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');

const projectRoot = path.resolve(__dirname, '..');
const manifestPath = path.join(projectRoot, 'src', 'manifest.json');
const packagePath = path.join(projectRoot, 'package.json');
const changelogPath = path.join(projectRoot, 'CHANGELOG.md');
const artifactsDirectory = path.join(projectRoot, 'dist');

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const POLL_ATTEMPTS = 12;
const POLL_DELAY_MS = 5000;
const GATE_TASKS = ['lint', 'test', 'package'];

/**
 * Reads and parses a JSON file.
 *
 * @param {string} filePath - the path of the JSON file
 * @returns {Object} - the parsed content
 */
function readJson (filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Parses the command line arguments.
 *
 * @param {string[]} argv - the process arguments
 * @returns {{dryRun: boolean, assumeYes: boolean, checkOnly: boolean, help: boolean}} - the parsed options
 */
function parseArguments (argv) {
  const options = { dryRun : false, assumeYes : false, checkOnly : false, help : false };

  for (const argument of argv) {
    if (argument === '--dry-run') {
      options.dryRun = true;
    } else if (argument === '--yes' || argument === '-y') {
      options.assumeYes = true;
    } else if (argument === '--check') {
      options.checkOnly = true;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else {
      throw new Error(`unknown argument ${argument}`);
    }
  }

  return options;
}

/**
 * Prints the usage help.
 *
 * @returns {void}
 */
function printHelp () {
  process.stdout.write([
    'Usage: npm run release [-- --dry-run] [-- --yes] [-- --check]',
    '',
    '  --dry-run   print the release plan without changing anything',
    '  --yes       skip the confirmation prompt (for automation)',
    '  --check     run validation and the gates without publishing anything',
    '  -h, --help  show this help'
  ].join('\n') + '\n');
}

/**
 * Compares two dotted version numbers.
 *
 * @param {string} version - the first version
 * @param {string} other - the second version
 * @returns {boolean} - true when version is newer than other
 */
function isNewer (version, other) {
  const left = version.split('.').map(Number);
  const right = other.split('.').map(Number);

  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] || 0;
    const b = right[index] || 0;

    if (a !== b) {
      return a > b;
    }
  }

  return false;
}

/**
 * Resolves the release version from the manifest and verifies that package.json agrees.
 *
 * @returns {string} - the version, for example 4.2.0
 */
function resolveVersion () {
  const manifest = readJson(manifestPath);
  const pkg = readJson(packagePath);

  if (!VERSION_PATTERN.test(manifest.version)) {
    throw new Error(`manifest version ${manifest.version} is not a plain x.y.z version`);
  }

  if (pkg.version !== manifest.version) {
    throw new Error(`package.json version ${pkg.version} does not match manifest version ${manifest.version}`);
  }

  return manifest.version;
}

/**
 * Runs a command in the project root.
 *
 * @param {string} command - the executable name
 * @param {string[]} args - the command arguments
 * @param {{capture?: boolean, shell?: boolean}} [options] - capture pipes stdout/stderr instead of inheriting them,
 *   and route through a shell on Windows (needed for npm)
 * @returns {string} - the trimmed stdout, empty when the output was inherited
 */
function run (command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    shell: Boolean(options.shell) && process.platform === 'win32',
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    const detail = result.stderr && result.stderr.trim() ? `: ${result.stderr.trim()}` : '';

    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}${detail}`);
  }

  return (result.stdout || '').trim();
}

/**
 * Runs an npm task with output inherited so the user can follow the gates.
 *
 * @param {string} task - the npm script name
 * @returns {void}
 */
function runGate (task) {
  process.stdout.write(`\n=== gate: npm run ${task} ===\n`);
  run('npm', ['run', task], { shell : true });
}

/**
 * Runs every gate that has to pass before a release is cut.
 *
 * @param {string} version - the release version
 * @returns {void}
 */
function runGates (version) {
  for (const task of GATE_TASKS) {
    runGate(task);
  }

  const archives = fs.existsSync(artifactsDirectory)
    ? fs.readdirSync(artifactsDirectory).filter((entry) => entry.endsWith(`-${version}.zip`))
    : [];

  if (archives.length !== 1) {
    throw new Error(`the package gate did not produce exactly one ${version} archive in ${artifactsDirectory} (found ${archives.length})`);
  }
}

/**
 * Returns the name of the current branch.
 *
 * @returns {string} - the branch name
 */
function currentBranch () {
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture : true });

  if (branch === 'HEAD') {
    throw new Error('detached HEAD; check out the branch to release from');
  }

  return branch;
}

/**
 * Checks whether the working tree has uncommitted changes.
 *
 * @returns {boolean} - true when the tree is dirty
 */
function isDirty () {
  return run('git', ['status', '--porcelain'], { capture : true }) !== '';
}

/**
 * Returns the subject line of the current HEAD commit.
 *
 * @returns {string} - the commit subject
 */
function headSubject () {
  return run('git', ['log', '-1', '--format=%s'], { capture : true });
}

/**
 * Returns the newest v* tag, or an empty string when no tag exists.
 *
 * @returns {string} - the newest tag name
 */
function newestTag () {
  const tags = run('git', ['tag', '--list', 'v*', '--sort=-v:refname'], { capture : true });

  return tags.split('\n')[0] || '';
}

/**
 * Checks whether a tag exists.
 *
 * @param {string} tag - the tag name
 * @returns {boolean} - true when the tag exists
 */
function tagExists (tag) {
  const result = spawnSync('git', ['rev-parse', '-q', tag], {
    cwd: projectRoot,
    encoding: 'utf8'
  });

  return result.status === 0;
}

/**
 * Turns the Unreleased section of the changelog into the dated release section.
 *
 * Entries live under "### Unreleased" until the release commit dates them: the
 * release workflow publishes the dated section verbatim, so a heading is dated
 * only where its tag is created.
 *
 * @param {string} text - the whole changelog
 * @param {string} version - the release version
 * @param {string} date - the release date in YYYY-MM-DD form
 * @returns {string} - the updated changelog
 */
function changelogWithRelease (text, version, date) {
  const heading = '### Unreleased';
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.trimEnd() === heading);
  const existing = lines.findIndex((line) => line.startsWith(`### Version ${version} (`));

  if (existing !== -1) {
    throw new Error(`the CHANGELOG already has a section for ${version}; entries belong under "${heading}" until the tag exists`);
  }

  if (index === -1) {
    throw new Error(`the CHANGELOG has no "${heading}" section`);
  }

  let end = lines.length;

  for (let scan = index + 1; scan < lines.length; scan += 1) {
    if (/^#{2,3} /.test(lines[scan]) || lines[scan].trim() === '---') {
      end = scan;
      break;
    }
  }

  const hasEntries = lines.slice(index + 1, end).some((line) => line.startsWith('- '));

  if (!hasEntries) {
    throw new Error(`the CHANGELOG "${heading}" section has no entries to release`);
  }

  lines[index] = `### Version ${version} (${date})`;

  return lines.join('\n');
}

/**
 * Extracts the owner/repo pair from a GitHub remote URL.
 *
 * gh resolves its default repository from the git remotes, which on a fork with
 * an upstream remote can pick the upstream repository: pass the result of
 * `originRepository()` as -R instead of relying on that resolution.
 *
 * @param {string} url - an https or ssh remote URL
 * @returns {string} - the "owner/repo" shorthand
 */
function parseGithubRepository (url) {
  const match = /github\.com[:/]+([^/]+)\/([^/\s]+?)(?:\.git)?$/i.exec(url);

  if (!match) {
    throw new Error(`cannot parse a GitHub repository from the remote URL: ${url}`);
  }

  return `${match[1]}/${match[2]}`;
}

/**
 * Returns the owner/repo of the origin remote.
 *
 * @returns {string} - the "owner/repo" shorthand
 */
function originRepository () {
  return parseGithubRepository(run('git', ['remote', 'get-url', 'origin'], { capture : true }));
}

/**
 * Waits until the release workflow run for a commit appears and watches it to completion.
 *
 * @param {string} headSha - the commit sha the tag points at
 * @param {string} repository - the owner/repo the run belongs to
 * @returns {void}
 */
function waitForWorkflowRun (headSha, repository) {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
    const runs = JSON.parse(run('gh', [
      'run', 'list', '-R', repository, '--workflow', 'release.yml', '--limit', '10', '--json', 'databaseId,headSha'
    ], { capture : true }));
    const match = runs.find((entry) => entry.headSha === headSha);

    if (match) {
      process.stdout.write(`\n=== watching workflow run ${match.databaseId} ===\n`);
      run('gh', ['run', 'watch', String(match.databaseId), '-R', repository, '--exit-status']);

      return;
    }

    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, POLL_DELAY_MS);
  }

  throw new Error(`no release workflow run for ${headSha} appeared within ${POLL_ATTEMPTS * POLL_DELAY_MS / 1000} seconds`);
}

/**
 * Publishes the tagged commit and watches the release workflow.
 *
 * @param {string} version - the release version
 * @param {string} branch - the branch to push
 * @returns {void}
 */
function publish (version, branch) {
  run('git', ['push', 'origin', branch]);
  run('git', ['push', 'origin', `v${version}`]);

  const repository = originRepository();
  const headSha = run('git', ['rev-parse', 'HEAD'], { capture : true });

  waitForWorkflowRun(headSha, repository);

  const releaseUrl = run('gh', ['release', 'view', `v${version}`, '-R', repository, '--json', 'url', '-q', '.url'], { capture : true });

  process.stdout.write(`\nrelease published: ${releaseUrl}\n`);
}

/**
 * Fast-forwards the local branch onto the remote.
 *
 * @param {string} branch - the branch name
 * @returns {void}
 */
function fastForward (branch) {
  try {
    run('git', ['pull', '--no-rebase', '--ff-only', 'origin', branch], { capture : true });
  } catch (error) {
    process.stdout.write(`\nwarning: could not fast-forward ${branch}: ${error.message}\n`);
  }
}

/**
 * Asks the user to confirm, unless automation answered for them.
 *
 * @param {string} question - the question to ask
 * @param {boolean} assumeYes - whether confirmation was pre-answered
 * @returns {Promise<void>} - resolves when confirmed
 */
async function confirm (question, assumeYes) {
  if (assumeYes) {
    return;
  }

  if (!process.stdin.isTTY) {
    throw new Error('confirmation needed but stdin is not a terminal; rerun with --yes');
  }

  const reader = readline.createInterface({ input : process.stdin, output : process.stdout });

  try {
    const answer = (await reader.question(`${question} [y/N] `)).trim().toLowerCase();

    if (answer !== 'y' && answer !== 'yes') {
      throw new Error('aborted');
    }
  } finally {
    reader.close();
  }
}

/**
 * Prints the plan of a dry run.
 *
 * @param {string[]} steps - the planned steps
 * @returns {void}
 */
function printPlan (steps) {
  for (const step of steps) {
    process.stdout.write(`[dry-run] ${step}\n`);
  }
}

/**
 * Runs the release flow.
 *
 * @returns {Promise<void>} - resolves when the release is published or the dry run finished
 */
async function main () {
  const options = parseArguments(process.argv.slice(2));

  if (options.help) {
    printHelp();

    return;
  }

  const version = resolveVersion();
  const tag = `v${version}`;
  const branch = currentBranch();
  const date = new Date().toISOString().slice(0, 10);

  if (isDirty()) {
    throw new Error('the working tree is dirty; commit or stash your changes first');
  }

  run('git', ['fetch', '--quiet', '--tags', 'origin']);

  const resuming = tagExists(tag) && headSubject() === `release: ${version}`;

  if (tagExists(tag) && !resuming) {
    throw new Error(`the tag ${tag} exists but HEAD is not the release commit; inspect the repository before rerunning`);
  }

  if (!resuming) {
    const newest = newestTag();

    if (newest && !isNewer(version, newest.slice(1))) {
      throw new Error(`${version} is not newer than the newest tag ${newest}`);
    }

    const changelog = changelogWithRelease(fs.readFileSync(changelogPath, 'utf8'), version, date);

    if (options.dryRun) {
      printPlan([
        `version ${version} (manifest and package.json agree), branch ${branch}, newest tag ${newest || 'none'}`,
        `gates: ${GATE_TASKS.map((task) => `npm run ${task}`).join(', ')} plus the dist archive check`,
        `CHANGELOG: "### Unreleased" becomes "### Version ${version} (${date})"`,
        `commit "release: ${version}" and tag "${tag}"`,
        `push ${branch} and ${tag} to origin, watch the release workflow, print the release URL, fast-forward ${branch}`
      ]);

      return;
    }

    if (options.checkOnly) {
      runGates(version);
      process.stdout.write(`\ngates passed for ${version}; the changelog section is valid; nothing was published\n`);

      return;
    }

    await confirm(`Publish ${tag} on ${branch}?`, options.assumeYes);

    runGates(version);

    fs.writeFileSync(changelogPath, changelog, 'utf8');
    run('git', ['add', 'CHANGELOG.md']);
    run('git', ['commit', '-m', `release: ${version}`]);
    run('git', ['tag', tag]);

    process.stdout.write(`\ncreated the release commit and tag ${tag}\n`);
  } else {
    process.stdout.write(`\nresuming: the tag ${tag} and the release commit are already in place\n`);

    if (options.dryRun || options.checkOnly) {
      printPlan([`publishing would run: push ${branch} and ${tag}, watch the workflow, print the release URL`]);

      return;
    }

    await confirm(`Publish the existing ${tag}?`, options.assumeYes);
  }

  publish(version, branch);
  fastForward(branch);
}

if (require.main === module) {
  main().catch((error) => {
    process.stdout.write(`\n${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { changelogWithRelease, isNewer, parseArguments, parseGithubRepository };
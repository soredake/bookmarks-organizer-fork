'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const PROJECT_ROOT = path.join(__dirname, '..');
const release = require(path.join(PROJECT_ROOT, 'scripts', 'release.js'));
const amoPublish = require(path.join(PROJECT_ROOT, 'scripts', 'amo-publish.js'));

const FIXTURE_CHANGELOG = [
  '### Version 9.9.9 (TBD)',
  '',
  '#### Enhancements',
  '',
  '- a new feature',
  '- another feature',
  '',
  '---',
  '',
  '### Version 1.0.0 (2020-01-01)',
  '',
  '- the first release'
].join('\n');

test('changelogWithRelease dates the release section', () => {
  const updated = release.changelogWithRelease(FIXTURE_CHANGELOG, '9.9.9', '2026-12-13');

  assert.ok(updated.startsWith('### Version 9.9.9 (2026-12-13)\n'));
  assert.ok(updated.includes('- a new feature'));
  assert.ok(updated.includes('### Version 1.0.0 (2020-01-01)'));
});

test('parseGithubRepository extracts owner and repo from remote URLs', () => {
  assert.equal(
    release.parseGithubRepository('https://github.com/soredake/bookmarks-organizer-fork.git'),
    'soredake/bookmarks-organizer-fork'
  );
  assert.equal(
    release.parseGithubRepository('git@github.com:soredake/bookmarks-organizer-fork.git'),
    'soredake/bookmarks-organizer-fork'
  );
  assert.equal(
    release.parseGithubRepository('https://github.com/soredake/bookmarks-organizer-fork'),
    'soredake/bookmarks-organizer-fork'
  );
  assert.throws(
    () => release.parseGithubRepository('https://gitlab.com/owner/repo.git'),
    /cannot parse a GitHub repository/
  );
});

test('changelogWithRelease fails without a release section', () => {
  assert.throws(
    () => release.changelogWithRelease(FIXTURE_CHANGELOG, '4.2.0', '2026-12-13'),
    /has no "### Version 4\.2\.0 \(TBD\)" section/
  );
});

test('changelogWithRelease fails when the section is already dated', () => {
  assert.throws(
    () => release.changelogWithRelease(FIXTURE_CHANGELOG, '1.0.0', '2026-12-13'),
    /already dated/
  );
});

test('changelogWithRelease fails when the section has no entries', () => {
  const empty = '### Version 9.9.9 (TBD)\n\n#### Enhancements\n\n(nothing yet)\n\n---\n';

  assert.throws(
    () => release.changelogWithRelease(empty, '9.9.9', '2026-12-13'),
    /has no entries/
  );
});

test('isNewer compares dotted versions numerically', () => {
  assert.ok(release.isNewer('4.2.0', '4.1.1'));
  assert.ok(release.isNewer('4.10.0', '4.9.9'));
  assert.ok(!release.isNewer('4.1.1', '4.2.0'));
  assert.ok(!release.isNewer('4.2.0', '4.2.0'));
  assert.ok(release.isNewer('5.0.0', '4.99.99'));
});

test('release parseArguments accepts the documented flags', () => {
  assert.deepEqual(release.parseArguments(['--dry-run']), { dryRun : true, assumeYes : false, checkOnly : false, help : false });
  assert.deepEqual(release.parseArguments(['--yes', '--check']), { dryRun : false, assumeYes : true, checkOnly : true, help : false });
  assert.throws(() => release.parseArguments(['--nope']), /unknown argument --nope/);
});

test('amo parseArguments accepts the documented flags', () => {
  assert.deepEqual(amoPublish.parseArguments([]), { dryRun : false, channel : 'listed', help : false });
  assert.deepEqual(amoPublish.parseArguments(['--dry-run', '--channel=unlisted']), { dryRun : true, channel : 'unlisted', help : false });
  assert.throws(() => amoPublish.parseArguments(['--channel=sideways']), /unknown channel sideways/);
  assert.throws(() => amoPublish.parseArguments(['--nope']), /unknown argument --nope/);
});

test('the manifest exposes a usable id and a plain version', () => {
  const { id, version } = amoPublish.readExtension();

  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(id, /^[^@]+@[^@]+$/);
});

test('the changelog carries a section for the manifest version', () => {
  const { version } = amoPublish.readExtension();
  const changelog = readFileSync(path.join(PROJECT_ROOT, 'CHANGELOG.md'), 'utf8');

  assert.ok(
    changelog.includes(`### Version ${version} (TBD)`) || changelog.includes(`### Version ${version} (`),
    `CHANGELOG.md has no section for manifest version ${version}`
  );
});
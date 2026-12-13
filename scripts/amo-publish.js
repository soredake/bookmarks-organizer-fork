'use strict';

// Submits a signed build of the extension to Mozilla Add-ons (AMO).
//
// Mirrors the publish step of the Vortex_Fallout76 release workflow: it is
// idempotent (when the manifest version is already the latest on AMO it exits 0 so
// rerunning the release job is safe), it reads its credentials from the
// WEB_EXT_API_KEY and WEB_EXT_API_SECRET environment variables (the JWT issuer and
// secret from addons.mozilla.org) and it never logs credential material.
//
// Usage: npm run amo [-- --dry-run] [-- --channel=listed|unlisted]
//
// The first listed submission creates the listing. Complete it (screenshots,
// promotion, approval notes for the <all_urls> host permission) in the AMO
// developer hub afterwards; listed review takes days, so the submission itself
// does not wait for approval (--approval-timeout 0).

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const sourceDirectory = path.join(projectRoot, 'src');
const manifestPath = path.join(sourceDirectory, 'manifest.json');
const artifactsDirectory = path.join(projectRoot, 'dist');
const metadataPath = path.join(artifactsDirectory, 'amo-metadata.json');
const webExtBin = path.join(projectRoot, 'node_modules', 'web-ext', 'bin', 'web-ext.js');

const AMO_ADDON_ENDPOINT = 'https://addons.mozilla.org/api/v5/addons/addon/';
const AMO_DEVELOPER_HUB = 'https://addons.mozilla.org/en-US/developers/addon/';
const AMO_LISTING = 'https://addons.mozilla.org/en-US/firefox/addon/';
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const CHANNELS = ['listed', 'unlisted'];

const LISTING_METADATA = {
  name : 'Bookmarks Organizer Fork',
  summary : 'Finds no longer working bookmarks, redirects, duplicates and more! ' +
    'Community fork with configurable checks and FlareSolverr support.',
  description : [
    'Bookmarks Organizer Fork finds no longer working bookmarks, redirects, duplicates and',
    'bookmarks without a name, and offers to repair them.',
    '',
    'This add-on is a community-maintained fork of Bookmarks Organizer by Sören Hentzschel,',
    'continued under the Mozilla Public License 2.0. The fork adds:',
    '',
    '- configurable request controls: the maximum number of simultaneous checks, the delay',
    '  between requests, and separate timeouts for direct checks and FlareSolverr requests',
    '- optional FlareSolverr support: a direct check is only sent to your FlareSolverr',
    '  server when it is blocked by a Cloudflare challenge (HTTP 403), with its own queue,',
    '  watchdog timeout, domain memory and diagnostics',
    '- redirect and network details: redirects are shown with their final destination and',
    '  failed checks report the network error code',
    '- a Stop button that keeps the results collected so far, optional favicon loading,',
    '  keyboard-accessible dialogs and fully translated fork settings',
    '',
    'The add-on does not collect or transmit personal data: settings stay in your browser',
    'and every check goes directly from your browser to the bookmarked site (or to your',
    'own FlareSolverr server when you enable it).',
    '',
    'Why the permission to access all websites? To find broken bookmarks the add-on must',
    'send a request to every bookmarked URL; that cannot work without host permissions.',
    'Source code: https://github.com/soredake/bookmarks-organizer-fork'
  ].join('\n'),
  homepage : 'https://github.com/soredake/bookmarks-organizer-fork',
  support_url : 'https://github.com/soredake/bookmarks-organizer-fork/issues'
};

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
 * @returns {{dryRun: boolean, channel: string, help: boolean}} - the parsed options
 */
function parseArguments (argv) {
  const options = { dryRun : false, channel : 'listed', help : false };

  for (const argument of argv) {
    if (argument === '--dry-run') {
      options.dryRun = true;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument.startsWith('--channel=')) {
      options.channel = argument.slice('--channel='.length);

      if (!CHANNELS.includes(options.channel)) {
        throw new Error(`unknown channel ${options.channel}; use listed or unlisted`);
      }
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
    'Usage: npm run amo [-- --dry-run] [-- --channel=listed|unlisted]',
    '',
    'Submits a signed build to Mozilla Add-ons. Reads WEB_EXT_API_KEY and',
    'WEB_EXT_API_SECRET from the environment. Skips when the manifest version is',
    'already the latest on AMO.',
    '',
    '  --dry-run            print the plan without submitting anything',
    '  --channel=CHANNEL    listed (default) or unlisted',
    '  -h, --help           show this help'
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
 * Reads the extension id and version from the manifest.
 *
 * @returns {{id: string, version: string}} - the extension id and version
 */
function readExtension () {
  const manifest = readJson(manifestPath);

  if (!VERSION_PATTERN.test(manifest.version)) {
    throw new Error(`manifest version ${manifest.version} is not a plain x.y.z version`);
  }

  if (typeof manifest.browser_specific_settings !== 'object' ||
      manifest.browser_specific_settings === null ||
      typeof manifest.browser_specific_settings.gecko !== 'object' ||
      manifest.browser_specific_settings.gecko === null ||
      typeof manifest.browser_specific_settings.gecko.id !== 'string' ||
      !manifest.browser_specific_settings.gecko.id.includes('@')) {
    throw new Error('the manifest has no usable gecko id');
  }

  return { id : manifest.browser_specific_settings.gecko.id, version : manifest.version };
}

/**
 * Looks the add-on up in the public AMO API.
 *
 * @param {string} id - the extension id
 * @returns {Promise<?{slug: ?string, latestVersion: ?string}>} - undefined when the listing does not exist yet
 */
async function existingListing (id) {
  const url = AMO_ADDON_ENDPOINT + encodeURIComponent(id) + '/';
  const response = await fetch(url, { headers : { 'User-Agent' : 'bookmarks-organizer-fork release' } });

  if (response.status === 404) {
    return undefined;
  }

  if (!response.ok) {
    throw new Error(`the AMO API responded with ${response.status} ${response.statusText} for ${url}`);
  }

  const addon = await response.json();

  return {
    slug : typeof addon.slug === 'string' ? addon.slug : null,
    latestVersion : addon.version && typeof addon.version.version === 'string' ? addon.version.version : null
  };
}

/**
 * Writes the listing metadata that is passed to the AMO API with the submission.
 *
 * @returns {string} - the path of the metadata file
 */
function writeMetadata () {
  fs.mkdirSync(artifactsDirectory, { recursive : true });
  fs.writeFileSync(metadataPath, `${JSON.stringify(LISTING_METADATA, null, 2)}\n`, 'utf8');

  return metadataPath;
}

/**
 * Runs web-ext sign so the build is submitted to AMO.
 *
 * @param {string} channel - the submission channel
 * @returns {void}
 */
function sign (channel) {
  if (!fs.existsSync(webExtBin)) {
    throw new Error('web-ext is not installed; run npm ci first');
  }

  const result = spawnSync(process.execPath, [
    webExtBin,
    'sign',
    '--source-dir', sourceDirectory,
    '--artifacts-dir', artifactsDirectory,
    '--channel', channel,
    '--approval-timeout', '0',
    '--amo-metadata', metadataPath
  ], {
    cwd: projectRoot,
    stdio: 'inherit'
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`web-ext sign exited with ${result.status}; its output above names the API complaint`);
  }
}

/**
 * Runs the submission flow.
 *
 * @returns {Promise<void>} - resolves when the submission is done or skipped
 */
async function main () {
  const options = parseArguments(process.argv.slice(2));

  if (options.help) {
    printHelp();

    return;
  }

  const { id, version } = readExtension();
  const apiKeySet = Boolean(process.env.WEB_EXT_API_KEY);
  const apiSecretSet = Boolean(process.env.WEB_EXT_API_SECRET);

  process.stdout.write(`submitting ${id} version ${version} to the ${options.channel} channel\n`);

  if (!apiKeySet || !apiSecretSet) {
    if (options.dryRun) {
      process.stdout.write('[dry-run] WEB_EXT_API_KEY / WEB_EXT_API_SECRET are not set; a real run needs them\n');
    } else {
      throw new Error('WEB_EXT_API_KEY and WEB_EXT_API_SECRET must be set (the JWT issuer and secret from addons.mozilla.org)');
    }
  }

  const existing = await existingListing(id);

  if (existing && existing.latestVersion === version) {
    process.stdout.write(`version ${version} is already the latest on AMO${existing.slug ? ` (${AMO_LISTING + existing.slug}/)` : ''}; nothing to do\n`);

    return;
  }

  if (existing && existing.latestVersion && !isNewer(version, existing.latestVersion)) {
    throw new Error(`AMO already has version ${existing.latestVersion}; refusing to submit the older ${version}`);
  }

  if (options.dryRun) {
    process.stdout.write([
      '[dry-run] the listing does not carry this version yet; a real run would',
      `[dry-run]   write ${metadataPath} and run web-ext sign --channel ${options.channel} --approval-timeout 0`,
      `[dry-run]   ${existing ? `update the existing listing${existing.slug ? ` (${AMO_LISTING + existing.slug}/)` : ''}` : 'create a new listing'}`,
      '[dry-run] nothing was submitted'
    ].join('\n') + '\n');

    return;
  }

  writeMetadata();
  sign(options.channel);

  process.stdout.write([
    '',
    `version ${version} was submitted to AMO`,
    `developer hub: ${AMO_DEVELOPER_HUB + id}/versions/`,
    existing && existing.slug ? `listing: ${AMO_LISTING + existing.slug}/` : 'the listing URL appears once the first submission is accepted',
    'listed review takes days; finish the listing (screenshots, approval notes for <all_urls>) in the hub'
  ].join('\n') + '\n');
}

if (require.main === module) {
  main().catch((error) => {
    process.stdout.write(`\n${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { existingListing, isNewer, parseArguments, readExtension };
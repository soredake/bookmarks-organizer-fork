'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const sourceDirectory = path.join(projectRoot, 'src');
const artifactsDirectory = path.join(projectRoot, 'dist');
const manifestPath = path.join(sourceDirectory, 'manifest.json');
const packagePath = path.join(projectRoot, 'package.json');

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;

const FORBIDDEN_ENTRIES = [
  '.github/',
  '.git/',
  'dist/',
  'docs/',
  'node_modules/',
  'scripts/',
  'test/',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'LICENSE.md',
  'README.md',
  'package-lock.json',
  'package.json'
];

/**
 * Reads and parses a JSON file.
 *
 * @param {string} filePath - the path of the JSON file
 * @returns {Object} - the parsed content
 */
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Lists the entry names stored in a zip archive by walking its central directory.
 *
 * @param {string} archivePath - the path of the zip archive
 * @returns {string[]} - the entry names, directories ending with a slash
 */
function readArchiveEntries(archivePath) {
  const buffer = fs.readFileSync(archivePath);
  const firstPossibleOffset = Math.max(0, buffer.length - 22 - 0xFFFF);
  let endOffset = -1;

  for (let offset = buffer.length - 22; offset >= firstPossibleOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) {
      endOffset = offset;
      break;
    }
  }

  if (endOffset === -1) {
    throw new Error(`${archivePath} is not a zip archive`);
  }

  const entryCount = buffer.readUInt16LE(endOffset + 10);
  let offset = buffer.readUInt32LE(endOffset + 16);
  const entries = [];

  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_HEADER) {
      throw new Error(`${archivePath} has a damaged central directory`);
    }

    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);

    entries.push(buffer.toString('utf8', offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

/**
 * Builds the extension archive with web-ext.
 *
 * web-ext names the archive after the manifest name, so the file name is only
 * known after the build: drop stale archives for this version first, then
 * require exactly one match.
 *
 * @param {string} version - the version taken from the manifest
 * @returns {string} - the path of the built archive
 */
function buildArchive(version) {
  const webExt = path.join(projectRoot, 'node_modules', 'web-ext', 'bin', 'web-ext.js');

  if (!fs.existsSync(webExt)) {
    throw new Error('web-ext is not installed, run npm ci first');
  }

  if (fs.existsSync(artifactsDirectory)) {
    for (const entry of fs.readdirSync(artifactsDirectory)) {
      if (entry.endsWith(`-${version}.zip`)) {
        fs.unlinkSync(path.join(artifactsDirectory, entry));
      }
    }
  }

  const result = spawnSync(process.execPath, [webExt, 'build', '--overwrite-dest', '--artifacts-dir', artifactsDirectory], {
    cwd : sourceDirectory,
    stdio : 'inherit'
  });

  if (result.status !== 0) {
    throw new Error('web-ext build failed');
  }

  const archives = fs.existsSync(artifactsDirectory)
    ? fs.readdirSync(artifactsDirectory).filter((entry) => entry.endsWith(`-${version}.zip`))
    : [];

  if (archives.length !== 1) {
    throw new Error(`web-ext did not create exactly one ${version} archive in ${artifactsDirectory} (found ${archives.length})`);
  }

  return path.join(artifactsDirectory, archives[0]);
}

/**
 * Adds a path from the manifest to the set of files the archive must contain.
 *
 * @param {Set<string>} references - the collected references
 * @param {*} value - a manifest value that may name a file
 * @returns {void}
 */
function addManifestReference(references, value) {
  if (Array.isArray(value)) {
    value.forEach((item) => addManifestReference(references, item));
    return;
  }

  if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => addManifestReference(references, item));
    return;
  }

  if (typeof value !== 'string' || value === '' || value.includes('*') || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return;
  }

  const reference = value.replace(/^\.?\//, '');

  if (!/\.[a-z0-9]+$/i.test(reference)) {
    return;
  }

  references.add(reference);
}

/**
 * Collects the runtime files the manifest points at.
 *
 * @param {Object} manifest - the parsed manifest
 * @returns {Set<string>} - the referenced paths, relative to the archive root
 */
function collectManifestReferences(manifest) {
  const references = new Set();

  addManifestReference(references, manifest.icons);
  addManifestReference(references, manifest.background);
  addManifestReference(references, manifest.action);
  addManifestReference(references, manifest.browser_action);
  addManifestReference(references, manifest.page_action);
  addManifestReference(references, manifest.options_ui);
  addManifestReference(references, manifest.options_page);
  addManifestReference(references, manifest.sidebar_action);
  addManifestReference(references, manifest.devtools_page);
  addManifestReference(references, manifest.chrome_url_overrides);

  if (Array.isArray(manifest.content_scripts)) {
    manifest.content_scripts.forEach((contentScript) => {
      addManifestReference(references, contentScript.js);
      addManifestReference(references, contentScript.css);
    });
  }

  if (typeof manifest.default_locale === 'string') {
    references.add(`_locales/${manifest.default_locale}/messages.json`);
  }

  return references;
}

/**
 * Collects the local files referenced by shipped HTML and CSS files.
 *
 * @param {string[]} files - the archive entries that are files
 * @returns {Set<string>} - the referenced paths, relative to the archive root
 */
function collectSourceReferences(files) {
  const references = new Set();
  const patterns = [
    { directory : 'html', pattern : /\b(?:src|href)\s*=\s*"([^"]+)"/gi },
    { directory : 'css', pattern : /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi }
  ];

  for (const file of files) {
    const matcher = patterns.find((candidate) => file.startsWith(`${candidate.directory}/`) && /\.(html|css)$/.test(file));

    if (!matcher) {
      continue;
    }

    const source = fs.readFileSync(path.join(sourceDirectory, file), 'utf8');
    let match;

    while ((match = matcher.pattern.exec(source)) !== null) {
      const reference = match[1].split('#')[0];

      if (reference === '' || reference.includes('*') || /^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('//')) {
        continue;
      }

      references.add(path.posix.normalize(path.posix.join(matcher.directory, reference)));
    }
  }

  return references;
}

/**
 * Checks the archive contents and throws when a runtime file is missing or a
 * development file leaked into the release.
 *
 * @param {string[]} entries - the archive entries
 * @param {string} version - the version the archive should carry
 * @returns {void}
 */
function checkArchive(entries, version) {
  const files = entries.filter((entry) => !entry.endsWith('/'));
  const problems = [];

  if (!files.includes('manifest.json')) {
    problems.push('manifest.json is missing from the archive root');
  }

  for (const forbidden of FORBIDDEN_ENTRIES) {
    const leaked = entries.filter((entry) => entry === forbidden || entry.startsWith(forbidden));

    if (leaked.length > 0) {
      problems.push(`development file ${leaked[0]} is in the archive`);
    }
  }

  const manifest = readJson(manifestPath);

  if (manifest.version !== version) {
    problems.push(`manifest.json declares version ${manifest.version}, expected ${version}`);
  }

  const references = collectManifestReferences(manifest);

  for (const reference of collectSourceReferences(files)) {
    references.add(reference);
  }

  for (const reference of references) {
    if (!files.includes(reference)) {
      problems.push(`referenced file ${reference} is missing from the archive`);
    }
  }

  for (const requiredType of ['js', 'css', 'html']) {
    if (!files.some((file) => file.endsWith(`.${requiredType}`))) {
      problems.push(`the archive contains no .${requiredType} files`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`the archive is not releasable:\n- ${problems.join('\n- ')}`);
  }
}

/**
 * Parses the command line arguments.
 *
 * @param {string[]} argv - the process arguments
 * @returns {{list: boolean}} - the parsed options
 */
function parseArguments(argv) {
  const options = { list : false };

  for (const argument of argv) {
    if (argument === '--list') {
      options.list = true;
    }
    else {
      throw new Error(`unknown argument: ${argument}`);
    }
  }

  return options;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  const manifest = readJson(manifestPath);
  const packageJson = readJson(packagePath);

  if (manifest.version !== packageJson.version) {
    throw new Error(`manifest.json version ${manifest.version} does not match package.json version ${packageJson.version}`);
  }

  const archivePath = buildArchive(manifest.version);
  const entries = readArchiveEntries(archivePath);

  checkArchive(entries, manifest.version);

  if (options.list) {
    entries.forEach((entry) => console.log(entry));
  }

  const fileCount = entries.filter((entry) => !entry.endsWith('/')).length;
  console.log(`Packaged ${path.relative(projectRoot, archivePath)} with ${fileCount} files`);
}

try {
  main();
}
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

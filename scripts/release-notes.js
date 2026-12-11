'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const changelogPath = path.join(projectRoot, 'CHANGELOG.md');
const manifestPath = path.join(projectRoot, 'src', 'manifest.json');

/**
 * Parses the command line arguments.
 *
 * @param {string[]} argv - the process arguments
 * @returns {{version: string, output: ?string}} - the parsed options
 */
function parseArguments(argv) {
  const options = { version : null, output : null };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === '--version' || argument === '--output') {
      const value = argv[index + 1];

      if (typeof value !== 'string' || value === '') {
        throw new Error(`${argument} needs a value`);
      }

      options[argument.slice(2)] = value;
      index += 1;
    }
    else {
      throw new Error(`unknown argument: ${argument}`);
    }
  }

  return options;
}

/**
 * Escapes a string for use inside a regular expression.
 *
 * @param {string} value - the string to escape
 * @returns {string} - the escaped string
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts the changelog section for one version, without its heading.
 *
 * @param {string} changelog - the complete changelog
 * @param {string} version - the version whose section should be extracted
 * @returns {string} - the section body
 */
function extractSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const header = new RegExp(`^### \\[?Version ${escapeRegExp(version)}(?=[\\s\\]])`);
  const section = [];
  let found = false;

  for (const line of lines) {
    if (!found) {
      if (header.test(line)) {
        found = true;
      }

      continue;
    }

    if (/^#{2,3} /.test(line)) {
      break;
    }

    section.push(line);
  }

  if (!found) {
    throw new Error(`CHANGELOG.md has no section for version ${version}`);
  }

  while (section.length > 0 && section[0].trim() === '') {
    section.shift();
  }

  while (section.length > 0 && section[section.length - 1].trim() === '') {
    section.pop();
  }

  if (section.length > 0 && section[section.length - 1].trim() === '---') {
    section.pop();

    while (section.length > 0 && section[section.length - 1].trim() === '') {
      section.pop();
    }
  }

  if (section.length === 0) {
    throw new Error(`the CHANGELOG.md section for version ${version} is empty`);
  }

  return `${section.join('\n')}\n`;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  const version = options.version || JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version;
  const changelog = fs.readFileSync(changelogPath, 'utf8');
  const notes = extractSection(changelog, version);

  if (options.output) {
    fs.writeFileSync(path.resolve(options.output), notes);
    console.log(`Wrote release notes for ${version} to ${options.output}`);
    return;
  }

  process.stdout.write(notes);
}

try {
  main();
}
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

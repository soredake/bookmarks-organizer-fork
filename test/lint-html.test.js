'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const PROJECT_ROOT = path.join(__dirname, '..');
const LINT_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'lint-html.js');

/**
 * Runs the HTML linter against a directory.
 *
 * @param {string} directory - directory containing HTML files
 *
 * @returns {Object} - the spawn result
 */
function lintHtml (directory) {
  return spawnSync(process.execPath, [LINT_SCRIPT, directory], {
    cwd : PROJECT_ROOT,
    encoding : 'utf8'
  });
}

test('lint-html fails on invalid HTML', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bookmarks-organizer-html-'));

  try {
    writeFileSync(path.join(directory, 'invalid.html'), '<div><span></div>\n');
    const result = lintHtml(directory);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /invalid\.html/);
  }
  finally {
    rmSync(directory, { recursive : true, force : true });
  }
});

test('lint-html passes on valid HTML', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bookmarks-organizer-html-'));

  try {
    writeFileSync(path.join(directory, 'valid.html'), '<!DOCTYPE html>\n<html><head><title>Test</title></head><body><div></div></body></html>\n');
    const result = lintHtml(directory);

    assert.equal(result.status, 0, result.stdout);
  }
  finally {
    rmSync(directory, { recursive : true, force : true });
  }
});

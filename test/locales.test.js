'use strict';

const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const PROJECT_ROOT = path.join(__dirname, '..');
const LOCALES_DIRECTORY = path.join(PROJECT_ROOT, 'src', '_locales');
const REFERENCE_LOCALE = 'en';

/**
 * Reads a locale's messages file.
 *
 * @param {string} locale - locale directory name
 *
 * @returns {Object} - parsed messages
 */
function readMessages (locale) {
  return JSON.parse(readFileSync(path.join(LOCALES_DIRECTORY, locale, 'messages.json'), 'utf8'));
}

const referenceKeys = Object.keys(readMessages(REFERENCE_LOCALE)).sort();
const locales = readdirSync(LOCALES_DIRECTORY, { withFileTypes : true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((locale) => locale !== REFERENCE_LOCALE)
  .sort();

test('every locale has the same message keys as English', () => {
  for (const locale of locales) {
    const keys = Object.keys(readMessages(locale)).sort();

    assert.deepEqual(keys, referenceKeys, `${locale} has different message keys`);
  }
});

test('every message is non-empty', () => {
  for (const locale of [REFERENCE_LOCALE, ...locales]) {
    const messages = readMessages(locale);

    for (const [key, entry] of Object.entries(messages)) {
      assert.equal(typeof entry.message, 'string', `${locale}/${key} has no message`);
      assert.ok(entry.message.length > 0, `${locale}/${key} is empty`);
    }
  }
});

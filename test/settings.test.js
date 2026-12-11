'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const PROJECT_ROOT = path.join(__dirname, '..');
const SETTINGS_SOURCE = readFileSync(path.join(PROJECT_ROOT, 'src', 'js', 'lib', 'settings.js'), 'utf8');

const context = vm.createContext({ URL });
vm.runInContext(SETTINGS_SOURCE, context, { filename : 'settings.js' });

const SETTINGS = vm.runInContext('SETTINGS', context);

test('getStorageDefaults returns an independent defaults object', () => {
  const first = SETTINGS.getStorageDefaults();
  const second = SETTINGS.getStorageDefaults();

  assert.deepEqual(Array.from(first.whitelist), []);
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.whitelist, second.whitelist);
});

test('normalizePositiveInteger accepts positive integers only', () => {
  assert.equal(SETTINGS.normalizePositiveInteger('7', 30), 7);
  assert.equal(SETTINGS.normalizePositiveInteger(0, 30), 30);
  assert.equal(SETTINGS.normalizePositiveInteger('-1', 30), 30);
  assert.equal(SETTINGS.normalizePositiveInteger('abc', 30), 30);
});

test('normalizeNonNegativeInteger accepts zero', () => {
  assert.equal(SETTINGS.normalizeNonNegativeInteger('0', 1), 0);
  assert.equal(SETTINGS.normalizeNonNegativeInteger('3', 1), 3);
  assert.equal(SETTINGS.normalizeNonNegativeInteger('-3', 1), 1);
});

test('normalizeFlareSolverrUrl keeps valid endpoints and adds the API path', () => {
  assert.equal(SETTINGS.normalizeFlareSolverrUrl('http://localhost:8191'), 'http://localhost:8191/v1');
  assert.equal(SETTINGS.normalizeFlareSolverrUrl('https://flare.example/v1/'), 'https://flare.example/v1');
  assert.equal(SETTINGS.normalizeFlareSolverrUrl('ftp://localhost'), SETTINGS.DEFAULT_FLARESOLVERR_URL);
  assert.equal(SETTINGS.normalizeFlareSolverrUrl('http://user:pass@localhost'), SETTINGS.DEFAULT_FLARESOLVERR_URL);
});

test('getDirectRequestTimeout migrates legacy settings', () => {
  assert.equal(SETTINGS.getDirectRequestTimeout({ directRequestTimeout : 12 }), 12);
  assert.equal(SETTINGS.getDirectRequestTimeout({ requestTimeoutBeforeFlareSolverr : 18 }), 18);
  assert.equal(SETTINGS.getDirectRequestTimeout({ requestTimeout : 22, useFlareSolverr : false }), 22);
  assert.equal(SETTINGS.getDirectRequestTimeout({ requestTimeout : 22, useFlareSolverr : true }), SETTINGS.DEFAULT_DIRECT_REQUEST_TIMEOUT);
  assert.equal(SETTINGS.getDirectRequestTimeout({}), SETTINGS.DEFAULT_DIRECT_REQUEST_TIMEOUT);
});

test('getFlareSolverrRequestTimeout falls back to the default', () => {
  assert.equal(SETTINGS.getFlareSolverrRequestTimeout({ flareSolverrRequestTimeout : 60 }), 60);
  assert.equal(SETTINGS.getFlareSolverrRequestTimeout({}), SETTINGS.DEFAULT_FLARESOLVERR_REQUEST_TIMEOUT);
});

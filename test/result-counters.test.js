'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const PROJECT_ROOT = path.join(__dirname, '..');
const SOURCE = readFileSync(path.join(PROJECT_ROOT, 'src', 'js', 'lib', 'result-counters.js'), 'utf8');

const context = vm.createContext();
vm.runInContext(SOURCE, context, { filename : 'result-counters.js' });

const RESULT_COUNTERS = vm.runInContext('RESULT_COUNTERS', context);

test('deleting an error decrements errors only', () => {
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('delete', 'error')), [-1, 0]);
});

test('deleting a warning decrements warnings only', () => {
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('delete', 'warning')), [0, -1]);
});

test('repairing a redirect decrements warnings only', () => {
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('repair-redirect')), [0, -1]);
});

test('ignoring follows the same counter rules as deleting', () => {
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('ignore', 'error')), [-1, 0]);
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('ignore', 'warning')), [0, -1]);
});

test('unknown actions do not change counters', () => {
  assert.deepEqual(Array.from(RESULT_COUNTERS.getDeltas('edit')), [0, 0]);
});

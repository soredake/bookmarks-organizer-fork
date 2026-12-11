'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const PROJECT_ROOT = path.join(__dirname, '..');
const STATUS_SOURCE = readFileSync(path.join(PROJECT_ROOT, 'src', 'js', 'core', 'status.js'), 'utf8');
const SETTINGS_SOURCE = readFileSync(path.join(PROJECT_ROOT, 'src', 'js', 'lib', 'settings.js'), 'utf8');
const BACKGROUND_SOURCE = readFileSync(path.join(PROJECT_ROOT, 'src', 'js', 'core', 'background.js'), 'utf8');

const noop = () => {};

/**
 * Creates a stub for a browser event object.
 *
 * @returns {Object} - an event with no-op listeners
 */
function createEvent () {
  return {
    addListener : noop,
    removeListener : noop,
    hasListener : () => false
  };
}

/**
 * Creates a minimal browser API stub that is sufficient to load background.js.
 *
 * @returns {Object} - the browser stub
 */
function createBrowserStub () {
  const storageArea = {
    get : async (defaults) => (defaults && typeof defaults === 'object' ? defaults : {}),
    set : async () => {},
    remove : async () => {}
  };

  return {
    action : { onClicked : createEvent() },
    alarms : {
      onAlarm : createEvent(),
      get : async () => null,
      getAll : async () => [],
      create : async () => {},
      clear : async () => true
    },
    bookmarks : {
      onCreated : createEvent(),
      onChanged : createEvent(),
      onRemoved : createEvent(),
      getTree : async () => [],
      getSubTree : async () => [],
      get : async () => [],
      create : async () => ({}),
      update : async () => ({}),
      remove : async () => {}
    },
    i18n : {
      getMessage : (key) => key,
      getUILanguage : () => 'en'
    },
    menus : {
      create : async () => {},
      remove : async () => {},
      update : async () => {}
    },
    omnibox : {
      onInputChanged : createEvent(),
      onInputEntered : createEvent(),
      setDefaultSuggestion : noop
    },
    permissions : {
      onAdded : createEvent(),
      onRemoved : createEvent(),
      contains : async () => true,
      request : async () => true
    },
    runtime : {
      onMessage : createEvent(),
      sendMessage : async () => {},
      getURL : (relativePath) => relativePath
    },
    storage : {
      local : storageArea,
      session : storageArea
    },
    tabs : {
      create : async () => ({ id : 1 }),
      get : async () => ({}),
      query : async () => [],
      remove : async () => {},
      update : async () => ({})
    },
    webRequest : { onErrorOccurred : createEvent() },
    windows : {
      create : async () => ({ id : 1 }),
      update : async () => ({})
    }
  };
}

/**
 * Loads status.js and background.js into an isolated VM context.
 *
 * @returns {Object} - the context's bookmarksorganizer object
 */
function loadOrganizer () {
  const context = vm.createContext({
    AbortController,
    TextDecoder,
    URL,
    XMLHttpRequest : class {
      open () {}
      send () {}
      abort () {}
      setRequestHeader () {}
    },
    browser : createBrowserStub(),
    clearTimeout,
    console,
    fetch : async () => {
      throw new Error('Network access is not allowed in unit tests');
    },
    setTimeout
  });

  vm.runInContext(STATUS_SOURCE, context, { filename : 'status.js' });
  vm.runInContext(SETTINGS_SOURCE, context, { filename : 'settings.js' });
  vm.runInContext(BACKGROUND_SOURCE, context, { filename : 'background.js' });

  return vm.runInContext('bookmarksorganizer', context);
}

/**
 * Creates a Response-like object for challenge detection tests.
 *
 * @param {Object} options - response options
 * @param {string} options.url - the response URL
 * @param {number} options.status - the HTTP status
 * @param {Array<string>} [options.headerPairs] - header name/value pairs
 * @param {Array<string>} [options.chunks] - body chunks
 *
 * @returns {Object} - the response stub
 */
function createResponse ({ url, status, headerPairs = [], chunks = [] }) {
  const pendingChunks = chunks.slice();
  const reader = {
    read : async () => {
      if (pendingChunks.length === 0) {
        return { done : true, value : undefined };
      }

      return { done : false, value : new TextEncoder().encode(pendingChunks.shift()) };
    },
    cancel : async () => {},
    releaseLock : noop
  };
  const response = {
    url,
    status,
    headers : {
      forEach : (callback) => {
        for (const [name, value] of headerPairs) {
          callback(value, name);
        }
      }
    },
    body : chunks.length > 0 ? { getReader : () => reader } : null
  };
  response.clone = () => response;

  return response;
}

const organizer = loadOrganizer();

/**
 * Resets mutable state that individual tests rely on.
 *
 * @returns {void}
 */
function resetState () {
  organizer.additionalData = {};
  organizer.cloudflareDomains = new Set();
  organizer.directOnlyDomains = new Set();
  organizer.checkedBookmarkIds = new Set();
  organizer.checkedBookmarks = 0;
}

test('buildResultArray nests children under their parents', () => {
  const tree = organizer.buildResultArray([
    { id : '1', title : 'Menu', children : [] },
    { id : '2', parentId : '1', title : 'Child', url : 'https://example.com' }
  ]);

  assert.equal(tree.length, 1);
  assert.equal(tree[0].id, '1');
  assert.equal(tree[0].children.length, 1);
  assert.equal(tree[0].children[0].id, '2');
  assert.equal(tree[0].children[0].children.length, 0);
});

test('buildResultArray does not mutate the source bookmarks', () => {
  const folder = { id : '1', title : 'Menu', children : [{ id : '2' }] };
  const bookmark = { id : '2', parentId : '1', title : 'Child', url : 'https://example.com' };
  const tree = organizer.buildResultArray([folder, bookmark]);

  assert.deepEqual(folder.children, [{ id : '2' }]);
  assert.equal(bookmark.children, undefined);
  assert.notStrictEqual(tree[0], folder);
  assert.notStrictEqual(tree[0].children[0], bookmark);
});

test('skip list patterns are compiled once', () => {
  assert.ok(organizer.skipListRegexes.length > 0);
  assert.ok(organizer.skipListRegexes.some((pattern) => pattern.test('https://addons.mozilla.org/firefox/')));
});

test('buildResultArray keeps bookmarks with unknown parents at the root', () => {
  const tree = organizer.buildResultArray([
    { id : '1', parentId : 'missing', title : 'Orphan', url : 'https://example.com' }
  ]);

  assert.equal(tree.length, 1);
  assert.equal(tree[0].id, '1');
});

test('getBookmarkPath records the folder path of every leaf', () => {
  resetState();

  const tree = {
    id : '0',
    title : 'Menu',
    children : [
      {
        id : '1',
        title : 'Folder',
        children : [
          { id : '2', title : 'Example', url : 'https://example.com' },
          { id : '3', url : 'https://example.org' }
        ]
      }
    ]
  };

  organizer.getBookmarkPath(tree, []);

  assert.deepEqual([...organizer.additionalData['2'].path], ['Menu', 'Folder']);
  assert.deepEqual([...organizer.additionalData['3'].path], ['Menu', 'Folder']);
});

test('normalizeRequestUrl removes the fragment and keeps the query', () => {
  assert.equal(organizer.normalizeRequestUrl('https://example.com/page?q=1#section'), 'https://example.com/page?q=1');
});

test('normalizeRequestUrl returns unparseable URLs unchanged', () => {
  assert.equal(organizer.normalizeRequestUrl('not a url'), 'not a url');
});

test('normalizeCloudflareDomains normalizes and deduplicates hostnames', () => {
  assert.deepEqual(
    [...organizer.normalizeCloudflareDomains(['WWW.Example.com.', 'example.com', '', 42, null])],
    ['example.com']
  );
  assert.equal(organizer.normalizeCloudflareDomains('example.com').length, 0);
});

test('isCloudflareChallengeResponse detects markers in the response metadata', async () => {
  const response = createResponse({
    url : 'https://example.com',
    status : 200,
    headerPairs : [['cf-mitigated', 'challenge']]
  });

  assert.equal(await organizer.isCloudflareChallengeResponse(response), true);
});

test('isCloudflareChallengeResponse detects markers in a 403 body', async () => {
  const response = createResponse({
    url : 'https://example.com',
    status : 403,
    chunks : ['<html>', 'just a moment __cf_chl_rt_tk']
  });

  assert.equal(await organizer.isCloudflareChallengeResponse(response), true);
});

test('isCloudflareChallengeResponse ignores regular pages', async () => {
  const response = createResponse({
    url : 'https://example.com',
    status : 200,
    chunks : ['<html>__cf_chl_rt_tk</html>']
  });

  assert.equal(await organizer.isCloudflareChallengeResponse(response), false);
});

test('isCloudflareDomain matches the domain and its subdomains only', () => {
  resetState();
  organizer.cloudflareDomains = new Set(['example.com']);

  assert.equal(organizer.isCloudflareDomain('https://example.com/page'), true);
  assert.equal(organizer.isCloudflareDomain('https://www.example.com/page'), true);
  assert.equal(organizer.isCloudflareDomain('https://sub.example.com/page'), true);
  assert.equal(organizer.isCloudflareDomain('https://notexample.com/page'), false);
  assert.equal(organizer.isCloudflareDomain('not a url'), false);
});

test('isDirectOnlyDomain matches the domain and its subdomains only', () => {
  resetState();
  organizer.directOnlyDomains = new Set(['example.com']);

  assert.equal(organizer.isDirectOnlyDomain('https://sub.example.com/page'), true);
  assert.equal(organizer.isDirectOnlyDomain('https://notexample.com/page'), false);
  assert.equal(organizer.isDirectOnlyDomain('not a url'), false);
});

test('interleaveCloudflareBookmarks spreads Cloudflare bookmarks across URL slots', () => {
  resetState();
  organizer.cloudflareDomains = new Set(['a.example']);

  const bookmarks = [
    { id : 'a1', url : 'https://a.example/1' },
    { id : 'd1', url : 'https://b.example/1' },
    { id : 'a2', url : 'https://a.example/2' },
    { id : 'd2', url : 'https://b.example/2' }
  ];
  const result = organizer.interleaveCloudflareBookmarks(bookmarks);

  assert.equal(result.length, bookmarks.length);
  assert.equal(result[1].id, 'a1');
  assert.equal(result[3].id, 'a2');
  assert.deepEqual([...result.map((bookmark) => bookmark.id)].sort(), ['a1', 'a2', 'd1', 'd2']);
});

test('interleaveCloudflareBookmarks returns the input when one group is empty', () => {
  resetState();
  organizer.cloudflareDomains = new Set(['a.example']);

  const bookmarks = [
    { id : 'd1', url : 'https://b.example/1' },
    { id : 'd2', url : 'https://b.example/2' }
  ];

  assert.equal(organizer.interleaveCloudflareBookmarks(bookmarks), bookmarks);
});

test('shuffleBookmarksByDomain keeps every bookmark and non-URL positions', () => {
  const bookmarks = [
    { id : '1', url : 'https://a.example/1' },
    { id : '2', title : 'Folder' },
    { id : '3', url : 'https://a.example/2' },
    { id : '4', url : 'https://b.example/1' },
    { id : '5', url : 'https://b.example/2' }
  ];
  const shuffled = organizer.shuffleBookmarksByDomain(bookmarks);

  assert.equal(shuffled.length, bookmarks.length);
  assert.equal(shuffled[1].id, '2');
  assert.deepEqual([...shuffled.map((bookmark) => bookmark.id)].sort(), ['1', '2', '3', '4', '5']);
});

test('shuffleBookmarksByDomain avoids consecutive requests to the same host', () => {
  const bookmarks = [
    { id : '1', url : 'https://a.example/1' },
    { id : '2', url : 'https://a.example/2' },
    { id : '3', url : 'https://a.example/3' },
    { id : '4', url : 'https://b.example/1' },
    { id : '5', url : 'https://b.example/2' },
    { id : '6', url : 'https://b.example/3' }
  ];
  const hosts = organizer.shuffleBookmarksByDomain(bookmarks).map((bookmark) => new URL(bookmark.url).hostname);

  for (let index = 1; index < hosts.length; index++) {
    assert.notEqual(hosts[index], hosts[index - 1]);
  }
});

test('markBookmarkChecked counts a bookmark once', () => {
  resetState();

  organizer.markBookmarkChecked({ id : '1' });
  organizer.markBookmarkChecked({ id : '1' });
  organizer.markBookmarkChecked({ id : '2' });

  assert.equal(organizer.checkedBookmarks, 2);
  assert.equal(organizer.checkedBookmarkIds.size, 2);
});

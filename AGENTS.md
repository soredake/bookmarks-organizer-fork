# AGENTS.md

This repository is the Firefox extension **Bookmarks Organizer**: a Manifest V3 WebExtension that
finds dead links, redirects, duplicates and bookmarks without a name. It has no bundler, no
framework and no build step. Firefox loads `src/` exactly as it is.

## Setup

Node.js 22 or newer is required (`package.json` enforces this; CI runs Node 22).

```sh
npm ci
npm run lint        # JS, CSS, HTML and web-ext validation
npm test            # node:test, no network and no browser required
npm run package     # builds dist/bookmarks_organizer_fork-<version>.zip (web-ext names the archive after the manifest)
```

Single suites:

```sh
npm run lint:js
npm run lint:css
npm run lint:html
npm run lint:webext
node --test test/background.test.js
```

Manual testing: `cd src && web-ext run --firefox=nightly` (also `run:beta`, `run:stable`,
`run:esr`, which points at the macOS ESR application path — adjust `--firefox` elsewhere). The extension's UI is
`html/ui.html`, opened as a tab; settings are
`html/options.html`. `about:debugging` → temporary add-on is an alternative.

## Repository map

```
src/
  manifest.json            MV3 manifest; background script ORDER matters
  html/ui.html             results UI; script tags define load order
  html/options.html        settings page
  css/ui.css               shared UI and options styles
  images/                  icon + UI artwork
  _locales/<locale>/       messages.json (en is canonical, 17 translations)
  js/core/status.js        STATUS constants shared by background and UI
  js/core/background.js    scan engine, bookmark events, FlareSolverr, messaging (~2.8k lines)
  js/core/ui.js            results page controller and DOM rendering
  js/core/options.js       settings page controller
  js/lib/i18n.js           data-i18n translation of text, placeholders, titles, aria-labels
  js/lib/settings.js       SETTINGS defaults and normalization shared by background/options
  js/lib/result-counters.js error/warning counter deltas, pure and unit tested
scripts/
  package.js               web-ext build + verifies every manifest/HTML asset is in the zip
  release.js               release gates + changelog move + tag + GitHub release
  amo-publish.js           web-ext sign + AMO submission (idempotent)
  release-notes.js         extracts the CHANGELOG section for a version
  lint-html.js             htmllint runner (exits non-zero on findings)
test/                      node:test suites, VM-loaded source files
.github/workflows/         build.yml (push), test.yml (PR), release.yml (v* tag)
```

## Background architecture

`background.js` defines one global object, `bookmarksorganizer`. Its methods rely on `this`-free
global lookup (`bookmarksorganizer.foo`), and `status.js`/`settings.js` must load before it. When
adding a script, update `manifest.json` **and** the matching HTML script tags in the same order.

A check moves through `execute(mode, type)`:

1. reset per-check state, start a `checkId`, announce `started`;
2. load settings from `storage.local` through `SETTINGS` helpers;
3. `refreshCollectedBookmarks()` rebuilds the tree from `bookmarks.getTree()` (never reuse the
   cached `collectedBookmarks` for a new scan);
4. dispatch to `processBookmarks` (broken links), duplicate detection, or empty-name detection;
5. `finishCheck` sends `finished`, or `checkForDuplicates` does it for the duplicates mode;
6. an optional favicon pass opens inactive tabs.

Wrapping the whole dispatch in `try/catch/finally` is deliberate: a thrown request must never
leave `inProgress`/`checkId` set, or the UI stays in the checking state forever.

Message protocol (UI → background): `check`, `stop`, `remove`, `repair-redirect`, `edit`,
`ignore`, `get-state`, `check-permission`, `clear-cloudflare-domains`. Background → UI:
`started`, `total-bookmarks`, `total-bookmarks-changed`, `progress`, `partial-results`,
`finished`, `state`, `update-listitem`, `check-permission`, `permission-revoked`,
`stopped`, `stopping`. Keep both directions documented when adding a message.

Counters are optimistic but success-gated: `ui.deleteBookmark`, `repairRedirect` and
`ignoreBookmark` await `sendMessage` and only then adjust the DOM and counters. The mapping lives
in `RESULT_COUNTERS.getDeltas(action, kind)`; redirect rows are **warnings**, everything else is
an **error**. Do not hard-code `-1, 0`.

Settings have two consumers (`background.js`, `options.js`). Add a setting to
`SETTINGS.getStorageDefaults()` and a normalization helper there, not as a literal in either
consumer. `getDirectRequestTimeout`/`getFlareSolverrRequestTimeout` also contain the legacy-key
migration; preserve it.

FlareSolverr requests are proxied through a local server. Only `http`/`https` endpoints without
credentials are accepted; keep the URL normalization in `SETTINGS.normalizeFlareSolverrUrl`.
Debug response bodies are truncated (`FLARESOLVERR_ERROR_BODY_MAX_LENGTH`) before session storage.

## Code conventions

ESLint is the source of truth; run `npm run lint:js` before committing. In practice:

- 2-space indent, single quotes, semicolons, **space before function parentheses**:
  `async execute (mode, type) {`;
- Stroustrup braces (`}\nelse {`), Unix line endings;
- JSDoc on every function/method, including `@param` and `@returns`; parameter names must match;
- no `console` without a local `// eslint-disable-next-line no-console` (the one exception is
  `console.error` in top-level catch guards);
- no magic numbers: name constants and use them;
- do not grow `background.js` with DOM or storage-presentation logic; pure helpers belong in
  `js/lib/` so they can be VM-tested.

Security rules that are not negotiable:

- write text with `textContent`/`replaceChildren`, never `innerHTML` with untrusted content;
- user/bookmark URLs go through the UI's safe-link allowlist (`http`, `https`, `ftp`, `place`)
  before being assigned to `href`; `javascript:`/`data:` must never become an anchor target;
- keep `content_security_policy` restrictive and do not add inline scripts;
- FlareSolverr credentials in URLs are rejected on purpose.

Accessibility rules:

- every icon-only control needs an accessible name (`data-i18n-aria-label` or `title`);
- confirmation dialogs focus **Cancel**, not the destructive button; `Escape` cancels, `Enter`
  activates the focused button;
- keep `role`, `aria-modal`, focus trapping and keyboard activation when editing dialogs.

## Internationalization

`src/_locales/en/messages.json` is canonical. Any new key must be added to **all 18 locales**;
`test/locales.test.js` fails on a missing or empty key. Use `data-i18n` for text,
`data-i18n-placeholder/-title/-aria-label` for attributes. `i18n.translate()` falls back to the
element's existing text when a key is missing, so keep a sensible English fallback in the HTML.

## Testing

Tests use `node:test` and load classic scripts into a `vm` context with a stub `browser` object
(`test/background.test.js`). Network access is forbidden in tests; `fetch` throws. Add tests for
pure functions (parsing, normalization, counters, tree shaping) and for scripts' exit codes.
`test/lint-html.test.js` builds throwaway HTML directories; `test/locales.test.js` checks locale
parity. When adding a source file that `background.js` depends on, load it in the VM *before*
`background.js`.

## Packaging and release

- `npm run package` replaces `dist/*-<version>.zip` (web-ext derives the file name from the
  manifest name, so it is `bookmarks_organizer_fork-<version>.zip` here) and fails if a manifest
  or HTML reference is missing from the archive.
- `npm run release:notes -- <version>` prints the CHANGELOG section used by `release.yml`.
- Entries for the next release go under `### Unreleased` at the top of `CHANGELOG.md` and stay
  there until the `v<version>` tag exists. The dated heading is what `release.yml` publishes
  verbatim, so dating it early puts a release date on notes that never shipped.
- The release commit does the whole move at once: `### Unreleased` becomes
  `### Version <version> (<date>)` with the date of that run, then the tag is created and pushed.
- A dated section with no tag is wrong: fold its entries back under `### Unreleased` and drop the
  date.
- Version lives in **two** places and must match: `src/manifest.json` and `package.json`. The
  release script takes the version from them and stamps the changelog heading; `release.yml`
  validates both against the `v*` tag.
- `npm run release` publishes: it runs the `lint`, `test` and `package` gates, moves `### Unreleased`
  to the dated heading for the manifest version, commits that as `release: <version>`,
  tags `v<version>`, pushes branch and tag, and creates the GitHub release from the CHANGELOG
  section. `--check` runs the gates only, `--dry-run` prints the plan, `--yes` skips the prompt.
  A dirty tree fails before the release commit is made: the run commits the changelog itself, so
  uncommitted work would be swept into that commit. The commit and the tag stay local until the
  run pushes the branch, then the tag.
- AMO publishing is the `amo` job in `release.yml`: `npm run amo` signs via `web-ext sign` and
  submits with `WEB_EXT_API_KEY`/`WEB_EXT_API_SECRET` (repository secrets). It is idempotent —
  it exits early when the AMO listing already carries the manifest version.
- The first AMO submission needs the listing to exist in the Developer Hub (name, summary,
  description, license, support/homepage): `web-ext sign` uploads a version to an existing listing,
  and a listing created on the fly by the API is rejected for missing that metadata.
- CI: `build.yml` lints/tests/packages on every push; `test.yml` adds the same gates on Node 22
  plus archive and release-note checks on pull requests; `release.yml` publishes on `v<version>`
  and then submits the signed build to AMO.
- Do not add a build/bundling step; the extension is loaded and packaged straight from `src/`.

## Gotchas

- `manifest.json` background scripts and HTML script tags are ordered dependencies.
- `browser.runtime.sendMessage` from the background rejects when no UI page is open in Firefox.
  Any new send either needs a `.catch` or must be inside a path that tolerates rejection.
- `buildResultArray` copies bookmarks before rewriting `children`; never mutate the tree returned
  by `browser.bookmarks.getTree()` (it is also used by callers and tests).
- The scan is long-running by design (retries wait 30–60 s). Preserve stop/restart recovery:
  `ACTIVE_CHECK_SESSION_KEY`, `checkId` validation, and Ignore/Stop must finalize the UI.
- `Shift+F11` was the old shortcut; it conflicts with Firefox's exit-fullscreen, so the default is
  now `Alt+Shift+B`.
- Generated docs (`docs/`) are not tracked; do not commit them.
- AMO's validator reports `ANDROID_INCOMPATIBLE_API` against the `gecko.strict_min_version`
  floor, not `gecko_android`; raising the Android floor alone leaves that warning until the
  desktop floor also covers the API. `data_collection_permissions` is required by AMO and
  needs Firefox 140 (Android 142), so those are the declared floors.

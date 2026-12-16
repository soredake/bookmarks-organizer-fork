'use strict';

/* global STATUS, RESULT_COUNTERS */

const DELAY_SPINNER_TIMEOUT = 500;
const HEADER_SWITCH_POSITION = 100;
const MIN_PROGRESS = 0.01;
const STOP_FALLBACK_DELAY_IN_MS = 10000;
const HTTP_ERROR_STATUS = 400;
const HTTP_STATUS_UPPER_BOUND = 600;
const SAFE_LINK_PROTOCOLS = ['http:', 'https:', 'ftp:', 'place:'];
const elBody = document.querySelector('body');
const elBookmarksErrors = document.getElementById('bookmarks-errors');
const elBookmarksWarnings = document.getElementById('bookmarks-warnings');
const elButton = document.getElementById('submit-button');
const elStopButton = document.getElementById('stop-button');
const elCheckStatus = document.getElementById('check-status');
const elCheckedBookmarks = document.getElementById('checked-bookmarks');
const elDebugOutput = document.getElementById('debug-output');
const elDebugWrapper = document.getElementById('debug-output-wrapper');
const elDeleteAllBookmarksWithErrors = document.getElementById('delete-all-bookmarks-with-errors');
const elFilterBar = document.getElementById('filterbar');
const elFilterErrors = document.getElementById('filter-errors');
const elFilterWarnings = document.getElementById('filter-warnings');
const elFox = document.getElementById('fox');
const elHeaderWrapper = document.getElementById('header-wrapper');
const elHint = document.getElementById('hint');
const elMask = document.getElementById('mask');
const elMode = document.getElementById('mode');
const elPermissionContainer = document.getElementById('permission-container');
const elPermissionGrantButton = document.getElementById('permission-grant-button');
const elProgress = document.getElementById('progress');
const elRepairAllRedirects = document.getElementById('repair-all-redirects');
const elResults = document.getElementById('results');
const elResultWrapper = document.getElementById('result-wrapper');
const elSearch = document.getElementById('search');
const elSettingsButton = document.getElementById('settings-button');
const elShowFlareSolverrErrorsButton = document.getElementById('show-flaresolverr-errors');
const elSpinner = document.getElementById('spinner');
const elStart = document.getElementById('start');
const elTotalBookmarks = document.getElementById('total-bookmarks');

/**
 * @exports ui
 */
const ui = {
  /**
   * State variable, contains the currently selected mode.
   *
   * @type {string}
   */
  mode : 'broken-bookmarks',

  /** @type {?string} */
  checkId : null,

  /**
   * Timer that finishes the UI if the background never confirms a stop request.
   *
   * @type {?number}
   */
  stopFallbackTimer : null,

  /**
   * Disables confirmation messages. It defaults to false and can be changed in the add-on's settings.
   *
   * @type {boolean}
   */
  disableConfirmations : false,

  /**
   * Number of bookmarks with errors or warnings.
   *
   * @type {int}
   */
  markedBookmarks : 0,

  /**
   * Number of bookmarks with warnings.
   *
   * @type {int}
   */
  warnings : 0,

  /**
   * Number of bookmarks with errors.
   *
   * @type {int}
   */
  errors : 0,

  /** @type {Array<Object>} */
  partialBookmarks : [],

  /**
   * boolean, indicates whether the "no results" message should be shown or not.
   *
   * @type {boolean}
   */
  showNoResultsMessage : false,

  /**
   * boolean, indicates whether the search field should be shown or not.
   *
   * @type {boolean}
   */
  showSearchField : false,

  /**
   * boolean, indicates whether the filter checkboxes should be shown or not.
   *
   * @type {boolean}
   */
  showFilterCheckboxes : false,

  /**
   * boolean, indicates whether the button to repair all redirects should be shown or not.
   *
   * @type {boolean}
   */
  showRepairAllRedirectsBtn : false,

  /**
   * boolean, indicates whether the button to remove all broken bookmarks should be shown or not.
   *
   * @type {boolean}
   */
  showRemoveAllBrokenBtn : false,

  /**
   * boolean, indicates whether the debug output should be shown or not.
   *
   * @type {boolean}
   */
  showDebugOutput : false,

  /**
   * boolean, indicates whether the the permission to access all website data is granted or not
   *
   * @type {boolean}
   */
  hasPermission : false,

  /**
   * boolean, indicates whether a previous check state was restored from the background script
   *
   * @type {boolean}
   */
  hasRestoredState : false,

  /**
   * Fired when the initial HTML document has been completely loaded and parsed. Checks the permission to access all
   * website data, counts the bookmarks and initializes the UI script.
   *
   * @returns {void}
   */
  async init () {
    await ui.setupPermission();

    await ui.restoreState();

    if (!ui.hasRestoredState) {
      try {
        await browser.storage.session.remove('bookmarksOrganizerFlareSolverrJsonErrors');
      }
      catch (error) {
        // eslint-disable-next-line no-console
        console.error('Unable to clear previous FlareSolverr JSON error details', error);
      }
    }

    ui.uiscript();
  },

  /**
   * Checks the permission to access all website data and adds the grant permission button listener.
   *
   * @returns {void}
   */
  setupPermission () {
    browser.runtime.sendMessage({
      message : 'check-permission'
    });

    elPermissionGrantButton.onclick = async (e) => {
      e.preventDefault();

      await browser.permissions.request({
        origins : ['<all_urls>']
      });

      browser.runtime.sendMessage({
        message : 'check-permission'
      });
    };
  },

  /**
   * Restores the state of a running or finished check from the background script. This keeps the current check and
   * its results when the user leaves the page, for example to open the settings and to come back with the back button.
   *
   * @returns {Promise<void>} - resolves after the state has been applied to the UI
   */
  async restoreState () {
    let state = null;

    try {
      state = await browser.runtime.sendMessage({ message : 'get-state' });
    }
    catch (error) {
      return;
    }

    if (!state || (!state.started && !state.progress && !state.finished)) {
      return;
    }

    if (state.started) {
      ui.handleResponse(state.started);
      elMask.classList.remove('hidden');
      elSpinner.classList.remove('hidden');
    }

    if (state.progress) {
      ui.handleResponse(state.progress);
    }

    if (state.finished) {
      ui.handleResponse(state.finished);
    }

    ui.hasRestoredState = true;
  },

  /**
   * A general confirmation dialog implementation, used by various methods.
   *
   * @param {string} msg - confirmation message
   *
   * @returns {Promise} - resolves on success (OK button)
   */
  confirm (msg) {
    const modal = document.getElementById('confirm-dialog');
    const elMessage = document.getElementById('confirm-message');
    const closeButton = document.getElementById('confirm-close-button');
    const cancelButton = document.getElementById('btn-cancel');
    const submitButton = document.getElementById('btn-confirm');
    const previouslyFocused = document.activeElement;

    modal.classList.remove('hidden');
    elMessage.textContent = msg;

    return new Promise((resolve) => {
      let settled = false;
      let finish = null;

      const onCancel = () => {
        finish(false);
      };

      const onConfirm = () => {
        finish(true);
      };

      const onModalClick = (e) => {
        if (e.target === modal) {
          finish(false);
        }
      };

      const onKeydown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
        else if (e.key === 'Tab') {
          const focusable = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
          if (focusable.length === 0) {
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
          else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      finish = (confirmed) => {
        if (settled) {
          return;
        }
        settled = true;
        window.removeEventListener('keydown', onKeydown, true);
        modal.removeEventListener('click', onModalClick);
        closeButton.removeEventListener('click', onCancel);
        cancelButton.removeEventListener('click', onCancel);
        submitButton.removeEventListener('click', onConfirm);
        modal.classList.add('hidden');

        if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
          previouslyFocused.focus();
        }

        resolve(confirmed);
      };

      window.addEventListener('keydown', onKeydown, true);
      modal.addEventListener('click', onModalClick);
      closeButton.addEventListener('click', onCancel);
      cancelButton.addEventListener('click', onCancel);
      submitButton.addEventListener('click', onConfirm);
      cancelButton.focus();
    });
  },

  /**
   * Setup method for the user interface, called by init().
   *
   * @returns {void}
   */
  uiscript () {
    const delta = 5;
    let lastScrollTop = 0;
    let rafTimer = null;

    const hasScrolled = function () {
      const { scrollTop } = document.documentElement;

      if (Math.abs(lastScrollTop - scrollTop) <= delta) {
        return;
      }

      if (scrollTop > HEADER_SWITCH_POSITION) {
        elHeaderWrapper.classList.remove('default');
        elHeaderWrapper.classList.add('compact');
      }
      else {
        elHeaderWrapper.classList.remove('compact');
        elHeaderWrapper.classList.add('default');
      }

      lastScrollTop = scrollTop;
    };

    window.addEventListener('scroll', () => {
      cancelAnimationFrame(rafTimer);
      rafTimer = requestAnimationFrame(hasScrolled);
    });

    const closeButton = document.getElementById('hint-close-button');
    closeButton.onclick = function () {
      elHint.classList.add('hidden');
    };

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const target = e.target instanceof Element ? e.target.closest('[data-action], #mass-actions a, .close') : null;
        if (target) {
          e.preventDefault();
          target.click();
        }

        return;
      }

      if (e.key !== 'Escape') {
        return;
      }

      const modalOpen = ['modal-dialog', 'confirm-dialog'].some((id) => {
        const modal = document.getElementById(id);

        return modal && !modal.classList.contains('hidden');
      });
      if (!modalOpen) {
        elHint.classList.add('hidden');
      }
    });

    if (!ui.hasRestoredState) {
      setTimeout(() => {
        elMask.classList.remove('hidden');
        elSpinner.classList.remove('hidden');
      }, DELAY_SPINNER_TIMEOUT);
    }
  },

  /**
   * Fired when the Fox icon is clicked.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  handleFoxMessageClick (e) {
    e.preventDefault();
    elHint.classList.toggle('hidden');
  },

  /**
   * Fired when the bookmarks check mode is changed.
   *
   * @returns {void}
   */
  onModeChange () {
    ui.mode = this.value;

    // check for permission, the resulting event will take care of necessary UI changes
    browser.runtime.sendMessage({
      message : 'check-permission'
    });
  },

  /**
   * Fired when the button for starting a bookmark check is clicked.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  execute (e) {
    e.preventDefault();
    browser.runtime.sendMessage({
      message : 'execute',
      mode : elMode.value
    });
  },

  /**
   * Requests that the current check stop after its active work is cancelled.
   *
   * @returns {void}
   */
  stopCheck () {
    elStopButton.disabled = true;
    elCheckStatus.textContent = browser.i18n.getMessage('check_stopping') || 'Stopping…';
    elCheckStatus.classList.remove('hidden');

    browser.runtime.sendMessage({ message : 'stop' }).catch(() => null);

    // The background finishes the check itself, but a dead background context must not leave the UI stuck.
    clearTimeout(ui.stopFallbackTimer);
    ui.stopFallbackTimer = setTimeout(() => {
      ui.finishPartialCheck(null, true);
    }, STOP_FALLBACK_DELAY_IN_MS);
  },

  /**
   * Finishes the visible check from its latest partial results snapshot.
   *
   * @param {?string} checkId - check identity for watchdog-triggered completion
   * @param {boolean} stopped - whether the user pressed the Stop button
   *
   * @returns {void}
   */
  finishPartialCheck (checkId = null, stopped = false) {
    if (ui.mode !== 'broken-bookmarks' || elStopButton.classList.contains('hidden')) {
      return;
    }
    if (checkId && checkId !== ui.checkId) {
      return;
    }

    clearTimeout(ui.stopFallbackTimer);
    ui.stopFallbackTimer = null;
    ui.handleResponse({
      message : 'finished',
      mode : ui.mode,
      bookmarks : ui.partialBookmarks,
      totalBookmarks : parseInt(elTotalBookmarks.textContent, 10) || 0,
      checkedBookmarks : parseInt(elCheckedBookmarks.textContent, 10) || 0,
      bookmarksErrors : ui.errors,
      bookmarksWarnings : ui.warnings,
      disableConfirmations : ui.disableConfirmations,
      debug : [],
      stopped : stopped,
      checkId : ui.checkId
    });
  },

  /**
   * Fired when a message is sent from the background script to the UI script.
   *
   * @param {Object} response - contains the response from the background script
   *
   * @returns {void}
   */
  // eslint-disable-next-line complexity
  handleResponse (response) {
    if (response.message === 'permission-granted') {
      ui.hasPermission = true;
      elPermissionContainer.classList.add('hidden');

      if (response.has_bookmarks) {
        elButton.disabled = false;
      }
    }
    else if (response.message === 'permission-revoked') {
      ui.hasPermission = false;

      if (ui.mode === 'broken-bookmarks') {
        elButton.disabled = true;

        if (elResultWrapper.classList.contains('hidden')) {
          elPermissionContainer.classList.remove('hidden');
        }
      }
      else {
        elPermissionContainer.classList.add('hidden');

        if (response.has_bookmarks) {
          elButton.disabled = false;
        }
      }
    }
    else if (response.message === 'started') {
      ui.checkId = response.checkId || null;
      ui.partialBookmarks = [];
      clearTimeout(ui.stopFallbackTimer);
      ui.stopFallbackTimer = null;
      elCheckStatus.classList.add('hidden');
      elCheckStatus.textContent = '';
      elButton.classList.add('hidden');
      elShowFlareSolverrErrorsButton.classList.add('hidden');
      elStopButton.classList.remove('hidden');
      elStopButton.disabled = false;
      elMask.classList.remove('is-hidden');
      elMask.classList.add('active-check');
      elSpinner.classList.add('active-check');
      elSpinner.classList.remove('is-hidden');
      elResultWrapper.classList.add('hidden');
      elStart.classList.add('hidden');
      elHint.getElementsByClassName('notice')[0].textContent = browser.i18n.getMessage('greeting');
      elHint.getElementsByClassName('content')[0].textContent = browser.i18n.getMessage('intro_check');
      elHint.classList.add('hidden');
      elHint.classList.remove('success');
      elResults.textContent = '';
      elDebugOutput.textContent = '';
      elProgress.setAttribute('value', MIN_PROGRESS.toString());
      elCheckedBookmarks.textContent = '0';
      elBookmarksErrors.textContent = '0';
      elBookmarksWarnings.textContent = '0';
      elButton.disabled = true;
      elFilterErrors.checked = true;
      elFilterWarnings.checked = true;
      elSearch.value = '';
    }
    else if (response.message === 'total-bookmarks') {
      elTotalBookmarks.textContent = response.total_bookmarks;

      if (ui.checkId === null) {
        elMask.classList.add('is-hidden');
        elSpinner.classList.add('is-hidden');
      }

      if (response.total_bookmarks === 0) {
        elStart.classList.add('hidden');
        elHint.getElementsByClassName('notice')[0].textContent = browser.i18n.getMessage('no_marked_bookmarks_title');
        elHint.getElementsByClassName('content')[0].textContent = browser.i18n.getMessage('no_marked_bookmarks');
        elHint.classList.add('success');
        elHint.classList.remove('hidden');
        elButton.disabled = true;
      }
      else if (ui.hasPermission || ui.mode !== 'broken-bookmarks') {
        elButton.disabled = false;
      }
    }
    else if (response.message === 'total-bookmarks-changed') {
      elTotalBookmarks.textContent = response.total_bookmarks;
      elButton.disabled = (ui.mode === 'broken-bookmarks' && !ui.hasPermission) || response.total_bookmarks === 0;
    }
    else if (response.message === 'update-counters') {
      elTotalBookmarks.textContent = response.total_bookmarks;
      elCheckedBookmarks.textContent = response.checked_bookmarks;
      elBookmarksErrors.textContent = response.bookmarks_errors;
      elBookmarksWarnings.textContent = response.bookmarks_warnings;
      elProgress.setAttribute('value', response.progress);
      ui.markedBookmarks = response.bookmarks_errors + response.bookmarks_warnings;
      ui.warnings = response.bookmarks_warnings;
      ui.errors = response.bookmarks_errors;
      if (Array.isArray(response.partial_bookmarks)) {
        ui.partialBookmarks = response.partial_bookmarks;
      }
    }
    else if (response.message === 'flare-scan-watchdog-timeout') {
      // The background context may have restarted while FlareSolverr was stalled.
      // It can no longer settle the old promises, so finish this UI from saved progress.
      if (response.checkId && response.checkId === ui.checkId) {
        ui.finishPartialCheck(response.checkId);
      }
    }
    else if (response.message === 'finished') {
      if (response.checkId && response.checkId !== ui.checkId) {
        if (response.hasFlareSolverrJsonErrors && (!ui.checkId || response.stopped)) {
          elShowFlareSolverrErrorsButton.classList.remove('hidden');
        }

        return;
      }
      ui.checkId = null;
      ui.disableConfirmations = response.disableConfirmations;
      clearTimeout(ui.stopFallbackTimer);
      ui.stopFallbackTimer = null;
      ui.showStoppedStatus(response.stopped);

      if (Number.isInteger(response.totalBookmarks)) {
        elTotalBookmarks.textContent = response.totalBookmarks;
        elCheckedBookmarks.textContent = response.checkedBookmarks;
        elBookmarksErrors.textContent = response.bookmarksErrors;
        elBookmarksWarnings.textContent = response.bookmarksWarnings;
        ui.markedBookmarks = response.bookmarksErrors + response.bookmarksWarnings;
        ui.errors = response.bookmarksErrors;
        ui.warnings = response.bookmarksWarnings;
      }

      ui.buildBookmarksTree(response.bookmarks);
      ui.hideEmptyCategories();

      if (ui.markedBookmarks === 0) {
        ui.showNoResultsMessage = true;
        ui.showSearchField = false;
      }
      else {
        ui.showNoResultsMessage = false;
        ui.showSearchField = true;
        elSearch.focus();
      }

      if (response.mode !== 'broken-bookmarks' || ui.markedBookmarks === 0) {
        ui.showFilterCheckboxes = false;
      }
      else {
        ui.showFilterCheckboxes = true;
      }

      if (ui.warnings === 0) {
        ui.showRepairAllRedirectsBtn = false;
      }
      else {
        ui.showRepairAllRedirectsBtn = true;
      }

      if (ui.errors === 0) {
        ui.showRemoveAllBrokenBtn = false;
      }
      else {
        ui.showRemoveAllBrokenBtn = true;
      }

      const debugEntries = Array.isArray(response.debug) ? response.debug : [];
      if (debugEntries.length === 0) {
        ui.showDebugOutput = false;
      }
      else {
        elDebugOutput.textContent = JSON.stringify(debugEntries, null, 2);
        ui.showDebugOutput = true;
      }

      if (response.hasFlareSolverrJsonErrors) {
        elShowFlareSolverrErrorsButton.classList.remove('hidden');
      }

      ui.doUiCleanup();
    }
    else if (response.message === 'show-duplicates-ui') {
      ui.checkId = null;
      ui.disableConfirmations = response.disableConfirmations;
      ui.showStoppedStatus(response.stopped);
      elBookmarksErrors.textContent = response.errors;

      if (response.errors === 0) {
        ui.showNoResultsMessage = true;
      }
      else {
        ui.showNoResultsMessage = false;
      }

      ui.showSearchField = false;
      ui.showFilterCheckboxes = false;
      ui.showRepairAllRedirectsBtn = false;
      ui.showRemoveAllBrokenBtn = false;
      ui.showDebugOutput = false;

      ui.buildDuplicatesUi(response.bookmarks);
      ui.doUiCleanup();
    }
    else if (response.message === 'update-listitem') {
      const listItem = document.getElementById(response.bookmarkId);

      if (!listItem) {
        return;
      }

      if (response.mode === 'duplicate') {
        const title = browser.i18n.getMessage('bookmark_name') + ': ' + response.title;
        const path = Array.isArray(response.path) ? response.path.join(' / ') : '';

        listItem.getElementsByClassName('name')[0].textContent = title;
        listItem.getElementsByClassName('url')[0].textContent = browser.i18n.getMessage('bookmark_path') + ': ' + path;
      }
      else {
        response.bookmark.status = STATUS.UNKNOWN;
        listItem.replaceWith(ui.getSingleNode(response.bookmark));
      }
    }
    else if (response.message === 'change-disable-confirmations-state') {
      ui.disableConfirmations = response.disableConfirmations;
    }
  },

  /**
   * Shows whether results represent a completed or interrupted check.
   *
   * @param {boolean} stopped - whether the current check was stopped early
   *
   * @returns {void}
   */
  showStoppedStatus (stopped) {
    if (stopped) {
      elCheckStatus.textContent = browser.i18n.getMessage('check_stopped') || 'Check stopped. Showing results collected so far.';
      elCheckStatus.classList.remove('hidden');
    }
    else {
      elCheckStatus.textContent = '';
      elCheckStatus.classList.add('hidden');
    }
  },

  /**
   * Shows and hides elements based on the check mode and the result.
   *
   * @returns {void}
   */
  doUiCleanup () {
    elMask.classList.add('is-hidden');
    elMask.classList.remove('active-check');
    elSpinner.classList.add('is-hidden');
    elSpinner.classList.remove('active-check');

    elButton.disabled = false;
    elButton.classList.remove('hidden');
    elStopButton.classList.add('hidden');
    elStopButton.disabled = false;
    elResultWrapper.classList.remove('hidden');
    elStart.classList.add('hidden');
    elSearch.focus();

    if (ui.showNoResultsMessage) {
      elResultWrapper.classList.add('hidden');
      elHint.getElementsByClassName('notice')[0].textContent = browser.i18n.getMessage('no_marked_bookmarks_title');
      elHint.getElementsByClassName('content')[0].textContent = browser.i18n.getMessage('no_marked_bookmarks');
      elHint.classList.add('success');
      elHint.classList.remove('hidden');
    }
    else {
      elHint.getElementsByClassName('notice')[0].textContent = browser.i18n.getMessage('some_marked_bookmarks_title');
      elHint.getElementsByClassName('content')[0].textContent = browser.i18n.getMessage('some_marked_bookmarks');
      elHint.classList.remove('success');
    }

    if (ui.showRepairAllRedirectsBtn) {
      elRepairAllRedirects.classList.remove('hidden');
    }
    else {
      elRepairAllRedirects.classList.add('hidden');
    }

    if (ui.showRemoveAllBrokenBtn) {
      elDeleteAllBookmarksWithErrors.classList.remove('hidden');
    }
    else {
      elDeleteAllBookmarksWithErrors.classList.add('hidden');
    }

    if (ui.showSearchField) {
      elSearch.classList.remove('hidden');
    }
    else {
      elSearch.classList.add('hidden');
    }

    if (ui.showFilterCheckboxes) {
      elFilterBar.classList.remove('hidden');
    }
    else {
      elFilterBar.classList.add('hidden');
    }

    if (ui.showDebugOutput) {
      elDebugWrapper.classList.remove('hidden');
    }
    else {
      elDebugWrapper.classList.add('hidden');
    }
  },

  /**
   * Builds the user interface for the duplicates mode.
   *
   * @param {Array.<bookmarks.BookmarkTreeNode>} bookmarks - a tree of bookmarks
   *
   * @returns {void}
   */
  buildDuplicatesUi (bookmarks) {
    const list = document.createElement('ul');
    list.classList.add('duplicates-item');

    for (const url in bookmarks) {
      if (Object.hasOwn(bookmarks, url)) {
        list.appendChild(ui.getSingleDuplicateNode(bookmarks, url));
      }
    }

    elResults.appendChild(list);
  },

  /**
   * Gets the HTML for a single bookmark item for the duplicates mode.
   *
   * @param {Array.<bookmarks.BookmarkTreeNode>} bookmarks - an array of bookmarks
   * @param {string} url - the url of the duplicate bookmarks
   *
   * @returns {HTMLElement} - the HTML for a single bookmark list item
   */
  getSingleDuplicateNode (bookmarks, url) {
    const template = document.getElementById('duplicates-template').content.cloneNode(true);
    const elListItem = document.createElement('li');
    elListItem.classList.add('error');

    const elUrlText = document.createTextNode(url);
    const elUrl = template.querySelector('.url');
    elUrl.appendChild(elUrlText);
    ui.setSafeLink(elUrl, url);
    elListItem.appendChild(elUrl);

    const elDuplicatesList = document.createElement('ul');
    elDuplicatesList.classList.add('duplicates');

    const duplicates = bookmarks[url];

    for (const duplicate of duplicates) {
      const elDuplicate = document.createElement('li');
      elDuplicate.id = duplicate.id;

      const elDuplicateName = document.createElement('div');
      elDuplicateName.classList.add('name');
      elDuplicateName.textContent = browser.i18n.getMessage('bookmark_name') + ': ' + duplicate.title;
      elDuplicate.appendChild(elDuplicateName);

      let duplicatePath = Array.isArray(duplicate.path) ? duplicate.path.join(' / ') : '';
      if (!duplicatePath) {
        duplicatePath = '/';
      }

      const elDuplicatePath = document.createElement('div');
      elDuplicatePath.classList.add('url');
      elDuplicatePath.textContent = browser.i18n.getMessage('bookmark_path') + ': ' + duplicatePath;
      elDuplicate.appendChild(elDuplicatePath);

      const elActionButtons = document.createElement('div');
      elActionButtons.classList.add('action-buttons');

      const elEditButton = ui.createActionButton(browser.i18n.getMessage('bookmark_action_edit'), {
        'data-id' : duplicate.id,
        'data-action' : 'edit',
        'data-name' : duplicate.title,
        'data-url' : duplicate.url,
        'data-mode' : 'duplicate'
      });
      elActionButtons.appendChild(elEditButton);

      const elDeleteButton = ui.createActionButton(browser.i18n.getMessage('bookmark_action_delete'), {
        'data-id' : duplicate.id,
        'data-action' : 'delete',
        'data-confirmation' : 'true',
        'data-confirmation-msg' : browser.i18n.getMessage('bookmark_confirmation_delete')
      });
      elActionButtons.appendChild(elDeleteButton);

      elDuplicate.appendChild(elActionButtons);
      elDuplicatesList.appendChild(elDuplicate);
    }

    elListItem.appendChild(elDuplicatesList);

    return elListItem;
  },

  /**
   * Builds the user interface for other modes than the duplicates mode.
   *
   * @param {Array.<bookmarks.BookmarkTreeNode>} bookmarks - a tree of bookmarks
   *
   * @returns {void}
   */
  buildBookmarksTree (bookmarks) {
    elResults.appendChild(ui.getNodes(bookmarks));
  },

  /**
   * Gets the HTML for all nodes for other modes than the duplicates mode.
   *
   * @param {Array.<bookmarks.BookmarkTreeNode>} bookmarks - a tree of bookmarks
   *
   * @returns {HTMLElement} - the HTML for an unordered list of bookmarks
   */
  getNodes (bookmarks) {
    const list = document.createElement('ul');

    for (const bookmark of bookmarks) {
      if (bookmark.url || (!bookmark.url && bookmark.children.length > 0)) {
        list.appendChild(ui.getSingleNode(bookmark));
      }
    }

    return list;
  },

  /**
   * Gets the HTML for a single bookmark for other modes than the duplicates mode.
   *
   * @param {bookmarks.BookmarkTreeNode} bookmark - a single bookmark
   *
   * @returns {HTMLElement} - the HTML for a single bookmark list item
   */
  getSingleNode (bookmark) {
    let template = null;
    const li = document.createElement('li');
    li.id = bookmark.id;
    li.setAttribute('data-filter-searchfield', 'true');
    li.setAttribute('data-filter-checkbox', 'true');

    if (bookmark.url) {
      li.classList.add('is-bookmark');
      template = document.getElementById('result-template-url').content.cloneNode(true);

      const elName = template.querySelector('.name');
      let { title } = bookmark;

      if (!title) {
        elName.classList.add('no-name');
        title = browser.i18n.getMessage('bookmark_no_name');
      }

      const elNameText = document.createTextNode(title);
      elName.appendChild(elNameText);

      const elUrlText = document.createTextNode(bookmark.url);
      const elUrl = template.querySelector('.url');
      elUrl.appendChild(elUrlText);
      ui.setSafeLink(elUrl, bookmark.url);

      if (bookmark.directRequestResult) {
        const elDirectRequestResult = template.querySelector('.direct-request-result');
        elDirectRequestResult.textContent = `${browser.i18n.getMessage('direct_result_label')}: ${bookmark.directRequestResult}`;
      }

      if (bookmark.flareSolverrResult) {
        const elFlareSolverrResult = template.querySelector('.flare-solverr-result');
        elFlareSolverrResult.textContent = `${browser.i18n.getMessage('flaresolverr_result_label')}: ${bookmark.flareSolverrResult}`;
      }

      if (bookmark.status) {
        switch (bookmark.status) {
          case STATUS.REDIRECT:
            li.classList.add('warning', 'redirect');
            break;
          case STATUS.NOT_FOUND:
            li.classList.add('error');
            break;
          case STATUS.FETCH_ERROR:
          case STATUS.TIMEOUT:
          case STATUS.UNKNOWN:
            li.classList.add('unknown');
            break;
          default:
            if (bookmark.status >= HTTP_ERROR_STATUS && bookmark.status < HTTP_STATUS_UPPER_BOUND) {
              li.classList.add('error');
            }
        }
      }
      else {
        li.classList.add('error');
      }

      const elActionButtons = template.querySelector('.action-buttons');

      const elEditButton = ui.createActionButton(browser.i18n.getMessage('bookmark_action_edit'), {
        'data-id' : bookmark.id,
        'data-action' : 'edit',
        'data-name' : bookmark.title,
        'data-url' : bookmark.url,
        'data-mode' : 'default'
      });
      elActionButtons.appendChild(elEditButton);

      if (bookmark.status && bookmark.status === STATUS.REDIRECT) {
        const elNewUrlText = document.createTextNode(bookmark.newUrl);
        const elNewUrl = template.querySelector('.new-url');
        elNewUrl.appendChild(elNewUrlText);
        ui.setSafeLink(elNewUrl, bookmark.newUrl);

        const elRepairRedirectButton = ui.createActionButton(
          browser.i18n.getMessage('bookmark_action_repair_redirect'),
          {
            'data-id' : bookmark.id,
            'data-action' : 'repair-redirect',
            'data-confirmation' : 'true',
            'data-confirmation-msg' : browser.i18n.getMessage('bookmark_confirmation_repair_redirect'),
            'data-new-url' : bookmark.newUrl
          }
        );
        elActionButtons.appendChild(elRepairRedirectButton);
      }

      const elDeleteButton = ui.createActionButton(browser.i18n.getMessage('bookmark_action_delete'), {
        'data-id' : bookmark.id,
        'data-action' : 'delete',
        'data-confirmation' : 'true',
        'data-confirmation-msg' : browser.i18n.getMessage('bookmark_confirmation_delete')
      });
      elActionButtons.appendChild(elDeleteButton);

      const elIgnoreButton = ui.createActionButton(browser.i18n.getMessage('bookmark_action_add_to_whitelist'), {
        'data-id' : bookmark.id,
        'data-action' : 'ignore',
        'data-confirmation' : 'true',
        'data-confirmation-msg' : browser.i18n.getMessage('bookmark_confirmation_whitelist')
      });
      elActionButtons.appendChild(elIgnoreButton);
    }
    else {
      template = document.getElementById('result-template-name').content.cloneNode(true);

      const title = bookmark.title ? bookmark.title : browser.i18n.getMessage('bookmark_no_name');
      const elNameText = document.createTextNode(title);
      const elName = template.querySelector('.name');
      elName.appendChild(elNameText);
    }

    li.appendChild(template);

    if (bookmark.children && bookmark.children.length > 0) {
      li.classList.add('has-children');
      li.appendChild(ui.getNodes(bookmark.children));
    }

    return li;
  },

  /**
   * Creates an action link that is reachable with the keyboard and announced as a button.
   *
   * @param {string} label - the visible label of the action
   * @param {Object.<string, string>} attributes - the data attributes describing the action
   *
   * @returns {HTMLAnchorElement} - the action element
   */
  createActionButton (label, attributes) {
    const elButton = document.createElement('a');
    elButton.appendChild(document.createTextNode(label));
    elButton.setAttribute('href', '#');
    elButton.setAttribute('role', 'button');
    elButton.setAttribute('tabindex', '0');

    for (const [name, value] of Object.entries(attributes)) {
      if (typeof value === 'string') {
        elButton.setAttribute(name, value);
      }
    }

    return elButton;
  },

  /**
   * Turns a link into a real link only when its protocol is one the interface may open.
   *
   * @param {HTMLAnchorElement} elLink - the link element
   * @param {string} url - the URL of the bookmark
   *
   * @returns {void}
   */
  setSafeLink (elLink, url) {
    let parsedUrl = null;

    try {
      parsedUrl = new URL(url);
    }
    catch (error) {
      return;
    }

    if (!SAFE_LINK_PROTOCOLS.includes(parsedUrl.protocol)) {
      return;
    }

    elLink.setAttribute('href', url);
    elLink.setAttribute('target', '_blank');
    elLink.setAttribute('rel', 'noopener');
  },

  /**
   * Escapes a string so it can be used as a literal inside a regular expression.
   *
   * @param {string} value - the raw search input
   *
   * @returns {string} - the escaped input
   */
  escapeRegExp (value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  },

  /**
   * Keeps the visible result counters in sync after a single result was removed.
   *
   * @param {number} errorsDelta - the change of the error count
   * @param {number} warningsDelta - the change of the warning count
   *
   * @returns {void}
   */
  adjustResultCounters (errorsDelta, warningsDelta) {
    ui.errors = Math.max(0, ui.errors + errorsDelta);
    ui.warnings = Math.max(0, ui.warnings + warningsDelta);
    ui.markedBookmarks = ui.errors + ui.warnings;
    elBookmarksErrors.textContent = ui.errors.toString();
    elBookmarksWarnings.textContent = ui.warnings.toString();
  },

  /**
   * Shows the edit overlay for a broken bookmark.
   *
   * @param {int} bookmarkId - the id of the bookmark
   * @param {string} title - the current title of the bookmark
   * @param {string} url - the current url of the bookmark
   * @param {string} mode - the mode of the bookmark check
   *
   * @returns {void}
   */
  showEditBookmarkOverlay (bookmarkId, title, url, mode) {
    const modal = document.getElementById('modal-dialog');
    const form = modal.querySelector('form');
    const elName = document.getElementById('name');
    const elUrl = document.getElementById('url');
    const closeButton = document.getElementById('close-button');
    const previouslyFocused = document.activeElement;
    let hideModal = null;

    const onSubmit = (e) => {
      e.preventDefault();
      hideModal();
      ui.editBookmark(bookmarkId, elName.value, elUrl.value, mode);
    };

    const onModalClick = (e) => {
      if (e.target === modal) {
        hideModal();
      }
    };

    const onKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        hideModal();
      }
    };

    hideModal = () => {
      modal.classList.add('hidden');
      modal.removeEventListener('click', onModalClick);
      window.removeEventListener('keydown', onKeydown, true);
      form.removeEventListener('submit', onSubmit);
      closeButton.removeEventListener('click', hideModal);

      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };

    modal.classList.remove('hidden');
    elName.value = title || '';
    elUrl.value = url || '';

    closeButton.addEventListener('click', hideModal);
    modal.addEventListener('click', onModalClick);
    window.addEventListener('keydown', onKeydown, true);
    form.addEventListener('submit', onSubmit);

    elName.focus();
  },

  /**
   * This method is used to edit a bookmark.
   *
   * @param {int} bookmarkId - the id of the bookmark
   * @param {string} title - the new title of the bookmark
   * @param {string} url - the new url of the bookmark
   * @param {string} mode - the mode of the bookmark check
   *
   * @returns {void}
   */
  editBookmark (bookmarkId, title, url, mode) {
    browser.runtime.sendMessage({
      message : 'edit',
      bookmarkId : bookmarkId,
      title : title,
      url : url,
      mode : mode
    });
  },

  /**
   * This method is used to delete a bookmark.
   *
   * @param {string} bookmarkId - the id of the bookmark
   * @param {string} [kind] - 'warning' for redirect warnings, otherwise 'error'
   *
   * @returns {Promise<boolean>} - whether the bookmark was deleted
   */
  async deleteBookmark (bookmarkId, kind = 'error') {
    try {
      await browser.runtime.sendMessage({
        message : 'remove',
        bookmarkId : bookmarkId
      });
    }
    catch (error) {
      // eslint-disable-next-line no-console
      console.error('Unable to delete bookmark', error);

      return false;
    }

    // The number of total bookmarks will automatically be reduced by one in the onRemoved handler in background.js.
    // We also want to reduce the number of checked bookmarks so that there will never be more checked than total
    // bookmarks.
    const checked = Math.max(0, (parseInt(elCheckedBookmarks.textContent, 10) || 0) - 1);
    elCheckedBookmarks.textContent = checked.toString();

    if (ui.mode === 'broken-bookmarks') {
      const [errors, warnings] = RESULT_COUNTERS.getDeltas('delete', kind);
      ui.adjustResultCounters(errors, warnings);
    }

    return true;
  },

  /**
   * This method is used to change the url of a bookmark which is marked as redirect.
   *
   * @param {string} bookmarkId - the id of the bookmark
   * @param {string} newUrl - the new url of the bookmark
   *
   * @returns {Promise<boolean>} - whether the redirect was repaired
   */
  async repairRedirect (bookmarkId, newUrl) {
    try {
      await browser.runtime.sendMessage({
        message : 'repair-redirect',
        bookmarkId : bookmarkId,
        newUrl : newUrl
      });
    }
    catch (error) {
      // eslint-disable-next-line no-console
      console.error('Unable to repair redirect', error);

      return false;
    }

    if (ui.mode === 'broken-bookmarks') {
      const [errors, warnings] = RESULT_COUNTERS.getDeltas('repair-redirect');
      ui.adjustResultCounters(errors, warnings);
    }

    return true;
  },

  /**
   * This method is used to add a bookmark to the whitelist.
   *
   * @param {int} bookmarkId - the id of the bookmark
   * @param {string} [kind] - 'warning' for redirect warnings, otherwise 'error'
   *
   * @returns {Promise<boolean>} - whether the bookmark was ignored
   */
  async ignoreBookmark (bookmarkId, kind = 'error') {
    try {
      await browser.runtime.sendMessage({
        message : 'ignore',
        bookmarkId : bookmarkId
      });
    }
    catch (error) {
      // eslint-disable-next-line no-console
      console.error('Unable to ignore bookmark', error);

      return false;
    }

    if (ui.mode === 'broken-bookmarks') {
      const [errors, warnings] = RESULT_COUNTERS.getDeltas('ignore', kind);
      ui.adjustResultCounters(errors, warnings);
    }

    return true;
  },

  /**
   * Fired when one of the action buttons is clicked.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  async handleActionButtonClicks (e) {
    const actionElement = e.target.closest('[data-action]');

    if (actionElement) {
      e.preventDefault();

      if (actionElement.getAttribute('data-confirmation') && !ui.disableConfirmations) {
        const confirmed = await ui.confirm(actionElement.getAttribute('data-confirmation-msg'));

        if (!confirmed) {
          return;
        }
      }

      const bookmarkId = actionElement.getAttribute('data-id');
      const elBookmark = document.getElementById(bookmarkId);
      const title = actionElement.getAttribute('data-name');
      const url = actionElement.getAttribute('data-url');
      const mode = actionElement.getAttribute('data-mode');
      const isWarning = elBookmark ? elBookmark.classList.contains('redirect') : false;
      const kind = isWarning ? 'warning' : 'error';
      let succeeded = false;

      switch (actionElement.getAttribute('data-action')) {
        case 'edit':
          ui.showEditBookmarkOverlay(bookmarkId, title, url, mode);
          break;
        case 'delete':
          succeeded = await ui.deleteBookmark(bookmarkId, kind);
          break;
        case 'repair-redirect':
          succeeded = await ui.repairRedirect(bookmarkId, actionElement.getAttribute('data-new-url'));
          break;
        case 'ignore':
          succeeded = await ui.ignoreBookmark(bookmarkId, kind);
          break;
        default:
          // do nothing
      }

      if (succeeded && elBookmark) {
        elBookmark.remove();
        ui.hideEmptyCategories();
      }
    }
    else if (e.target.closest('[data-filter]')) {
      ui.applyCheckboxFilter(e);
    }
  },

  /**
   * This method is used to change the url of all bookmarks which are marked as redirect.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  async repairAllRedirects (e) {
    e.preventDefault();

    if (!ui.disableConfirmations) {
      const confirmed = await ui.confirm(browser.i18n.getMessage('bookmark_confirmation_repair_all_redirects'));

      if (!confirmed) {
        return;
      }
    }

    const bookmarks = elResults.querySelectorAll('li.redirect');

    for (const bookmark of bookmarks) {
      if (!bookmark.classList.contains('hidden')) {
        const elNewUrl = bookmark.getElementsByClassName('new-url')[0];
        const newUrl = elNewUrl.getAttribute('href') || elNewUrl.textContent;
        // eslint-disable-next-line no-await-in-loop
        const repaired = await ui.repairRedirect(bookmark.id, newUrl);

        if (repaired) {
          bookmark.remove();
        }
      }
    }

    ui.hideEmptyCategories();
  },

  /**
   * This method is used to delete all broken bookmarks.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  async deleteAllBookmarksWithErrors (e) {
    e.preventDefault();

    if (!ui.disableConfirmations) {
      const confirmed = await ui.confirm(browser.i18n.getMessage('bookmark_confirmation_delete_all_broken'));

      if (!confirmed) {
        return;
      }
    }

    const bookmarks = elResults.querySelectorAll('li.is-bookmark.error');

    for (const bookmark of bookmarks) {
      if (!bookmark.classList.contains('hidden')) {
        // eslint-disable-next-line no-await-in-loop
        const deleted = await ui.deleteBookmark(bookmark.id);

        if (deleted) {
          bookmark.remove();
        }
      }
    }

    ui.hideEmptyCategories();
  },

  /**
   * This method is used to filter the result based on the search field.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  applySearchFieldFilter (e) {
    const matcher = new RegExp(ui.escapeRegExp(e.target.value), 'i');
    const urls = elResults.querySelectorAll('.url');

    for (const url of urls) {
      const parentElement = url.parentNode.parentNode;
      const title = parentElement.querySelector('.name');

      if (matcher.test(title.textContent) || matcher.test(url.textContent)) {
        parentElement.setAttribute('data-filter-searchfield', 'true');
      }
      else {
        parentElement.removeAttribute('data-filter-searchfield');
      }
    }

    ui.hideFilteredElements();
  },

  /**
   * This method is used to filter the result based on the checkboxes for errors and warnings.
   *
   * @param {MouseEvent} e - event
   *
   * @returns {void}
   */
  applyCheckboxFilter (e) {
    const urls = elResults.querySelectorAll('.url');

    for (const url of urls) {
      const parentElement = url.parentNode.parentNode;

      if (parentElement.classList.contains(e.target.getAttribute('data-filter'))) {
        if (e.target.checked) {
          parentElement.setAttribute('data-filter-checkbox', 'true');
        }
        else {
          parentElement.removeAttribute('data-filter-checkbox');
        }
      }
    }

    ui.hideFilteredElements();
  },

  /**
   * This method is used to hide all result items which are filtered by the search field or the checkboxes.
   *
   * @returns {void}
   */
  hideFilteredElements () {
    const elements = elResults.querySelectorAll('li');

    for (const element of elements) {
      if (element.getElementsByClassName('url').length !== 0) {
        if (element.hasAttribute('data-filter-searchfield') && element.hasAttribute('data-filter-checkbox')) {
          element.classList.remove('hidden');
        }
        else {
          element.classList.add('hidden');
        }
      }
    }

    ui.hideEmptyCategories();
  },

  /**
   * This method is used to hide all categories without bookmarks.
   *
   * @returns {void}
   */
  hideEmptyCategories () {
    const elements = elResults.querySelectorAll('li.has-children');
    for (const element of elements) {
      const subelements = element.querySelectorAll('li.is-bookmark');
      let count = 0;

      for (const subelement of subelements) {
        if (!subelement.classList.contains('hidden')) {
          count++;
          break;
        }
      }

      if (count > 0) {
        element.classList.remove('hidden');
      }
      else {
        element.classList.add('hidden');
      }
    }
  }
};

document.addEventListener('DOMContentLoaded', ui.init);

elMode.addEventListener('change', ui.onModeChange);
elButton.addEventListener('click', ui.execute);
elStopButton.addEventListener('click', ui.stopCheck);
elBody.addEventListener('click', ui.handleActionButtonClicks);
elFox.addEventListener('click', ui.handleFoxMessageClick);
elRepairAllRedirects.addEventListener('click', ui.repairAllRedirects);
elDeleteAllBookmarksWithErrors.addEventListener('click', ui.deleteAllBookmarksWithErrors);
elSearch.addEventListener('input', ui.applySearchFieldFilter);
elShowFlareSolverrErrorsButton.addEventListener('click', () => {
  browser.tabs.create({
    url : browser.runtime.getURL('html/flaresolverr-errors.html')
  });
});
elSettingsButton.addEventListener('click', () => {
  const optionsUrl = new URL(browser.runtime.getURL('html/options.html'));
  optionsUrl.searchParams.set('returnTo', 'ui');
  window.location.assign(optionsUrl.href);
});

browser.runtime.onMessage.addListener(ui.handleResponse);

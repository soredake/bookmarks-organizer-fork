'use strict';

/**
 * Counter changes for result actions, kept separate so the mapping can be unit tested without a DOM.
 *
 * @exports RESULT_COUNTERS
 */
const RESULT_COUNTERS = {
  /**
   * Returns how an action changes the error and warning counters.
   *
   * @param {string} action - the action: delete, repair-redirect or ignore
   * @param {string} [kind] - 'warning' for redirect warnings, otherwise 'error'
   *
   * @returns {Array.<int>} - [errorsDelta, warningsDelta]
   */
  getDeltas (action, kind = 'error') {
    switch (action) {
      case 'delete':
        return kind === 'warning' ? [0, -1] : [-1, 0];
      case 'repair-redirect':
        return [0, -1];
      case 'ignore':
        return kind === 'warning' ? [0, -1] : [-1, 0];
      default:
        return [0, 0];
    }
  }
};

'use strict';

/**
 * Default values and normalization helpers shared by the settings page and the background script.
 *
 * @exports SETTINGS
 */
const SETTINGS = {
  /** @type {string} */
  DEFAULT_FLARESOLVERR_URL : 'http://localhost:8191/v1',

  /** @type {int} */
  DEFAULT_MAX_CONCURRENT_REQUESTS : 2,

  /** @type {int} */
  DEFAULT_DIRECT_REQUEST_TIMEOUT : 30,

  /** @type {int} */
  DEFAULT_FLARESOLVERR_REQUEST_TIMEOUT : 120,

  /** @type {int} */
  DEFAULT_REQUEST_DELAY : 1,

  /**
   * The defaults passed to storage.local.get() by every page that reads the settings.
   *
   * @returns {Object} - a fresh defaults object
   */
  getStorageDefaults () {
    return {
      debugEnabled : false,
      disableConfirmations : false,
      maxConcurrentRequests : SETTINGS.DEFAULT_MAX_CONCURRENT_REQUESTS,
      directRequestTimeout : null,
      flareSolverrRequestTimeout : SETTINGS.DEFAULT_FLARESOLVERR_REQUEST_TIMEOUT,
      requestTimeout : null,
      requestTimeoutBeforeFlareSolverr : null,
      requestDelay : SETTINGS.DEFAULT_REQUEST_DELAY,
      useFlareSolverr : false,
      useCloudflareDomainRouting : true,
      directFallbackFlareSolverrJsonError : false,
      flareSolverrUrl : SETTINGS.DEFAULT_FLARESOLVERR_URL,
      showFlareSolverrResult : true,
      shuffleUrls : true,
      loadFavicons : false,
      whitelist : [],
      cloudflare : []
    };
  },

  /**
   * Normalizes a positive integer setting.
   *
   * @param {*} value - the stored value
   * @param {int} fallback - the value to use when the stored value is not a positive integer
   *
   * @returns {int} - the normalized value
   */
  normalizePositiveInteger (value, fallback) {
    const parsedValue = parseInt(value, 10);

    return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : fallback;
  },

  /**
   * Normalizes a non-negative integer setting.
   *
   * @param {*} value - the stored value
   * @param {int} fallback - the value to use when the stored value is not a non-negative integer
   *
   * @returns {int} - the normalized value
   */
  normalizeNonNegativeInteger (value, fallback) {
    const parsedValue = parseInt(value, 10);

    return Number.isInteger(parsedValue) && parsedValue >= 0 ? parsedValue : fallback;
  },

  /**
   * Normalizes a FlareSolverr endpoint. Invalid or credential-bearing URLs fall back to the default.
   *
   * @param {*} value - the stored URL
   *
   * @returns {string} - a valid endpoint without a trailing slash
   */
  normalizeFlareSolverrUrl (value) {
    try {
      const parsedUrl = new URL(value);
      if ((parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') && !parsedUrl.username && !parsedUrl.password) {
        if (parsedUrl.pathname === '/') {
          parsedUrl.pathname = '/v1';
        }

        return parsedUrl.href.replace(/\/$/, '');
      }
    }
    catch (error) {
      // Fall through to the default endpoint for malformed URLs.
    }

    return SETTINGS.DEFAULT_FLARESOLVERR_URL;
  },

  /**
   * Determines the direct request timeout, including the migration from the legacy settings.
   *
   * @param {Object} options - the settings read from storage.local
   *
   * @returns {int} - the timeout in seconds
   */
  getDirectRequestTimeout (options) {
    const directRequestTimeout = SETTINGS.normalizePositiveInteger(options.directRequestTimeout, null);

    if (directRequestTimeout !== null) {
      return directRequestTimeout;
    }

    const legacyDirectTimeout = SETTINGS.normalizePositiveInteger(options.requestTimeoutBeforeFlareSolverr, null);
    if (legacyDirectTimeout !== null) {
      return legacyDirectTimeout;
    }

    if (options.useFlareSolverr !== true) {
      const legacyTimeout = SETTINGS.normalizePositiveInteger(options.requestTimeout, null);

      if (legacyTimeout !== null) {
        return legacyTimeout;
      }
    }

    return SETTINGS.DEFAULT_DIRECT_REQUEST_TIMEOUT;
  },

  /**
   * Determines the FlareSolverr request timeout.
   *
   * @param {Object} options - the settings read from storage.local
   *
   * @returns {int} - the timeout in seconds
   */
  getFlareSolverrRequestTimeout (options) {
    return SETTINGS.normalizePositiveInteger(options.flareSolverrRequestTimeout, SETTINGS.DEFAULT_FLARESOLVERR_REQUEST_TIMEOUT);
  }
};

(() => {
  'use strict';

  if (window.__WEREAD_AI_OUTLINE_INTERCEPTOR_INSTALLED__) {
    return;
  }
  window.__WEREAD_AI_OUTLINE_INTERCEPTOR_INSTALLED__ = true;

  const SOURCE = 'weread-ai-outline-exporter';
  const META_EVENT = 'WEREAD_AI_OUTLINE_META';
  const REQUEST_EVENT = 'WEREAD_AI_OUTLINE_REQUEST_META';

  const TARGET_URL_PATTERNS = [
    '/web/book/info',
    '/web/book/chapterInfos',
    '/web/book/bookmarklist',
    '/web/book/readinfo',
    '/web/review/list',
  ];

  let cachedPathname = '';
  let cachedBookId = '';
  let cachedTitle = '';

  function resetIfPathnameChanged() {
    if (window.location.pathname !== cachedPathname) {
      cachedPathname = window.location.pathname;
      cachedBookId = '';
      cachedTitle = '';
    }
  }

  function isTargetUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return TARGET_URL_PATTERNS.some((pattern) => url.includes(pattern));
  }

  function emitMeta(bookId, title) {
    resetIfPathnameChanged();
    const nextBookId = bookId ? String(bookId).trim() : '';
    const nextTitle = title ? String(title).trim() : '';

    if (nextBookId) cachedBookId = nextBookId;
    if (nextTitle) cachedTitle = nextTitle;

    if (!cachedBookId && !cachedTitle) return;

    window.postMessage(
      {
        source: SOURCE,
        type: META_EVENT,
        pathname: cachedPathname,
        bookId: cachedBookId,
        title: cachedTitle,
      },
      window.location.origin
    );
  }

  function readInitialState() {
    try {
      const state = window.__INITIAL_STATE__;
      if (!state || typeof state !== 'object') return;
      const reader = state.reader;
      if (!reader || typeof reader !== 'object') return;
      const bookInfo = reader.bookInfo && typeof reader.bookInfo === 'object' ? reader.bookInfo : null;
      const bookId = reader.bookId || (bookInfo && bookInfo.bookId) || '';
      const title = (bookInfo && bookInfo.title) || '';
      if (bookId || title) {
        emitMeta(bookId, title);
      }
    } catch (_) {
      // Ignore unexpected page state shape.
    }
  }

  function inspectUrlParams(rawUrl) {
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      if (parsed.origin !== window.location.origin) return;
      const bookId = parsed.searchParams.get('bookId');
      if (bookId) {
        emitMeta(bookId, '');
      }
    } catch (_) {
      // Ignore malformed URLs.
    }
  }

  function inspectRequestBody(rawUrl, body) {
    try {
      if (!rawUrl || !rawUrl.includes('/web/book/chapterInfos') || typeof body !== 'string') {
        return;
      }
      const parsed = JSON.parse(body);
      if (parsed && Array.isArray(parsed.bookIds) && parsed.bookIds.length > 0 && parsed.bookIds[0]) {
        emitMeta(parsed.bookIds[0], '');
      }
    } catch (_) {
      // Ignore non-JSON bodies.
    }
  }

  function inspectResponseText(rawUrl, text) {
    try {
      if (!rawUrl || !rawUrl.includes('/web/book/info') || typeof text !== 'string') {
        return;
      }
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        emitMeta(parsed.bookId || '', parsed.title || '');
      }
    } catch (_) {
      // Ignore non-JSON responses.
    }
  }

  // Patch XMLHttpRequest.prototype safely without replacing the constructor.
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function open(method, url) {
    try {
      this.__wrAiOutlineUrl = typeof url === 'string' ? url : String(url || '');
      if (isTargetUrl(this.__wrAiOutlineUrl)) {
        inspectUrlParams(this.__wrAiOutlineUrl);
      }
    } catch (_) {
      // Never block WeRead requests.
    }
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function send(body) {
    try {
      const reqUrl = this.__wrAiOutlineUrl || '';
      if (isTargetUrl(reqUrl)) {
        inspectRequestBody(reqUrl, body);
        this.addEventListener(
          'load',
          function onLoad() {
            try {
              if (this.status === 200 && (this.responseType === '' || this.responseType === 'text')) {
                inspectResponseText(this.responseURL || reqUrl, this.responseText);
              }
            } catch (_) {
              // Ignore response inspection errors.
            }
          },
          { once: true }
        );
      }
    } catch (_) {
      // Never block WeRead requests.
    }
    return origSend.apply(this, arguments);
  };

  // Patch window.fetch cleanly as a second capture channel.
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function fetch(input, init) {
      let reqUrl = '';
      try {
        reqUrl = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : '';
        if (isTargetUrl(reqUrl)) {
          inspectUrlParams(reqUrl);
          if (init && init.body) {
            inspectRequestBody(reqUrl, init.body);
          }
        }
      } catch (_) {
        // Never block WeRead fetch.
      }

      const promise = origFetch.apply(this, arguments);

      try {
        if (reqUrl && reqUrl.includes('/web/book/info')) {
          promise
            .then((response) => {
              if (!response || !response.ok) return;
              response
                .clone()
                .text()
                .then((text) => inspectResponseText(response.url || reqUrl, text))
                .catch(() => {});
            })
            .catch(() => {});
        }
      } catch (_) {
        // Never interfere with returned promise.
      }

      return promise;
    };
  }

  // Reply to explicit metadata requests from the isolated content script.
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== SOURCE || event.data.type !== REQUEST_EVENT) return;
    resetIfPathnameChanged();
    readInitialState();
    if (cachedBookId || cachedTitle) {
      emitMeta(cachedBookId, cachedTitle);
    }
  });
})();

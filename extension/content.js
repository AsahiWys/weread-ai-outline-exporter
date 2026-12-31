(() => {
  'use strict';

  const core = globalThis.WeReadOutlineCore;
  if (!core) {
    console.error('[WeRead AI Outline] outline-core.js failed to load.');
    return;
  }

  const SOURCE = 'weread-ai-outline-exporter';
  const META_EVENT = 'WEREAD_AI_OUTLINE_META';
  const REQUEST_EVENT = 'WEREAD_AI_OUTLINE_REQUEST_META';
  const BUTTON_ID = 'wr-ai-outline-btn';
  const TOAST_ID = 'wr-ai-outline-toast';

  let currentPathname = window.location.pathname;
  let cachedBookId = '';
  let cachedTitle = '';
  let isExporting = false;
  let toastTimer = null;

  function syncPathname() {
    if (window.location.pathname !== currentPathname) {
      currentPathname = window.location.pathname;
      cachedBookId = '';
      cachedTitle = '';
    }
  }

  function requestMetaFromMainWorld() {
    syncPathname();
    window.postMessage(
      {
        source: SOURCE,
        type: REQUEST_EVENT,
      },
      window.location.origin
    );
  }

  function resolveBookTitle() {
    syncPathname();
    if (cachedTitle) return cachedTitle;

    const topBarTitle = document.querySelector('.readerTopBar_title_link');
    if (topBarTitle && topBarTitle.textContent) {
      const text = topBarTitle.textContent.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }

    if (document.title) {
      const stripped = document.title.replace(/\s*[-—|]\s*微信读书.*$/, '').trim();
      if (stripped) return stripped;
    }

    return core.DEFAULT_BOOK_TITLE;
  }

  function showToast(message, variant = 'info', durationMs = 3500) {
    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement('div');
      toast.id = TOAST_ID;
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      (document.body || document.documentElement).appendChild(toast);
    }

    toast.textContent = message;
    toast.className = `wr-ai-outline-toast wr-ai-outline-toast--${variant} is-visible`;

    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    if (durationMs > 0) {
      toastTimer = setTimeout(() => {
        toast.classList.remove('is-visible');
      }, durationMs);
    }
  }

  function setButtonState(loading) {
    const btn = document.getElementById(BUTTON_ID);
    if (!btn) return;
    btn.disabled = loading;
    btn.classList.toggle('is-loading', loading);
    btn.textContent = loading ? '导出中' : 'AI大纲';
    btn.title = loading ? '正在获取 AI 大纲...' : '导出当前书籍的 AI 大纲（Markdown）';
  }

  async function waitForBookId(timeoutMs = 1500) {
    syncPathname();
    if (cachedBookId) return cachedBookId;

    requestMetaFromMainWorld();
    const deadline = Date.now() + timeoutMs;
    while (!cachedBookId && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      syncPathname();
    }
    return cachedBookId;
  }

  async function handleExportClick() {
    if (isExporting) return;
    isExporting = true;
    setButtonState(true);

    try {
      const bookId = await waitForBookId(1500);
      const title = resolveBookTitle();
      if (!bookId) {
        showToast('未能识别当前书籍信息，请刷新页面后重试', 'error', 5000);
        return;
      }

      showToast(`正在获取《${title}》的 AI 大纲...`, 'info', 0);

      const result = await core.exportAiOutlineFlow({
        bookId,
        title,
      });

      if (result.ok) {
        showToast(`《${title}》已开始下载（共 ${result.itemCount} 条）`, 'success', 4000);
      } else if (result.code === 'NO_OUTLINE') {
        showToast(`《${title}》暂无 AI 大纲，未生成文件`, 'warn', 4500);
      } else {
        showToast(`导出失败：${result.message}`, 'error', 5500);
      }
    } catch (error) {
      const msg = error && error.message ? error.message : String(error);
      showToast(`导出异常：${msg}`, 'error', 5500);
    } finally {
      isExporting = false;
      setButtonState(false);
    }
  }

  function createExportButton(inControls) {
    const btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';
    btn.textContent = 'AI大纲';
    btn.title = '导出当前书籍的 AI 大纲（Markdown）';
    btn.className = inControls
      ? 'readerControls_item wr-ai-outline-btn wr-ai-outline-btn--inline'
      : 'wr-ai-outline-btn wr-ai-outline-btn--floating';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      handleExportClick();
    });
    return btn;
  }

  function mountButton() {
    const existing = document.getElementById(BUTTON_ID);
    const controls = document.querySelector('.readerControls');

    if (controls) {
      if (existing && existing.parentElement === controls) {
        return true;
      }
      if (existing) {
        existing.remove();
      }
      controls.appendChild(createExportButton(true));
      return true;
    }

    if (!existing) {
      return false;
    }
    return true;
  }

  function mountFallbackIfNeeded() {
    if (document.getElementById(BUTTON_ID)) return;
    const container = document.body || document.documentElement;
    if (container) {
      container.appendChild(createExportButton(false));
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== SOURCE || event.data.type !== META_EVENT) return;
    if (event.data.pathname && event.data.pathname !== window.location.pathname) return;

    syncPathname();
    if (event.data.bookId) {
      cachedBookId = String(event.data.bookId).trim();
    }
    if (event.data.title) {
      cachedTitle = String(event.data.title).trim();
    }
  });

  // Monitor DOM for reader controls and SPA book switches.
  let observer = null;
  let lastObservedHref = window.location.href;

  function init() {
    requestMetaFromMainWorld();
    const mounted = mountButton();

    observer = new MutationObserver(() => {
      if (window.location.href !== lastObservedHref) {
        lastObservedHref = window.location.href;
        syncPathname();
        requestMetaFromMainWorld();
      }
      if (!document.getElementById(BUTTON_ID)) {
        mountButton();
      } else {
        const existing = document.getElementById(BUTTON_ID);
        const controls = document.querySelector('.readerControls');
        if (controls && existing.parentElement !== controls) {
          mountButton();
        }
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    if (!mounted) {
      setTimeout(() => {
        if (!mountButton()) {
          mountFallbackIfNeeded();
        }
      }, 3000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

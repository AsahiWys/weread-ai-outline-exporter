(function initWeReadOutlineCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.WeReadOutlineCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const CHAPTER_INFOS_URL = 'https://weread.qq.com/web/book/chapterInfos';
  const OUTLINE_URL = 'https://weread.qq.com/web/book/outline';
  const DEFAULT_BOOK_TITLE = '未命名书籍';

  function getApiErrorCode(payload) {
    if (!payload || typeof payload !== 'object') return 0;
    const raw = payload.errCode !== undefined ? payload.errCode : payload.errcode;
    return typeof raw === 'number' && raw !== 0 ? raw : 0;
  }

  function mapApiError(payload, fallbackMessage) {
    const errCode = getApiErrorCode(payload);
    if (!errCode) return null;
    if (errCode === -2012 || errCode === -2010 || errCode === -2013) {
      return {
        ok: false,
        code: 'AUTH_REQUIRED',
        errCode,
        message: '微信读书登录态已失效，请刷新页面并重新登录后重试',
      };
    }
    const detail = payload.errMsg || payload.errmsg || fallbackMessage;
    return {
      ok: false,
      code: 'API_ERROR',
      errCode,
      message: `${detail}（错误码：${errCode}）`,
    };
  }

  function sanitizeFileName(title) {
    if (typeof title !== 'string') return DEFAULT_BOOK_TITLE;
    const cleaned = title
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '');
    return cleaned || DEFAULT_BOOK_TITLE;
  }

  function buildOutlineFilename(title) {
    return `${sanitizeFileName(title)}-AI大纲.md`;
  }

  function extractChapterUids(chapterInfosResp) {
    const apiError = mapApiError(chapterInfosResp, '获取章节信息失败');
    if (apiError) return apiError;

    const firstBook =
      chapterInfosResp &&
      Array.isArray(chapterInfosResp.data) &&
      chapterInfosResp.data.length > 0
        ? chapterInfosResp.data[0]
        : null;

    if (!firstBook || !Array.isArray(firstBook.updated)) {
      return {
        ok: false,
        code: 'CHAPTER_INFO_MISSING',
        message: '无法获取书籍章节信息，请翻页或刷新后重试',
      };
    }

    const seen = new Set();
    const chapterUids = [];
    for (const chapter of firstBook.updated) {
      if (!chapter || chapter.chapterUid === undefined || chapter.chapterUid === null || chapter.chapterUid === '') {
        continue;
      }
      const key = String(chapter.chapterUid);
      if (seen.has(key)) continue;
      seen.add(key);
      chapterUids.push(chapter.chapterUid);
    }

    if (chapterUids.length === 0) {
      return {
        ok: false,
        code: 'CHAPTER_INFO_EMPTY',
        message: '未找到有效的章节列表，无法获取 AI 大纲',
      };
    }

    return { ok: true, chapterUids };
  }

  function parseOutlineToMarkdown(outlineResp) {
    const apiError = mapApiError(outlineResp, '获取 AI 大纲失败');
    if (apiError) return apiError;

    if (!outlineResp || !Array.isArray(outlineResp.itemsArray) || outlineResp.itemsArray.length === 0) {
      return {
        ok: false,
        code: 'NO_OUTLINE',
        message: '该书暂无 AI 大纲',
      };
    }

    const validItems = [];
    for (const section of outlineResp.itemsArray) {
      if (!section || !Array.isArray(section.items) || section.items.length === 0) {
        continue;
      }
      for (const item of section.items) {
        if (!item || typeof item.text !== 'string') continue;
        const cleanText = item.text.replace(/\s+/g, ' ').trim();
        if (!cleanText) continue;
        const numericLevel = typeof item.level === 'number' && Number.isFinite(item.level) ? item.level : null;
        validItems.push({ level: numericLevel, text: cleanText });
      }
    }

    if (validItems.length === 0) {
      return {
        ok: false,
        code: 'NO_OUTLINE',
        message: '该书暂无 AI 大纲',
      };
    }

    const finiteLevels = validItems
      .map((item) => item.level)
      .filter((level) => level !== null);
    const minLevel = finiteLevels.length > 0 ? Math.min(...finiteLevels) : 0;

    const lines = validItems.map((item) => {
      const normalizedLevel = item.level !== null ? item.level : minLevel;
      const depth = Math.max(1, Math.floor(normalizedLevel - minLevel) + 1);
      if (depth >= 4) {
        return item.text;
      }
      return `${'#'.repeat(depth)} ${item.text}`;
    });

    return {
      ok: true,
      markdown: `${lines.join('\n\n')}\n`,
      itemCount: validItems.length,
    };
  }

  async function postJson(url, body, fetchImpl) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: JSON.stringify(body),
        credentials: 'include',
        cache: 'no-cache',
      });
    } catch (error) {
      return {
        ok: false,
        code: 'NETWORK_ERROR',
        message: `网络请求失败：${error && error.message ? error.message : String(error)}`,
      };
    }

    if (!response || !response.ok) {
      const status = response && typeof response.status === 'number' ? response.status : 'unknown';
      return {
        ok: false,
        code: 'HTTP_ERROR',
        status,
        message: `微信读书接口返回异常（HTTP ${status}）`,
      };
    }

    let data;
    try {
      data = await response.json();
    } catch (_) {
      return {
        ok: false,
        code: 'INVALID_JSON',
        message: '接口返回数据格式异常，无法解析',
      };
    }

    return { ok: true, data };
  }

  async function fetchBookAiOutline(bookId, fetchImpl) {
    const activeFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!bookId || !String(bookId).trim()) {
      return {
        ok: false,
        code: 'MISSING_BOOK_ID',
        message: '未能识别当前书籍信息，请刷新页面后重试',
      };
    }
    if (!activeFetch) {
      return {
        ok: false,
        code: 'FETCH_UNAVAILABLE',
        message: '当前环境不支持网络请求',
      };
    }

    const normalizedBookId = String(bookId).trim();

    const chapterRes = await postJson(
      CHAPTER_INFOS_URL,
      { bookIds: [normalizedBookId] },
      activeFetch
    );
    if (!chapterRes.ok) return chapterRes;

    const chapterExtracted = extractChapterUids(chapterRes.data);
    if (!chapterExtracted.ok) return chapterExtracted;

    const outlineRes = await postJson(
      OUTLINE_URL,
      { bookId: normalizedBookId, chapterUids: chapterExtracted.chapterUids },
      activeFetch
    );
    if (!outlineRes.ok) return outlineRes;

    return parseOutlineToMarkdown(outlineRes.data);
  }

  function triggerDefaultDownload(content, filename, doc, urlApi, blobCtor) {
    const targetDoc = doc || document;
    const targetUrl = urlApi || URL;
    const TargetBlob = blobCtor || Blob;

    const blob = new TargetBlob([content], { type: 'text/markdown;charset=utf-8' });
    const objectUrl = targetUrl.createObjectURL(blob);
    const link = targetDoc.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';

    const parent = targetDoc.body || targetDoc.documentElement;
    if (parent && typeof parent.appendChild === 'function') {
      parent.appendChild(link);
    }
    try {
      link.click();
    } finally {
      if (parent && typeof parent.removeChild === 'function') {
        parent.removeChild(link);
      }
      setTimeout(() => {
        if (typeof targetUrl.revokeObjectURL === 'function') {
          targetUrl.revokeObjectURL(objectUrl);
        }
      }, 1000);
    }
  }

  async function exportAiOutlineFlow(options) {
    const {
      bookId,
      title,
      fetchImpl,
      downloadFn = triggerDefaultDownload,
    } = options || {};

    const result = await fetchBookAiOutline(bookId, fetchImpl);
    if (!result.ok) {
      return result;
    }

    const filename = buildOutlineFilename(title);
    downloadFn(result.markdown, filename);

    return {
      ok: true,
      filename,
      itemCount: result.itemCount,
      markdown: result.markdown,
    };
  }

  return {
    CHAPTER_INFOS_URL,
    OUTLINE_URL,
    DEFAULT_BOOK_TITLE,
    sanitizeFileName,
    buildOutlineFilename,
    extractChapterUids,
    parseOutlineToMarkdown,
    fetchBookAiOutline,
    triggerDefaultDownload,
    exportAiOutlineFlow,
  };
});

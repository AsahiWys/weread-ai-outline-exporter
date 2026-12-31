'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXT_DIR = path.resolve(__dirname, '..', 'extension');
const core = require(path.join(EXT_DIR, 'outline-core.js'));

function createJsonResponse(data, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return data;
    },
  };
}

function createMockFetch({ chapterResp, outlineResp, chapterError, outlineError } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });
    if (url === core.CHAPTER_INFOS_URL) {
      if (chapterError) throw chapterError;
      return chapterResp;
    }
    if (url === core.OUTLINE_URL) {
      if (outlineError) throw outlineError;
      return outlineResp;
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { fetchImpl, calls };
}

test('filename formatting and Windows illegal character sanitization', () => {
  assert.equal(core.buildOutlineFilename('三体'), '三体-AI大纲.md');
  assert.equal(core.buildOutlineFilename('A:B/C\\D*E?F"G<H>I|J'), 'A_B_C_D_E_F_G_H_I_J-AI大纲.md');
  assert.equal(core.buildOutlineFilename('  书名带尾点...  '), '书名带尾点-AI大纲.md');
  assert.equal(core.buildOutlineFilename('   '), '未命名书籍-AI大纲.md');
  assert.equal(core.buildOutlineFilename(null), '未命名书籍-AI大纲.md');
});

test('extractChapterUids deduplicates valid UIDs and rejects empty/bad responses', () => {
  const okRes = core.extractChapterUids({
    data: [{ updated: [{ chapterUid: 1 }, { chapterUid: 2 }, { chapterUid: 1 }, { chapterUid: null }, {}] }],
  });
  assert.deepEqual(okRes, { ok: true, chapterUids: [1, 2] });

  assert.equal(core.extractChapterUids({ data: [] }).ok, false);
  assert.equal(core.extractChapterUids({ data: [{ updated: [] }] }).ok, false);
  assert.equal(core.extractChapterUids({ errCode: -2012, errMsg: 'login expired' }).code, 'AUTH_REQUIRED');
});

test('parseOutlineToMarkdown emits pure heading-level Markdown only (0-based levels)', () => {
  const result = core.parseOutlineToMarkdown({
    itemsArray: [
      {
        items: [
          { level: 0, text: '第一章 科学边界' },
          { level: 1, text: '物理学\n不存在了' },
          { level: 2, text: '射手与农场主假说' },
        ],
      },
      {
        items: [
          { level: 0, text: '第二章 三体' },
          { level: 3, text: '四级文本降级为正文' },
          { level: 9, text: '超深层级同样降级为正文' },
          { text: '缺少层级字段默认顶层' },
        ],
      },
    ],
  });

  assert.equal(result.ok, true);
  assert.equal(result.itemCount, 7);
  assert.equal(
    result.markdown,
    [
      '# 第一章 科学边界',
      '## 物理学 不存在了',
      '### 射手与农场主假说',
      '# 第二章 三体',
      '四级文本降级为正文',
      '超深层级同样降级为正文',
      '# 缺少层级字段默认顶层',
    ].join('\n\n') + '\n'
  );
  assert.ok(!result.markdown.includes('---'));
  assert.ok(!result.markdown.includes('#微信读书'));
});

test('parseOutlineToMarkdown normalizes 1-based levels cleanly', () => {
  const result = core.parseOutlineToMarkdown({
    itemsArray: [
      {
        items: [
          { level: 1, text: '总纲' },
          { level: 2, text: '分论点一' },
          { level: 3, text: '细节' },
          { level: 4, text: '正文说明' },
        ],
      },
    ],
  });

  assert.equal(result.ok, true);
  assert.equal(
    result.markdown,
    '# 总纲\n\n## 分论点一\n\n### 细节\n\n正文说明\n'
  );
});

test('parseOutlineToMarkdown handles partial empty chapters safely', () => {
  const result = core.parseOutlineToMarkdown({
    itemsArray: [
      { items: [] },
      { items: null },
      { items: [{ level: 0, text: '   ' }, { level: 0, text: '有效章节' }] },
      { items: [{ level: 1, text: '有效要点' }] },
    ],
  });

  assert.equal(result.ok, true);
  assert.equal(result.itemCount, 2);
  assert.equal(result.markdown, '# 有效章节\n\n## 有效要点\n');
});

test('parseOutlineToMarkdown returns NO_OUTLINE for all empty/missing outline shapes', () => {
  const emptyCases = [
    null,
    undefined,
    {},
    { itemsArray: null },
    { itemsArray: [] },
    { itemsArray: [{ items: [] }, { items: null }] },
    { itemsArray: [{ items: [{ level: 0, text: '' }, { level: 1, text: '  \n\t ' }] }] },
    { itemsArray: [{ items: [{ level: 0 }] }] },
  ];

  for (const payload of emptyCases) {
    const res = core.parseOutlineToMarkdown(payload);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'NO_OUTLINE');
  }
});

test('exportAiOutlineFlow downloads on valid outline and never downloads on NO_OUTLINE or errors', async () => {
  // 1. Valid outline
  const downloads = [];
  const goodFetch = createMockFetch({
    chapterResp: createJsonResponse({ data: [{ updated: [{ chapterUid: 10 }, { chapterUid: 11 }] }] }),
    outlineResp: createJsonResponse({
      itemsArray: [{ items: [{ level: 0, text: '核心结论' }, { level: 1, text: '支撑依据' }] }],
    }),
  });

  const okResult = await core.exportAiOutlineFlow({
    bookId: '12345',
    title: '深度工作',
    fetchImpl: goodFetch.fetchImpl,
    downloadFn: (content, filename) => downloads.push({ content, filename }),
  });

  assert.equal(okResult.ok, true);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].filename, '深度工作-AI大纲.md');
  assert.equal(downloads[0].content, '# 核心结论\n\n## 支撑依据\n');
  assert.equal(goodFetch.calls.length, 2);
  assert.equal(goodFetch.calls[0].init.credentials, 'include');
  assert.deepEqual(goodFetch.calls[1].body, { bookId: '12345', chapterUids: [10, 11] });

  // 2. Book without AI outline -> zero downloads
  const noOutlineDownloads = [];
  const noOutlineFetch = createMockFetch({
    chapterResp: createJsonResponse({ data: [{ updated: [{ chapterUid: 10 }] }] }),
    outlineResp: createJsonResponse({ itemsArray: [{ items: [] }] }),
  });
  const noOutlineResult = await core.exportAiOutlineFlow({
    bookId: '99999',
    title: '冷门无大纲书',
    fetchImpl: noOutlineFetch.fetchImpl,
    downloadFn: (content, filename) => noOutlineDownloads.push({ content, filename }),
  });
  assert.equal(noOutlineResult.ok, false);
  assert.equal(noOutlineResult.code, 'NO_OUTLINE');
  assert.equal(noOutlineDownloads.length, 0);

  // 3. HTTP 500 -> zero downloads
  const errDownloads = [];
  const httpErrFetch = createMockFetch({
    chapterResp: createJsonResponse({ data: [{ updated: [{ chapterUid: 10 }] }] }),
    outlineResp: createJsonResponse({}, { ok: false, status: 500 }),
  });
  const httpErrResult = await core.exportAiOutlineFlow({
    bookId: '12345',
    title: '测试书',
    fetchImpl: httpErrFetch.fetchImpl,
    downloadFn: (content, filename) => errDownloads.push({ content, filename }),
  });
  assert.equal(httpErrResult.ok, false);
  assert.equal(httpErrResult.code, 'HTTP_ERROR');
  assert.equal(errDownloads.length, 0);

  // 4. Network error -> zero downloads
  const netErrFetch = createMockFetch({ chapterError: new Error('offline') });
  const netErrResult = await core.exportAiOutlineFlow({
    bookId: '12345',
    title: '测试书',
    fetchImpl: netErrFetch.fetchImpl,
    downloadFn: (content, filename) => errDownloads.push({ content, filename }),
  });
  assert.equal(netErrResult.ok, false);
  assert.equal(netErrResult.code, 'NETWORK_ERROR');
  assert.equal(errDownloads.length, 0);

  // 5. Auth expired (-2012) -> zero downloads and does not call outline endpoint
  const authFetch = createMockFetch({
    chapterResp: createJsonResponse({ errCode: -2012, errMsg: 'login expired' }),
  });
  const authResult = await core.exportAiOutlineFlow({
    bookId: '12345',
    title: '测试书',
    fetchImpl: authFetch.fetchImpl,
    downloadFn: (content, filename) => errDownloads.push({ content, filename }),
  });
  assert.equal(authResult.ok, false);
  assert.equal(authResult.code, 'AUTH_REQUIRED');
  assert.equal(authFetch.calls.length, 1);
  assert.equal(errDownloads.length, 0);

  // 6. Missing bookId -> zero downloads, zero fetches
  const missingResult = await core.exportAiOutlineFlow({
    bookId: '',
    title: '测试书',
    fetchImpl: goodFetch.fetchImpl,
    downloadFn: (content, filename) => errDownloads.push({ content, filename }),
  });
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.code, 'MISSING_BOOK_ID');
  assert.equal(errDownloads.length, 0);
});

function createFakeDomEnvironment(initialFetch) {
  const elementsById = new Map();
  const messageListeners = [];
  const downloads = [];
  let mutationCallback = null;

  function makeElement(tagName) {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      type: '',
      textContent: '',
      title: '',
      href: '',
      download: '',
      rel: '',
      disabled: false,
      style: {},
      parentElement: null,
      children,
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (name, force) => {
          const shouldAdd = force !== undefined ? Boolean(force) : !classes.has(name);
          if (shouldAdd) classes.add(name);
          else classes.delete(name);
          return shouldAdd;
        },
        contains: (name) => classes.has(name),
      },
      set className(val) {
        classes.clear();
        String(val || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((n) => classes.add(n));
      },
      get className() {
        return [...classes].join(' ');
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent: async (type) => {
        const fns = listeners.get(type) || [];
        for (const fn of fns) {
          await fn({ preventDefault() {}, stopPropagation() {} });
        }
      },
      appendChild(child) {
        if (child.id) elementsById.set(child.id, child);
        child.parentElement = el;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) children.splice(idx, 1);
        child.parentElement = null;
        if (child.id && elementsById.get(child.id) === child) elementsById.delete(child.id);
      },
      remove() {
        if (el.parentElement) el.parentElement.removeChild(el);
      },
      click() {
        if (el.tagName === 'A' && el.download) {
          downloads.push({ href: el.href, download: el.download });
        }
        const fns = listeners.get('click') || [];
        for (const fn of fns) {
          fn({ preventDefault() {}, stopPropagation() {} });
        }
      },
    };
    return el;
  }

  const controls = makeElement('div');
  controls.className = 'readerControls';
  const body = makeElement('body');
  const documentElement = makeElement('html');
  documentElement.appendChild(body);
  body.appendChild(controls);

  const blobStore = new Map();
  let blobSeq = 0;

  class FakeBlob {
    constructor(parts, opts) {
      this.content = parts.join('');
      this.type = opts && opts.type;
    }
  }

  const fakeUrl = {
    createObjectURL(blob) {
      const url = `blob:https://weread.qq.com/${++blobSeq}`;
      blobStore.set(url, blob);
      return url;
    },
    revokeObjectURL() {},
  };

  const fakeDocument = {
    readyState: 'complete',
    title: '默认标题-微信读书',
    body,
    documentElement,
    createElement: makeElement,
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: (selector) => {
      if (selector === '.readerControls') return controls;
      if (selector === '.readerTopBar_title_link') return null;
      return null;
    },
    addEventListener: () => {},
  };

  const location = {
    origin: 'https://weread.qq.com',
    pathname: '/web/reader/bookA',
    href: 'https://weread.qq.com/web/reader/bookA',
  };

  const fakeWindow = {
    location,
    postMessage(msg) {
      for (const listener of messageListeners) {
        listener({ source: fakeWindow, data: msg });
      }
    },
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn);
    },
  };

  class FakeMutationObserver {
    constructor(cb) {
      mutationCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    window: fakeWindow,
    document: fakeDocument,
    URL: fakeUrl,
    Blob: FakeBlob,
    MutationObserver: FakeMutationObserver,
    fetch: initialFetch,
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;

  const coreSrc = fs.readFileSync(path.join(EXT_DIR, 'outline-core.js'), 'utf8');
  const contentSrc = fs.readFileSync(path.join(EXT_DIR, 'content.js'), 'utf8');
  vm.runInNewContext(coreSrc, sandbox, { filename: 'outline-core.js' });
  vm.runInNewContext(contentSrc, sandbox, { filename: 'content.js' });

  return {
    sandbox,
    fakeWindow,
    fakeDocument,
    location,
    downloads,
    blobStore,
    triggerMutation: () => mutationCallback && mutationCallback(),
    emitMeta: (pathname, bookId, title) => {
      fakeWindow.postMessage({
        source: 'weread-ai-outline-exporter',
        type: 'WEREAD_AI_OUTLINE_META',
        pathname,
        bookId,
        title,
      });
    },
    flush: () => new Promise((resolve) => setTimeout(resolve, 60)),
  };
}

test('simulated browser click flow: normal download, double-click lock, no-outline guard, SPA switch', async () => {
  let outlineCalls = 0;
  let currentMode = 'normal';

  const mockFetch = async (url) => {
    if (url === core.CHAPTER_INFOS_URL) {
      return createJsonResponse({ data: [{ updated: [{ chapterUid: 1 }] }] });
    }
    if (url === core.OUTLINE_URL) {
      outlineCalls++;
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (currentMode === 'normal') {
        return createJsonResponse({
          itemsArray: [{ items: [{ level: 0, text: '序言' }, { level: 1, text: '核心观点' }] }],
        });
      }
      return createJsonResponse({ itemsArray: [] });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const env = createFakeDomEnvironment(mockFetch);
  const btn = env.fakeDocument.getElementById('wr-ai-outline-btn');
  assert.ok(btn, 'Export button should be mounted inside .readerControls');

  // Book A: WITH AI outline
  env.emitMeta('/web/reader/bookA', 'book-a-id', '置身事内');
  btn.click();
  btn.click(); // Double-click while in flight must be ignored
  await env.flush();

  assert.equal(outlineCalls, 1, 'Double-click should only trigger one request');
  assert.equal(env.downloads.length, 1);
  assert.equal(env.downloads[0].download, '置身事内-AI大纲.md');
  const blob = env.blobStore.get(env.downloads[0].href);
  assert.equal(blob.type, 'text/markdown;charset=utf-8');
  assert.equal(blob.content, '# 序言\n\n## 核心观点\n');
  assert.match(env.fakeDocument.getElementById('wr-ai-outline-toast').textContent, /已开始下载/);

  // SPA switch to Book B: WITHOUT AI outline
  currentMode = 'empty';
  env.location.pathname = '/web/reader/bookB';
  env.location.href = 'https://weread.qq.com/web/reader/bookB';
  env.triggerMutation();
  env.emitMeta('/web/reader/bookB', 'book-b-id', '无大纲书籍');

  btn.click();
  await env.flush();

  assert.equal(outlineCalls, 2);
  assert.equal(env.downloads.length, 1, 'Book without AI outline must not trigger any download');
  assert.match(env.fakeDocument.getElementById('wr-ai-outline-toast').textContent, /暂无 AI 大纲/);
});

test('manifest V3 and security boundary audit', () => {
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, []);
  assert.equal(manifest.host_permissions, undefined);

  for (const cs of manifest.content_scripts) {
    assert.deepEqual(cs.matches, ['https://weread.qq.com/web/reader/*']);
    for (const file of [...(cs.js || []), ...(cs.css || [])]) {
      assert.ok(fs.existsSync(path.join(EXT_DIR, file)), `Missing referenced file: ${file}`);
    }
  }

  const files = fs.readdirSync(EXT_DIR);
  const urlPattern = /https?:\/\/[a-zA-Z0-9._~:/?#\[\]@!$&'()*+,;=%-]+/g;
  for (const file of files) {
    const content = fs.readFileSync(path.join(EXT_DIR, file), 'utf8');
    const urls = content.match(urlPattern) || [];
    for (const u of urls) {
      assert.ok(
        u.startsWith('https://weread.qq.com/'),
        `Unexpected external URL in ${file}: ${u}`
      );
    }
  }
});

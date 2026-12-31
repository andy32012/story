'use strict';

// README is the table of contents. Story text stays in the original Markdown files.
function parseIndex(text) {
  const chapters = [];
  let season = 0, volume = '', label = '', num = 0;
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(第\S+季)\s+(.+)$/);
    if (heading) {
      season++;
      [, label, volume] = heading;
      num = 0;
      continue;
    }
    const link = line.match(/^-\s+\[(第\S+章)\s+(.+?)\]\(([^)]+\.md)\)$/);
    if (!link || !season) continue;
    const [, number, title, path] = link;
    if (!path.startsWith(label + '-') || path.includes('..')) throw Error('Invalid chapter path');
    num++;
    chapters.push({ season, volume, label, num, number, title, path, id: season + '/' + num });
  }
  if (!chapters.length) throw Error('Empty table of contents');
  return chapters;
}

// Only the constructs used by these manuscripts are needed. Never inject raw HTML.
function renderText(text) {
  const fragment = document.createDocumentFragment();
  const lines = text.trim().split(/\r?\n/);
  if (!/^##\s/.test(lines.shift()) || !lines.some(line => line.trim())) throw Error('Invalid chapter');
  for (const source of lines) {
    const line = source.trim();
    if (!line) continue;
    if (line === '---') {
      fragment.append(document.createElement('hr'));
      continue;
    }
    const p = document.createElement('p');
    let end = 0;
    for (const m of line.matchAll(/(\*\*|\*)([^*]+?)\1/g)) {
      p.append(line.slice(end, m.index));
      const emphasis = document.createElement(m[1] === '**' ? 'strong' : 'em');
      emphasis.textContent = m[2];
      p.append(emphasis);
      end = m.index + m[0].length;
    }
    p.append(line.slice(end));
    fragment.append(p);
  }
  return fragment;
}

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const home = $('#home'), reader = $('#reader'), panel = $('#panel'), prose = $('#prose');
  const search = $('#catalog input'), list = $('#chapters'), intro = document.title;
  const storageKey = 'story.investigator.v1';
  let state = { last: '', positions: {}, marks: {}, size: matchMedia('(max-width:680px)').matches ? 19 : 20, theme: 'night', face: 'serif' };
  let persist = true;
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (stored && stored.positions && stored.marks) Object.assign(state, stored);
  } catch { persist = false; }
  function store() {
    if (!persist) return;
    try { localStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { persist = false; }
  }
  let chapters = [], current = null, activeSeason = 1, version = 0, ready = false;
  let toastTimer, scrollTimer, resizeTimer, frame;
  const byId = id => chapters.find(ch => ch.id === id);
  const href = ch => '#read/' + ch.id;
  const caption = ch => ch.label + '・' + ch.number + '　' + ch.title;
  const el = (name, text, className) => {
    const node = document.createElement(name);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }
  function toast(msg) {
    const box = $('#toast');
    clearTimeout(toastTimer);
    box.textContent = msg;
    box.hidden = false;
    toastTimer = setTimeout(() => box.hidden = true, 2400);
  }
  async function load(path) {
    if (window.storyBundle) return window.storyBundle[path];
    const response = await fetch('./' + path + '?v=seasons-5');
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.text();
  }
  function updateHome() {
    const last = byId(state.last);
    $('#start').href = last ? href(last) : '#read/1/1';
    $('#start span').textContent = last ? '繼續閱讀' : '開始閱讀';
    $('#home-play').disabled = !audioBook || !chapters.length;
    $('#home-play span').textContent = last ? '從這章聽' : '開始聽書';
    const note = $('#resume-note');
    note.hidden = !last;
    if (last) {
      note.href = href(last);
      note.textContent = caption(last);
    }
  }
  function row(ch, mode) {
    const item = el('div', '', 'row');
    const a = el('a');
    a.href = href(ch);
    if (mode === 'mark') a.dataset.at = String(state.marks[ch.id]);
    if (ch === current || (!current && ch.id === state.last)) a.setAttribute('aria-current', 'page');
    a.append(el('small', mode === 'chapter' ? ch.number : ch.label + '・' + ch.num), el('span', ch.title));
    item.append(a);
    if (mode === 'mark') {
      const remove = el('button', '', 'icon-button');
      remove.dataset.act = 'unmark';
      remove.dataset.id = ch.id;
      remove.setAttribute('aria-label', '移除書籤 ' + ch.title);
      remove.append(icon('close'));
      item.append(remove);
    } else if (ch.id in state.marks) {
      a.append(icon('save'));
    }
    if (mode === 'chapter' || mode === 'search') {
      const play = el('button', '', 'icon-button row-play');
      play.dataset.act = 'listen';
      play.dataset.id = ch.id;
      play.setAttribute('aria-label', '播放' + caption(ch));
      play.title = '播放有聲書';
      play.append(icon('phones'));
      item.append(play);
    }
    return item;
  }
  function catalog() {
    const query = search.value.trim().toLowerCase();
    $('.tabs').hidden = !!query;
    for (const tab of $$('.tabs button')) tab.setAttribute('aria-pressed', Number(tab.dataset.num) === activeSeason);
    const rows = chapters.filter(ch => {
      if (!query) return ch.season === activeSeason;
      if (/^\d+$/.test(query)) return Number(query) === ch.num;
      return ch.volume.toLowerCase().includes(query) || caption(ch).toLowerCase().includes(query) || query === '第' + ch.num + '章';
    });
    list.replaceChildren(...rows.map(ch => row(ch, query ? 'search' : 'chapter')));
    if (!rows.length) list.append(el('p', chapters.length ? '找不到這個章節，試試其他章名或章號。' : '目錄尚未載入。', 'empty'));
    list.scrollTop = 0;
    const selected = list.querySelector('[aria-current]');
    if (!query && selected) list.scrollTop = selected.offsetTop - list.offsetTop - 90;
  }
  function saved() {
    const target = $('#saved'), last = byId(state.last);
    target.replaceChildren();
    if (last) target.append(el('h3', '上次閱讀', 'sub'), row(last, 'last'));
    const marks = Object.keys(state.marks).reverse().map(byId).filter(Boolean);
    target.append(el('h3', '已收藏章節', 'sub'));
    if (!marks.length) target.append(el('p', '閱讀時點右上角的書籤，就能記下這一段。', 'empty'));
    for (const ch of marks) target.append(row(ch, 'mark'));
    target.append(el('p', persist ? '進度與書籤只儲存在這個瀏覽器。' : '瀏覽器已停用儲存，進度與書籤只保留到關閉網頁。', 'storage-note'));
  }
  function prefs() {
    reader.style.setProperty('--size', state.size + 'px');
    reader.dataset.theme = state.theme;
    reader.dataset.face = state.face;
    $('#size').textContent = state.size;
    for (const b of $$('#prefs [data-value]')) b.setAttribute('aria-pressed', state[b.dataset.act] === b.dataset.value);
    for (const b of $$('#prefs [data-delta]')) b.disabled = b.dataset.delta === '1' ? state.size >= 32 : state.size <= 16;
    $('meta[name="theme-color"]').content = current ? getComputedStyle(reader).backgroundColor : '#080f19';
  }
  function show(section, focusSearch = false) {
    const headings = { catalog: '章節目錄', saved: '我的書籤', prefs: '閱讀設定' };
    $('#panel-title').textContent = headings[section];
    for (const box of $$('#panel > section')) box.hidden = box.id !== section;
    panel.showModal();
    if (section === 'catalog') {
      search.value = '';
      catalog();
      if (focusSearch) search.focus();
    } else if (section === 'saved') saved();
    else prefs();
  }
  function markButton() {
    const marked = current && current.id in state.marks;
    $('#save').setAttribute('aria-pressed', !!marked);
    $('#save').setAttribute('aria-label', marked ? '移除書籤' : '加入書籤');
    $('#save').title = $('#save').getAttribute('aria-label');
    $('#save').disabled = !ready;
  }

  const audioBook = window.createStoryAudio?.({ prose, reader, toast, locationInChapter,
    go: ch => { location.hash = href(ch); }
  });

  // Positions are paragraph indices with a fractional offset, not fixed pixel counts.
  function locationInChapter() {
    if (scrollY < 5) return 0;
    const parts = prose.children;
    const top = $('.reader-bar').offsetHeight + 12;
    let low = 0, high = parts.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (parts[mid].getBoundingClientRect().bottom < top) low = mid + 1;
      else high = mid;
    }
    if (low >= parts.length) return parts.length + 1;
    const rect = parts[low].getBoundingClientRect();
    return 1 + low + Math.max(0, Math.min(.999, (top - rect.top) / Math.max(1, rect.height)));
  }
  function instant(top) { window.scrollTo({ top, behavior: 'instant' }); }
  function restore(at) {
    if (!at) return instant(0);
    const part = prose.children[Math.floor(at) - 1];
    if (!part) return instant(document.documentElement.scrollHeight);
    const rect = part.getBoundingClientRect();
    instant(scrollY + rect.top - $('.reader-bar').offsetHeight - 12 + rect.height * (at % 1));
  }
  function remember() {
    if (!ready || !current) return;
    state.last = current.id;
    state.positions[current.id] = locationInChapter();
    store();
  }
  function progress() {
    frame = null;
    if (!ready) return;
    const ratio = scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight);
    $('#progress').style.transform = 'scaleX(' + Math.max(0, Math.min(1, ratio)) + ')';
    $('#back-top').hidden = scrollY < innerHeight;
  }
  function navLink(id, target, label) {
    const link = $(id);
    link.href = target ? href(target) : '#seasons';
    link.title = target ? caption(target) : '回到分季閱讀';
    link.querySelector('span').textContent = target ? label : '分季閱讀';
  }
  async function openChapter(ch, at, ticket) {
    $('#top').hidden = home.hidden = true;
    reader.hidden = false;
    current = ch;
    prefs();
    markButton();
    $('#progress').style.transform = 'scaleX(0)';
    $('#position').textContent = ch.volume + '・' + ch.number;
    $('#volume').textContent = ch.label + '　' + ch.volume + '　／　' + ch.number;
    $('#chapter-title').textContent = ch.title;
    document.title = ch.title + '｜' + ch.volume + '・調查隊長';
    const i = chapters.indexOf(ch);
    const prev = chapters[i - 1], next = chapters[i + 1];
    navLink('#previous', prev, prev && prev.season !== ch.season ? '上一季末章' : '上一章');
    navLink('#next', next, next && next.season !== ch.season ? next.label + '首章' : '下一章');
    $('#end-note').textContent = !next ? '已讀到最後一章' : ch.num + ' / ' + chapters.filter(c => c.season === ch.season).length;
    prose.setAttribute('aria-busy', 'true');
    prose.replaceChildren(el('p', '載入中…'));
    instant(0);
    try {
      const source = await load(ch.path);
      if (version !== ticket) return;
      prose.replaceChildren(renderText(source));
      ready = true;
      $('#chapter-title').focus({ preventScroll: true });
      restore(at ?? state.positions[ch.id] ?? 0);
      progress();
      markButton();
      remember();
      audioBook?.attach(ch, next);
    } catch {
      if (version !== ticket) return;
      const retry = el('button', '重新載入本章', 'link');
      retry.dataset.act = 'retry';
      prose.replaceChildren(el('p', '這一章暫時無法載入，請檢查網路連線。'), retry);
    } finally {
      if (version === ticket) prose.setAttribute('aria-busy', 'false');
    }
  }
  let bookmarkTarget;
  function menu(open) {
    $('#top').classList.toggle('menu-open', open);
    $('.mobile-menu').setAttribute('aria-expanded', open);
    $('.mobile-menu').setAttribute('aria-label', open ? '關閉選單' : '開啟選單');
  }
  function route() {
    clearTimeout(scrollTimer);
    clearTimeout(resizeTimer);
    remember();
    if (panel.open) panel.close();
    menu(false);
    ready = false;
    $('#back-top').hidden = true;
    const ticket = ++version;
    const hash = location.hash;
    const ch = hash.startsWith('#read/') && byId(hash.slice(6));
    audioBook?.leave(ch?.id);
    const at = bookmarkTarget;
    bookmarkTarget = undefined;
    if (ch) {
      openChapter(ch, at, ticket);
      return;
    }
    const fromReader = !!current;
    current = null;
    reader.hidden = true;
    $('#top').hidden = home.hidden = false;
    document.title = intro;
    $('meta[name="theme-color"]').content = '#080f19';
    updateHome();
    const section = ['#seasons', '#team'].includes(hash) ? hash : '#top';
    for (const a of $$('.mainnav a')) {
      if (a.hash === section) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }
    $(section).scrollIntoView({ behavior: fromReader ? 'instant' : 'auto' });
    if (hash.startsWith('#read/') && chapters.length) toast('找不到這一章，請從目錄選擇。');
  }

  document.addEventListener('click', event => {
    const anchor = event.target.closest('a');
    if (anchor) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      menu(false);
      if (panel.open) panel.close();
      if (anchor.dataset.at !== undefined) bookmarkTarget = Number(anchor.dataset.at);
      if (anchor.hash === location.hash && anchor.hash) {
        event.preventDefault();
        if (current && ready) {
          restore(bookmarkTarget ?? 0);
          bookmarkTarget = undefined;
          remember();
        } else route();
      }
      return;
    }
    const button = event.target.closest('button');
    if (!button) {
      menu(false);
      if (event.target === panel) {
        const r = panel.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) panel.close();
      }
      return;
    }
    const { act, num, id, value, delta } = button.dataset;
    if (act !== 'menu') menu(false);
    switch (act) {
      case 'listen': {
        const target = byId(id || state.last) || chapters[0];
        if (panel.open) panel.close();
        if (target) audioBook?.request(target);
        break;
      }
      case 'menu': menu(button.getAttribute('aria-expanded') !== 'true'); break;
      case 'close': panel.close(); break;
      case 'catalog': case 'search': case 'season':
        activeSeason = Number(num) || current?.season || byId(state.last)?.season || 1;
        show('catalog', act === 'search');
        break;
      case 'switch': activeSeason = Number(num); catalog(); break;
      case 'saved': show('saved'); break;
      case 'prefs': show('prefs'); break;
      case 'unmark': delete state.marks[id]; store(); saved(); break;
      case 'mark':
        if (!ready) break;
        if (current.id in state.marks) {
          delete state.marks[current.id];
          toast('已移除書籤');
        } else {
          state.marks[current.id] = locationInChapter();
          toast(persist ? '已在此處加入書籤' : '書籤只保留到關閉網頁');
        }
        store();
        markButton();
        break;
      case 'face': case 'size': case 'theme': {
        const at = ready ? locationInChapter() : 0;
        if (act === 'size') state.size = Math.min(32, Math.max(16, state.size + Number(delta)));
        else state[act] = value;
        prefs();
        store();
        if (ready) { restore(at); progress(); }
        break;
      }
      case 'back-top': instant(0); remember(); break;
      case 'reload': location.reload(); break;
      case 'retry': route(); break;
    }
  });
  search.addEventListener('input', catalog);
  document.addEventListener('keydown', e => {
    if (panel.open || e.target.matches('input,select,textarea')) return;
    if (e.key === 'Escape') menu(false);
    if (!current || !ready || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowRight') $('#next').click();
    if (e.key === 'ArrowLeft') $('#previous').click();
  });
  window.addEventListener('scroll', () => {
    if (!ready) return;
    if (!frame) frame = requestAnimationFrame(progress);
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(remember, 160);
  }, { passive: true });
  let width = innerWidth;
  window.addEventListener('resize', () => {
    if (!ready) { width = innerWidth; return; }
    progress();
    if (width === innerWidth) return;
    width = innerWidth;
    const at = state.positions[current.id];
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (ready) restore(at); }, 65);
  });
  window.addEventListener('pagehide', remember);
  document.addEventListener('visibilitychange', () => { if (document.hidden) remember(); });
  history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', route);

  async function init() {
    try {
      chapters = parseIndex(await load('README.md'));
      for (const cover of $$('.cover')) {
        const n = chapters.filter(ch => ch.season === Number(cover.dataset.season)).length;
        cover.querySelector('small').textContent = n + ' 章';
      }
      $('#total').textContent = '全 ' + new Set(chapters.map(ch => ch.season)).size + ' 季・' + chapters.length + ' 章';
      if (panel.open && !$('#catalog').hidden) catalog();
    } catch {
      $('#catalog-error').hidden = false;
    }
    route();
  }
  init();
})();

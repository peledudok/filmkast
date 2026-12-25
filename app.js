'use strict';
/* Filmkast: persoonlijke film- en seriecollectie met TMDb. Alles staat lokaal in de browser. */
/* Plak hier je TMDb-sleutel tussen de aanhalingstekens, dan hoef je hem niet meer in de app in te vullen. */
const BAKED_KEY = '7fcbf4f9a1ba7685b97b43366308affd';
const KEY = 'filmkast.v1';
const IMG = 'https://image.tmdb.org/t/p/';
const SORTS = [['title', 'Titel'], ['year', 'Jaar'], ['added', 'Toegevoegd'], ['rating', 'Beoordeling'], ['seen', 'Datum gezien']];
const PUB = [
  { id: 'populair', name: 'Populair', path: '/movie/popular', type: 'movie', region: 1 },
  { id: 'bioscoop', name: 'Nu in de bioscoop', path: '/movie/now_playing', type: 'movie', region: 1 },
  { id: 'beste', name: 'Best beoordeeld', path: '/movie/top_rated', type: 'movie', region: 1 },
  { id: 'binnenkort', name: 'Binnenkort', path: '/movie/upcoming', type: 'movie', region: 1 },
  { id: 'series', name: 'Populaire series', path: '/tv/popular', type: 'tv' },
  { id: 'beste-series', name: 'Best beoordeelde series', path: '/tv/top_rated', type: 'tv' }
];
const PLAT = [['bios', 'Bios'], ['plex', 'Plex'], ['netflix', 'Netflix'], ['sky', 'SkyShowtime'], ['hbo', 'HBO Max'], ['prime', 'Prime Video'], ['npo', 'NPO Start'], ['vl', 'Videoland'], ['ziggo', 'Ziggo TV'], ['disney', 'Disney+'], ['apple', 'Apple TV'], ['pathe', 'Pathé'], ['oscar', 'Oscar'], ['globe', 'Golden Globe'], ['grammy', 'Grammy'], ['kerst', 'Kerst']];
const ACCENTS = ['#e0a458', '#7fc8bd', '#8fb4ff', '#d98b9b', '#a9d36b'];

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtDate = s => { if (!s) return ''; if (!/^\d{4}-/.test(s)) return 'datum onbekend'; const d = new Date(s + 'T00:00:00'); return isNaN(d) ? s : d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, ''); };
const isoOf = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const ago = ts => {
  const days = Math.max(0, Math.floor((Date.now() - ts) / 864e5));
  if (days < 1) return 'vandaag';
  if (days < 14) return plural(days, 'dag', 'dagen');
  if (days < 60) return plural(Math.floor(days / 7), 'week', 'weken');
  if (days < 730) return plural(Math.floor(days / 30), 'maand', 'maanden');
  return plural(Math.floor(days / 365), 'jaar', 'jaar');
};
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);

/* ---------- opslag ---------- */
const DEF = () => ({
  v: 1,
  lists: [
    { id: 'movies', name: 'Films', kind: 'movie' },
    { id: 'tv', name: 'Series', kind: 'tv' },
    { id: 'watch', name: 'Kijklijst' },
    { id: 'wish', name: 'Verlanglijst' }
  ],
  entries: [],
  settings: { apiKey: '', lang: 'nl-NL', region: 'NL', view: 'list', sortKey: 'title', sortDir: 'asc', accent: ACCENTS[0] },
  genres: { movie: {}, tv: {} },
  del: {},
  delLists: {}
});
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && Array.isArray(d.entries) && Array.isArray(d.lists) && d.lists.length) {
      d.settings = Object.assign(DEF().settings, d.settings || {});
      d.genres = d.genres || { movie: {}, tv: {} };
      d.del = d.del || {};
      d.delLists = d.delLists || {};
      if (!d.lists.some(l => l.id === 'watch') && !(d.delLists && d.delLists.watch)) {
        const wi = d.lists.findIndex(l => l.id === 'wish');
        d.lists.splice(wi < 0 ? d.lists.length : wi, 0, { id: 'watch', name: 'Kijklijst', u: Date.now() });
      }
      const music = d.lists.filter(l => l.kind === 'music').map(l => l.id);
      if (music.length && d.lists.length > music.length) {
        d.lists = d.lists.filter(l => l.kind !== 'music');
        d.entries = d.entries.filter(e => !music.includes(e.list) && e.type !== 'music');
      }
      return d;
    }
  } catch (e) { /* leeg of beschadigd */ }
  return DEF();
}
let S = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('Opslaan lukt niet. Is de opslag vol of geblokkeerd?'); }
}
function commit() { save(); scheduleSync(); }
const listById = id => S.lists.find(l => l.id === id);
const seasonNums = (e, id) => e.type === 'tv' && e.sst ? Object.keys(e.sst).filter(n => e.sst[n] === id && !(e.sn || []).includes(+n)).map(Number).sort((a, b) => a - b) : [];
const inList = (e, id) => e.list === id || seasonNums(e, id).length > 0;
const count = id => S.entries.filter(e => inList(e, id)).length;

/* ---------- TMDb ---------- */
const BUILD = '25 december 2026, 19:00';
const CACHE = {};
const cache = it => { CACHE[it.type + '-' + it.tmdbId] = it; return it; };
async function api(path, params) {
  const k = (S.settings.apiKey || BAKED_KEY || '').trim();
  if (!k) throw new Error('GEEN_SLEUTEL');
  const u = new URL('https://api.themoviedb.org/3' + path);
  u.searchParams.set('language', S.settings.lang);
  Object.entries(params || {}).forEach(([a, b]) => { if (b !== undefined && b !== '') u.searchParams.set(a, b); });
  const headers = {};
  if (k.startsWith('eyJ')) headers.Authorization = 'Bearer ' + k; else u.searchParams.set('api_key', k);
  const r = await fetch(u, { headers });
  if (r.status === 401) throw new Error('SLEUTEL_ONGELDIG');
  if (!r.ok) throw new Error('HTTP_' + r.status);
  return r.json();
}
function errMsg(e) {
  const m = e && e.message || '';
  if (m === 'GEEN_SLEUTEL') return 'GEEN_SLEUTEL';
  if (m === 'SLEUTEL_ONGELDIG') return 'TMDb accepteert deze API-sleutel niet. Controleer de sleutel in Instellingen.';
  if (m.startsWith('HTTP_')) return 'TMDb gaf een fout (' + m.slice(5) + '). Probeer het later opnieuw.';
  return 'Geen verbinding met TMDb. Controleer je internet.';
}
async function ensureGenres() {
  const g = S.genres;
  if (g.lang === S.settings.lang && Object.keys(g.movie || {}).length && Object.keys(g.tv || {}).length) return;
  const [m, t] = await Promise.all([api('/genre/movie/list'), api('/genre/tv/list')]);
  S.genres = {
    lang: S.settings.lang,
    movie: Object.fromEntries(m.genres.map(x => [x.id, x.name])),
    tv: Object.fromEntries(t.genres.map(x => [x.id, x.name]))
  };
  save();
}
function norm(r, type) {
  type = r.media_type || type;
  const date = r.release_date || r.first_air_date || '';
  const genres = r.genres ? r.genres.map(g => g.name) : (r.genre_ids || []).map(id => (S.genres[type] || {})[id]).filter(Boolean);
  return {
    tmdbId: r.id, type, title: r.title || r.name || '', year: date.slice(0, 4), poster: r.poster_path || '',
    overview: r.overview || '', rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : 0, genres,
    runtime: r.runtime || (r.episode_run_time && r.episode_run_time[0]) || 0, seasons: r.number_of_seasons || 0, tagline: r.tagline || ''
  };
}

/* ---------- invoer ---------- */
function addEntry(item, listId) {
  const dupE = item.tmdbId && S.entries.find(e => e.type === item.type && e.tmdbId === item.tmdbId);
  if (dupE) { toast('Staat al in ' + ((listById(dupE.list) || {}).name || 'je collectie') + '. Verplaats hem daar als dat nodig is.'); return null; }
  const e = {
    id: uid(), list: listId, type: item.type, tmdbId: item.tmdbId || 0, title: item.title, year: item.year || '',
    poster: item.poster || '', overview: item.overview || '', rating: item.rating || 0, genres: item.genres || [],
    seen: '', note: '', tags: [], sn: [], where: [], ns: false, why: '', added: Date.now(), u: Date.now()
  };
  S.entries.push(e); commit(); return e;
}

function sheetAdd(k) {
  const it = CACHE[k], L = listById(V.listId); if (!it || !L) return;
  const mv = it.type === 'movie', pre = mv && L.id === 'movies' ? 'seen' : '';
  openSheet('<h3>Toevoegen aan ' + esc(L.name) + '</h3><p class="small" style="margin-top:0"><b>' + esc(it.title) + '</b>' + (it.year ? ' (' + esc(it.year) + ')' : '') + '</p>' +
    (mv ? '<label class="fld">Status<select id="ad-st" class="in" data-in="adst"><option value="">Nog niets aangegeven</option><option value="seen"' + (pre ? ' selected' : '') + '>Gezien</option><option value="ns">Bewust niet gezien</option></select></label>' +
      '<label class="fld" id="ad-dw"' + (pre ? '' : ' hidden') + '>Datum gezien (leeg laten = onbekend)<input id="ad-date" type="date" class="in" value="' + today() + '" max="' + today() + '"></label>' +
      '<label class="fld" id="ad-yw" hidden>Waarom niet gezien? (mag leeg)<input id="ad-why" class="in" placeholder="Bijvoorbeeld: geen interesse"></label>' : '') +
    '<div class="fld">Tags</div><div class="chkrow">' + PLAT.map(q => '<label class="chk"><input type="checkbox" class="ad-pl" data-k="' + q[0] + '"> ' + q[1] + '</label>').join('') + '</div>' +
    (it.type === 'tv' ? '<p class="small">Seizoenen geef je aan op de pagina van de serie.</p>' : '') +
    '<div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn pri" data-a="addconfirm" data-k="' + k + '">Toevoegen</button></div>');
}

/* ---------- weergave-hulpjes ---------- */
const I = {
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  filter: '<path d="M3 5h18M6 12h12M10 19h4"/>',
  sort: '<path d="M3 6h18M3 12h12M3 18h6"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>'
};
const ico = n => '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[n] + '</svg>';
function bar(o) {
  const lead = o.menu
    ? '<button class="ib" data-a="drawer" aria-label="Menu">' + ico('menu') + '</button>'
    : '<button class="ib" data-a="back" aria-label="Terug">' + ico('back') + '</button>';
  const acts = (o.acts || []).map(a => '<button class="ib" data-a="' + a[0] + '" aria-label="' + a[2] + '">' + ico(a[1]) + '</button>').join('');
  return '<header class="bar">' + lead + '<div class="tt"><b>' + esc(o.title) + '</b>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</div>' + acts + '</header>';
}
const posterSrc = (p, sz) => /^https?:\/\//.test(p) ? p : IMG + (sz || 'w185') + p;
const posterHtml = (it, sz) => it.poster
  ? '<div class="pos"><img loading="lazy" alt="" src="' + esc(posterSrc(it.poster, sz)) + '"></div>'
  : '<div class="pos">geen<br>afbeelding</div>';
function rowExtra(e) {
  const L = V && V.kind === 'list', sl = L && e.list !== V.id && seasonNums(e, V.id).length;
  const chip = L && (V.id === 'watch' || V.id === 'wish') && inList(e, V.id) ? wpText(e) : '';
  let h = '';
  if (sl) h += '<div class="since">' + (seasonNums(e, V.id).length > 1 ? 'Seizoenen ' : 'Seizoen ') + seasonNums(e, V.id).join(', ') + (swNames(e, seasonNums(e, V.id)) ? ' · ' + esc(swNames(e, seasonNums(e, V.id))) : '') + (chip ? ' · <b class="svcn">' + esc(chip) + '</b>' : '') + '</div>';
  if (L && (V.id === 'wish' || V.id === 'watch') && e.av && e.av.d > today()) h += '<div class="since"><b class="svcn">' + esc(avText(e).replace(/^./, c => c.toUpperCase())) + '</b></div>';
  if (L && V.id === 'watch') h += epLines(e);
  if (!sl && chip) h += '<div class="svc">' + esc(chip) + '</div>';
  return h;
}
function entryRow(e) {
  return '<a class="row" href="#/e/' + e.id + '">' + posterHtml(e) + '<div class="rb"><div class="rt"><b>' + esc(e.title) + '</b>' +
    (e.year ? ' <i>(' + esc(e.year) + ')</i>' : '') + '</div><div class="rg">' + esc((e.genres || []).join(' · ')) + '</div>' +
    (seenLabel(e) ? '<div class="seen">' + esc(seenLabel(e)) + '</div>' : (V && V.kind === 'list' && (V.id === 'movies' || V.id === 'tv') && e.list === V.id ? '<div class="seen no">Niet gezien</div>' : '')) +
    rowExtra(e) +
    (e.list === 'wish' && e.added ? '<div class="since">Op lijst sinds ' + fmtDate(isoOf(e.added)) + ' · ' + ago(e.added) + '</div>' : '') + '</div></a>';
}
function entryTile(e) {
  return '<a class="tile" href="#/e/' + e.id + '">' + posterHtml(e, 'w342') + '<span>' + esc(e.title) + '</span>' + (isSeen(e) ? '<span class="done">Gezien</span>' : isPart(e) ? '<span class="done">Deels</span>' : '') + '</a>';
}
function tmdbRow(it, listId) {
  const owned = S.entries.filter(e => e.type === it.type && e.tmdbId === it.tmdbId);
  const here = owned.find(e => e.list === listId) || owned[0] || null, inList = !!here;
  const href = '#/d/' + it.type + '/' + it.tmdbId;
  const label = inList ? 'In ' + (listById(here.list) ? listById(here.list).name : 'lijst') + ' ›' : 'Toevoegen';
  return '<div class="row"><a class="pl" href="' + href + '">' + posterHtml(it) + '</a><div class="rb"><a class="rt" href="' + href + '"><b>' + esc(it.title) + '</b>' +
    (it.year ? ' <i>(' + esc(it.year) + ')</i>' : '') + '</a><div class="rg">' + (it.type === 'tv' ? 'Serie · ' : '') + esc(it.genres.join(' · ')) + '</div>' +
    (inList ? '<a class="btn sm ghost" href="#/e/' + here.id + '">' + esc(label) + '</a>' : '<button class="btn sm pri" data-a="addres" data-k="' + it.type + '-' + it.tmdbId + '">' + label + '</button>') + '</div></div>';
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
function openSheet(html) { $('#sheet').innerHTML = '<div class="sc" data-a="closesheet"></div><div class="sp">' + html + '</div>'; $('#sheet').classList.add('open'); }
function closeSheet() { $('#sheet').classList.remove('open'); $('#sheet').innerHTML = ''; }
let CONFIRM = null;
function confirmSheet(text, okLabel, fn) {
  CONFIRM = fn;
  openSheet('<h3>Weet je het zeker?</h3><p>' + esc(text) + '</p><div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn bad" data-a="confirmok">' + esc(okLabel) + '</button></div>');
}
function download(name, text, type) {
  const b = new Blob([text], { type }); const u = URL.createObjectURL(b);
  const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 3000);
}
const csvCell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
function exportCsv(entries, name) {
  const head = ['Titel', 'Jaar', 'Type', 'Lijst', 'Genres', 'Gezien', 'Beoordeling', 'Notitie', 'Tags', 'Waar', 'Niet gezien', 'Reden'];
  const rows = entries.map(e => [e.title, e.year, e.type, (listById(e.list) || {}).name, (e.genres || []).join(' - '), e.seen, e.rating, e.note, (e.tags || []).join(', '), (e.where || []).map(k => (PLAT.find(q => q[0] === k) || [])[1]).join(', '), e.ns ? 'ja' : '', e.why || ''].map(csvCell).join(';'));
  download(name, '﻿' + [head.map(csvCell).join(';')].concat(rows).join('\r\n'), 'text/csv;charset=utf-8');
}

/* ---------- menu ---------- */
function renderDrawer() {
  const cur = location.hash;
  $('#drawer').innerHTML = '<div class="scrim" data-a="closedrawer"></div><nav class="panel" aria-label="Hoofdmenu"><div class="dh"><span>Filmkast</span></div>' +
    '<a class="di di-q' + (cur.indexOf('#/zoek') === 0 ? ' on' : '') + '" href="#/zoek">' + ico('search') + '<span>Zoeken in mijn collectie</span></a>' +
    '<a class="di" href="#/beheer">Lijstbeheer</a><div class="sec">Mijn lijsten</div>' +
    S.lists.map(l => '<a class="di' + (cur === '#/l/' + l.id ? ' on' : '') + '" href="#/l/' + l.id + '"><span>' + esc(l.name) + '</span><b>' + count(l.id) + '</b></a>').join('') +
    '<div class="sec">TMDb-lijsten</div>' +
    PUB.map(p => '<a class="di' + (cur === '#/p/' + p.id ? ' on' : '') + '" href="#/p/' + p.id + '">' + esc(p.name) + '</a>').join('') +
    '<div class="sec">App</div><a class="di" href="#/backup">Back-up en herstel</a><a class="di" href="#/instellingen">Instellingen</a><a class="di" href="#/over">Over</a></nav>';
}
const openDrawer = () => { renderDrawer(); requestAnimationFrame(() => $('#drawer').classList.add('open')); };
const closeDrawer = () => $('#drawer').classList.remove('open');

/* ---------- routes ---------- */
const app = $('#app');
let V = {};
let IO = null;
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  closeDrawer(); closeSheet(); if (IO) { IO.disconnect(); IO = null; }
  window.scrollTo(0, 0);
  { const al = document.getElementById('alpha'); if (al) al.remove(); }
  const views = { zoek: vSearch, l: vList, p: vPublic, e: vEntry, d: vDetail, beheer: vManage, instellingen: vSettings, backup: vBackup, over: vAbout, toevoegen: vAdd, nieuw: vNew, c: vCollection, s: vSeason, import: vImport };
  const f = views[p[0]];
  if (!f) { location.replace('#/l/' + S.lists[0].id); return; }
  f(p[1], p[2], p[3]);
}

/* eigen lijst */
const sortOf = id => { const o = (S.settings.sorts || {})[id]; return o ? { k: o.k, d: o.d } : { k: S.settings.sortKey, d: S.settings.sortDir }; };
const sortKey = t => String(t || '').trim().replace(/^[^\p{L}\p{N}]+/u, '') || String(t || '');
const cmp = {
  title: (a, b) => sortKey(a.title).localeCompare(sortKey(b.title), 'nl', { sensitivity: 'base', numeric: true }),
  year: (a, b) => (+a.year || 0) - (+b.year || 0),
  added: (a, b) => a.added - b.added,
  rating: (a, b) => (a.rating || 0) - (b.rating || 0),
  seen: (a, b) => (a.seen || '').localeCompare(b.seen || '')
};
const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function listItems() {
  const f = V.f, q = V.q.trim().toLowerCase();
  let a = S.entries.filter(e => inList(e, V.id));
  if (q) { const fq = fold(q); a = a.filter(e => fold([e.title, e.ot, (e.al || []).join(' '), e.d && e.d.orig, e.d && (e.d.alt || []).join(' '), (e.genres || []).join(' '), (e.tags || []).join(' ')].filter(Boolean).join(' ')).includes(fq)); }
  if (f.type) a = a.filter(e => e.type === f.type);
  if (f.year) a = a.filter(e => e.added && new Date(e.added).getFullYear() === +f.year);
  if (f.age) { const lim = new Date(); lim.setMonth(lim.getMonth() - +f.age); a = a.filter(e => e.added && e.added < lim.getTime()); }
  if (f.seen === 'seen') a = a.filter(isSeen);
  if (f.seen === 'part') a = a.filter(isPart);
  if (f.seen === 'unseen') a = a.filter(e => !isSeen(e) && !isPart(e));
  if (f.genre) a = a.filter(e => (e.genres || []).includes(f.genre));
  if (f.tag) a = a.filter(e => (e.tags || []).includes(f.tag));
  if (f.plat) a = a.filter(e => (e.where || []).includes(f.plat) || Object.values(e.sw || {}).some(l => l.includes(f.plat)));
  if (f.seen === 'ns') a = a.filter(e => e.ns);
  const so = sortOf(V.id), k = so.k, d = so.d === 'desc' ? -1 : 1;
  a.sort((x, y) => d * (cmp[k] || cmp.title)(x, y) || cmp.title(x, y));
  return a;
}
function vList(id) {
  if (!listById(id)) { location.replace('#/l/' + S.lists[0].id); return; }
  V = { kind: 'list', id, q: '', sq: false, f: { seen: '', genre: '', tag: '', plat: '', year: '', age: '', type: ((S.settings.typeSel || {})[id]) || '' } };
  renderList();
}
function renderList() {
  const L = listById(V.id), n = count(V.id);
  app.innerHTML = bar({ menu: true, title: L.name, sub: plural(n, 'titel', 'titels'), acts: [['togglesearch', 'search', 'Zoeken'], ['sheetfilter', 'filter', 'Filteren'], ['sheetsort', 'sort', 'Sorteren'], ['sheetmore', 'more', 'Meer']] }) +
    '<div class="tabs" role="tablist"><button role="tab" data-a="view" data-v="list" class="' + (viewOf(V.id) === 'list' ? 'on' : '') + '">Lijst</button><button role="tab" data-a="view" data-v="tiles" class="' + (viewOf(V.id) === 'tiles' ? 'on' : '') + '">Tegels</button>' +
    (grpOk(V.id) ? '<button role="tab" data-a="view" data-v="groups" class="' + (viewOf(V.id) === 'groups' ? 'on' : '') + '">Per dienst</button>' : '') + '</div>' +
    segHtml() +
    (V.sq ? '<div class="pad" style="padding-top:10px"><input id="q" class="in" type="search" placeholder="Zoek in ' + esc(L.name) + '" value="' + esc(V.q) + '" data-in="q" autocomplete="off"></div>' : '') +
    '<div id="items"></div><button class="fab" data-a="add" aria-label="Titel toevoegen">' + ico('plus') + '</button>';
  fillItems();
  if (V.sq) { const q = $('#q'); q.focus(); }
}
function segHtml() {
  if (V.id === 'movies' || V.id === 'tv') return '';
  const all = S.entries.filter(e => inList(e, V.id));
  const n = t => all.filter(e => e.type === t).length;
  const b = (t, label, c) => '<button data-a="ftype" data-t="' + t + '" class="' + ((V.f.type || '') === t ? 'on' : '') + '">' + label + ' <small>' + c + '</small></button>';
  return '<div class="seg">' + b('', 'Alles', all.length) + b('movie', 'Films', n('movie')) + b('tv', 'Series', n('tv')) + '</div>';
}
const grpOk = id => id === 'watch' || id === 'wish';
function viewOf(id) { const v = (S.settings.views || {})[id] || (S.settings.view === 'groups' ? 'list' : S.settings.view) || 'list'; return v === 'groups' && !grpOk(id) ? 'list' : v; }
const GRP = PLAT.filter(q => !['bios', 'oscar', 'globe', 'grammy', 'kerst'].includes(q[0])).map(q => q[0]);
function groupKeys(e) {
  const man = manualPlat(e);
  if (man.includes('plex')) return ['plex'];
  const ks = new Set(wpMine(e));
  man.forEach(k => { if (GRP.includes(k)) ks.add(k); });
  return GRP.filter(k => ks.has(k));
}
function groupsHtml(a) {
  const G = {}; GRP.concat('none').forEach(k => { G[k] = []; });
  a.forEach(e => { const ks = groupKeys(e); (ks.length ? ks : ['none']).forEach(k => G[k].push(e)); });
  const keys = GRP.concat('none').filter(k => G[k].length), nm = k => k === 'none' ? 'Nergens' : platName(k);
  V.gc = V.gc || new Set();
  return '<div class="gjump">' + keys.map(k => '<button class="btn sm" data-a="grpjump" data-k="' + k + '">' + esc(nm(k)) + ' <small>' + G[k].length + '</small></button>').join('') + '</div>' +
    keys.map(k => '<section class="grp" id="g-' + k + '"><button class="grph" data-a="grptoggle" data-k="' + k + '" aria-expanded="' + !V.gc.has(k) + '"><span>' + esc(nm(k)) + '</span><small>' + G[k].length + '</small><i>' + (V.gc.has(k) ? '▾' : '▴') + '</i></button>' +
      (V.gc.has(k) ? '' : '<div class="rows">' + G[k].map(entryRow).join('') + '</div>') + '</section>').join('');
}
function fillItems() {
  const a = listItems(), f = V.f, active = f.seen || f.genre || f.tag || f.plat || f.year || f.age;
  let h = active ? '<div class="activef"><span>Filter actief · <b>' + plural(a.length, 'titel', 'titels') + '</b></span><button data-a="clearfilter">Wissen</button></div>' : '';
  const sub = document.querySelector('.bar .tt small'), tot = count(V.id);
  if (sub) sub.textContent = (active || V.q.trim() || f.type) && a.length !== tot ? a.length + ' van ' + plural(tot, 'titel', 'titels') : plural(tot, 'titel', 'titels');
  if (!a.length) {
    const none = count(V.id) === 0;
    h += '<div class="notice"><b>' + (none ? 'Deze lijst is nog leeg' : 'Niets gevonden') + '</b><span>' + (none ? 'Tik op de plusknop om een titel te zoeken en toe te voegen.' : 'Pas je zoekopdracht of filter aan.') + '</span></div>';
  } else if (viewOf(V.id) === 'groups') h += groupsHtml(a);
  else if (viewOf(V.id) === 'tiles') h += '<div class="tiles">' + a.map(entryTile).join('') + '</div>';
  else h += '<div class="rows">' + a.map(entryRow).join('') + '</div>';
  $('#items').innerHTML = h;
  alphaBuild(a);
}
const alphaOf = t => { const c = sortKey(t).charAt(0).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
function alphaBuild(a) {
  let el = $('#alpha');
  const on = V.kind === 'list' && viewOf(V.id) !== 'groups' && sortOf(V.id).k === 'title' && a.length > 12, desc = sortOf(V.id).d === 'desc';
  if (!on) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'alpha'; document.body.appendChild(el); alphaBind(el); }
  const kids = $('#items').querySelector('.rows,.tiles').children, first = {};
  a.forEach((e, i) => { const l = alphaOf(e.title); if (!(l in first) && kids[i]) first[l] = kids[i]; });
  V.alpha = first;
  const L = ['#'].concat('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
  if (desc) L.reverse();
  V.alphaDesc = desc;
  el.innerHTML = L.map(l => '<b data-l="' + l + '" class="' + (first[l] ? '' : 'off') + '">' + l + '</b>').join('');
}
function alphaGo(l) {
  const L = ['#'].concat('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')), f = V.alpha || {};
  if (V.alphaDesc) L.reverse();
  for (let i = L.indexOf(l); i < L.length; i++) if (f[L[i]]) { f[L[i]].scrollIntoView({ block: 'start' }); return; }
  const k = Object.keys(f); if (k.length) f[k[k.length - 1]].scrollIntoView({ block: 'start' });
}
function alphaBind(el) {
  const mv = e => { const b = el.getBoundingClientRect(), n = el.children.length, i = Math.max(0, Math.min(n - 1, Math.floor((e.clientY - b.top) / b.height * n))); alphaGo(el.children[i].dataset.l); e.preventDefault(); };
  el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); el.classList.add('drag'); mv(e); });
  el.addEventListener('pointermove', e => { if (el.classList.contains('drag')) mv(e); });
  const end = () => el.classList.remove('drag');
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}

/* TMDb-lijst */
function vPublic(id) {
  const def = PUB.find(p => p.id === id);
  if (!def) { location.replace('#/p/populair'); return; }
  V = { kind: 'pub', def, items: [], page: 0, total: 1, loading: false, q: '', sq: false, err: '' };
  renderPub(); loadMore();
}
function renderPub() {
  app.innerHTML = bar({ menu: true, title: V.def.name, acts: [['togglesearch', 'search', 'Zoeken op TMDb']] }) +
    (V.sq ? '<div class="pad" style="padding-top:10px"><input id="q" class="in" type="search" placeholder="Zoek film of serie op TMDb" value="' + esc(V.q) + '" data-in="pq" autocomplete="off"></div>' : '') +
    '<div id="items"></div>';
  fillPub();
  if (V.sq) $('#q').focus();
}
function fillPub() {
  let h = '';
  if (V.err === 'GEEN_SLEUTEL') h = '<div class="notice"><b>API-sleutel nodig</b><span>Voor TMDb-lijsten heb je een gratis API-sleutel nodig. Vul die in bij Instellingen.</span><a class="btn pri" href="#/instellingen">Naar instellingen</a></div>';
  else {
    if (V.items.length) h += '<div class="rows">' + V.items.map(it => tmdbRow(it)).join('') + '</div>';
    if (V.err) h += '<div class="notice">' + esc(V.err) + '<button class="btn" data-a="retry">Opnieuw proberen</button></div>';
    else if (V.loading) h += '<div class="spin">Laden…</div>';
    else if (!V.items.length) h += '<div class="notice">Geen resultaten.</div>';
    h += '<div id="sent" style="height:1px"></div>';
  }
  $('#items').innerHTML = h;
  if (IO) IO.disconnect();
  const s = $('#sent');
  if (s && 'IntersectionObserver' in window) { IO = new IntersectionObserver(en => { if (en[0].isIntersecting) loadMore(); }, { rootMargin: '600px' }); IO.observe(s); }
}
async function loadMore() {
  const my = V;
  if (my.kind !== 'pub' || my.loading || my.page >= my.total) return;
  my.loading = true; my.err = ''; fillPub();
  try {
    await ensureGenres();
    const q = my.q.trim();
    const d = q ? await api('/search/multi', { query: q, page: my.page + 1, include_adult: 'false' })
      : await api(my.def.path, { page: my.page + 1, region: my.def.region ? S.settings.region : '' });
    if (V !== my) return;
    const res = (d.results || []).filter(r => !q || r.media_type === 'movie' || r.media_type === 'tv').map(r => cache(norm(r, my.def.type)));
    res.forEach(r => { if (!my.items.some(x => x.type === r.type && x.tmdbId === r.tmdbId)) my.items.push(r); });
    my.page = d.page; my.total = d.total_pages;
  } catch (e) { if (V !== my) return; my.err = errMsg(e); }
  my.loading = false; fillPub();
}

/* toevoegen */
/* zoeken in de hele collectie */
let PREQ = '';
function vSearch() {
  V = { kind: 'search', q: (V && V.kind === 'search' && V.q) || (() => { try { return sessionStorage.getItem('filmkast.zq') || ''; } catch (err) { return ''; } })() };
  app.innerHTML = '<header class="bar"><button class="ib" data-a="back" aria-label="Terug">' + ico('back') + '</button><div class="searchbox"><input id="q" class="in plain" type="search" placeholder="Zoek in al je lijsten" value="' + esc(V.q) + '" data-in="gq" autocomplete="off"></div></header><div id="items"></div>';
  fillSearch(); const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length);
}
function fillSearch() {
  const q = V.q.trim();
  try { sessionStorage.setItem('filmkast.zq', V.q); } catch (err) { }
  if (q.length < 2) { $('#items').innerHTML = '<div class="notice"><span>Typ minstens twee letters. Je zoekt in Films, Series, Kijklijst en Verlanglijst tegelijk, ook op originele titels.</span></div>'; return; }
  const fq = fold(q);
  const hit = S.entries.filter(e => fold([e.title, e.ot, (e.al || []).join(' '), e.d && e.d.orig, e.d && (e.d.alt || []).join(' ')].filter(Boolean).join(' ')).includes(fq))
    .sort((a, b) => cmp.title(a, b));
  let h = '';
  S.lists.forEach(l => {
    const a = hit.filter(e => e.list === l.id); if (!a.length) return;
    h += '<section class="grp"><div class="grph" style="cursor:default"><span>' + esc(l.name) + '</span><small>' + a.length + '</small></div><div class="rows">' + a.map(e => {
      const extra = ['watch', 'wish'].filter(id => id !== e.list && listById(id) && seasonNums(e, id).length).map(id => (seasonNums(e, id).length > 1 ? 'Seizoenen ' : 'Seizoen ') + seasonNums(e, id).join(', ') + ' op ' + listById(id).name);
      const r = entryRow(e), i = r.lastIndexOf('</div></a>');
      return extra.length ? r.slice(0, i) + '<div class="since">' + esc(extra.join(' · ')) + '</div>' + r.slice(i) : r;
    }).join('') + '</div></section>';
  });
  if (!h) h = '<div class="notice"><b>Niet in je collectie</b><span>"' + esc(q) + '" staat in geen van je lijsten.</span></div>';
  h += '<div class="notice"><span>Wil je iets toevoegen? Zoek het op TMDb.</span><div class="stack">' + S.lists.map(l => '<button class="btn" data-a="zoektmdb" data-l="' + l.id + '">Zoek op TMDb voor ' + esc(l.name) + '</button>').join('') + '</div></div>';
  $('#items').innerHTML = h;
}
function vAdd(listId) {
  const L = listById(listId);
  if (!L) { location.replace('#/l/' + S.lists[0].id); return; }
  V = { kind: 'add', listId, q: '', items: [], err: '', busy: false };
  app.innerHTML = '<header class="bar"><button class="ib" data-a="back" aria-label="Terug">' + ico('back') + '</button><div class="searchbox"><input id="q" class="in plain" type="search" placeholder="Zoek film of serie voor ' + esc(L.name) + '" data-in="aq" autocomplete="off"></div></header><div id="items"></div>';
  fillAdd(); $('#q').focus();
  if (PREQ) { const q = PREQ; PREQ = ''; $('#q').value = q; V.q = q; addSearch(); }
}
function fillAdd() {
  const manual = '<a class="btn ghost" href="#/nieuw/' + V.listId + '">Handmatig toevoegen</a>';
  let h = '';
  if (V.err === 'GEEN_SLEUTEL') h = '<div class="notice"><b>API-sleutel nodig om te zoeken</b><span>Vul je gratis TMDb-sleutel in bij Instellingen, of voeg een titel handmatig toe.</span><a class="btn pri" href="#/instellingen">Naar instellingen</a>' + manual + '</div>';
  else if (V.err) h = '<div class="notice">' + esc(V.err) + '</div>';
  else if (V.q.trim().length < 2) h = '<div class="notice"><span>Typ minstens twee letters om op TMDb te zoeken. Tip: voeg een jaartal toe (bijvoorbeeld Black 2015), of plak een IMDb-nummer (tt…) of TMDb-link.</span>' + manual + '</div>';
  else if (V.busy) h = '<div class="spin">Zoeken…</div>';
  else if (!V.items.length) h = '<div class="notice"><b>Niets gevonden</b>' + manual + '</div>';
  else h = '<div class="rows">' + V.items.map(it => tmdbRow(it, V.listId)).join('') + '</div><div class="pad" style="padding-bottom:40px">' + manual + '</div>';
  $('#items').innerHTML = h;
}
let addT;
let verT;
function verSearch(q) {
  clearTimeout(verT);
  const my = V, box = () => $('#ver-res');
  if (!box()) return;
  if (q.length < 2) { box().innerHTML = '<p class="small">Typ minstens twee letters.</p>'; return; }
  box().innerHTML = '<div class="spin">Zoeken…</div>';
  verT = setTimeout(async () => {
    const e = S.entries.find(x => x.id === my.entryId); if (!e) return;
    try {
      await ensureGenres();
      const d = await api('/search/' + e.type, { query: q, include_adult: 'false' });
      if (V !== my || !box()) return;
      const items = (d.results || []).slice(0, 12).map(r => cache(norm(r, e.type)));
      box().innerHTML = items.length ? items.map(it => '<div class="row"><div class="pl">' + posterHtml(it) + '</div><div class="rb"><b>' + esc(it.title) + '</b>' + (it.year ? ' <i>(' + esc(it.year) + ')</i>' : '') +
        '<div class="rg">' + esc(it.genres.join(' · ')) + '</div><button class="btn sm pri" data-a="verpick" data-k="' + it.type + '-' + it.tmdbId + '">Kiezen</button></div></div>').join('') : '<p class="small">Niets gevonden.</p>';
    } catch (err) { if (box()) box().innerHTML = '<p class="small">' + esc(errMsg(err)) + '</p>'; }
  }, 350);
}
function addSearch() {
  clearTimeout(addT);
  const my = V, q = V.q.trim();
  if (q.length < 2) { V.items = []; V.err = ''; V.busy = false; fillAdd(); return; }
  V.busy = true; fillAdd();
  addT = setTimeout(async () => {
    try {
      await ensureGenres();
      const mu = q.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i), im = q.match(/\btt\d{6,}\b/i), ym = q.match(/^(.*\S)\s+((?:19|20)\d{2})$/);
      let items = [];
      if (mu) { items = [cache(norm(await api('/' + mu[1].toLowerCase() + '/' + mu[2]), mu[1].toLowerCase()))]; }
      else if (im) {
        const r = await api('/find/' + im[0], { external_source: 'imdb_id' });
        items = (r.movie_results || []).map(x => cache(norm(x, 'movie'))).concat((r.tv_results || []).map(x => cache(norm(x, 'tv'))));
      } else if (ym) {
        const [m, t] = await Promise.all([api('/search/movie', { query: ym[1], year: ym[2], include_adult: 'false' }), api('/search/tv', { query: ym[1], first_air_date_year: ym[2], include_adult: 'false' })]);
        items = (m.results || []).map(x => cache(norm(x, 'movie'))).concat((t.results || []).map(x => cache(norm(x, 'tv'))));
      }
      if (!items.length && !mu && !im) {
        const d = await api('/search/multi', { query: q, include_adult: 'false' });
        items = (d.results || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv').map(r => cache(norm(r)));
      }
      if (V !== my) return;
      my.items = items; my.err = '';
    } catch (e) { if (V !== my) return; my.err = errMsg(e); }
    my.busy = false; fillAdd();
  }, 400);
}

/* handmatig toevoegen */
function vNew(listId) {
  const L = listById(listId);
  if (!L) { location.replace('#/l/' + S.lists[0].id); return; }
  V = { kind: 'new', listId };
  app.innerHTML = bar({ title: 'Handmatig toevoegen', sub: L.name }) +
    '<div class="panel2">' +
    '<label class="fld">Soort<select id="n-type" class="in"><option value="movie"' + (L.kind === 'tv' ? '' : ' selected') + '>Film</option><option value="tv"' + (L.kind === 'tv' ? ' selected' : '') + '>Serie</option></select></label>' +
    '<label class="fld">Titel<input id="n-title" class="in" autocomplete="off"></label>' +
    '<label class="fld">Jaar<input id="n-year" class="in" inputmode="numeric" maxlength="4"></label>' +
    '<label class="fld">Genre (optioneel)<input id="n-sub" class="in" autocomplete="off"></label>' +
    '<button class="btn pri" data-a="savenew">Opslaan</button></div>';
}

/* detail */
const hasKey = () => !!(S.settings.apiKey || BAKED_KEY || '').trim();
const money = n => n ? new Intl.NumberFormat('nl-NL').format(n) + ' USD' : '--';
const dsec = (label, html) => '<section class="dsec"><h2>' + label + '</h2><div class="dv">' + html + '</div></section>';
const dsec2 = (l1, v1, l2, v2) => '<section class="dsec two"><div><h2>' + l1 + '</h2><div class="dv">' + v1 + '</div></div><div><h2>' + l2 + '</h2><div class="dv">' + v2 + '</div></div></section>';

function vEntry(id) {
  const e = S.entries.find(x => x.id === id);
  if (!e) { location.replace('#/l/' + S.lists[0].id); return; }
  V = { kind: 'det', type: e.type, tmdbId: e.tmdbId, entryId: e.id, err: '' };
  fillDetail();
  if (e.tmdbId && !(e.d && 'ss' in e.d && e.d.altv === 2) && hasKey()) enrich(V);
}
function vDetail(type, id) {
  V = { kind: 'det', type, tmdbId: +id, entryId: '', err: '' };
  fillDetail();
  const c = CACHE[type + '-' + id];
  if (!(c && c.d && 'ss' in c.d)) enrich(V);
}
const seasonsOf = (e, d) => (e && Array.isArray(e.seasons)) ? e.seasons : ((d && d.ss) || []);
const seasonTotal = e => { const n = seasonsOf(e, e.d).length; return n || Math.max(0, ...(e.sn || []), ...Object.keys(e.sst || {}).map(Number)); };
function isSeen(e) {
  if (e.type !== 'tv') return !!e.seen;
  const t = seasonTotal(e), n = (e.sn || []).length;
  if (e.seen && !n) return true;
  return t ? n >= t : n > 0;
}
const isPart = e => e.type === 'tv' && (e.sn || []).length > 0 && !isSeen(e);
function seenLabel(e) {
  if (e.type !== 'tv') return e.seen ? 'Gezien: ' + fmtDate(e.seen) : '';
  const t = seasonTotal(e), n = (e.sn || []).length;
  if (e.seen && !n) return 'Gezien (seizoenen onbekend)';
  if (isSeen(e)) return t > 1 ? 'Alle seizoenen gezien' : 'Gezien';
  return n ? 'Gezien: ' + n + (t ? ' van ' + t : '') + ' ' + (t === 1 || (!t && n === 1) ? 'seizoen' : 'seizoenen') : '';
}
function certOf(d, type) {
  const reg = S.settings.region;
  if (type === 'movie') {
    const rs = (d.release_dates && d.release_dates.results) || [];
    for (const code of [reg, 'US']) {
      const r = rs.find(x => x.iso_3166_1 === code);
      const c = r && r.release_dates.map(x => x.certification).find(Boolean);
      if (c) return c;
    }
    return '';
  }
  const rs = (d.content_ratings && d.content_ratings.results) || [];
  for (const code of [reg, 'US']) { const r = rs.find(x => x.iso_3166_1 === code); if (r && r.rating) return r.rating; }
  return '';
}
const countryName = iso => { try { return new Intl.DisplayNames([S.settings.lang], { type: 'region' }).of(iso); } catch (e) { return iso; } };
function compact(d, type) {
  const cr = d.credits || {};
  const crew = cr.crew || [];
  const prod = [...new Set(crew.filter(p => p.job === 'Producer').map(p => p.name))].slice(0, 6);
  const vids = ((d.videos && d.videos.results) || []).filter(v => v.site === 'YouTube' && v.type === 'Trailer');
  const tr = vids.find(v => v.official) || vids[0];
  const col = d.belongs_to_collection;
  const alt = ((d.alternative_titles && (d.alternative_titles.titles || d.alternative_titles.results)) || []).filter(x => ['NL', 'BE', 'US', 'GB'].includes(x.iso_3166_1) && /^[\u0020-\u024F]+$/.test(x.title || '')).map(x => x.title).filter(Boolean);
  return {
    altv: 2,
    ss: (d.seasons || []).filter(x => x.season_number > 0).map(x => ({ n: x.season_number, name: x.name || '', poster: x.poster_path || '', eps: x.episode_count || 0, date: x.air_date || '' })),
    orig: d.original_title || d.original_name || '', alt: [...new Set(alt)].slice(0, 8),
    tagline: d.tagline || '', release: d.release_date || d.first_air_date || '',
    runtime: d.runtime || (d.episode_run_time && d.episode_run_time[0]) || 0,
    seasons: d.number_of_seasons || 0, episodes: d.number_of_episodes || 0, status: d.status || '', cert: certOf(d, type),
    backdrop: d.backdrop_path || '', votes: d.vote_count || 0,
    cast: (cr.cast || []).slice(0, 15).map(p => ({ n: p.name, c: p.character || '', p: p.profile_path || '' })),
    producers: prod, creators: (d.created_by || []).map(x => x.name), networks: (d.networks || []).map(x => x.name),
    companies: (d.production_companies || []).map(x => x.name),
    countries: (d.production_countries || []).map(x => countryName(x.iso_3166_1)),
    budget: d.budget || 0, revenue: d.revenue || 0,
    collection: col ? { id: col.id, name: col.name, backdrop: col.backdrop_path || '' } : null,
    trailer: tr ? tr.key : '', imdb: d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || ''
  };
}
function goodTitle(d) {
  const t = d.title || d.name || '', o = d.original_title || d.original_name || '';
  if (!t || d.original_language === 'nl' || t.trim().toLowerCase() !== o.trim().toLowerCase()) return t;
  const en = ((d.translations && d.translations.translations) || []).find(x => x.iso_639_1 === 'en' && x.data && (x.data.title || x.data.name));
  return (en && (en.data.title || en.data.name)) || t;
}
function titleFix(e, d) {
  const o = (d.original_title || d.original_name || '').trim().toLowerCase(), g = goodTitle(d);
  if (!g || !o || String(e.title || '').trim().toLowerCase() !== o || g.trim().toLowerCase() === o) return false;
  e.title = g; return true;
}
let TC = null;
async function fixTitles() {
  if (TC) return;
  let done = {}; try { done = JSON.parse(localStorage.getItem('filmkast.tc2') || '{}'); } catch (x) {}
  const todo = S.entries.filter(e => e.tmdbId && (e.type === 'movie' || e.type === 'tv') && !done[e.type + e.tmdbId]);
  TC = { n: 0, of: todo.length, changed: 0, filled: 0, fail: 0 };
  const show = txt => { const el = $('#tc-st'); if (el) el.textContent = txt; };
  const seen = {}; let i = 0;
  const save2 = () => { try { localStorage.setItem('filmkast.tc2', JSON.stringify(done)); } catch (x) {} };
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++], k = e.type + e.tmdbId;
      try {
        if (!seen[k]) seen[k] = apiRetry('/' + e.type + '/' + e.tmdbId, { append_to_response: 'translations,alternative_titles' }).catch(x => (String(x.message) === 'HTTP_404' ? null : Promise.reject(x)));
        const d = await seen[k];
        if (d) {
          const c = compact(d, e.type), ot = c.orig || '', al = (c.alt || []).slice(0, 6);
          let ch = false;
          if (titleFix(e, d)) { TC.changed++; ch = true; }
          if ((e.ot || '') !== ot || JSON.stringify(e.al || []) !== JSON.stringify(al)) { e.ot = ot; e.al = al; ch = true; TC.filled++; }
          if (ch) e.u = Date.now(); TC.any = true;
        }
        done[k] = 1;
      } catch (x) { TC.fail++; if (String(x.message) === 'GEEN_SLEUTEL' || String(x.message) === 'SLEUTEL_ONGELDIG') { i = todo.length; TC.key = true; } }
      TC.n++;
      if (TC.n % 20 === 0) show('Bezig… ' + TC.n + ' van ' + TC.of);
    }
  };
  show('Bezig… 0 van ' + TC.of);
  await Promise.all([worker(), worker(), worker(), worker()]);
  save2();
  if (TC.changed || TC.filled) commit(); else save();
  const r = TC;
  TC = null;
  show(r.key ? 'Geen geldige TMDb-sleutel.' : 'Klaar: ' + r.changed + ' titels aangepast, ' + r.filled + ' originele titels toegevoegd' + (r.fail ? ', ' + r.fail + ' niet gelukt (probeer later opnieuw)' : '') + '.');
  if (r.changed) toast(r.changed + ' titels aangepast');
}
async function enrich(my) {
  try {
    await ensureGenres();
    const extra = my.type === 'movie' ? 'credits,release_dates,videos,alternative_titles,translations' : 'credits,content_ratings,videos,external_ids,alternative_titles,translations';
    const d = await api('/' + my.type + '/' + my.tmdbId, { append_to_response: extra, include_video_language: 'nl,en,null' });
    if (V !== my) return;
    const it = norm(d, my.type), k = my.type + '-' + my.tmdbId;
    it.title = goodTitle(d) || it.title;
    it.d = compact(d, my.type);
    CACHE[k] = Object.assign(CACHE[k] || {}, it);
    const e = my.entryId && S.entries.find(x => x.id === my.entryId);
    if (e) {
      if (!e.overview && it.overview) e.overview = it.overview;
      if (!(e.genres || []).length && it.genres.length) e.genres = it.genres;
      if (!e.poster && it.poster) e.poster = it.poster;
      if (!e.rating && it.rating) e.rating = it.rating;
      e.d = it.d; e.ot = it.d.orig || e.ot || ''; e.al = (it.d.alt || []).slice(0, 6);
      if (titleFix(e, d)) { e.u = Date.now(); commit(); } else save();
    }
  } catch (err) { if (V !== my) return; my.err = errMsg(err); }
  fillDetail();
}
function fillDetail() {
  const e = V.entryId ? S.entries.find(x => x.id === V.entryId) : null;
  if (V.entryId && !e) { location.replace('#/l/' + S.lists[0].id); return; }
  const c = V.tmdbId ? (CACHE[V.type + '-' + V.tmdbId] || {}) : {};
  const g = f => (e && e[f] && (!Array.isArray(e[f]) || e[f].length)) ? e[f] : (c[f] || (f === 'genres' ? [] : ''));
  const title = g('title');
  if (!title) {
    app.innerHTML = bar({ title: 'Titel' }) + (V.err && V.err !== 'GEEN_SLEUTEL' ? '<div class="notice">' + esc(V.err) + '</div>' :
      V.err ? '<div class="notice"><b>API-sleutel nodig</b><span>Vul je TMDb-sleutel in bij Instellingen om deze titel te laden.</span><a class="btn pri" href="#/instellingen">Naar instellingen</a></div>' : '<div class="spin">Laden…</div>');
    return;
  }
  const d = (e && e.d) || c.d || null;
  const poster = posterHtml({ poster: g('poster'), type: V.type }, 'w342');
  const playSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>';
  const posterBlock = d && d.trailer
    ? '<a class="pwrap" href="https://www.youtube.com/watch?v=' + esc(d.trailer) + '" target="_blank" rel="noopener" aria-label="Trailer bekijken">' + poster + '<span class="play">' + playSvg + '</span></a>'
    : poster;
  const rating = g('rating');
  let h = '<div class="dhero">' + (d && d.backdrop ? '<img alt="" src="' + IMG + 'w780' + esc(d.backdrop) + '">' : '') +
    '<div class="dtop"><div class="dl"><button class="ib glass" data-a="back" aria-label="Terug">' + ico('back') + '</button><button class="ib glass" data-a="drawer" aria-label="Lijsten">' + ico('menu') + '</button></div>' +
    (V.tmdbId ? '<button class="ib glass" data-a="share" aria-label="Delen">' + ico('share') + '</button>' : '') + '</div></div>' +
    '<div class="dmain">' + posterBlock + '<div class="dside">' +
    (d && d.cert ? '<span class="cert">' + esc(d.cert) + '</span>' : '') +
    (rating ? '<a class="score" href="https://www.themoviedb.org/' + V.type + '/' + V.tmdbId + '" target="_blank" rel="noopener" aria-label="Open op TMDb"><b>' + Number(rating).toFixed(1).replace('.', ',') + '</b><small>TMDb ›</small></a>' : '') +
    (d && d.imdb ? '<a class="btn sm" href="https://www.imdb.com/title/' + esc(d.imdb) + '/" target="_blank" rel="noopener">IMDb</a>' : '') +
    '</div></div><h1 class="dtitle">' + esc(title) + '</h1>';
  if (d && d.orig && d.orig.toLowerCase() !== String(title).toLowerCase()) h += '<p class="over otitle">(' + esc(d.orig) + ')</p>';
  const tag = (d && d.tagline) || c.tagline;
  if (tag) h += '<p class="over small" style="font-style:italic;margin-top:0">' + esc(tag) + '</p>';
  if (V.err && V.err !== 'GEEN_SLEUTEL') h += '<p class="over small">' + esc(V.err) + '</p>';
  if (e) {
    h += '<section class="panel2 pcoll"><h2>In mijn collectie</h2>' +
      '<label class="fld">Lijst<select id="e-list" class="in" data-in="elist">' + S.lists.filter(l => l.id === e.list || !((e.type === 'tv' && l.id === 'movies') || (e.type === 'movie' && l.id === 'tv'))).map(l => '<option value="' + l.id + '"' + (l.id === e.list ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></label>' +
      '<div class="chkrow">' + (e.type === 'tv' ? (seenLabel(e) ? '<span class="small" style="align-self:center">' + esc(seenLabel(e)) + '</span>' : '') : '<label class="chk"><input type="checkbox" data-in="eseen"' + (e.seen ? ' checked' : '') + '> Gezien</label>') +
      '<label class="chk"><input type="checkbox" data-in="ens"' + (e.ns ? ' checked' : '') + '> Niet gezien</label></div>' +
      (e.ns ? '<label class="fld">Waarom niet gezien?<input class="in" data-in="ewhy" value="' + esc(e.why || '') + '" placeholder="Bijvoorbeeld: geen interesse, te eng"></label>' : '') +
      (e.seen && e.type !== 'tv' ? '<label class="fld">Datum gezien<input type="date" class="in" value="' + esc(/^\d{4}-/.test(e.seen) ? e.seen : '') + '" max="' + today() + '" data-in="edate"></label>' : '') +
      '<div class="fold"><button class="foldh" data-a="toggletags" aria-expanded="' + (V.tagsOpen ? 'true' : 'false') + '"><span>Tags</span><small>' +
      esc((e.where || []).map(k => (PLAT.find(q => q[0] === k) || [])[1]).filter(Boolean).join(', ') || 'Geen gekozen') + '</small><i>' + (V.tagsOpen ? '▴' : '▾') + '</i></button>' +
      (V.tagsOpen ? '<div class="foldb"><div class="chkrow">' + PLAT.map(q => '<label class="chk"><input type="checkbox" data-in="eplat" data-k="' + q[0] + '"' + ((e.where || []).includes(q[0]) ? ' checked' : '') + '> ' + q[1] + '</label>').join('') + '</div>' +
        '<label class="fld">Beschikbaar vanaf (mag leeg)<input type="date" class="in" value="' + esc((e.av && e.av.d) || '') + '" data-in="eav"></label>' +
        '<label class="fld">Toegevoegd op<input type="date" class="in" value="' + esc(isoOf(e.added || Date.now())) + '" max="' + today() + '" data-in="eadded"></label></div>' : '') + '</div>' +
      (e.av && e.av.d && !V.tagsOpen ? '<p class="small" style="margin:0">' + esc(avText(e).replace(/^./, c => c.toUpperCase())) + '</p>' : '') +
      '<div class="cols"><button class="btn" data-a="editdata">Gegevens bewerken</button>' +
      '<button class="btn bad" data-a="delentry">Verwijderen</button></div></section>';
  } else {
    const own = S.entries.filter(x => x.type === V.type && x.tmdbId === V.tmdbId);
    if (own.length) h += '<p class="over small">Staat al in: ' + own.map(x => '<a class="link" href="#/e/' + x.id + '">' + esc((listById(x.list) || {}).name) + '</a>').join(', ') + '</p>';
    h += '<section class="panel2"><h2>Toevoegen aan</h2><div class="stack">' + S.lists.map(l => {
      const has = own.length > 0;
      return '<button class="btn wide ' + (has ? 'ghost' : '') + '" data-a="pickdetail" data-l="' + l.id + '"' + (has ? ' disabled' : '') + '>' + esc(l.name) + (has ? ' · staat al in lijst' : '') + '</button>';
    }).join('') + '</div></section>';
  }
  if (V.type === 'tv') {
    const list = seasonsOf(e, d);
    if (list.length || e) {
      const open = V.seasonsOpen !== false, ed = !!V.seasonEdit && !!e;
      h += '<section class="dsec"><div class="sech"><button class="foldh plain" data-a="toggleseasons" aria-expanded="' + open + '"><span>Seizoenen</span><small>' + plural(list.length, 'seizoen', 'seizoenen') + '</small><i>' + (open ? '▴' : '▾') + '</i></button>' +
        (e ? '<button class="btn sm' + (ed ? ' pri' : '') + '" data-a="editseasons">' + (ed ? 'Klaar' : 'Bewerken') + '</button><button class="btn sm" data-a="addseason">+ Seizoen</button>' : '') + '</div>';
      if (open) h += '<div class="seasons">' + (list.length ? list.map(q => '<div class="srow"><a class="sa" href="#/s/' + V.tmdbId + '/' + q.n + '">' +
        '<div class="spos">' + (q.poster ? '<img loading="lazy" alt="" src="' + IMG + 'w185' + esc(q.poster) + '">' : '') + '</div>' +
        '<div class="sb"><b>' + esc(q.name || 'Seizoen ' + q.n) + '</b><span>' + [q.eps ? plural(q.eps, 'aflevering', 'afleveringen') : '', q.date ? q.date.slice(0, 4) : '', e ? swNames(e, [q.n]) : ''].filter(Boolean).join(' · ') + '</span></div></a>' +
        (ed ? '<button class="ib" data-a="renameseason" data-n="' + q.n + '" aria-label="Naam wijzigen">' + ico('edit') + '</button><button class="ib" data-a="delseason" data-n="' + q.n + '" aria-label="Seizoen verwijderen">' + ico('trash') + '</button>'
          : (e ? '<div class="sctl"><button class="btn sm" data-a="seasonwhere" data-n="' + q.n + '">' + (swNames(e, [q.n]) ? 'Waar: ' + esc(swNames(e, [q.n])) : 'Waar kijken?') + '</button><label class="chk sgz"><input type="checkbox" data-in="eseason" data-n="' + q.n + '"' + ((e.sn || []).includes(q.n) ? ' checked' : '') + '> Gezien</label>' +
            ((e.sn || []).includes(q.n) ? '<input type="date" class="in sdt" data-in="esdt" data-n="' + q.n + '" value="' + esc((e.sdt || {})[q.n] || '') + '" max="' + today() + '" aria-label="Datum gezien (mag leeg)">' : '<label class="small sepl">Afl. gezien <input type="number" inputmode="numeric" min="0"' + (q.eps ? ' max="' + q.eps + '"' : '') + ' class="in sep" data-in="eseps" data-n="' + q.n + '" value="' + ((e.se || {})[q.n] || '') + '">' + (q.eps ? ' van ' + q.eps : '') + '</label>' + '<select class="in sst" data-in="esst" data-n="' + q.n + '" aria-label="Seizoen op lijst"><option value="">Geen lijst</option>' +
              ['watch', 'wish'].filter(id => listById(id)).map(id => '<option value="' + id + '"' + ((e.sst || {})[q.n] === id ? ' selected' : '') + '>' + esc(listById(id).name) + '</option>').join('') + '</select>') + '</div>' : '')) + '</div>').join('') : '<p class="small" style="margin:8px 0">Nog geen seizoenen. Voeg er een toe met de knop hierboven.</p>') +
        (e && !ed && list.length > 1 && (e.sn || []).length < list.length ? '<button class="btn wide" data-a="allseasons">Alle seizoenen gezien</button>' : '') + '</div>';
      h += '</section>';
    }
  }
  const rel = d && d.release ? fmtDate(d.release) : (g('year') || '--');
  if (V.type === 'tv') {
    const seasons = d && d.seasons ? plural(d.seasons, 'seizoen', 'seizoenen') + (d.episodes ? ' · ' + d.episodes + ' afl.' : '') : '--';
    h += dsec2('Eerste uitzending', esc(rel), 'Seizoenen', esc(seasons));
  } else {
    h += dsec2('Verschijningsdatum', esc(rel), 'Speelduur', d && d.runtime ? d.runtime + ' min' : '--');
  }
  if (V.tmdbId && hasKey()) h += '<section class="dsec" id="wp-sec"><h2>Waar te zien</h2><div class="spin">Laden…</div></section>';
  if (d && d.altv === 2 && d.alt && d.alt.length) {
    const nk = x => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
    const seenT = new Set([nk(title), nk(d.orig || '')]);
    const others = d.alt.filter(x => { const k = nk(x); if (!k || seenT.has(k)) return false; seenT.add(k); return true; }).slice(0, 4);
    if (others.length) h += dsec('Andere titels', others.map(x => esc(x)).join('<br>'));
  }
  if (g('genres').length) h += dsec('Genre', esc(g('genres').join(' - ')));
  if (g('overview')) h += dsec('Beschrijving', esc(g('overview')));
  if (d && d.cast.length) {
    h += '<section class="dsec"><h2>Acteurs</h2><div class="cast">' + d.cast.map(p => '<div class="cm">' +
      (p.p ? '<img loading="lazy" alt="" src="' + IMG + 'w185' + esc(p.p) + '">' : '<div class="ph"></div>') +
      '<b>' + esc(p.n) + '</b><span>' + esc(p.c) + '</span></div>').join('') + '</div></section>';
  }
  if (d) {
    if (V.type === 'movie' && d.producers.length) h += dsec('Producenten', esc(d.producers.join(', ')));
    if (V.type === 'tv' && d.creators.length) h += dsec('Makers', esc(d.creators.join(', ')));
    if (V.type === 'tv' && d.networks.length) h += dsec('Netwerk', esc(d.networks.join(', ')));
    if (d.companies.length) h += dsec('Productiebedrijven', d.companies.map(x => esc(x)).join('<br>'));
    if (d.countries.length) h += dsec('Land', esc(d.countries.join(', ')));
    if (V.type === 'movie') h += dsec2('Productiekosten', money(d.budget), 'Opbrengst', money(d.revenue));
    if (d.collection) {
      h += '<a class="coll" href="#/c/' + d.collection.id + '">' +
        (d.collection.backdrop ? '<img alt="" loading="lazy" src="' + IMG + 'w780' + esc(d.collection.backdrop) + '">' : '') +
        '<span>' + esc(d.collection.name) + '</span></a>';
    }
  } else if (hasKey() && !V.err) h += '<div class="spin">Meer gegevens laden…</div>';
  if (e) h += '<section class="panel2"><h2>Notitie</h2><textarea class="in" data-in="enote" placeholder="Bijvoorbeeld: wil ik met Sam kijken">' + esc(e.note) + '</textarea></section>';
  h += '<div style="height:40px"></div>';
  const keep = window.scrollY;
  app.innerHTML = h;
  window.scrollTo(0, keep);
  if (V.tmdbId && hasKey()) wpLoad({ id: e ? e.id : '', type: V.type, tmdbId: V.tmdbId, title: title });
}

/* seizoen */
async function vSeason(id, n) {
  V = { kind: 'season', tmdbId: +id, n: +n, d: null, err: '' };
  const my = V;
  renderSeason();
  try {
    if (!my.tmdbId) throw new Error('GEEN_DATA');
    const d = await api('/tv/' + id + '/season/' + n);
    if (V !== my) return;
    my.d = d;
  } catch (err) { if (V !== my) return; my.err = errMsg(err); }
  renderSeason();
}
function renderSeason() {
  const c = CACHE['tv-' + V.tmdbId] || {};
  const own = S.entries.find(x => x.type === 'tv' && x.tmdbId === V.tmdbId);
  const show = (own && own.title) || c.title || '';
  const d = V.d;
  let h = bar({ title: (d && d.name) || 'Seizoen ' + V.n, sub: show });
  if (V.err === 'GEEN_SLEUTEL') h += '<div class="notice"><b>API-sleutel nodig</b><a class="btn pri" href="#/instellingen">Naar instellingen</a></div>';
  else if (V.err) h += '<div class="notice"><b>Geen afleveringsgegevens</b><span>Voor dit seizoen zijn geen gegevens van TMDb beschikbaar. Dit gebeurt bij zelf toegevoegde seizoenen of series.</span></div>';
  else if (!d) h += '<div class="spin">Laden…</div>';
  else {
    h += '<div class="hero">' + posterHtml({ poster: d.poster_path || '', type: 'tv' }, 'w342') + '<div><h1>' + esc(show ? show + ' – ' + (d.name || 'Seizoen ' + V.n) : (d.name || '')) + '</h1>' +
      '<div class="meta">' + [d.air_date ? d.air_date.slice(0, 4) : '', plural((d.episodes || []).length, 'aflevering', 'afleveringen')].filter(Boolean).join(' · ') + '</div></div></div>';
    if (d.overview) h += dsec('Beschrijving', esc(d.overview));
    h += '<section class="dsec"><h2>Afleveringen</h2></section><div class="eps">' + (d.episodes || []).map(x =>
      '<article class="ep"><div class="eh"><div class="et"><b>' + x.episode_number + '. ' + esc(x.name || 'Aflevering ' + x.episode_number) + '</b>' +
      '<span>' + [x.air_date ? fmtDate(x.air_date) : '', x.runtime ? x.runtime + ' min' : ''].filter(Boolean).join(' · ') + '</span></div>' +
      (x.still_path ? '<img class="still" loading="lazy" alt="" src="' + IMG + 'w300' + esc(x.still_path) + '">' : '') + '</div>' +
      (x.overview ? '<p>' + esc(x.overview) + '</p>' : '') + '</article>').join('') + '</div><div style="height:40px"></div>';
  }
  app.innerHTML = h;
}

/* collectie */
async function vCollection(id) {
  V = { kind: 'coll', id: +id, d: null, parts: [], err: '' };
  const my = V;
  renderColl();
  try {
    await ensureGenres();
    const d = await api('/collection/' + id);
    if (V !== my) return;
    my.d = d;
    my.parts = (d.parts || []).slice().sort((a, b) => (a.release_date || '9').localeCompare(b.release_date || '9')).map(p => cache(norm(p, 'movie')));
  } catch (err) { if (V !== my) return; my.err = errMsg(err); }
  renderColl();
}
function renderColl() {
  const n = V.parts.length;
  let h = bar({ title: V.d ? V.d.name : 'Collectie', sub: V.d ? plural(n, 'film', 'films') : '' });
  if (V.err === 'GEEN_SLEUTEL') h += '<div class="notice"><b>API-sleutel nodig</b><a class="btn pri" href="#/instellingen">Naar instellingen</a></div>';
  else if (V.err) h += '<div class="notice">' + esc(V.err) + '</div>';
  else if (!V.d) h += '<div class="spin">Laden…</div>';
  else h += (V.d.overview ? '<p class="over">' + esc(V.d.overview) + '</p>' : '') + '<div class="rows">' + V.parts.map(it => tmdbRow(it)).join('') + '</div>';
  app.innerHTML = h;
}

/* lijstbeheer */
function vManage() {
  V = { kind: 'manage' };
  app.innerHTML = bar({ title: 'Lijstbeheer' }) + '<section class="panel2"><h2>Mijn lijsten</h2>' +
    S.lists.map(l => '<div class="lrow"><input class="in" value="' + esc(l.name) + '" data-in="rename" data-l="' + l.id + '" aria-label="Naam van lijst"><b>' + count(l.id) + '</b><button class="btn bad sm" data-a="dellist" data-l="' + l.id + '">Wis</button></div>').join('') +
    '</section><section class="panel2"><h2>Nieuwe lijst</h2><input id="nl" class="in" placeholder="Naam van de lijst" autocomplete="off"><button class="btn pri" data-a="addlist">Lijst toevoegen</button></section>';
}

/* back-up */
function vBackup() {
  V = { kind: 'backup' };
  app.innerHTML = bar({ title: 'Back-up en herstel' }) +
    '<section class="panel2"><h2>Back-up maken</h2><p class="small" style="margin:0">Bewaart al je lijsten en titels in één bestand. Je API-sleutel zit er niet in.</p>' +
    '<button class="btn pri" data-a="export">Back-up opslaan (' + plural(S.entries.length, 'titel', 'titels') + ')</button>' +
    '<button class="btn" data-a="exportcsv">Alles als CSV voor Excel</button></section>' +
    '<section class="panel2"><h2>Back-up terugzetten</h2><p class="small" style="margin:0">Kies een eerder opgeslagen back-up (.json). Je kiest daarna of je samenvoegt of vervangt.</p>' +
    '<label class="btn" for="imp">Bestand kiezen</label><input id="imp" type="file" accept=".json,application/json" data-in="import" hidden></section>' +
    '<section class="panel2"><h2>Importeren uit MovieMeter</h2><p class="small" style="margin:0">Heb je een CSV-export uit MovieMeter? De app zoekt de films bij TMDb op en zet ze in je lijsten.</p><a class="btn" href="#/import">CSV importeren</a></section>' + skipSection();
}
function skipSection() {
  const a = S.settings.impSkipped || [];
  if (!a.length) return '';
  return '<section class="panel2"><h2>Niet geïmporteerd (' + a.length + ')</h2><p class="small" style="margin:0">Deze titels heb je overgeslagen of zijn niet gevonden. Zoek ze zelf op via Toevoegen.</p>' +
    '<div class="small" style="max-height:260px;overflow:auto">' + a.map(x => esc(x.t + (x.a ? ' (' + x.a.slice(0, 4) + ')' : '') + ' – ' + x.s + ' · ' + (x.src || 'MovieMeter'))).join('<br>') + '</div>' +
    '<button class="btn" data-a="skipcsv">Lijst downloaden (CSV)</button><button class="btn ghost" data-a="skipclear">Lijst wissen</button></section>';
}
/* ---------- import uit CSV (MovieMeter-export) ---------- */
const IMPK = { Amazon: 'prime', Apple: 'apple', Disney: 'disney', HBO: 'hbo', Netflix: 'netflix', Pathe: 'pathe', SkyShowtime: 'sky', Videoland: 'vl', Oscar: 'oscar', GoldenGlobe: 'globe' };
let IMP = null;
const plainT = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' en ').replace(/[^a-z0-9]+/g, ' ').trim();
function csvDecode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}
function parseCsv(t, d) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c === '\r') { /* negeren */ }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const SEEN0 = new Set('1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,23,25,26,30,31,32,35,38,39,41,42,43,44,49,51,53,54,55,56,57,58,59,61,63,65,66,67,69,70,71,72,73,74,75,76,77,78,79,80,81,82,85,86,87,89,90,91,92,93,94,95,96,99,101,103,108,109,111,112,113,115,117,118,119,121,122,123,124,125,129,130,132,133,135,136,138,139,140,141,144,145,147,149,150,151,154,155,156,157,159,161,163,164,165,166,168,169,170,171,172,173,174,175,176,178,179,180,181,182,183,184,187,188,189,190,192,193,195,197,198,199,201,203,205,207,208,209,210,211,212,213,214,215,216,217,218,219,220,221,222,223,225,226,227,228,229,230,231,232,233,234,236,240,242,243,244,246,247,248,249,250,254,257,259,260,261,262,263,265,266,267,269,270,271,273,274,275,276,277,278,279,280,281,283,284,286,287,290,291,292,294,295,296,297,298,299,302,303,304,305,306,307,308,310,312,319,320,322,323,324,325,326,330,337,340,342,343,344,345,346,347,348,349,358,359,360,361,365,366,367,371,374,377,379,387,389,390,395,398,402,407,413,416,422,423,426,430,434,438,441,443,447,449,454,461,466,468,475,486,488,491,494,504,514,563,584,586,587,612,622,654,715,719,721,722,725,787,830,838,851,901,912,924,935,940,997,1008,1087,1095,1117,1197,1214,1236,1251,1261,1314,1337,1396,1422,1430,1431,1434,1447,1451'.split(','));
const WHY = {
  'fifty shades of grey': 'Te oud - verwijderd', 'minions': 'Niet gedownload', 'youth': 'Niet afgekeken',
  'morbius': 'Te oud, horror, verwijderd', 'the shift': 'Niet gekeken',
  'hot milk': 'Niet gekeken'
};

/* ---------- import uit Movie Collection (XML-export, series) ---------- */
const MC_TAG = { netflix: 'netflix', hbo: 'hbo', 'apple tv': 'apple', bios: 'bios', 'golden globe': 'globe' };
// Eigen correcties van de gebruiker (TMDb-id): all = alle seizoenen gezien, nums = alleen deze seizoenen, where = extra tags
const MC_FIX = {
  1424: { all: true, where: ['netflix'] }, 60574: { all: true, where: ['netflix'] }, 60699: { nums: [1] },
  1399: { file: true, where: ['hbo'] }, 46952: { file: true, where: ['netflix'] }, 153312: { file: true, where: ['sky'] },
  219971: { file: true, where: ['sky'] }, 97539: { file: true, where: ['netflix'] }, 49010: { file: true }
};
function mcNums(txt) {
  const out = new Set(); txt = txt.toLowerCase();
  (txt.match(/(\d+)\s*t\/m\s*(\d+)/g) || []).forEach(m => { const [a, b] = m.match(/\d+/g).map(Number); for (let i = a; i <= b; i++) out.add(i); });
  txt.replace(/(\d+)\s*t\/m\s*(\d+)/g, '').replace(/\d+/g, m => { out.add(+m); return m; });
  return out;
}
function buildXmlPlan(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || !doc.documentElement || doc.documentElement.localName !== 'moviecollection') throw new Error('XML');
  const kids = (el, n) => Array.from(el.children).filter(c => c.localName === n);
  const kid = (el, n) => kids(el, n)[0];
  const txt = (el, n) => { const c = kid(el, n); return c ? c.textContent.trim() : ''; };
  const tagName = {};
  const tl = kid(doc.documentElement, 'tags');
  if (tl) kids(tl, 'tag').forEach(t => { tagName[t.getAttribute('id')] = (t.getAttribute('name') || '').trim(); });
  const all = Array.from(doc.getElementsByTagName('series')).filter(e => e.hasAttribute('tmdb_id'));
  return all.map(s => {
    const id = +s.getAttribute('tmdb_id');
    const seasons = kid(s, 'seasons') ? kids(kid(s, 'seasons'), 'season') : [];
    const fileSeasons = seasons.map(q => +q.getAttribute('season_number')).filter(n => n > 0);
    const tg = txt(s, 'tags').split('|').filter(Boolean).map(i => (tagName[i] || '').toLowerCase());
    const note = txt(s, 'note'), n = note.toLowerCase();
    const where = new Set(tg.map(t => MC_TAG[t]).filter(Boolean));
    let sn = new Set(), allSeen = false;
    seasons.forEach(q => { const t = txt(q, 'note').toLowerCase(); if (/seen|gezien/.test(t) && !/not seen/.test(t)) sn.add(+q.getAttribute('season_number')); });
    const sdt = {};
    seasons.forEach(q => {
      const dts = Array.from(q.getElementsByTagName('last_seen')).map(x => x.textContent.trim()).filter(Boolean).sort();
      if (dts.length && /^\d{4}-\d{2}-\d{2}$/.test(dts[0])) { sn.add(+q.getAttribute('season_number')); sdt[+q.getAttribute('season_number')] = dts[0]; }
    });
    if (n.startsWith('not seen')) { /* niets */ }
    else if (/\ball\b/.test(n)) allSeen = true;
    else if (/\d/.test(n) && /seen/.test(n)) mcNums(n).forEach(x => { if (fileSeasons.includes(x)) sn.add(x); });
    else if ((n.includes('seen') || tg.includes('seen')) && !sn.size) fileSeasons.forEach(x => sn.add(x));
    const fix = MC_FIX[id];
    if (fix) {
      (fix.where || []).forEach(w => where.add(w));
      if (fix.all) allSeen = true;
      else if (fix.nums) sn = new Set(fix.nums);
      else if (fix.file) sn = new Set(fileSeasons);
    }
    const seenAny = allSeen || sn.size > 0;
    return {
      xml: true, tmdbId: id, type: 'tv', title: txt(s, 'customTitle') || txt(s, 'name'), tr: '', added: '', seen: seenAny ? 'x' : '', ns: false, why: '',
      list: seenAny ? 'tv' : 'wish', where: [...where], imdb: '', note, allSeen, sn: [...sn].sort((a, b) => a - b), sdt, res: null, pick: null
    };
  }).filter(r => r.tmdbId);
}
function buildPlan(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split('\n')[0];
  const d = first.split(';').length > first.split(',').length ? ';' : ',';
  const t = parseCsv(text, d);
  const h = (t[0] || []).map(x => x.trim());
  if (!h.includes('OriginalTitle')) throw new Error('KOLOMMEN');
  const dateOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  return t.slice(1).filter(r => r.length > 3).map(r => {
    const o = {}; h.forEach((k, i) => { o[k] = (r[i] || '').trim(); });
    const where = new Set();
    Object.keys(IMPK).forEach(k => { if (o[k] === 'True') where.add(IMPK[k]); });
    if (o.Bioscoopfilm === 'True' || /^bi[os]/i.test(o.MediaLabel || '')) where.add('bios');
    if (/^netflix$/i.test(o.MediaLabel || '')) where.add('netflix');
    const color = +o.ColorTag || 0;
    const watched = dateOk(o.DateWatched), added = dateOk(o.Date);
    const ns = !!color || o.nietgezien === 'True';
    let list = 'movies', seen = '', why = '';
    if (ns) { if (color) why = 'Kleur ' + color + ' – reden nog invullen'; }
    else if (watched) seen = watched;
    else if (SEEN0.has(o.Number)) seen = 'onbekend';
    else list = 'wish';
    const fix = WHY[(o.OriginalTitle || '').trim().toLowerCase()];
    if (fix && ns) why = fix;
    const im = (o.URL || '').match(/imdb\.com\/title\/(tt\d+)/);
    return {
      title: o.OriginalTitle, tr: o.TranslatedTitle || '', type: o.Serie === 'True' ? 'tv' : 'movie', added, seen, ns, why, list,
      where: [...where], imdb: im ? im[1] : '', note: (o.Comments || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim(), res: null, pick: null
    };
  }).filter(x => x.title);
}
async function apiRetry(path, params) {
  let last;
  for (let i = 0; i < 4; i++) {
    try { return await api(path, params); }
    catch (e) {
      last = e;
      const m = String(e.message);
      if (m === 'GEEN_SLEUTEL' || m === 'SLEUTEL_ONGELDIG' || m === 'HTTP_404') throw e;
      await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw last;
}
async function matchOne(rec) {
  if (rec.nf) return nfMatch(rec);
  if (rec.xml) {
    const d = await apiRetry('/tv/' + rec.tmdbId, {});
    return { auto: Object.assign({ _ss: (d.seasons || []).map(q => q.season_number).filter(n => n > 0) }, d), cands: [] };
  }
  if (rec.imdb) {
    const r = await apiRetry('/find/' + rec.imdb, { external_source: 'imdb_id' });
    const hit = ((rec.type === 'tv' ? r.tv_results : r.movie_results) || [])[0];
    if (hit) return { auto: hit, cands: [hit] };
  }
  const want = [rec.title, rec.tr].filter(Boolean), wk = want.map(plainT);
  const ay = +rec.added.slice(0, 4) || 9999;
  const all = [];
  for (const q of want) {
    const r = await apiRetry('/search/' + rec.type, { query: q, include_adult: 'false' });
    (r.results || []).slice(0, 10).forEach(c => { if (!all.some(x => x.id === c.id)) all.push(c); });
    if (all.some(c => wk.includes(plainT(c.title || c.name)) || wk.includes(plainT(c.original_title || c.original_name)))) break;
  }
  const yr = c => +(c.release_date || c.first_air_date || '').slice(0, 4) || 0;
  const exact = all.filter(c => wk.includes(plainT(c.title || c.name)) || wk.includes(plainT(c.original_title || c.original_name)));
  const rest = all.filter(c => !exact.includes(c));
  const cands = exact.concat(rest).slice(0, 6);
  if (exact.length) {
    const pl = exact.filter(c => !yr(c) || yr(c) <= ay + 1).sort((a, b) => (ay - (yr(a) || ay)) - (ay - (yr(b) || ay)));
    if (exact.length === 1) return { auto: exact[0], cands };
    const pool = (pl.length ? pl : exact).slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    // alleen vragen als twee echte kanshebbers ongeveer even bekend zijn
    if (pool.length === 1 || (pool[0].popularity || 0) >= 3 * (pool[1].popularity || 0)) return { auto: pool[0], cands };
  }
  return { cands };
}
/* ---------- import uit Netflix (kijkgeschiedenis) ---------- */
function nfIso(v) {
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return '';
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  return y + '-' + String(m[1]).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0');
}
function buildNetflixPlan(text) {
  const t = parseCsv(text.replace(/^﻿/, ''), ',');
  const h = (t[0] || []).map(x => x.trim().toLowerCase());
  const ti = h.indexOf('title'), di = h.indexOf('date');
  if (ti < 0 || di < 0 || h.length > 3) throw new Error('KOLOMMEN');
  const rows = t.slice(1).map(r => ({ t: (r[ti] || '').trim(), d: nfIso(r[di] || '') })).filter(r => r.t && r.d);
  const SEAS = /^(.*?):\s*(?:Seizoen|Season)\s+(\d+)\s*:\s*(.*)$/i, MINI = /^(.*?):\s*(?:Miniserie|Limited Series)\s*:\s*(.*)$/i, EPNO = /^(.*?):\s*(?:Aflevering|Episode)\s+(\d+)\s*$/i;
  const series = new Map(), films = new Map(), loose = [];
  const addEp = (name, e, mini) => {
    let m = name.match(/^(.+?):\s*\1\s+(\d+)$/i);
    if (m) { name = m[1]; if (!e.s) e.s = +m[2]; }
    name = name.trim();
    if (!name) return;
    if (!series.has(name)) series.set(name, { nf: true, type: 'tv', title: name, tr: '', added: '', eps: [], mini: false, res: null, pick: null, where: ['netflix'], seen: 'x', ns: false, why: '', note: '', imdb: '' });
    const r = series.get(name); r.eps.push(e); if (mini) r.mini = true;
  };
  rows.forEach(r => {
    let m;
    if ((m = r.t.match(SEAS))) addEp(m[1], { s: +m[2], ep: m[3], d: r.d });
    else if ((m = r.t.match(/^(.+?):\s*\1\s+(\d+)\s*:\s*(.*)$/i))) addEp(m[1], { s: +m[2], ep: m[3], d: r.d });
    else if ((m = r.t.match(MINI))) addEp(m[1], { s: 1, ep: m[2], d: r.d }, true);
    else if ((m = r.t.match(EPNO))) addEp(m[1], { s: 0, ep: 'Aflevering ' + m[2], epn: +m[2], d: r.d });
    else if (r.t.includes(': ')) loose.push(r);
    else { const f = films.get(r.t); if (!f || f.nfDate < r.d) films.set(r.t, { nf: true, type: 'movie', title: r.t, tr: '', added: '', nfDate: r.d, res: null, pick: null, where: ['netflix'], seen: r.d, ns: false, why: '', note: '', imdb: '' }); }
  });
  const grp = new Map();
  loose.forEach(r => { const i = r.t.lastIndexOf(': '); const p = r.t.slice(0, i); if (!grp.has(p)) grp.set(p, []); grp.get(p).push({ ep: r.t.slice(i + 2), d: r.d, full: r.t }); });
  grp.forEach((arr, p) => {
    if (arr.length >= 2 || series.has(p)) arr.forEach(x => addEp(p, { s: 0, ep: x.ep, d: x.d }));
    else films.set(arr[0].full, { nf: true, amb: true, prefix: p, type: 'movie', title: arr[0].full, tr: '', added: '', nfDate: arr[0].d, res: null, pick: null, where: ['netflix'], seen: arr[0].d, ns: false, why: '', note: '', imdb: '' });
  });
  return [...series.values(), ...films.values()];
}
const nfTag = (r, t) => ({ auto: r.auto ? Object.assign({}, r.auto, { _t: t }) : undefined, cands: (r.cands || []).map(c => Object.assign({}, c, { _t: t })) });
async function nfMatch(rec) {
  const base = { added: '', tr: '', imdb: '' };
  if (rec.type === 'tv') return nfTag(await matchOne(Object.assign({}, base, { title: rec.title, type: 'tv' })), 'tv');
  const mv = nfTag(await matchOne(Object.assign({}, base, { title: rec.title, type: 'movie' })), 'movie');
  if (mv.auto) return mv;
  const tv = nfTag(await matchOne(Object.assign({}, base, { title: rec.amb ? rec.prefix : rec.title, type: 'tv' })), 'tv');
  let cands = mv.cands.slice(0, 4).concat(tv.cands.slice(0, 3));
  if (rec.amb) {
    const pm = nfTag(await matchOne(Object.assign({}, base, { title: rec.prefix, type: 'movie' })), 'movie');
    cands = mv.cands.slice(0, 3).concat(pm.cands.slice(0, 2), tv.cands.slice(0, 3));
    cands = cands.filter((c, i) => cands.findIndex(x => x._t === c._t && x.id === c.id) === i);
  }
  return { cands: cands.slice(0, 6) };
}
async function nfFinish() {
  const I = IMP; I.phase = 'fin'; I.fin = 0; renderImp();
  const hits = I.recs.map(r => ({ r, hit: r.pick || (r.res && r.res.auto) }));
  const kindOf = x => x.hit._t || x.r.type;
  const jobs = hits.filter(x => x.hit && kindOf(x) === 'tv');
  I.finTotal = jobs.length;
  const queue = jobs.slice();
  const worker = async () => {
    while (queue.length) {
      const x = queue.shift();
      try {
        x.d = await apiRetry('/tv/' + x.hit.id, {});
        if ((x.r.eps || []).some(e => !e.s)) {
          x.sd = {};
          for (const q of (x.d.seasons || []).filter(q => q.season_number > 0)) {
            try { x.sd[q.season_number] = await apiRetry('/tv/' + x.hit.id + '/season/' + q.season_number, {}); } catch (e) { /* seizoen overslaan */ }
          }
        }
      } catch (e) { x.err = true; }
      I.fin++; if (I.fin % 3 === 0) renderImp();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  const out = { addedF: 0, updF: 0, movedF: 0, addedS: 0, updS: 0, moved: 0, seasons: 0 }, skipped = [], skipRecs = [];
  const add = (e, k) => { e.where = e.where || []; if (!e.where.includes(k)) e.where.push(k); };
  hits.forEach(x => {
    const r = x.r;
    if (!x.hit || x.err) { const lastD = r.nfDate || (r.eps || []).map(e => e.d).sort().pop() || ''; skipped.push(r.title + (lastD ? ' (' + lastD.slice(0, 4) + ')' : '')); skipRecs.push({ src: 'Netflix', t: r.title, tr: '', a: lastD, l: '', s: (r.type === 'tv' ? 'serie' : 'film') + ' niet gevonden', n: '' }); return; }
    if (kindOf(x) === 'movie') {
      const it = norm(x.hit, 'movie'), d0 = r.nfDate || (r.eps || []).map(e => e.d).sort().pop();
      const e0 = S.entries.find(e => e.type === 'movie' && e.tmdbId === it.tmdbId);
      if (e0) {
        if (e0.list === 'wish' || e0.list === 'watch') { e0.list = 'movies'; out.movedF++; }
        e0.seen = d0; e0.ns = false; e0.why = ''; add(e0, 'netflix'); e0.u = Date.now(); out.updF++;
      } else {
        S.entries.push({ id: uid(), list: lidOf('movies'), type: 'movie', tmdbId: it.tmdbId, title: it.title || r.title, year: it.year, poster: it.poster, overview: it.overview, rating: it.rating, genres: it.genres, seen: d0, note: '', tags: [], sn: [], where: ['netflix'], ns: false, why: '', added: new Date(d0 + 'T12:00:00').getTime(), u: Date.now() });
        out.addedF++;
      }
      return;
    }
    // serie
    const d = x.d, it = norm(d, 'tv');
    const cnt = {}; (d.seasons || []).filter(q => q.season_number > 0).forEach(q => { cnt[q.season_number] = q.episode_count || 0; });
    const nums = Object.keys(cnt).map(Number);
    const W = {}; let unknown = 0;
    (r.eps || []).forEach(e => {
      let sn = e.s;
      if (!sn && e.epn && nums.length === 1) sn = nums[0];
      if (!sn && x.sd) { const k = plainT(e.ep); sn = nums.find(n => x.sd[n] && (x.sd[n].episodes || []).some(q => plainT(q.name) === k)) || 0; }
      if (!sn || !(sn in cnt)) { if (!sn) unknown++; return; }
      const w = W[sn] || (W[sn] = { names: new Set(), d: '' });
      w.names.add(plainT(e.ep) || e.ep); if (e.d > w.d) w.d = e.d;
    });
    const done = [], part = [];
    Object.keys(W).map(Number).sort((a, b) => a - b).forEach(n => { const w = W[n].names.size; if (cnt[n] > 0 && w >= cnt[n]) done.push(n); else part.push({ n, w, t: cnt[n] }); });
    const partTxt = part.map(p => 'seizoen ' + p.n + ': ' + p.w + (p.t ? ' van ' + p.t : '') + ' afleveringen').join(', ');
    const e0 = S.entries.find(e => e.type === 'tv' && e.tmdbId === it.tmdbId);
    let e = e0, wasNew = false;
    if (e0) {
      const old = e0.list;
      e0.sn = [...new Set((e0.sn || []).concat(done))].sort((a, b) => a - b);
      e0.sdt = e0.sdt || {}; e0.sst = e0.sst || {};
      done.forEach(n => { e0.sdt[n] = W[n].d; delete e0.sst[n]; });
      if (done.length && (old === 'wish' || old === 'watch')) {
        e0.list = lidOf('tv'); out.moved++;
        nums.filter(n => !e0.sn.includes(n) && !e0.sst[n]).forEach(n => { e0.sst[n] = old; });
      }
      if (e0.seen && done.length) e0.seen = '';
      out.updS++;
    } else {
      wasNew = true;
      const hasSeen = done.length > 0, only = !hasSeen && part.length;
      const sst = {}; part.forEach(p => { if (hasSeen) sst[p.n] = 'watch'; });
      const ds = (r.eps || []).map(q => q.d).sort()[0] || today();
      e = { id: uid(), list: lidOf(hasSeen ? 'tv' : only ? 'watch' : 'tv'), type: 'tv', tmdbId: it.tmdbId, title: it.title || r.title, year: it.year, poster: it.poster, overview: it.overview, rating: it.rating, genres: it.genres, seen: (!hasSeen && !only) ? 'x' : '', note: '', tags: [], sn: done.slice(), sdt: {}, sst, where: [], ns: false, why: '', added: new Date(ds + 'T12:00:00').getTime(), u: Date.now() };
      done.forEach(n => { e.sdt[n] = W[n].d; });
      S.entries.push(e); out.addedS++;
    }
    out.seasons += done.length;
    add(e, 'netflix');
    if (r.mini && !(e.tags || []).includes('Miniserie')) e.tags = (e.tags || []).concat('Miniserie');
    if (partTxt) e.note = (e.note ? e.note + '\n' : '') + 'Netflix: ' + partTxt + ' gezien.';
    e.u = Date.now();
    if (part.length) { skipped.push(r.title + ' – deels: ' + partTxt); skipRecs.push({ src: 'Netflix', t: r.title, tr: '', a: W[part[0].n].d, l: (listById(e.list) || {}).name || '', s: 'deels gezien: ' + partTxt, n: '' }); }
    if (unknown && !done.length && !part.length && !wasNew && !(e.sn || []).length) { /* niets te doen */ }
  });
  S.settings.impSkipped = (S.settings.impSkipped || []).filter(x => x.src !== 'Netflix').concat(skipRecs);
  commit();
  I.out = out; I.skipped = skipped; I.phase = 'done';
  renderImp();
}
const lidOf = id => (listById(id) ? id : S.lists[0].id);
function vImport() {
  V = { kind: 'imp' };
  if (!IMP || IMP.phase === 'done') IMP = { phase: 'pick' };
  renderImp();
}
function impCounts() {
  const c = { seen: 0, ns: 0, wish: 0 };
  IMP.recs.forEach(r => { if (r.ns) c.ns++; else if (r.seen) c.seen++; else c.wish++; });
  return c;
}
function renderImp() {
  if (V.kind !== 'imp' || !IMP) return;
  const I = IMP;
  let h = bar({ title: 'Importeren uit CSV' });
  if (I.err) h += '<div class="notice">' + (I.err === 'GEEN_SLEUTEL' ? '<b>API-sleutel nodig</b><span>Vul eerst je TMDb-sleutel in bij Instellingen.</span>' : esc(I.err)) + '</div>';
  if (I.phase === 'pick') {
    h += '<section class="panel2"><h2>Bestand kiezen</h2><p class="small" style="margin:0">Kies het CSV-bestand uit MovieMeter (films), de XML-export uit Movie Collection (series) of de kijkgeschiedenis van Netflix (NetflixViewingHistory.csv). Laat dit scherm open tijdens het importeren.</p>' +
      '<label class="btn pri" for="impf">Bestand kiezen</label><input id="impf" type="file" accept=".csv,.xml,text/csv,text/xml,application/xml,text/plain" data-in="impfile" hidden></section>';
  } else if (I.phase === 'ready' && I.nf) {
    const f = I.recs.filter(r => r.type === 'movie' && !r.amb).length, a = I.recs.filter(r => r.amb).length, sr = I.recs.filter(r => r.type === 'tv');
    h += '<section class="panel2"><h2>Dit gaat er gebeuren</h2><p style="margin:0">Netflix-kijkgeschiedenis: <b>' + plural(sr.length, 'serie', 'series') + '</b>, <b>' + plural(f, 'film', 'films') + '</b> en ' + plural(a, 'titel', 'titels') + ' waarvan de app het soort nog moet uitzoeken.</p>' +
      '<div class="stack small"><div>• Titels die al in je collectie staan, krijgen de tag Netflix en de kijkdatum van Netflix. Staan ze in de Verlanglijst of Kijklijst, dan gaan ze naar Films of Series.</div>' +
      '<div>• Nieuwe titels komen in Films of Series met kijkdatum en tag Netflix.</div>' +
      '<div>• Een seizoen telt als gezien als alle afleveringen in je Netflix-lijst staan. De datum is die van de laatste aflevering.</div>' +
      '<div>• Seizoenen die deels zijn gezien, komen in een controlelijst onder Back-up en herstel.</div>' +
      '<div>• Miniseries krijgen de tag Miniserie.</div></div>' +
      '<button class="btn pri" data-a="impstart">Importeren starten</button><label class="btn ghost" for="impf">Ander bestand kiezen</label><input id="impf" type="file" accept=".csv,.xml,text/csv,text/xml,application/xml,text/plain" data-in="impfile" hidden></section>';
  } else if (I.phase === 'fin') {
    const pct = I.finTotal ? Math.round(100 * I.fin / I.finTotal) : 100;
    h += '<section class="panel2"><h2>Seizoenen controleren</h2><p style="margin:0">' + I.fin + ' van ' + I.finTotal + ' series</p><div class="pbar"><i style="width:' + pct + '%"></i></div><p class="small" style="margin:0">Laat dit scherm open.</p></section>';
  } else if (I.phase === 'done' && I.nf) {
    const o = I.out;
    h += '<section class="panel2"><h2>Klaar</h2><div class="stack small"><div>Films: <b style="color:var(--fg)">' + o.updF + '</b> bijgewerkt, <b style="color:var(--fg)">' + o.addedF + '</b> nieuw' + (o.movedF ? ', ' + o.movedF + ' verplaatst uit Verlanglijst of Kijklijst' : '') + '.</div>' +
      '<div>Series: <b style="color:var(--fg)">' + o.updS + '</b> bijgewerkt, <b style="color:var(--fg)">' + o.addedS + '</b> nieuw' + (o.moved ? ', ' + o.moved + ' verplaatst' : '') + '. ' + plural(o.seasons, 'seizoen', 'seizoenen') + ' op gezien gezet.</div></div>' +
      (I.skipped.length ? '<p class="small" style="margin:0">Controlelijst (' + I.skipped.length + '): niet gevonden of deels gezien. Die staat ook onder Back-up en herstel, met een CSV-download.</p><div class="small" style="max-height:260px;overflow:auto">' + I.skipped.map(x => esc(x)).join('<br>') + '</div>' : '') +
      '<a class="btn pri" href="#/l/movies">Naar mijn films</a><a class="btn" href="#/l/tv">Naar mijn series</a></section>';
  } else if (I.phase === 'ready') {
    const c = impCounts();
    h += '<section class="panel2"><h2>Dit gaat er gebeuren</h2><p style="margin:0">' + plural(I.recs.length, 'titel', 'titels') + ' in het bestand:</p>' +
      (I.xml ? '<div class="stack small"><div>• <b style="color:var(--fg)">' + c.seen + '</b> (deels) gezien, naar de lijst Series</div><div>• <b style="color:var(--fg)">' + c.wish + '</b> niet gezien, naar de Verlanglijst</div></div>' +
      '<p class="small" style="margin:0">De titels worden bij TMDb opgehaald op nummer. Welke seizoenen gezien zijn, haal ik uit je notities, tags en kijkdatums.</p>' :
      '<div class="stack small"><div>• <b style="color:var(--fg)">' + c.seen + '</b> gezien, naar de lijst Films (bij sommige is de datum onbekend)</div>' +
      '<div>• <b style="color:var(--fg)">' + c.ns + '</b> niet gezien (gekleurd of "niet gezien"), naar de lijst Films</div>' +
      '<div>• <b style="color:var(--fg)">' + c.wish + '</b> zonder kijkdatum, naar de Verlanglijst</div></div>' +
      '<p class="small" style="margin:0">Opmerkingen worden je notitie. De datum van toevoegen wordt "Toegevoegd op". Vinkjes zoals Netflix, Bios en Oscar worden overgenomen.</p>') +
      '<button class="btn pri" data-a="impstart">Importeren starten</button><label class="btn ghost" for="impf">Ander bestand kiezen</label><input id="impf" type="file" accept=".csv,.xml,text/csv,text/xml,application/xml,text/plain" data-in="impfile" hidden></section>';
  } else if (I.phase === 'run') {
    const pct = Math.round(100 * I.done / I.recs.length);
    h += '<section class="panel2"><h2>Bezig met opzoeken</h2><p style="margin:0">' + I.done + ' van ' + I.recs.length + '</p>' +
      '<div class="pbar"><i style="width:' + pct + '%"></i></div><p class="small" style="margin:0">Dit duurt een paar minuten. Laat dit scherm open.</p>' +
      '<button class="btn ghost" data-a="impcancel">Stoppen</button></section>';
  } else if (I.phase === 'review') {
    const i = I.todo[I.ri], r = I.recs[i];
    h += '<section class="panel2"><h2>Controleren ' + (I.ri + 1) + ' van ' + I.todo.length + '</h2>' +
      '<div><b style="font-size:21px">' + esc(r.title) + '</b>' + (r.tr ? '<div class="small">' + esc(r.tr) + '</div>' : '') +
      '<div class="small">' + (r.nf ? (r.eps ? plural(r.eps.length, 'aflevering', 'afleveringen') + ' in Netflix' : 'Gezien op ' + esc(fmtDate(r.nfDate))) : (r.added ? 'Toegevoegd op ' + esc(fmtDate(r.added)) : '')) + '</div></div>' +
      (r.res.cands.length ? '<div class="stack">' + r.res.cands.map(c => '<button class="btn wide" data-a="imppick" data-id="' + (c._t || '') + c.id + '">' +
        esc((c.title || c.name || '') + ' (' + ((c.release_date || c.first_air_date || '').slice(0, 4) || '?') + ')' + (c._t === 'tv' ? ' · serie' : c._t === 'movie' ? ' · film' : '')) +
        ((c.original_title || c.original_name) && (c.original_title || c.original_name) !== (c.title || c.name) ? ' – ' + esc(c.original_title || c.original_name) : '') + '</button>').join('') + '</div>'
        : '<p class="small" style="margin:0">Niets gevonden bij TMDb.</p>') +
      '<button class="btn ghost" data-a="impskip">Overslaan</button>' +
      '<button class="btn ghost" data-a="impautoall">De rest automatisch kiezen (' + (I.todo.length - I.ri) + ')</button></section>';
  } else if (I.phase === 'done') {
    h += '<section class="panel2"><h2>Klaar</h2><p style="margin:0"><b>' + plural(I.added, 'titel', 'titels') + '</b> toegevoegd.' + (I.dup ? ' ' + plural(I.dup, 'titel stond', 'titels stonden') + ' al in je collectie.' : '') + '</p>' +
      (I.skipped.length ? '<p class="small" style="margin:0">Niet geïmporteerd (' + I.skipped.length + '), voeg deze zelf toe:</p><div class="small" style="max-height:260px;overflow:auto">' + I.skipped.map(x => esc(x)).join('<br>') + '</div>' : '') +
      (I.skipped.length ? '<p class="small" style="margin:0">Deze lijst blijft bewaard onder Back-up en herstel.</p>' : '') + '<a class="btn pri" href="#/l/' + (I.recs[0] && I.recs[0].xml ? 'tv' : 'movies') + '">' + (I.recs[0] && I.recs[0].xml ? 'Naar mijn series' : 'Naar mijn films') + '</a></section>';
  }
  app.innerHTML = h;
}
async function impRun() {
  const I = IMP; I.phase = 'run'; I.done = 0; I.err = ''; I.cancel = false; renderImp();
  try { await ensureGenres(); } catch (e) { I.err = errMsg(e); I.phase = 'ready'; renderImp(); return; }
  const queue = I.recs.map((r, i) => i).filter(i => !I.recs[i].res);
  I.done = I.recs.length - queue.length;
  async function worker() {
    while (queue.length && !I.cancel) {
      const r = I.recs[queue.shift()];
      try { r.res = await matchOne(r); }
      catch (e) {
        const m = String(e.message);
        if (m === 'GEEN_SLEUTEL' || m === 'SLEUTEL_ONGELDIG') { I.err = errMsg(e); I.cancel = true; return; }
        r.res = { cands: [] };
      }
      I.done++;
      if (I.done % 8 === 0) renderImp();
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  if (I.err) { I.phase = 'ready'; renderImp(); return; }
  if (I.cancel) { I.phase = 'ready'; renderImp(); return; }
  I.todo = I.recs.map((r, i) => i).filter(i => !I.recs[i].res.auto);
  I.ri = 0;
  if (I.todo.length) { I.phase = 'review'; renderImp(); } else impFinish();
}
function impNext() { IMP.ri++; if (IMP.ri >= IMP.todo.length) impFinish(); else renderImp(); }
function impFinish() {
  if (IMP.nf) { nfFinish(); return; }
  const I = IMP; let added = 0, dup = 0; const skipped = [], skipRecs = [];
  const lid = id => (listById(id) ? id : S.lists[0].id);
  I.recs.forEach(r => {
    const hit = r.pick || (r.res && r.res.auto);
    if (!hit) { skipped.push(r.title + (r.added ? ' (' + r.added.slice(0, 4) + ')' : '')); skipRecs.push({ src: r.xml ? 'Movie Collection' : 'MovieMeter', t: r.title, tr: r.tr, a: r.added, l: (listById(lid(r.list)) || {}).name || '', s: r.ns ? 'niet gezien' : r.seen ? 'gezien' : 'verlanglijst', n: r.note }); return; }
    const it = norm(hit, r.type);
    if (S.entries.some(e => e.type === r.type && e.tmdbId === it.tmdbId)) { dup++; return; }
    const ts = r.added ? new Date(r.added + 'T12:00:00').getTime() : Date.now();
    const ss = hit._ss || [];
    const snR = r.xml ? (r.allSeen ? ss.slice() : r.sn.slice()) : [];
    S.entries.push({
      id: uid(), list: lid(r.list), type: r.type, tmdbId: it.tmdbId, title: r.xml && r.title ? r.title : (it.title || r.title), year: it.year, poster: it.poster, overview: it.overview,
      rating: it.rating, genres: it.genres, seen: r.xml ? '' : r.seen, note: r.note, tags: [], sn: snR, sdt: r.xml ? r.sdt : undefined, where: r.where.slice(), ns: r.ns, why: r.why, added: ts, u: Date.now()
    });
    added++;
  });
  const srcNow = I.recs.some(r => r.xml) ? 'Movie Collection' : 'MovieMeter';
  S.settings.impSkipped = (S.settings.impSkipped || []).filter(x => (x.src || 'MovieMeter') !== srcNow).concat(skipRecs);
  commit();
  I.phase = 'done'; I.added = added; I.dup = dup; I.skipped = skipped;
  renderImp();
}

function cleanEntry(x) {
  return {
    id: String(x.id || uid()), list: String(x.list || ''), type: x.type === 'tv' ? 'tv' : 'movie', tmdbId: +x.tmdbId || 0,
    title: String(x.title || ''), year: String(x.year || ''), poster: String(x.poster || ''), overview: String(x.overview || ''), rating: +x.rating || 0,
    genres: Array.isArray(x.genres) ? x.genres.map(String) : [], seen: String(x.seen || ''), note: String(x.note || ''),
    seasons: Array.isArray(x.seasons) ? x.seasons.filter(q => q && +q.n > 0).map(q => ({ n: +q.n, name: String(q.name || ''), eps: +q.eps || 0, date: String(q.date || ''), poster: String(q.poster || '') })) : undefined,
    sn: Array.isArray(x.sn) ? x.sn.map(Number).filter(n => n > 0) : [],
    sdt: x.sdt && typeof x.sdt === 'object' ? Object.keys(x.sdt).reduce((o, n) => { if (+n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x.sdt[n])) o[n] = x.sdt[n]; return o; }, {}) : {},
    sst: x.sst && typeof x.sst === 'object' ? Object.keys(x.sst).reduce((o, n) => { if (+n > 0 && ['watch', 'wish'].includes(x.sst[n])) o[n] = x.sst[n]; return o; }, {}) : {},
    av: x.av && typeof x.av === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(x.av.d || '') ? { d: x.av.d, k: String(x.av.k || ''), n: +x.av.n || 0, x: x.av.x ? 1 : 0 } : undefined,
    se: x.se && typeof x.se === 'object' ? Object.keys(x.se).reduce((o, n) => { if (+n > 0 && +x.se[n] > 0) o[n] = Math.floor(+x.se[n]); return o; }, {}) : {},
    sw: x.sw && typeof x.sw === 'object' ? Object.keys(x.sw).reduce((o, n) => { const a = Array.isArray(x.sw[n]) ? x.sw[n].map(String).filter(k => PLAT.some(q => q[0] === k)) : []; if (+n > 0 && a.length) o[n] = a; return o; }, {}) : {},
    tags: Array.isArray(x.tags) ? x.tags.map(String).filter(Boolean) : [], where: Array.isArray(x.where) ? x.where.map(String).filter(k => PLAT.some(q => q[0] === k)) : [], ns: !!x.ns, why: String(x.why || ''),
    ot: String(x.ot || ''), al: Array.isArray(x.al) ? x.al.map(String).slice(0, 6) : [],
    added: +x.added || Date.now(), u: +x.u || 0
  };
}
let PENDING = null;
function readImport(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const d = JSON.parse(fr.result);
      if (!d || !Array.isArray(d.entries)) throw new Error('x');
      const skip = (Array.isArray(d.lists) ? d.lists : []).filter(l => l && l.kind === 'music').map(l => String(l.id));
      const entries = d.entries.filter(x => x && typeof x.title === 'string' && x.type !== 'music' && !skip.includes(String(x.list))).map(cleanEntry);
      const lists = Array.isArray(d.lists) ? d.lists.filter(l => l && l.id && l.name && l.kind !== 'music').map(l => ({ id: String(l.id), name: String(l.name), kind: l.kind, u: Date.now() })) : [];
      PENDING = { entries, lists };
      openSheet('<h3>Back-up gevonden</h3><p>' + plural(entries.length, 'titel', 'titels') + ' in ' + plural(lists.length || 0, 'lijst', 'lijsten') + '.</p>' +
        '<div class="stack"><button class="btn pri" data-a="doimport" data-m="merge">Samenvoegen met wat ik heb</button><button class="btn bad" data-a="doimport" data-m="replace">Alles vervangen</button><button class="btn ghost" data-a="closesheet">Annuleren</button></div>');
    } catch (err) { toast('Dit bestand is geen geldige back-up'); }
  };
  fr.readAsText(file);
}
function doImport(mode) {
  if (!PENDING) return;
  const P = PENDING; PENDING = null;
  if (mode === 'replace') {
    if (P.lists.length) {
      S.lists.forEach(l => { if (!P.lists.some(q => q.id === l.id)) S.delLists[l.id] = Date.now(); });
      S.lists = P.lists;
    }
    S.entries.forEach(e => { S.del[e.id] = Date.now(); });
    S.entries = [];
  } else P.lists.forEach(l => { if (!listById(l.id)) S.lists.push(l); });
  let added = 0;
  P.entries.forEach(x => {
    if (!listById(x.list)) x.list = S.lists[0].id;
    const dup = S.entries.some(e => e.id === x.id || (e.list === x.list && e.type === x.type && (x.tmdbId ? e.tmdbId === x.tmdbId : e.title === x.title && e.year === x.year)));
    if (!dup) { x.u = Date.now(); S.entries.push(x); added++; }
  });
  commit(); closeSheet(); toast(plural(added, 'titel', 'titels') + ' hersteld'); vBackup();
}

/* instellingen */
/* Streamingdiensten (TMDb / JustWatch) */
const SVC = [['netflix', /netflix/i], ['prime', /prime video|amazon prime/i], ['disney', /disney/i], ['apple', /apple tv/i], ['hbo', /\bmax\b|hbo/i], ['sky', /skyshowtime/i], ['vl', /videoland/i], ['npo', /npo/i], ['pathe', /path[eé]/i], ['ziggo', /ziggo/i]];
const WPK = 'filmkast.wp';
let WP = (() => { try { return JSON.parse(localStorage.getItem(WPK)) || {}; } catch (e) { return {}; } })();
function wpSave() { try { localStorage.setItem(WPK, JSON.stringify(WP)); } catch (e) { } }
const wpKey = e => e.type + '-' + e.tmdbId;
const myPlat = () => S.settings.myPlat || [];
const platName = k => (PLAT.find(q => q[0] === k) || [])[1] || k;
async function wpFetch(type, id) {
  const [r, sh] = await Promise.all([api('/' + type + '/' + id + '/watch/providers'), type === 'tv' ? api('/tv/' + id).catch(() => null) : Promise.resolve(null)]);
  const x = (r.results || {})[S.settings.region || 'NL'] || {};
  const nm = a => (a || []).map(q => q.provider_name);
  const str = [...new Set([...nm(x.flatrate), ...nm(x.free), ...nm(x.ads)])];
  const k = [...new Set(str.map(n => (SVC.find(q => q[1].test(n)) || [])[0]).filter(Boolean))];
  const out = { t: Date.now(), s: str, k, r: nm(x.rent), b: nm(x.buy) };
  if (sh && Array.isArray(sh.seasons)) { out.sd = {}; sh.seasons.forEach(q => { if (q.season_number > 0 && q.air_date) out.sd[q.season_number] = q.air_date; }); }
  return out;
}
function epLines(e) {
  if (e.type !== 'tv' || !e.se) return '';
  const ss = seasonsOf(e, e.d);
  const one = ss.length <= 1 && Object.keys(e.se).length === 1;
  return Object.keys(e.se).map(Number).filter(n => e.se[n] > 0 && !(e.sn || []).includes(n)).sort((a, b) => a - b).map(n => {
    const t = (ss.find(q => q.n === n) || {}).eps;
    return '<div class="since">' + (one ? '' : 'Seizoen ' + n + ': ') + e.se[n] + (t ? ' van ' + t : '') + ' ' + (e.se[n] === 1 && !t ? 'aflevering' : 'afleveringen') + ' gezien</div>';
  }).join('');
}
const swNames = (e, ns) => [...new Set([].concat(...ns.map(n => (e.sw || {})[n] || [])))].map(platName).join(', ');
function manualPlat(e) {
  if (e.type === 'tv' && e.list !== 'watch' && e.list !== 'wish') {
    const ns = [...new Set([...seasonNums(e, 'watch'), ...seasonNums(e, 'wish')])];
    return [].concat(...ns.map(n => (e.sw || {})[n] || []));
  }
  return e.where || [];
}
function wpRelevant(e) {
  if (e.type !== 'tv') return true;
  const w = WP[wpKey(e)]; if (!w || !w.sd) return !((e.sn || []).length || Object.keys(e.sst || {}).length);
  const ns = (e.list === 'watch' || e.list === 'wish') ? Object.keys(w.sd).map(Number).filter(n => !(e.sn || []).includes(n)) : [...new Set([...seasonNums(e, 'watch'), ...seasonNums(e, 'wish')])];
  if (!ns.length) return true;
  const t = today();
  return ns.some(n => w.sd[n] && w.sd[n] <= t);
}
function wpMine(e) { const w = WP[wpKey(e)]; return [...new Set([...(w && wpRelevant(e) ? w.k : []), ...manualPlat(e).filter(k => SVC.some(q => q[0] === k))])].filter(k => myPlat().includes(k)); }
let wpBusy = false, wpLast = 0;
async function wpScan(force) {
  if (wpBusy || !hasKey() || !myPlat().length) return;
  wpBusy = true; wpLast = Date.now();
  const todo = S.entries.filter(e => e.tmdbId && (e.list === 'watch' || e.list === 'wish' || inList(e, 'watch') || inList(e, 'wish')))
    .filter(e => force || !WP[wpKey(e)] || (e.type === 'tv' && !WP[wpKey(e)].sd) || Date.now() - WP[wpKey(e)].t > 864e5)
    .sort((a, b) => ((WP[wpKey(a)] || {}).t || 0) - ((WP[wpKey(b)] || {}).t || 0)).slice(0, 400);
  const fresh = []; let i = 0, done = 0;
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++], key = wpKey(e);
      try {
        const prev = WP[key], w = await wpFetch(e.type, e.tmdbId);
        const was = prev ? prev.k : null;
        const add = w.k.filter(k => myPlat().includes(k) && was && !was.includes(k));
        if (add.length) { w.nt = Date.now(); w.nk = add; fresh.push(e.title + ' (' + add.map(platName).join(', ') + ')'); }
        else if (prev && prev.nt) { w.nt = prev.nt; w.nk = prev.nk; }
        WP[key] = w;
      } catch (err) { if (String(err.message) === 'SLEUTEL_ONGELDIG') return; }
      done++;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  wpSave(); wpBusy = false;
  if (V && V.kind === 'list' && (V.id === 'watch' || V.id === 'wish')) fillItems();
  wpAsk();
  if (fresh.length && !$('#sheet').classList.contains('open')) toast(fresh.length === 1 ? 'Nu beschikbaar: ' + fresh[0] : fresh.length + ' titels nu beschikbaar op jouw diensten');
  const st = $('#wp-st'); if (st) st.textContent = 'Klaar: ' + done + ' titels gecontroleerd' + (fresh.length ? ', ' + fresh.length + ' nieuw beschikbaar' : '') + '.';
}
function wpText(e) {
  const m = wpMine(e); if (!m.length) return '';
  const w = WP[wpKey(e)] || {}, nw = w.nt && Date.now() - w.nt < 6048e5;
  return (nw ? 'Nieuw: ' : '') + 'Nu op ' + m.map(platName).join(', ');
}
function wpChip(e) { const t = wpText(e); return t ? '<div class="svc">' + esc(t) + '</div>' : ''; }
/* verplaatsen van Verlanglijst naar Kijklijst */
const wpSkip = new Set();
const wpOnWish = e => e.tmdbId && (e.list === 'wish' || seasonNums(e, 'wish').length > 0);
function wpAvail(e) { const w = WP[wpKey(e)]; return !!(w && w.k.some(k => myPlat().includes(k)) && wpRelevant(e)); }
const avDue = e => e.av && e.av.d && e.av.d <= today() && !e.av.x;
function wpCands() {
  const due = S.entries.filter(e => avDue(e) && wpOnWish(e) && !wpSkip.has(e.id));
  return due.concat(S.entries.filter(e => wpOnWish(e) && !wpSkip.has(e.id) && !avDue(e)).filter(e => {
    const w = WP[wpKey(e)]; return w && w.nt && !w.dis && Date.now() - w.nt < 30 * 864e5 && (w.nk || []).some(k => myPlat().includes(k)) && wpAvail(e);
  }));
}
function wpDoMove(e) {
  if (e.list === 'wish') { e.list = 'watch'; if (e.ns) { e.ns = false; e.why = ''; } }
  else if (e.sst) { const w = WP[wpKey(e)] || {}; seasonNums(e, 'wish').forEach(n => { if (!w.sd || (w.sd[n] && w.sd[n] <= today())) e.sst[n] = 'watch'; }); }
  e.u = Date.now(); commit();
}
function askToList(e, dest) {
  const l = listById(dest); if (!l) return;
  openSheet('<h3>Verplaatsen naar ' + esc(l.name) + '?</h3><p>Je hebt ' + (e.type === 'tv' ? 'een seizoen' : 'deze film') + ' gezien. Wil je de titel van de ' + esc((listById(e.list) || {}).name || 'lijst') + ' naar ' + esc(l.name) + ' verplaatsen?</p><div class="cols"><button class="btn ghost" data-a="closesheet">Nee</button><button class="btn pri" data-a="tomove" data-l="' + dest + '">Ja, verplaatsen</button></div>');
}
/* beschikbaar vanaf (aangekondigde titels) */
function futureDate(e) {
  const d = e.d || (CACHE[e.type + '-' + e.tmdbId] || {}).d, t = today();
  if (e.av && e.av.d > t) return { d: e.av.d, n: e.av.n || 0 };
  if (e.type === 'tv') {
    const ss = seasonsOf(e, d).filter(q => q.date && q.date.length >= 10 && q.date > t && !(e.sn || []).includes(q.n));
    if (ss.length) return { d: ss[0].date, n: ss[0].n };
    if (d && d.release && d.release > t) return { d: d.release, n: 0 };
  } else if (d && d.release && d.release > t) return { d: d.release, n: 0 };
  return null;
}
async function availDate(e) {
  const fd = futureDate(e); if (fd) return fd;
  const d = e.d || (CACHE[e.type + '-' + e.tmdbId] || {}).d;
  if ((d && (e.type === 'movie' || d.ss)) || !e.tmdbId || !hasKey()) return null;
  try {
    const r = await api('/' + e.type + '/' + e.tmdbId), t = today();
    if (e.type === 'tv') {
      const ss = (r.seasons || []).filter(q => q.season_number > 0 && q.air_date && q.air_date > t && !(e.sn || []).includes(q.season_number));
      if (ss.length) return { d: ss[0].air_date, n: ss[0].season_number };
      if (r.first_air_date && r.first_air_date > t) return { d: r.first_air_date, n: 0 };
    } else if (r.release_date && r.release_date > t) return { d: r.release_date, n: 0 };
  } catch (err) { }
  return null;
}
function avText(e) {
  if (!e.av || !e.av.d) return '';
  return (e.av.n ? 'Seizoen ' + e.av.n + ' ' : '') + (e.av.d > today() ? 'vanaf ' : 'sinds ') + fmtDate(e.av.d) + (e.av.k ? ' op ' + platName(e.av.k) : '');
}
async function askMove(e, k, moveA) {
  const wl = listById('watch'); if (!wl) return;
  const fd = await availDate(e);
  if (S.entries.indexOf(e) < 0) return;
  if (fd && fd.n === 1 && !(e.sn || []).length) fd.n = 0;
  const svc = k && GRP.includes(k) ? platName(k) : '';
  if (fd) {
    openSheet('<h3>' + esc(e.title) + (fd.n ? ' (seizoen ' + fd.n + ')' : '') + ' komt op ' + esc(fmtDate(fd.d)) + (svc ? ' op ' + esc(svc) : '') + '</h3><p class="small" style="margin-top:0">Wat wil je doen?</p><div class="stack">' +
      '<button class="btn pri wide" data-a="avkeep" data-id="' + e.id + '" data-d="' + fd.d + '" data-n="' + (fd.n || 0) + '" data-k="' + (GRP.includes(k) ? k : '') + '">Op de ' + esc((listById('wish') || {}).name || 'Verlanglijst') + ' laten tot ' + esc(fmtDate(fd.d)) + '</button>' +
      '<button class="btn wide" ' + moveA + ' data-id="' + e.id + '">Nu al naar de ' + esc(wl.name) + '</button><button class="btn wide" data-a="closesheet">Niets doen</button></div>');
  } else {
    openSheet('<h3>Verplaatsen naar de ' + esc(wl.name) + '?</h3><p>Deze titel is nu beschikbaar. Wil je hem naar de ' + esc(wl.name) + ' verplaatsen?</p><div class="cols"><button class="btn ghost" data-a="closesheet">Nee</button><button class="btn pri" ' + moveA + ' data-id="' + e.id + '">Ja, verplaatsen</button></div>');
  }
}
function wpAsk() {
  const sh = $('#sheet'); if (!sh || sh.classList.contains('open')) return;
  const e = wpCands()[0]; if (!e) return;
  const w = WP[wpKey(e)] || {}, due = avDue(e), names = due ? (e.av.k ? platName(e.av.k) : '') : (w.nk || []).filter(k => myPlat().includes(k)).map(platName).join(', ');
  const ns = e.type === 'tv' && e.list !== 'wish' ? seasonNums(e, 'wish') : [];
  openSheet('<h3>Nu beschikbaar</h3><p style="margin:0 0 6px"><b>' + esc(e.title) + '</b>' + (ns.length ? ' (' + (ns.length > 1 ? 'seizoenen ' : 'seizoen ') + ns.join(', ') + ')' : '') + (due ? ' is vanaf ' + esc(fmtDate(e.av.d)) + ' te zien' + (names ? ' op ' + esc(names) : '') : ' is nu te zien op ' + esc(names)) + '.</p><p class="small" style="margin:0 0 10px">Verplaatsen van de Verlanglijst naar de Kijklijst?</p>' +
    '<div class="stack"><button class="btn pri wide" data-a="wpmove" data-id="' + e.id + '">Verplaatsen</button><button class="btn wide" data-a="wpskip" data-id="' + e.id + '">Niet nu</button><button class="btn wide" data-a="wpnever" data-id="' + e.id + '">Nooit voor deze titel</button></div>');
}
const wpNext = () => setTimeout(() => { if (V && V.kind === 'list') fillItems(); wpAsk(); }, 250);
let wpSel = new Set();
function wpHtml(e0) {
  const w = WP[wpKey(e0)]; if (!w) return '<div class="spin">Laden…</div>';
  const mine = myPlat(), has = e0.id ? S.entries.find(x => x.id === e0.id) : null;
  const names = w.s.map(n => { const k = (SVC.find(q => q[1].test(n)) || [])[0]; return k && mine.includes(k) ? '<b class="mine">' + esc(n) + ' ✓</b>' : esc(n); });
  let h = '<div class="dv">' + (names.length ? 'Streamen: ' + names.join(', ') : 'Geen streamingdienst gevonden in Nederland.') + '</div>';
  if (e0.type === 'tv' && names.length) h += '<div class="dv small">Dit geldt voor de serie als geheel, niet per seizoen. Een nieuw seizoen kan er nog niet bij staan.</div>';
  if (w.r.length) h += '<div class="dv small">Huren: ' + w.r.slice(0, 6).map(esc).join(', ') + '</div>';
  if (w.b.length) h += '<div class="dv small">Kopen: ' + w.b.slice(0, 6).map(esc).join(', ') + '</div>';
  if (has && (has.where || []).length) h += '<div class="dv small">Jouw tags: ' + has.where.map(k => esc(platName(k))).join(', ') + '</div>';
  h += '<p class="small" style="margin:6px 0 0"><a class="link" href="https://www.justwatch.com/nl/zoeken?q=' + encodeURIComponent(e0.title || '') + '" target="_blank" rel="noopener">Controleer op JustWatch ›</a></p>' +
    '<p class="small" style="margin:6px 0 0">' + (mine.length ? '' : 'Stel bij <a class="link" href="#/instellingen">Instellingen</a> in welke diensten je hebt. ') + 'Gegevens van JustWatch via TMDb; kunnen een tijd achterlopen.</p>';
  return h;
}
function wpLoad(e0) {
  if (!hasKey()) return;
  const key = e0.type + '-' + e0.tmdbId, w = WP[key], my = V;
  const show = () => { if (V !== my) return; const el = $('#wp-sec'); if (el) el.innerHTML = '<h2>Waar te zien</h2>' + wpHtml(e0); };
  show();
  if (w && Date.now() - w.t < 864e5) return;
  wpFetch(e0.type, e0.tmdbId).then(n => { const prev = WP[key]; if (prev && prev.nt) { n.nt = prev.nt; n.nk = prev.nk; } WP[key] = n; wpSave(); show(); }).catch(() => { });
}
/* dubbele titels samenvoegen */
const LRANK = { movies: 0, tv: 0, watch: 1, wish: 2 };
function dupGroups() {
  const m = new Map();
  S.entries.forEach(e => { if (!e.tmdbId) return; const k = e.type + '-' + e.tmdbId; if (!m.has(k)) m.set(k, []); m.get(k).push(e); });
  return [...m.values()].filter(g => g.length > 1);
}
function mergeDups() {
  const gs = dupGroups(); let removed = 0; const now = Date.now();
  gs.forEach(g => {
    const seenOf = e => isSeen(e) || isPart(e) || !!e.seen;
    g.sort((a, b) => (seenOf(b) - seenOf(a)) || ((LRANK[a.list] ?? 3) - (LRANK[b.list] ?? 3)) || ((b.u || 0) - (a.u || 0)));
    const k = g[0];
    g.slice(1).forEach(x => {
      if (x.seen && (!k.seen || (/^\d{4}-/.test(x.seen) && (!/^\d{4}-/.test(k.seen) || x.seen > k.seen)))) k.seen = x.seen;
      k.where = [...new Set([...(k.where || []), ...(x.where || [])])];
      k.tags = [...new Set([...(k.tags || []), ...(x.tags || [])])];
      k.sn = [...new Set([...(k.sn || []), ...(x.sn || [])])].sort((a, b) => a - b);
      k.sdt = Object.assign({}, x.sdt || {}, k.sdt || {});
      k.sw = Object.assign({}, x.sw || {}, k.sw || {});
      if (x.note && !(k.note || '').includes(x.note)) k.note = (k.note ? k.note + '\n' : '') + x.note;
      if (!k.poster && x.poster) k.poster = x.poster;
      if (x.added && (!k.added || x.added < k.added)) k.added = x.added;
      if (k.seen || (k.sn || []).length) { k.ns = false; k.why = ''; }
      S.del[x.id] = now; removed++;
    });
    if (k.sst) (k.sn || []).forEach(n => { delete k.sst[n]; });
    if (k.list === 'watch' || k.list === 'wish') {
      const old = k.list;
      if (k.type === 'movie' && k.seen && listById('movies')) k.list = 'movies';
      else if (k.type === 'tv' && (k.sn || []).length && listById('tv')) {
        k.list = 'tv'; k.sst = Object.assign({}, k.sst);
        seasonsOf(k, k.d).map(q => q.n).filter(n => !k.sn.includes(n) && !k.sst[n]).forEach(n => { k.sst[n] = old; });
      }
    }
    k.u = now;
  });
  const ids = new Set(Object.keys(S.del).filter(id => S.del[id] === now));
  S.entries = S.entries.filter(e => !ids.has(e.id));
  commit();
  return { groups: gs.length, removed };
}
function vSettings() {
  V = { kind: 'settings' };
  const s = S.settings;
  app.innerHTML = bar({ title: 'Instellingen' }) +
    '<section class="panel2"><h2>Algemeen</h2>' +
    (BAKED_KEY ? '<p class="small" style="margin:0">Er is al een sleutel in de app ingebouwd. Hieronder invullen is niet nodig.</p>' : '') + '<label class="fld">TMDb API-sleutel<input id="apikey" class="in" value="' + esc(s.apiKey) + '" data-in="apikey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Plak hier je sleutel"></label>' +
    '<p class="small" style="margin:0">Gratis aan te vragen op <a class="link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org/settings/api</a>. Zowel de korte API-sleutel (v3) als de lange toegangstoken (v4) werkt.</p>' +
    '<button class="btn" data-a="testkey">Sleutel testen</button>' +
    '<label class="fld">Taal van titels en beschrijvingen<select class="in" data-in="lang">' + [['nl-NL', 'Nederlands'], ['en-US', 'English']].map(o => '<option value="' + o[0] + '"' + (s.lang === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
    '<label class="fld">Regio voor bioscooplijsten<select class="in" data-in="region">' + [['NL', 'Nederland'], ['BE', 'België'], ['DE', 'Duitsland'], ['GB', 'Verenigd Koninkrijk'], ['US', 'Verenigde Staten']].map(o => '<option value="' + o[0] + '"' + (s.region === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label></section>' +
    syncSection() +
    '<section class="panel2"><h2>Sorteren</h2>' + sortFields() + '</section>' +
    '<section class="panel2"><h2>Titels</h2><p class="small" style="margin:0">Zoekt de Engelse titel erbij als er een titel in een andere taal staat (bijvoorbeeld Hongaars) en haalt de originele titels op, zodat je ook op de titel tussen haakjes kunt zoeken. Titels die je zelf hebt aangepast blijven staan.</p><button class="btn" data-a="fixtitles">Titels controleren en originele titels ophalen</button><p class="small" id="tc-st" style="margin:0"></p></section>' +
    '<section class="panel2"><h2>Dubbele titels</h2><p class="small" style="margin:0">' + (dupGroups().length ? plural(dupGroups().length, 'titel staat', 'titels staan') + ' meer dan één keer in je collectie. Samenvoegen houdt er één over: de gezien-versie in Films of Series, met alle tags, datums en notities erbij.' : 'Er staan geen titels dubbel in je collectie.') + '</p>' +
    (dupGroups().length ? '<div class="small" style="max-height:200px;overflow:auto">' + dupGroups().map(g => esc(g[0].title + ' – ' + g.map(e => (listById(e.list) || {}).name || '?').join(' + '))).join('<br>') + '</div><button class="btn" data-a="mergedups">Samenvoegen</button>' : '') + '</section>' +
    '<section class="panel2"><h2>Mijn streamingdiensten</h2><p class="small" style="margin:0">Vink aan welke diensten je hebt. In de Kijklijst en Verlanglijst zie je dan bij een titel "Nu op …", en je ziet het als een titel nieuw op een van jouw diensten komt. De app controleert dat bij het openen, hooguit één keer per dag.</p><div class="chkrow">' + SVC.map(q => '<label class="chk"><input type="checkbox" data-in="myplat" data-k="' + q[0] + '"' + (myPlat().includes(q[0]) ? ' checked' : '') + '> ' + platName(q[0]) + '</label>').join('') + '</div><button class="btn" data-a="wpscan">Nu controleren</button><p class="small" id="wp-st" style="margin:0"></p></section>' +
    '<section class="panel2"><h2>Uiterlijk</h2><div class="fld">Accentkleur</div><div class="sw">' + ACCENTS.map(a => '<button style="background:' + a + '" class="' + (s.accent === a ? 'on' : '') + '" data-a="accent" data-c="' + a + '" aria-label="Kleur ' + a + '"></button>').join('') + '</div></section>' +
    '<section class="panel2"><h2>Info</h2><a class="link" href="#/over">Over Filmkast</a></section>';
}
function sortFields() {
  const s = S.settings;
  return '<label class="fld">Sorteren op<select class="in" data-in="sortkey">' + SORTS.map(o => '<option value="' + o[0] + '"' + (s.sortKey === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
    '<label class="fld">Volgorde<select class="in" data-in="sortdir"><option value="asc"' + (s.sortDir === 'asc' ? ' selected' : '') + '>Oplopend</option><option value="desc"' + (s.sortDir === 'desc' ? ' selected' : '') + '>Aflopend</option></select></label>';
}
function vAbout() {
  V = { kind: 'about' };
  app.innerHTML = bar({ title: 'Over Filmkast' }) + '<section class="panel2"><h2>Filmkast 1.0</h2><p class="small" style="margin:0">Versie van ' + BUILD + '</p>' +
    '<p style="margin:0">Je eigen film- en seriecollectie. Alles wat je invult blijft op dit apparaat. Alleen zoekopdrachten en lijsten gaan naar TMDb.</p>' +
    '<p style="margin:0" class="small">Deze app gebruikt de TMDb API, maar is niet goedgekeurd of gecertificeerd door TMDb. Filmgegevens en posters komen van TMDb.</p></section>';
}

/* bladen */
function sheetSort() {
  const so = sortOf(V.id), s = { sortKey: so.k, sortDir: so.d };
  openSheet('<h3>Sorteren: ' + esc((listById(V.id) || {}).name || '') + '</h3><div class="stack">' + SORTS.map(o => '<button class="opt' + (s.sortKey === o[0] ? ' on' : '') + '" data-a="setsort" data-k="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>' +
    '<div class="cols"><button class="opt' + (s.sortDir === 'asc' ? ' on' : '') + '" data-a="setdir" data-d="asc">Oplopend</button><button class="opt' + (s.sortDir === 'desc' ? ' on' : '') + '" data-a="setdir" data-d="desc">Aflopend</button></div>');
}
function sheetFilter() {
  const genres = [...new Set(S.entries.filter(e => inList(e, V.id)).flatMap(e => e.genres || []))].sort((a, b) => a.localeCompare(b, 'nl'));
  const f = V.f;
  const tags = [...new Set(S.entries.filter(e => inList(e, V.id)).flatMap(e => e.tags || []))].sort((a, b) => a.localeCompare(b, 'nl'));
  const here = S.entries.filter(e => inList(e, V.id));
  const plats = PLAT.filter(q => here.some(e => (e.where || []).includes(q[0]) || Object.values(e.sw || {}).some(l => l.includes(q[0]))) || f.plat === q[0]);
  const op = (v, label) => '<option value="' + v + '"' + (f.seen === v ? ' selected' : '') + '>' + label + '</option>';
  const seenSel = (V.id === 'wish' || V.id === 'watch') ? '' :
    '<label class="fld">Gezien<select class="in" data-in="fseen"><option value="">Alles</option>' + op('seen', 'Gezien') + op('unseen', 'Nog niet gezien') +
    (here.some(isPart) || f.seen === 'part' ? op('part', 'Deels gezien (series)') : '') + (here.some(e => e.ns) || f.seen === 'ns' ? op('ns', 'Bewust niet gezien') : '') + '</select></label>';
  const platSel = plats.length ? '<label class="fld">Tags<select class="in" data-in="fplat"><option value="">Alle</option>' + plats.map(q => '<option value="' + q[0] + '"' + (f.plat === q[0] ? ' selected' : '') + '>' + q[1] + '</option>').join('') + '</select></label>' : '';
  const years = [...new Set(here.filter(e => e.added).map(e => new Date(e.added).getFullYear()))].sort((a, b) => b - a);
  const yearSel = years.length > 1 || f.year ? '<label class="fld">Toegevoegd in<select class="in" data-in="fyear"><option value="">Alle jaren</option>' + years.map(y => '<option' + (+f.year === y ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>' : '';
  const ageSel = '<label class="fld">' + (V.id === 'wish' || V.id === 'watch' ? 'Staat al langer op de lijst dan' : 'Staat al langer in je collectie dan') + '<select class="in" data-in="fage"><option value="">Geen beperking</option>' +
    [[1, '1 maand'], [3, '3 maanden'], [6, '6 maanden'], [12, '1 jaar'], [24, '2 jaar'], [60, '5 jaar']].map(q => '<option value="' + q[0] + '"' + (+f.age === q[0] ? ' selected' : '') + '>' + q[1] + '</option>').join('') + '</select></label>';
  openSheet('<h3>Filteren</h3>' +
    seenSel +
    platSel +
    yearSel + ageSel +
    '<label class="fld">Genre<select class="in" data-in="fgenre"><option value="">Alle genres</option>' + genres.map(x => '<option' + (f.genre === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></label>' +
    '<div class="cols"><button class="btn ghost" data-a="clearfilter">Wissen</button><button class="btn pri" data-a="closesheet">Klaar</button></div>');
}
function sheetMore() {
  openSheet('<h3>' + esc(listById(V.id).name) + '</h3><div class="stack">' + (V.id === 'wish' && myPlat().length ? '<button class="opt" data-a="wpnow">Wat is nu al beschikbaar?</button>' : '') + '<button class="opt" data-a="exportlist">Deze lijst als CSV opslaan</button><a class="opt" href="#/beheer" style="text-decoration:none">Lijsten beheren</a><button class="opt" data-a="clearlist" style="color:var(--bad)">Lijst leegmaken</button></div>');
}
function sheetPick(k) {
  const it = CACHE[k]; if (!it) return;
  openSheet('<h3>Toevoegen aan</h3><div class="stack">' + S.lists.map(l => {
    const has = S.entries.some(e => e.type === it.type && e.tmdbId === it.tmdbId);
    return '<button class="btn wide ' + (has ? 'ghost' : '') + '" data-a="pick" data-k="' + k + '" data-l="' + l.id + '"' + (has ? ' disabled' : '') + '>' + esc(l.name) + (has ? ' · staat al in lijst' : '') + '</button>';
  }).join('') + '</div>');
}
function refreshRows() { if (V.kind === 'add') fillAdd(); else if (V.kind === 'pub') fillPub(); else if (V.kind === 'coll') renderColl(); }

/* ---------- synchroniseren (geheime GitHub Gist) ---------- */
const GIST_DESC = 'Filmkast sync', GIST_FILE = 'filmkast.json';
let syncing = false, syncT = 0, lastSync = +(S.settings.lastSync || 0);
const syncOn = () => !!(S.settings.syncToken || '').trim();
function scheduleSync() {
  if (!syncOn() || syncing) return;
  clearTimeout(syncT);
  syncT = setTimeout(() => syncNow(true), 4000);
}
function syncText() {
  if (!syncOn()) return 'Niet ingesteld.';
  return S.settings.lastSync
    ? 'Laatst gesynchroniseerd: ' + new Date(+S.settings.lastSync).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' })
    : 'Nog niet gesynchroniseerd.';
}
function setSyncStatus(t) { const el = $('#syncstat'); if (el) el.textContent = t; }
function syncSection() {
  return '<section class="panel2"><h2>Synchroniseren</h2>' +
    '<p class="small" style="margin:0">Houd je computer en telefoon gelijk via een geheim bestand (Gist) op je eigen GitHub-account. Vul op elk apparaat dezelfde toegangscode in.</p>' +
    '<label class="fld">GitHub-toegangscode<input id="synctoken" class="in" value="' + esc(S.settings.syncToken || '') + '" data-in="synctoken" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…"></label>' +
    '<button class="btn" data-a="syncnow">Nu synchroniseren</button>' +
    '<p class="small" id="syncstat" style="margin:0">' + esc(syncText()) + '</p>' +
    '<details class="how"><summary>Zo maak je de toegangscode</summary><ol>' +
    '<li>Ga op github.com naar je profielfoto en kies <b>Settings</b>.</li>' +
    '<li>Kies onderaan links <b>Developer settings</b>, dan <b>Personal access tokens</b>, dan <b>Tokens (classic)</b>.</li>' +
    '<li>Kies <b>Generate new token</b> en dan <b>Generate new token (classic)</b>.</li>' +
    '<li>Noem hem "Filmkast", kies bij Expiration <b>No expiration</b> en vink alleen <b>gist</b> aan.</li>' +
    '<li>Klik onderaan op <b>Generate token</b>, kopieer de code (begint met ghp_) en plak hem hierboven.</li></ol></details></section>';
}
async function gh(path, opt) {
  opt = opt || {};
  const headers = { Authorization: 'Bearer ' + S.settings.syncToken.trim(), Accept: 'application/vnd.github+json' };
  if (opt.body) headers['Content-Type'] = 'application/json';
  const r = await fetch('https://api.github.com' + path, { method: opt.method || 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
  if (r.status === 401 || r.status === 403) throw new Error('SYNC_AUTH');
  if (!r.ok) throw new Error('SYNC_HTTP_' + r.status);
  return r.json();
}
async function findGist() {
  if (S.settings.gistId) return S.settings.gistId;
  const list = await gh('/gists?per_page=100');
  const g = list.find(x => x.description === GIST_DESC && x.files && x.files[GIST_FILE]);
  return g ? g.id : '';
}
const maxMap = (a, b) => { const o = Object.assign({}, a || {}); for (const k in (b || {})) o[k] = Math.max(o[k] || 0, b[k]); return o; };
function payload() { return { app: 'filmkast', v: 2, lists: S.lists, entries: S.entries.map(cleanEntry), del: S.del, delLists: S.delLists }; }
const fp = o => JSON.stringify([
  (o.entries || []).map(e => e.id + ':' + (e.u || 0)).sort(),
  (o.lists || []).map(l => l.id + ':' + l.name + ':' + (l.u || 0)).sort(),
  Object.keys(o.del || {}).sort(), Object.keys(o.delLists || {}).sort()
]);
function mergeData(R) {
  const del = maxMap(S.del, R.del), delL = maxMap(S.delLists, R.delLists);
  const rLists = (R.lists || []).filter(l => l && l.id && l.name).map(l => ({ id: String(l.id), name: String(l.name), kind: l.kind, u: +l.u || 0 }));
  const lm = new Map();
  S.lists.concat(rLists).forEach(l => { const o = lm.get(l.id); if (!o || (l.u || 0) > (o.u || 0)) lm.set(l.id, l); });
  const order = [...new Set(S.lists.map(l => l.id).concat(rLists.map(l => l.id)))];
  let lists = order.filter(id => !(delL[id] && delL[id] > (lm.get(id).u || 0))).map(id => lm.get(id));
  if (!lists.length) lists = [DEF().lists[0]];
  const em = new Map();
  S.entries.concat((R.entries || []).filter(x => x && typeof x.title === 'string' && x.title).map(cleanEntry)).forEach(e => {
    const o = em.get(e.id);
    if (!o) { em.set(e.id, e); return; }
    if ((e.u || 0) > (o.u || 0)) { if (o.d && !e.d) e.d = o.d; em.set(e.id, e); }
    else if (e.d && !o.d) o.d = e.d;
  });
  const entries = [...em.values()].filter(e => !(del[e.id] && del[e.id] >= (e.u || 0)) && lists.some(l => l.id === e.list));
  return { lists, entries, del, delLists: delL };
}
function syncErr(e) {
  const m = e && e.message || '';
  if (m === 'SYNC_AUTH') return 'GitHub weigert de toegangscode. Controleer of hij klopt, niet verlopen is en het recht "gist" heeft.';
  if (m.startsWith('SYNC_HTTP_')) return 'GitHub gaf een fout (' + m.slice(10) + '). Probeer het later opnieuw.';
  return 'Geen verbinding met GitHub.';
}
async function syncNow(auto) {
  if (!syncOn() || syncing) return;
  syncing = true; clearTimeout(syncT);
  setSyncStatus('Bezig met synchroniseren…');
  try {
    let id = await findGist(), R = null;
    if (id) {
      const g = await gh('/gists/' + id);
      const f = g.files && g.files[GIST_FILE];
      if (f) {
        let txt = f.content;
        if (f.truncated) txt = await (await fetch(f.raw_url)).text();
        try { R = JSON.parse(txt); } catch (err) { R = null; }
      }
    }
    let changed = false;
    if (R && Array.isArray(R.entries)) {
      const before = fp({ entries: S.entries, lists: S.lists, del: S.del, delLists: S.delLists });
      const m = mergeData(R);
      S.lists = m.lists; S.entries = m.entries; S.del = m.del; S.delLists = m.delLists;
      if (dupGroups().length) { const r = mergeDups(); if (r.removed) toast(plural(r.removed, 'dubbele titel', 'dubbele titels') + ' samengevoegd'); }
      changed = fp({ entries: S.entries, lists: S.lists, del: S.del, delLists: S.delLists }) !== before;
    }
    const out = payload();
    if (!id) {
      const g = await gh('/gists', { method: 'POST', body: { description: GIST_DESC, public: false, files: { [GIST_FILE]: { content: JSON.stringify(out) } } } });
      id = g.id;
    } else if (!R || !Array.isArray(R.entries) || fp(R) !== fp(out)) {
      await gh('/gists/' + id, { method: 'PATCH', body: { files: { [GIST_FILE]: { content: JSON.stringify(out) } } } });
    }
    S.settings.gistId = id; lastSync = Date.now(); S.settings.lastSync = lastSync; save();
    setSyncStatus(syncText());
    if (changed) {
      if (V.kind === 'list') { if (V.sq) fillItems(); else renderList(); }
      else if (V.kind === 'det' && V.entryId) fillDetail();
    }
    if (!auto) toast('Gesynchroniseerd');
  } catch (e) {
    const m = syncErr(e);
    setSyncStatus(m);
    if (!auto) toast(m);
  }
  syncing = false;
}

/* ---------- gebeurtenissen ---------- */
const A = {
  mergedups: () => confirmSheet('Dubbele titels worden samengevoegd tot één titel per film of serie.', 'Samenvoegen', () => { const r = mergeDups(); toast(plural(r.removed, 'dubbele titel', 'dubbele titels') + ' opgeruimd'); vSettings(); }),
  zoektmdb: d => { PREQ = V.q.trim(); location.hash = '#/toevoegen/' + d.l; },
  avkeep: d => { const e = S.entries.find(x => x.id === d.id); if (!e) { closeSheet(); return; } const n = +d.n || 0;
    e.av = { d: d.d, k: d.k || '', n };
    if (e.type === 'tv' && n && !(e.sn || []).includes(n) && e.list !== 'wish') { e.sst = Object.assign({}, e.sst); e.sst[n] = 'wish'; }
    else if (e.list === 'watch' || (e.list === 'movies' && !e.seen)) e.list = 'wish';
    e.u = Date.now(); commit(); closeSheet(); toast('Staat op de Verlanglijst tot ' + fmtDate(d.d)); if (V.kind === 'det') fillDetail(); else if (V.kind === 'list') fillItems(); else refreshRows(); },
  wpmove: d => { const e = S.entries.find(x => x.id === d.id); if (e) { if (e.av) delete e.av; wpDoMove(e); toast(e.title + ' staat nu op de Kijklijst'); } closeSheet(); wpNext(); },
  wpskip: d => { wpSkip.add(d.id); closeSheet(); wpNext(); },
  wpnever: d => { const e = S.entries.find(x => x.id === d.id); if (e && e.av) { e.av.x = 1; e.u = Date.now(); commit(); } if (e && WP[wpKey(e)]) { WP[wpKey(e)].dis = true; wpSave(); } wpSkip.add(d.id); closeSheet(); wpNext(); },
  wpnow: () => {
    const a = S.entries.filter(e => wpOnWish(e) && wpAvail(e)); wpSel = new Set();
    openSheet('<h3>Nu al beschikbaar</h3>' + (a.length ? '<p class="small" style="margin:0 0 8px">Titels van je Verlanglijst die nu op een van jouw diensten staan. Vink aan wat naar de Kijklijst mag.</p><div class="stack" style="max-height:50vh;overflow:auto">' + a.map(e => '<label class="chk"><input type="checkbox" data-in="wpsel" data-id="' + e.id + '"> ' + esc(e.title) + ' <small>' + esc(wpText(e).replace(/^Nieuw: /, '')) + '</small></label>').join('') + '</div><div class="cols" style="margin-top:10px"><button class="btn pri" data-a="wpmovesel">Verplaats geselecteerde</button></div>' : '<p class="small">Er staat nu niets op je Verlanglijst dat op een van jouw diensten te zien is.</p>'));
  },
  wpmovesel: () => { let n = 0; wpSel.forEach(id => { const e = S.entries.find(x => x.id === id); if (e) { wpDoMove(e); n++; } }); closeSheet(); if (V && V.kind === 'list') renderList(); toast(n ? n + ' verplaatst naar de Kijklijst' : 'Niets verplaatst'); },
  seasonwhere: d => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; const n = +d.n, cur = (e.sw || {})[n] || [];
    openSheet('<h3>Seizoen ' + n + ': waar te kijken</h3><p class="small" style="margin:0 0 8px">Bijvoorbeeld Plex als je dit seizoen hebt gedownload, of NPO Start als je het daar hebt gezien.</p><div class="chkrow">' + PLAT.filter(q => !['oscar', 'globe', 'grammy', 'kerst'].includes(q[0])).map(q => '<label class="chk"><input type="checkbox" data-in="eswp" data-n="' + n + '" data-k="' + q[0] + '"' + (cur.includes(q[0]) ? ' checked' : '') + '> ' + q[1] + '</label>').join('') + '</div><div class="cols"><button class="btn pri" data-a="swdone">Klaar</button></div>'); },
  swdone: () => { closeSheet(); fillDetail(); },
  wpscan: () => { const st = $('#wp-st'); if (!hasKey()) { if (st) st.textContent = 'Vul eerst je TMDb-sleutel in.'; return; } if (!myPlat().length) { if (st) st.textContent = 'Vink eerst minstens één dienst aan.'; return; } if (st) st.textContent = 'Bezig met controleren…'; wpScan(true); },
  drawer: openDrawer, closedrawer: closeDrawer, closesheet: closeSheet,
  back: () => { if (history.length > 1) history.back(); else location.hash = '#/l/' + S.lists[0].id; },
  confirmok: () => { const f = CONFIRM; CONFIRM = null; closeSheet(); if (f) f(); },
  view: (d) => { S.settings.views = S.settings.views || {}; S.settings.views[V.id] = d.v; if (d.v !== 'groups') S.settings.view = d.v; save(); renderList(); },
  grptoggle: d => { V.gc = V.gc || new Set(); if (V.gc.has(d.k)) V.gc.delete(d.k); else V.gc.add(d.k); fillItems(); },
  grpjump: d => { V.gc = V.gc || new Set(); if (V.gc.has(d.k)) { V.gc.delete(d.k); fillItems(); } const el = document.getElementById('g-' + d.k); if (el) el.scrollIntoView({ block: 'start' }); },
  togglesearch: () => { V.sq = !V.sq; if (!V.sq) { V.q = ''; if (V.kind === 'pub') { pubSearchReset(); return; } } if (V.kind === 'pub') renderPub(); else renderList(); },
  sheetfilter: sheetFilter, sheetsort: sheetSort, sheetmore: sheetMore,
  ftype: d => { V.f.type = d.t; S.settings.typeSel = Object.assign({}, S.settings.typeSel, { [V.id]: d.t }); save(); renderList(); },
  clearfilter: () => { V.f = { seen: '', genre: '', tag: '', plat: '', year: '', age: '', type: V.f.type || '' }; closeSheet(); fillItems(); },
  setsort: d => { S.settings.sorts = S.settings.sorts || {}; S.settings.sorts[V.id] = { k: d.k, d: sortOf(V.id).d }; save(); sheetSort(); if (V.kind === 'list') fillItems(); },
  setdir: d => { S.settings.sorts = S.settings.sorts || {}; S.settings.sorts[V.id] = { k: sortOf(V.id).k, d: d.d }; save(); sheetSort(); if (V.kind === 'list') fillItems(); },
  add: () => { location.hash = '#/toevoegen/' + V.id; },
  addres: d => {
    if (V.kind === 'add') sheetAdd(d.k); else sheetPick(d.k);
  },
  addconfirm: d => {
    const it = CACHE[d.k]; if (!it) { closeSheet(); return; }
    const e = addEntry(it, V.listId); if (!e) { closeSheet(); return; }
    const st = ($('#ad-st') || {}).value || '';
    if (it.type === 'movie') {
      if (st === 'seen') e.seen = ($('#ad-date').value || '').trim() || 'onbekend';
      else if (st === 'ns') { e.ns = true; e.why = ($('#ad-why').value || '').trim(); }
    }
    e.where = [...document.querySelectorAll('#sheet .ad-pl:checked')].map(x => x.dataset.k);
    e.u = Date.now(); commit(); closeSheet();
    toast('Toegevoegd aan ' + listById(V.listId).name); refreshRows();
    const k = e.where.find(x => GRP.includes(x));
    if (k && (e.list === 'wish' || e.list === 'watch') && !e.seen) askMove(e, k, 'data-a="tomove" data-l="watch"');
  },
  pick: d => { const e = addEntry(CACHE[d.k], d.l); if (e) { toast('Toegevoegd aan ' + listById(d.l).name); closeSheet(); refreshRows(); } },
  pickdetail: d => { const e = addEntry(CACHE[V.type + '-' + V.tmdbId], d.l); if (e) { toast('Toegevoegd aan ' + listById(d.l).name); location.replace('#/e/' + e.id); } },
  retry: () => { V.err = ''; loadMore(); },
  share: async () => {
    const c = CACHE[V.type + '-' + V.tmdbId] || {};
    const e = V.entryId && S.entries.find(x => x.id === V.entryId);
    const title = (e && e.title) || c.title || 'Titel';
    const url = 'https://www.themoviedb.org/' + V.type + '/' + V.tmdbId;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); toast('Link gekopieerd'); }
    } catch (err) { /* geannuleerd */ }
  },
  saveseen: () => {
    const e = S.entries.find(x => x.id === V.entryId), v = $('#sd') && $('#sd').value;
    if (!e) return;
    if (!v) { toast('Kies een datum'); return; }
    e.seen = v; e.ns = false; e.u = Date.now();
    const dest = e.type === 'tv' ? 'tv' : 'movies';
    if (e.list === 'watch' && listById(dest)) { e.list = dest; toast('Verplaatst naar ' + listById(dest).name); }
    commit(); closeSheet(); fillDetail();
    if (e.list === 'wish') askToList(e, dest);
  },
  fixtitles: () => { fixTitles(); },
  seasonswatch: d => { const e = S.entries.find(x => x.id === ((d && d.id) || V.entryId)); if (e) { if (e.av) delete e.av; e.sst = Object.assign({}, e.sst); Object.keys(e.sst).forEach(n => { if (e.sst[n] === 'wish') e.sst[n] = 'watch'; }); e.u = Date.now(); commit(); toast('Verplaatst naar ' + (listById('watch') || {}).name); } closeSheet(); if (V.kind === 'det') fillDetail(); },
  tomove: d => { const e = S.entries.find(x => x.id === (d.id || V.entryId)); if (e && listById(d.l)) { if (d.l === 'watch' && e.av) delete e.av; e.list = d.l; if (d.l === 'watch' && e.ns) { e.ns = false; e.why = ''; } e.u = Date.now(); commit(); toast('Verplaatst naar ' + listById(d.l).name); } closeSheet(); if (V.kind === 'det') fillDetail(); },
  allseasons: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    e.sn = seasonsOf(e, e.d || (CACHE[V.type + '-' + V.tmdbId] || {}).d).map(q => q.n).sort((a, b) => a - b); e.sst = {}; e.ns = false; e.seen = ''; e.u = Date.now();
    if (e.list === 'watch' && listById('tv')) { e.list = 'tv'; toast('Verplaatst naar ' + listById('tv').name); }
    commit(); fillDetail();
  },
  editseasons: () => { V.seasonEdit = !V.seasonEdit; fillDetail(); },
  addseason: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const list = seasonsOf(e, e.d || (CACHE[V.type + '-' + V.tmdbId] || {}).d);
    const next = list.reduce((m, q) => Math.max(m, q.n), 0) + 1;
    openSheet('<h3>Seizoen toevoegen</h3><label class="fld">Nummer<input id="ss-n" class="in" inputmode="numeric" value="' + next + '"></label>' +
      '<label class="fld">Naam (mag leeg)<input id="ss-name" class="in" placeholder="Seizoen ' + next + '"></label>' +
      '<label class="fld">Zet dit seizoen op<select id="ss-list" class="in"><option value="">Geen lijst</option>' + ['watch', 'wish'].filter(id => listById(id)).map(id => '<option value="' + id + '"' + (id === 'wish' ? ' selected' : '') + '>' + esc(listById(id).name) + '</option>').join('') + '</select></label>' +
      '<div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn pri" data-a="saveaddseason">Toevoegen</button></div>');
  },
  saveaddseason: async () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const n = parseInt($('#ss-n').value, 10), name = $('#ss-name').value.trim();
    if (!(n > 0)) { toast('Geef een seizoensnummer'); return; }
    const list = seasonsOf(e, e.d || (CACHE[V.type + '-' + V.tmdbId] || {}).d).map(q => Object.assign({}, q));
    if (list.some(q => q.n === n)) { toast('Dit seizoen bestaat al'); return; }
    let q = { n, name: name || 'Seizoen ' + n, eps: 0, date: '', poster: '' };
    if (e.tmdbId) {
      toast('Seizoen controleren…');
      try {
        const d = await api('/tv/' + e.tmdbId + '/season/' + n);
        q = { n, name: name || d.name || 'Seizoen ' + n, eps: (d.episodes || []).length, date: d.air_date || '', poster: d.poster_path || '' };
      } catch (err) {
        toast(String(err.message) === 'HTTP_404' ? 'Seizoen ' + n + ' bestaat niet bij TMDb' : 'Controleren lukt niet. Probeer het later opnieuw.');
        return;
      }
    }
    list.push(q); list.sort((a, b) => a.n - b.n);
    e.seasons = list;
    const to = $('#ss-list') && $('#ss-list').value;
    if (to) { e.sst = e.sst || {}; e.sst[n] = to; }
    e.u = Date.now(); commit(); closeSheet(); fillDetail(); toast('Seizoen toegevoegd' + (to ? ' en op ' + listById(to).name + ' gezet' : ''));
  },
  renameseason: d => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const q = seasonsOf(e, e.d).find(x => x.n === +d.n); if (!q) return;
    openSheet('<h3>Naam wijzigen</h3><label class="fld">Naam<input id="ss-name" class="in" value="' + esc(q.name || 'Seizoen ' + q.n) + '"></label>' +
      '<div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn pri" data-a="saverename" data-n="' + q.n + '">Opslaan</button></div>');
  },
  saverename: d => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const list = seasonsOf(e, e.d).map(q => Object.assign({}, q));
    const q = list.find(x => x.n === +d.n); if (!q) return;
    q.name = $('#ss-name').value.trim() || 'Seizoen ' + q.n;
    e.seasons = list; e.u = Date.now(); commit(); closeSheet(); fillDetail();
  },
  delseason: d => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    confirmSheet('Seizoen ' + d.n + ' wordt uit deze serie gehaald.', 'Verwijderen', () => {
      e.seasons = seasonsOf(e, e.d).filter(q => q.n !== +d.n).map(q => Object.assign({}, q));
      e.sn = (e.sn || []).filter(n => n !== +d.n); e.u = Date.now(); commit(); fillDetail();
    });
  },
  toggleseasons: () => { V.seasonsOpen = V.seasonsOpen === false; fillDetail(); },
  toggletags: () => { V.tagsOpen = !V.tagsOpen; fillDetail(); },
  addtag: () => {
    const e = S.entries.find(x => x.id === V.entryId), inp = $('#tagin');
    if (!e || !inp) return;
    const t = inp.value.trim().replace(/\s+/g, ' ');
    if (!t) return;
    e.tags = e.tags || [];
    if (!e.tags.some(x => x.toLowerCase() === t.toLowerCase())) { e.tags.push(t); e.u = Date.now(); commit(); }
    fillDetail(); const n = $('#tagin'); if (n) n.focus();
  },
  deltag: d => { const e = S.entries.find(x => x.id === V.entryId); if (e) { e.tags = (e.tags || []).filter(x => x !== d.t); e.u = Date.now(); commit(); fillDetail(); } },
  editdata: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    openSheet('<h3>Gegevens bewerken</h3>' +
      '<label class="fld">Titel<input id="ed-title" class="in" value="' + esc(e.title) + '"></label>' +
      '<label class="fld">Jaar<input id="ed-year" class="in" inputmode="numeric" value="' + esc(e.year) + '"></label>' +
      '<label class="fld">Genres (met komma ertussen)<input id="ed-genres" class="in" value="' + esc((e.genres || []).join(', ')) + '"></label>' +
      '<label class="fld">Beschrijving<textarea id="ed-over" class="in" style="min-height:140px">' + esc(e.overview) + '</textarea></label>' +
      '<div class="pedit">' + (e.poster ? '<div class="pos"><img alt="" src="' + esc(posterSrc(e.poster, 'w185')) + '"></div>' : '<div class="pos">geen<br>afbeelding</div>') +
      '<button class="btn" data-a="editposter">Poster wijzigen</button></div>' +
      (e.tmdbId ? '<button class="btn wide" data-a="editversion">Andere versie kiezen</button>' : '') +
      '<div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn pri" data-a="saveedit">Opslaan</button></div>');
  },
  editversion: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    openSheet('<h3>Andere versie kiezen</h3><p class="small" style="margin-top:0">Zoek de juiste ' + (e.type === 'tv' ? 'serie' : 'film') + '. Je kijkdatum, tags, opmerking en lijst blijven staan. Titel, poster en beschrijving worden vervangen.</p>' +
      '<input id="ver-q" class="in" type="search" data-in="verq" value="' + esc(e.title) + '" autocomplete="off"><div id="ver-res" class="rows"></div>' +
      '<div class="cols"><button class="btn ghost" data-a="editdata">Terug</button></div>');
    verSearch(e.title);
  },
  verpick: d => {
    const e = S.entries.find(x => x.id === V.entryId), it = CACHE[d.k]; if (!e || !it) return;
    if (it.tmdbId === e.tmdbId && it.type === e.type) { toast('Dit is al de gekozen versie'); return; }
    if (S.entries.some(x => x.id !== e.id && x.list === e.list && x.type === it.type && x.tmdbId === it.tmdbId)) { toast('Deze versie staat al in dezelfde lijst'); return; }
    openSheet('<h3>Vervangen door deze versie?</h3><p><b>' + esc(it.title) + '</b>' + (it.year ? ' (' + esc(it.year) + ')' : '') + '</p><p class="small">Je kijkdatum, tags, opmerking en lijst blijven staan.' + (e.type === 'tv' ? ' Controleer daarna je seizoenen.' : '') + '</p>' +
      '<div class="cols"><button class="btn ghost" data-a="editversion">Terug</button><button class="btn pri" data-a="verset" data-k="' + d.k + '">Ja, vervangen</button></div>');
  },
  verset: d => {
    const e = S.entries.find(x => x.id === V.entryId), it = CACHE[d.k]; if (!e || !it) return;
    Object.assign(e, { tmdbId: it.tmdbId, type: it.type, title: it.title, year: it.year, poster: it.poster, overview: it.overview, genres: it.genres, rating: it.rating, ot: '', al: [], u: Date.now() });
    delete e.d; delete e.seasons;
    commit(); closeSheet(); route(); toast('Versie aangepast');
  },
  editposter: async () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const t = $('#ed-title') && $('#ed-title').value.trim();
    if (t) { e.title = t; e.year = $('#ed-year').value.trim(); e.overview = $('#ed-over').value.trim(); e.genres = $('#ed-genres').value.split(',').map(x => x.trim()).filter(Boolean); e.u = Date.now(); commit(); }
    const shell = body => openSheet('<h3>Poster kiezen</h3>' + body +
      '<label class="fld">Of plak een link naar een afbeelding<input id="pp-url" class="in" inputmode="url" placeholder="https://…"></label>' +
      '<div class="cols"><button class="btn ghost" data-a="editdata">Terug</button><button class="btn pri" data-a="posterurl">Link gebruiken</button></div>');
    if (!e.tmdbId || !hasKey()) { shell('<p class="small">Posters van TMDb zijn niet beschikbaar voor deze titel.</p>'); return; }
    shell('<p class="small">Posters ophalen…</p>');
    try {
      const d = await api('/' + e.type + '/' + e.tmdbId + '/images', { include_image_language: 'nl,en,null' });
      const ps = (d.posters || []).slice(0, 30);
      const grid = ps.length ? '<div class="pgrid">' + ps.map(q => '<button data-a="setposter" data-p="' + esc(q.file_path) + '" class="' + (q.file_path === e.poster ? 'on' : '') + '"><img loading="lazy" alt="" src="' + IMG + 'w185' + esc(q.file_path) + '"><small>' + esc((q.iso_639_1 || 'zonder tekst').toUpperCase()) + '</small></button>').join('') + '</div>' : '<p class="small">Geen posters gevonden bij TMDb.</p>';
      shell(grid);
    } catch (err) { shell('<p class="small">' + esc(errMsg(err)) + '</p>'); }
  },
  setposter: d => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; e.poster = d.p; e.u = Date.now(); commit(); fillDetail(); A.editdata(); toast('Poster aangepast'); },
  posterurl: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const v = ($('#pp-url') && $('#pp-url').value || '').trim();
    if (!/^https:\/\/\S+$/i.test(v)) { toast('Plak een link die met https:// begint'); return; }
    e.poster = v; e.u = Date.now(); commit(); fillDetail(); A.editdata(); toast('Poster aangepast');
  },
  saveedit: () => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    const t = $('#ed-title').value.trim();
    if (!t) { toast('Een titel is nodig'); return; }
    e.title = t; e.year = $('#ed-year').value.trim(); e.overview = $('#ed-over').value.trim();
    e.genres = $('#ed-genres').value.split(',').map(x => x.trim()).filter(Boolean);
    e.u = Date.now(); commit(); closeSheet(); fillDetail(); toast('Opgeslagen');
  },
  impstart: () => impRun(),
  impcancel: () => { if (IMP) IMP.cancel = true; },
  imppick: d => { const r = IMP.recs[IMP.todo[IMP.ri]]; r.pick = r.res.cands.find(c => String((c._t || '') + c.id) === d.id) || null; impNext(); },
  skipcsv: () => {
    const q = v => '"' + String(v || '').replace(/"/g, '""') + '"';
    const rows = [['Titel', 'Vertaalde titel', 'Toegevoegd', 'Hoort in', 'Status', 'Notitie', 'Bron']].concat((S.settings.impSkipped || []).map(x => [x.t, x.tr, x.a, x.l, x.s, x.n, x.src || 'MovieMeter']));
    download('niet-geimporteerd.csv', '\ufeff' + rows.map(r => r.map(q).join(';')).join('\n'), 'text/csv');
  },
  skipclear: () => { S.settings.impSkipped = []; save(); vBackup(); },
  impskip: () => impNext(),
  impautoall: () => { const I = IMP; for (; I.ri < I.todo.length; I.ri++) { const r = I.recs[I.todo[I.ri]]; r.pick = r.res.cands[0] || null; } impFinish(); },
  syncnow: () => { if (!syncOn()) { toast('Vul eerst je toegangscode in'); return; } syncNow(false); },
  savenew: () => {
    const title = $('#n-title').value.trim();
    if (!title) { toast('Vul een titel in'); return; }
    const sub = $('#n-sub').value.trim();
    const e = addEntry({ type: $('#n-type').value, title, year: $('#n-year').value.trim(), genres: sub ? [sub] : [] }, V.listId);
    if (e) location.replace('#/e/' + e.id);
  },
  delentry: () => confirmSheet('Deze titel wordt uit je collectie verwijderd.', 'Verwijderen', () => {
    const e = S.entries.find(x => x.id === V.entryId); const lid = e ? e.list : S.lists[0].id;
    S.del[V.entryId] = Date.now(); S.entries = S.entries.filter(x => x.id !== V.entryId); commit(); toast('Verwijderd'); location.replace('#/l/' + lid);
  }),
  addlist: () => { const n = $('#nl').value.trim(); if (!n) { toast('Geef de lijst een naam'); return; } S.lists.push({ id: uid(), name: n, u: Date.now() }); commit(); vManage(); toast('Lijst toegevoegd'); },
  dellist: d => {
    if (S.lists.length < 2) { toast('Je hebt minstens één lijst nodig'); return; }
    const l = listById(d.l);
    confirmSheet('Lijst "' + l.name + '" en de ' + plural(count(l.id), 'titel', 'titels') + ' erin worden verwijderd.', 'Verwijderen', () => {
      const now = Date.now();
      S.entries.filter(e => e.list === l.id).forEach(e => { S.del[e.id] = now; });
      S.delLists[l.id] = now;
      S.entries = S.entries.filter(e => e.list !== l.id); S.lists = S.lists.filter(x => x.id !== l.id); commit(); vManage();
    });
  },
  exportlist: () => { closeSheet(); exportCsv(listItems(), 'filmkast-' + listById(V.id).name.toLowerCase().replace(/\W+/g, '-') + '.csv'); },
  clearlist: () => confirmSheet('Alle titels in "' + listById(V.id).name + '" worden verwijderd.', 'Leegmaken', () => {
    const now = Date.now();
    S.entries.filter(e => e.list === V.id).forEach(e => { S.del[e.id] = now; });
    S.entries = S.entries.filter(e => e.list !== V.id); commit(); renderList(); toast('Lijst geleegd');
  }),
  export: () => {
    const out = { app: 'filmkast', v: 1, saved: new Date().toISOString(), lists: S.lists, entries: S.entries.map(cleanEntry) };
    download('filmkast-backup-' + today() + '.json', JSON.stringify(out), 'application/json');
  },
  exportcsv: () => exportCsv(S.entries, 'filmkast-alles-' + today() + '.csv'),
  doimport: d => doImport(d.m),
  accent: d => { S.settings.accent = d.c; save(); applyAccent(); vSettings(); },
  testkey: async () => {
    try { await api('/configuration'); toast('De sleutel werkt'); } catch (e) { const m = errMsg(e); toast(m === 'GEEN_SLEUTEL' ? 'Vul eerst een sleutel in' : m); }
  }
};
function pubSearchReset() { V.items = []; V.page = 0; V.total = 1; V.err = ''; renderPub(); loadMore(); }
let pubT;
const IN = {
  gq: el => { V.q = el.value; fillSearch(); },
  eav: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    if (el.value) { const o = e.av || {}; e.av = { d: el.value, k: o.k || (e.where || []).find(k => GRP.includes(k)) || '', n: o.n || 0 }; } else delete e.av;
    e.u = Date.now(); commit(); },
  wpsel: el => { if (el.checked) wpSel.add(el.dataset.id); else wpSel.delete(el.dataset.id); },
  eseps: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; const n = +el.dataset.n, v = Math.floor(+el.value) || 0, t = (seasonsOf(e, e.d || (CACHE[V.type + '-' + V.tmdbId] || {}).d).find(q => q.n === n) || {}).eps;
    e.se = e.se || {}; if (v > 0) e.se[n] = v; else delete e.se[n]; e.u = Date.now();
    if (t && v >= t) { e.sn = [...new Set([...(e.sn || []), n])].sort((a, b) => a - b); if (e.sst) delete e.sst[n]; delete e.se[n]; e.seen = ''; e.ns = false; commit(); toast('Seizoen ' + n + ' staat nu op gezien'); fillDetail(); return; }
    commit(); },
  eswp: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; const n = el.dataset.n, k = el.dataset.k; e.sw = e.sw || {}; const a = new Set(e.sw[n] || []); if (el.checked) a.add(k); else a.delete(k); if (a.size) e.sw[n] = [...a]; else delete e.sw[n];
    if (el.checked && !(e.where || []).includes(k)) e.where = (e.where || []).concat(k); e.u = Date.now(); commit(); },
  myplat: el => { const a = new Set(myPlat()); if (el.checked) a.add(el.dataset.k); else a.delete(el.dataset.k); S.settings.myPlat = [...a]; save(); },
  q: el => { V.q = el.value; fillItems(); },
  pq: el => {
    V.q = el.value; clearTimeout(pubT);
    pubT = setTimeout(() => { V.items = []; V.page = 0; V.total = 1; V.err = ''; loadMore(); }, 450);
  },
  aq: el => { V.q = el.value; addSearch(); },
  fseen: el => { V.f.seen = el.value; fillItems(); },
  impfile: el => {
    const f = el.files && el.files[0]; if (!f) return;
    f.arrayBuffer().then(buf => {
      const tx = csvDecode(buf), isX = tx.trimStart().startsWith('<'), isN = !isX && /^\uFEFF?"?Title"?\s*,\s*"?Date"?\s*$/i.test((tx.split('\n')[0] || '').trim());
      try { const recs = isX ? buildXmlPlan(tx) : isN ? buildNetflixPlan(tx) : buildPlan(tx); if (!recs.length) throw new Error('LEEG'); IMP = { phase: 'ready', recs, xml: isX, nf: isN }; }
      catch (e) { IMP = { phase: 'pick', err: 'Dit bestand lijkt geen MovieMeter-CSV of Movie Collection-export (XML) te zijn.' }; }
      renderImp();
    });
  },
  fgenre: el => { V.f.genre = el.value; fillItems(); },
  ftag: el => { V.f.tag = el.value; fillItems(); },
  fyear: el => { V.f.year = el.value; fillItems(); },
  fage: el => { V.f.age = el.value; fillItems(); },
  fplat: el => { V.f.plat = el.value; fillItems(); },
  elist: el => { const e = S.entries.find(x => x.id === V.entryId); if (e) { e.list = el.value; e.u = Date.now(); commit(); toast('Verplaatst naar ' + listById(el.value).name); } },
  verq: el => verSearch(el.value.trim()),
  adst: el => { const a = $('#ad-dw'), b = $('#ad-yw'); if (a) a.hidden = el.value !== 'seen'; if (b) b.hidden = el.value !== 'ns'; },
  eseen: el => {
    const e = S.entries.find(x => x.id === V.entryId); if (!e) return;
    if (el.checked) {
      openSheet('<h3>Wanneer heb je het gezien?</h3><label class="fld">Datum gezien<input id="sd" type="date" class="in" value="' + today() + '" max="' + today() + '"></label>' +
        '<div class="cols"><button class="btn ghost" data-a="closesheet">Annuleren</button><button class="btn pri" data-a="saveseen">Opslaan</button></div>');
      fillDetail();
    } else { e.seen = ''; e.u = Date.now(); commit(); fillDetail(); }
  },
  eadded: el => { const e = S.entries.find(x => x.id === V.entryId); if (e && el.value) { e.added = new Date(el.value + 'T12:00:00').getTime(); e.u = Date.now(); commit(); } },
  eseason: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; const w = new Set(e.sn || []); const n = +el.dataset.n; if (el.checked) { w.add(n); e.ns = false; if (e.sst) delete e.sst[n]; if (e.se) delete e.se[n]; } else w.delete(n); e.sn = [...w].sort((a, b) => a - b); e.seen = ''; e.u = Date.now();
    if (el.checked && e.list === 'watch' && listById('tv')) { e.list = 'tv'; toast('Verplaatst naar ' + listById('tv').name); }
    commit(); fillDetail();
    if (el.checked && e.list === 'wish' && listById('tv')) askToList(e, 'tv'); },
  esdt: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; e.sdt = e.sdt || {}; if (el.value) e.sdt[el.dataset.n] = el.value; else delete e.sdt[el.dataset.n]; e.u = Date.now(); commit(); },
  esst: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; e.sst = e.sst || {}; if (el.value) e.sst[el.dataset.n] = el.value; else delete e.sst[el.dataset.n]; e.u = Date.now(); commit(); toast(el.value ? 'Seizoen ' + el.dataset.n + ' staat op ' + listById(el.value).name : 'Seizoen ' + el.dataset.n + ' staat op geen lijst'); },
  ens: el => { const e = S.entries.find(x => x.id === V.entryId); if (e) { e.ns = el.checked; if (el.checked) e.seen = ''; e.u = Date.now(); commit(); fillDetail(); } },
  ewhy: el => { const e = S.entries.find(x => x.id === V.entryId); if (e) { e.why = el.value; e.u = Date.now(); commit(); } },
  eplat: el => { const e = S.entries.find(x => x.id === V.entryId); if (!e) return; const w = new Set(e.where || []); if (el.checked) w.add(el.dataset.k); else w.delete(el.dataset.k); e.where = [...w]; e.u = Date.now(); commit();
    if (!el.checked || !listById('watch')) return;
    const k = el.dataset.k; if (!GRP.includes(k)) return;
    if (e.list === 'wish' || e.list === 'watch' || (e.type === 'movie' && e.list === 'movies' && (e.ns || !e.seen))) askMove(e, k, 'data-a="tomove" data-l="watch"');
    else if (e.type === 'tv') { const sw = Object.values(e.sst || {}).includes('wish'); availDate(e).then(fd => { if (sw || fd) askMove(e, k, 'data-a="seasonswatch"'); }); } },
  edate: el => { const e = S.entries.find(x => x.id === V.entryId); if (e && el.value) { e.seen = el.value; e.u = Date.now(); commit(); } },
  enote: el => { const e = S.entries.find(x => x.id === V.entryId); if (e) { e.note = el.value; e.u = Date.now(); commit(); } },
  rename: el => { const l = listById(el.dataset.l); if (l && el.value.trim()) { l.name = el.value.trim(); l.u = Date.now(); commit(); } },
  synctoken: el => {
    S.settings.syncToken = el.value.trim(); S.settings.gistId = ''; save();
    clearTimeout(syncT);
    if (syncOn()) syncT = setTimeout(() => syncNow(false), 1500);
  },
  apikey: el => { S.settings.apiKey = el.value.trim(); save(); },
  lang: el => { S.settings.lang = el.value; S.genres = { movie: {}, tv: {} }; save(); },
  region: el => { S.settings.region = el.value; save(); },
  sortkey: el => { S.settings.sortKey = el.value; save(); },
  sortdir: el => { S.settings.sortDir = el.value; save(); },
  import: el => { const f = el.files && el.files[0]; if (f) readImport(f); el.value = ''; }
};
document.addEventListener('click', ev => {
  const a = ev.target.closest('[data-a]');
  if (!a || a.disabled) return;
  const f = A[a.dataset.a];
  if (f) f(a.dataset, a, ev);
});
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target && ev.target.id === 'tagin') { ev.preventDefault(); A.addtag(); } });
document.addEventListener('input', ev => {
  const el = ev.target.closest('[data-in]');
  if (el && IN[el.dataset.in]) IN[el.dataset.in](el);
});
window.addEventListener('hashchange', route);
function applyAccent() { document.documentElement.style.setProperty('--acc', S.settings.accent); }
applyAccent();
if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(() => { });
if (dupGroups().length) mergeDups();
route();
if (syncOn()) syncNow(true);
setTimeout(() => wpScan(false), 3000);
setTimeout(() => wpAsk(), 3500);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - wpLast > 36e5) wpScan(false);
  if (document.visibilityState === 'visible' && syncOn() && Date.now() - lastSync > 30000) syncNow(true);
});

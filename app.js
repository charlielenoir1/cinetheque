'use strict';
{
/* ---------- Données (sur le téléphone uniquement) ---------- */
const $ = s => document.querySelector(s), view = $('#view');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Stockage plein : modification non enregistrée'); return false; } };
let items = read('cine.items', {}), key = read('cine.key', ''), prefs = { type: '', sort: 'added', genre: '', ...read('cine.prefs', {}) };
const save = () => write('cine.items', items);
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const dec = n => n.toFixed(1).replace('.', ',');
const mean = a => a.reduce((s, n) => s + n, 0) / a.length;
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const kind = t => t === 'tv' ? 'Série' : 'Film';

/* ---------- Thèmes ---------- */
const themes = [['projection', 'Projection', '#000000', '#f6f3fb', '#cbb5ff'], ['technicolor', 'Technicolor', '#04343a', '#fff3df', '#ff8f6b'], ['matinee', 'Matinée', '#f3edfc', '#22143b', '#6a3cf0'], ['nuit', 'Nuit américaine', '#0d1f5c', '#f1f5ff', '#fff2b0'], ['argentique', 'Argentique', '#0e0e0e', '#f5f5f3', '#f5f5f3']];
let theme = 'projection';
function setTheme(id) {
  const t = themes.find(x => x[0] === id) || themes[0];
  theme = t[0]; document.documentElement.dataset.theme = theme;
  $('meta[name=theme-color]').content = theme === 'matinee' ? '#22143b' : t[2]; // barre d'état toujours sombre : son texte est blanc
}
setTheme(read('cine.theme', ''));

/* ---------- TMDB ---------- */
async function api(path, params = {}) {
  const u = new URL('https://api.themoviedb.org/3/' + path), headers = {};
  for (const [k, v] of Object.entries({ language: 'fr-FR', ...params })) u.searchParams.set(k, v);
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key; else u.searchParams.set('api_key', key);
  let r;
  try { r = await fetch(u, { headers, signal: AbortSignal.timeout(15000) }); } catch { throw Error('Connexion impossible. Vérifie ton accès à Internet.'); }
  if (r.status === 401) throw Error('Clé TMDB refusée. Tu peux la changer dans Bilan.');
  if (!r.ok) throw Error('TMDB ne répond pas correctement (erreur ' + r.status + ').');
  return r.json();
}
const img = (p, w) => p ? `https://image.tmdb.org/t/p/${w}${p}` : '';
const known = new Map(); // fiches vues pendant cette session, pas encore enregistrées
function brief(r, type = r.media_type) {
  const it = { id: type + '-' + r.id, type, tid: r.id, title: r.title || r.name || 'Sans titre', year: (r.release_date || r.first_air_date || '').slice(0, 4), poster: r.poster_path || '', vote: r.vote_average || 0, votes: r.vote_count || 0 };
  if (!known.get(it.id)?.full) known.set(it.id, it);
  return it;
}
const streams = new Map(); // plateformes par titre, jamais enregistrées car elles changent
function streamsOf(w) { // abonnement ou gratuit en France, sans location ni achat
  const f = w?.results?.FR || {}, m = new Map();
  for (const x of [...(f.flatrate || []), ...(f.free || []), ...(f.ads || [])]) m.set(x.provider_id, { id: x.provider_id, name: x.provider_name });
  return [...m.values()];
}
const trailers = new Map();
function trailerOf(v) { // bande-annonce avant teaser, français avant anglais, officielle avant le reste
  const pts = x => (x.type === 'Trailer' ? 8 : 0) + (x.iso_639_1 === 'fr' ? 4 : 0) + (x.official ? 1 : 0);
  return (v?.results || []).filter(x => x.site === 'YouTube' && ['Trailer', 'Teaser'].includes(x.type) && /^[\w-]{6,20}$/.test(x.key)).sort((a, b) => pts(b) - pts(a))[0] || null;
}
function trailerBtn(it) { // sans vidéo connue : recherche YouTube
  if (!trailers.has(it.id)) return '';
  const t = trailers.get(it.id), url = t ? 'https://www.youtube.com/watch?v=' + t.key : 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${it.title} ${it.year} bande annonce`);
  const label = !t ? 'Chercher la bande-annonce' : (t.type === 'Teaser' ? 'Teaser' : 'Bande-annonce') + (/vost/i.test(t.name) ? ' sous-titrée' : t.iso_639_1 === 'en' ? ' en anglais' : '');
  return `<a class="btn wide trailer" href="${esc(url)}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>${label}</a>`;
}
const rentals = new Map(); // magasins de location en France
const rentOf = w => [...new Set((w?.results?.FR?.rent || []).map(x => x.provider_name))];
async function details(id) {
  const [type, tid] = id.split('-');
  const r = await api(`${type}/${tid}`, { append_to_response: 'credits,recommendations,watch/providers,videos', include_video_language: 'fr,en,null' });
  const it = brief(r, type);
  it.full = true;
  it.genres = (r.genres || []).map(g => g.name);
  if (type === 'movie') { it.runtime = r.runtime || 0; it.coll = r.belongs_to_collection ? { id: r.belongs_to_collection.id, name: r.belongs_to_collection.name || '' } : null; }
  else {
    it.runtime = r.episode_run_time?.[0] || r.last_episode_to_air?.runtime || 0;
    it.seasons = (r.seasons || []).filter(s => s.season_number > 0 && s.air_date && s.air_date <= today()).map(s => ({ n: s.season_number, c: s.episode_count || 0 })).sort((a, b) => a.n - b.n);
    const ep = x => x?.season_number > 0 ? { s: x.season_number, e: x.episode_number, d: x.air_date || '' } : null;
    it.last = ep(r.last_episode_to_air); it.next = ep(r.next_episode_to_air); it.ended = ['Ended', 'Canceled'].includes(r.status); it.chk = Date.now();
  }
  known.set(id, it); streams.set(id, streamsOf(r['watch/providers'])); trailers.set(id, trailerOf(r.videos)); rentals.set(id, rentOf(r['watch/providers']));
  if (items[id]) { // rafraîchit la note moyenne sans toucher aux données perso
    const had = items[id].full;
    Object.assign(items[id], it);
    if (!had && type === 'tv' && items[id].status === 'seen' && !items[id].seen?.length) items[id].seen = it.seasons.map(s => s.n);
    save();
  }
  return { it, r };
}
async function complete() { // complète durée et genres des ajouts rapides
  if (!key) return;
  for (const it of Object.values(items).filter(i => !i.full).slice(0, 20)) { try { await details(it.id); } catch { return; } }
}
// Passer un titre en « vu », c'est l'avoir vu aujourd'hui. Sauf bulk : tri par glissement et notation groupée, qui rattrapent d'anciens titres.
function put(id, change, bulk) {
  const base = items[id] || { ...known.get(id), added: Date.now(), rating: 0, date: '', note: '', fav: false };
  if (!base.id) return;
  const was = base.status;
  items[id] = { ...base, ...change, mod: Date.now() };
  const it = items[id];
  if (it.status === 'seen' && was !== 'seen' && !bulk) { const l = dates({ again: [today(), ...dates(it)] }); it.date = l[0]; it.again = l.slice(1); }
  if (it.status === 'seen' && was !== 'seen') { it.added = Date.now(); if (it.type === 'tv' && (was === 'now' || !it.seen?.length)) it.seen = (it.seasons || []).map(s => s.n); }
  if (it.status === 'now' && was !== 'now' && !it.at) { // une série déjà vue reprend après sa dernière saison cochée
    const s = was === 'seen' && it.seasons?.filter(x => it.seen?.includes(x.n)).at(-1);
    it.at = s ? { s: s.n, e: s.c } : { s: it.seasons?.[0]?.n || 1, e: 0 };
  }
  save();
}
/* ---------- Séries en cours ---------- */
// date : dernier visionnage, le seul utilisé pour trier. again : les visionnages précédents.
const dates = it => [...new Set([it.date, ...(it.again || [])].filter(Boolean))].sort().reverse();
const setDates = (id, l) => { const [date = '', ...again] = dates({ again: l }); put(id, { date, again }); };
// at : dernier épisode vu. Seuls les épisodes déjà diffusés comptent.
function aired(it) {
  const lim = it.next?.d && it.next.d <= today() ? it.next : it.last;
  return (it.seasons || []).filter(s => !lim || s.n <= lim.s).map(s => ({ n: s.n, c: lim && s.n === lim.s ? Math.min(s.c || lim.e, lim.e) : s.c })).filter(s => s.c > 0);
}
function follow(it) {
  const l = aired(it), at = it.at || { s: 1, e: 0 }, cur = l.find(s => s.n === at.s);
  const done = l.reduce((n, s) => n + (s.n < at.s ? s.c : s.n === at.s ? Math.min(at.e, s.c) : 0), 0), total = l.reduce((n, s) => n + s.c, 0);
  const after = l.find(s => s.n > at.s), next = cur && at.e < cur.c ? { s: at.s, e: at.e + 1 } : after ? { s: after.n, e: 1 } : null;
  return { l, at, done, total, next };
}
const epName = x => `S${x.s} É${x.e}`;
const day = d => new Date(d + 'T00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(d.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
function followText(it) {
  const f = follow(it);
  if (!it.full) return 'Épisodes en cours de chargement';
  if (f.next) return `Prochain : ${epName(f.next)}, encore ${plural(f.total - f.done, 'épisode')}`;
  if (it.next?.d > today()) return `À jour. ${epName(it.next)} le ${day(it.next.d)}`;
  return it.ended ? 'Terminée' : 'À jour, pas de date annoncée';
}
const bar = it => { const f = follow(it); return `<span class="prog" role="img" aria-label="${f.done} sur ${f.total} épisodes"><i style="width:${f.total ? f.done / f.total * 100 : 0}%"></i></span>`; };
// log : épisodes cochés un par un, avec leur jour, pour le calendrier
function setAt(id, at, d) {
  const old = { ...items[id] };
  put(id, d ? { at, log: [...(old.log || []).filter(x => x.s !== at.s || x.e !== at.e), { d, s: at.s, e: at.e }] } : { at });
  const it = items[id], f = follow(it), back = () => { items[id] = old; save(); render(); };
  if (!f.next && f.total && it.ended) { put(id, { status: 'seen' }); render(); toast('Série terminée, rangée dans Vus', 'Annuler', back); return; }
  render(); toast(at.e ? `Vu jusqu’à ${epName(at)}` : 'Remis au début', 'Annuler', back);
}
async function refreshNow() { // nouveaux épisodes et dates, deux fois par jour au plus
  if (!key) return;
  let n = 0;
  for (const it of all('now').filter(i => !i.chk || Date.now() - i.chk > 432e5).slice(0, 30)) { try { await details(it.id); n++; } catch { break; } }
  if (n && route() === 'a-voir' && document.activeElement?.id !== 'filter') render();
}
function drop(id) {
  const old = items[id];
  delete items[id]; save(); render();
  toast(`« ${old.title} » retiré`, 'Annuler', () => { items[id] = old; save(); render(); });
}

/* ---------- Morceaux d'interface ---------- */
let toastT;
function toast(msg, label, fn) {
  const t = $('#toast'); t.textContent = '';
  t.append(Object.assign(document.createElement('span'), { textContent: msg }));
  if (label) t.append(Object.assign(document.createElement('button'), { textContent: label, onclick() { t.className = ''; fn(); } }));
  t.className = 'show'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', label ? 6000 : 3200);
}
const heart = '<svg class="fav" viewBox="0 0 24 24" aria-label="Coup de cœur"><path d="M12 21C5 15 2 12 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-3 7-10 13z"/></svg>';
const poster = (it, w = 'w342', now) => `<div class="poster">${esc(it.title)}${it.poster ? `<img ${now === true ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" alt="" src="${esc(img(it.poster, w))}">` : ''}${items[it.id]?.fav ? heart : ''}</div>`;
const pub = it => it.votes ? dec(it.vote) : '–';
const card = (it, now) => `<a class="card" href="#${esc(it.id)}">${poster(it, 'w342', now)}<b>${esc(it.title)}</b><span class="notes">${items[it.id]?.rating ? `<span class="mine" aria-label="Ma note">${items[it.id].rating}</span>` : ''}<span>${it.votes ? 'public ' + pub(it) : esc(it.year)}</span></span></a>`;
const row = it => { const s = items[it.id]?.status === 'seen'; return `<div class="row"><a href="#${esc(it.id)}">${poster(it, 'w185')}<div><strong>${esc(it.title)}</strong><span class="soft small">${kind(it.type)}${it.year ? ', ' + esc(it.year) : ''}<br>Public ${pub(it)}</span></div></a><button class="btn" data-act="quick" data-id="${esc(it.id)}" aria-pressed="${s}" aria-label="${esc(it.title)} : déjà vu">Vu</button></div>`; };
const screenArt = `<svg viewBox="0 0 420 270" aria-hidden="true"><rect width="420" height="270" rx="14" fill="var(--seat)"/><path d="M70 28h280v128H70z" fill="#f6f3fb"/><path d="M210 156 70 28h280z" fill="var(--hot)" opacity=".35"/><path d="M0 14A14 14 0 0 1 14 0h70c4 70-12 130-46 172L0 190zM420 14a14 14 0 0 0-14-14h-70c-4 70 12 130 46 172l38 18z" fill="var(--hot)"/><path d="M22 0h16c2 70-8 125-26 176L0 183v-20C16 110 22 60 22 0zM60 0h12c2 64-10 116-34 158 16-48 22-100 22-158zM398 0h-16c-2 70 8 125 26 176l12 7v-20C404 110 398 60 398 0zM360 0h-12c-2 64 10 116 34 158-16-48-22-100-22-158z" fill="var(--fold)"/>${[0, 1, 2, 3, 4, 5].map(i => `<path d="M${22 + i * 64} 222v-22q0-14 14-14h28q14 0 14 14v22z" fill="var(--seat2)"/>`).join('')}${[0, 1, 2, 3, 4, 5, 6].map(i => `<path d="M${-12 + i * 64} 270v-34q0-16 16-16h28q16 0 16 16v34z" fill="${i === 3 ? 'var(--hot)' : 'var(--back)'}"/>`).join('')}</svg>`;
const calIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v14H4zM4 10.5h16M8.5 3v5M15.5 3v5"/></svg>';
const segs = () => `<div class="seg">${[['', 'Tout'], ['movie', 'Films'], ['tv', 'Séries']].map(([v, l]) => `<button data-act="type" data-v="${v}" aria-pressed="${prefs.type === v}">${l}</button>`).join('')}</div>`;

/* ---------- Pages ---------- */
let people = [], filter = '', query = '', page = 1, found = [], more = false, seq = 0;
const sorts = {
  added: ['Ajout récent', (a, b) => b.added - a.added],
  date: ['Vu récemment', (a, b) => (b.date || '').localeCompare(a.date || '') || b.added - a.added],
  rating: ['Ma note', (a, b) => (b.rating || 0) - (a.rating || 0) || b.vote - a.vote],
  vote: ['Note du public', (a, b) => b.vote - a.vote],
  title: ['Titre', (a, b) => a.title.localeCompare(b.title, 'fr')],
  year: ['Année de sortie', (a, b) => (b.year || '').localeCompare(a.year || '')],
};
const all = status => Object.values(items).filter(i => i.status === status);
function library(status) {
  const list = all(status), seen = status === 'seen';
  const now = seen ? [] : all('now').sort((a, b) => !!follow(b).next - !!follow(a).next || (b.mod || 0) - (a.mod || 0));
  const nowHtml = now.length ? `<header class="top"><h1>En cours</h1><span class="soft">${plural(now.length, 'série')}</span></header>${now.map(i => { const f = follow(i); return `<div class="row now"><a href="#${esc(i.id)}">${poster(i, 'w185')}<div><strong>${esc(i.title)}</strong><span class="soft small">${esc(followText(i))}</span>${bar(i)}</div></a>${f.next ? `<button class="btn hot" data-act="ep" data-id="${esc(i.id)}" aria-label="${esc(i.title)} : ${epName(f.next)} vu">${epName(f.next)} vu</button>` : ''}</div>`; }).join('')}<div class="gap"></div>` : '';
  if (!list.length && now.length) { view.innerHTML = nowHtml + '<header class="top"><h1>À voir</h1></header><p class="soft" style="margin-bottom:16px">Rien au programme pour l’instant.</p><a class="btn" href="#chercher">Chercher un titre</a>'; return; }
  if (!list.length) {
    view.innerHTML = `<div class="empty">${screenArt}<h1>${seen ? 'La séance commence' : 'Rien au programme'}</h1><p>${seen ? 'Fais défiler les titres connus et garde ceux que tu as déjà vus.' : 'Garde ici les films et séries que tu veux voir plus tard.'}</p><a class="btn hot" href="#${seen ? 'swipe">Trier en glissant les affiches' : 'chercher">Chercher un titre'}</a>${seen ? '<p class="small"><a href="#bilan">J’ai déjà une sauvegarde</a></p>' : ''}</div>`;
    return;
  }
  const genres = [...new Set(list.flatMap(i => i.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  const g = genres.includes(prefs.genre) ? prefs.genre : '';
  const remind = seen && needSave() ? `<div class="remind"><p><strong>Pense à sauvegarder</strong><br>${savedText()}</p><div class="two"><button class="btn hot" data-act="export">Sauvegarder</button><button class="btn" data-act="snooze">Plus tard</button></div></div>` : '';
  view.innerHTML = `${remind}${nowHtml}<header class="top"><h1>${seen ? 'Déjà vus' : 'À voir'}</h1><span class="soft" id="count"></span>${seen ? `<a class="calbtn" href="#calendrier" aria-label="Calendrier">${calIcon}</a>` : ''}</header>
  <div class="tools"><input class="field" id="filter" type="search" placeholder="Filtrer par titre" aria-label="Filtrer par titre" value="${esc(filter)}">${segs()}
  <div class="two"><select class="field" id="sort" aria-label="Trier par">${Object.entries(sorts).map(([k, [l]]) => `<option value="${k}"${k === prefs.sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
  <select class="field" id="genre" aria-label="Genre"><option value="">Tous les genres</option>${genres.map(x => `<option${x === g ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></div></div><div id="list"></div>`;
  fill(status, g);
}
function fill(status, g = $('#genre').value) {
  const l = all(status).filter(i => (!prefs.type || i.type === prefs.type) && (!g || i.genres?.includes(g)) && fold(i.title).includes(fold(filter.trim()))).sort((sorts[prefs.sort] || sorts.added)[1]);
  $('#count').textContent = plural(l.length, 'titre');
  $('#list').innerHTML = l.length ? `<div class="grid">${l.map((x, i) => card(x, i < 9)).join('')}</div>` : '<p class="soft">Aucun titre ne correspond à ces filtres.</p>';
}
const keyForm = () => `<form id="keyform"><label for="key">Clé API TMDB</label><input class="field" id="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="Colle ta clé ici"><p class="soft small" style="margin:8px 0 14px">Gratuite : crée un compte sur <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org</a>, puis Paramètres, API. Elle reste sur ce téléphone.</p><button class="btn hot wide">Enregistrer la clé</button></form>`;
function search() {
  if (!key) { view.innerHTML = `<div class="empty">${screenArt}<h1>Branche le catalogue</h1><p>Les affiches et les notes du public viennent de TMDB. Il faut une clé, une seule fois.</p></div>${keyForm()}`; return; }
  view.innerHTML = `<header class="top"><h1>Chercher</h1></header><div class="tools"><input class="field" id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="Film, série, acteur, réalisateur" aria-label="Film, série, acteur ou réalisateur" value="${esc(query)}"><a class="btn hot wide" href="#swipe">Trier en glissant les affiches</a></div><div id="foryou"></div><div id="list"></div>`;
  fyStrip();
  if (found.length || people.length) results(); else run();
}
function results() {
  const l = $('#list'); if (!l || route() !== 'chercher') return;
  l.innerHTML = `${query.trim() ? (people.length ? `<h2 style="margin-top:0">Personnes</h2><div class="scroller">${people.map(p => face(p, jobName(p.known_for_department))).join('')}</div>${found.length ? '<h2>Films et séries</h2>' : ''}` : '') : '<h2 style="margin-top:0">Tendances de la semaine</h2>'}${found.map(row).join('') || (people.length && query.trim() ? '' : '<p class="soft">Aucun résultat. Essaie le titre original.</p>')}${more ? '<button class="btn wide" data-act="more">Plus de résultats</button>' : ''}`;
}
async function run(next) {
  const me = ++seq, q = query.trim();
  page = next ? page + 1 : 1;
  if (!next) { found = []; if ($('#list')) $('#list').innerHTML = '<p class="soft">Chargement…</p>'; }
  try {
    const r = await (q ? api('search/multi', { query: q, page, include_adult: 'false' }) : api('trending/all/week', { page }));
    if (me !== seq) return;
    if (!next) people = q ? r.results.filter(x => x.media_type === 'person').slice(0, 8) : [];
    const ids = new Set(found.map(i => i.id));
    found = found.concat(r.results.filter(x => x.media_type === 'movie' || x.media_type === 'tv').map(x => brief(x)).filter(i => !ids.has(i.id)));
    more = page < r.total_pages; results();
  } catch (e) {
    if (me !== seq) return;
    if (next) { page--; return toast(e.message); }
    if ($('#list') && route() === 'chercher') $('#list').innerHTML = `<p class="soft">${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button>`;
  }
}
const loaded = new Map();
async function detail(id) {
  const base = items[id] || known.get(id);
  if (loaded.has(id)) return sheet(id);
  if (base) sheet(id); else view.innerHTML = '<p class="soft">Chargement…</p>';
  if (!key) { if (!base) location.hash = 'chercher'; return; }
  try {
    const { r } = await details(id);
    loaded.set(id, r);
    if (route() === id) { const n = $('#note'), typing = n && document.activeElement === n; if (!typing) sheet(id); }
  } catch (e) {
    if (route() !== id) return;
    if (base) toast(e.message);
    else view.innerHTML = `<p>${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button> <a class="btn" href="#chercher">Retour</a>`;
  }
}
function sheet(id) {
  const it = items[id] || known.get(id), r = loaded.get(id), s = it.status === 'seen', now = it.status === 'now', f = now && follow(it);
  const names = l => l.map(p => `<a href="#person-${+p.id}">${esc(p.name)}</a>`).join(', ');
  const makers = r ? (it.type === 'tv' ? r.created_by || [] : (r.credits?.crew || []).filter(c => c.job === 'Director')) : [];
  const cast = r?.credits?.cast?.slice(0, 15) || [];
  const recs = (r?.recommendations?.results || []).filter(x => x.poster_path).slice(0, 12).map(x => brief(x, x.media_type || it.type));
  const len = it.type === 'tv' ? (it.seasons?.length ? plural(it.seasons.length, 'saison') : '') : it.runtime ? `${Math.floor(it.runtime / 60)} h ${String(it.runtime % 60).padStart(2, '0')}` : '';
  view.innerHTML = `<div class="hero"><button class="back" data-act="back" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="m15 4-8 8 8 8"/></svg></button>${r?.backdrop_path ? `<img alt="" src="${esc(img(r.backdrop_path, 'w780'))}">` : ''}</div>
  <div class="head">${poster(it)}<div><h1>${esc(it.title)}</h1><p class="soft small">${[kind(it.type), esc(it.year), len].filter(Boolean).join(', ')}</p></div></div>
  <div class="score"><div><span class="big">${it.rating || '–'}</span> <span class="soft">/ 10</span><br>Ma note</div><div><span class="big">${pub(it)}</span> <span class="soft">/ 10</span><br>Public<span class="soft small"> ${it.votes ? `(${it.votes.toLocaleString('fr-FR')} votes)` : ''}</span></div></div>
  <div class="acts${it.type === 'tv' ? ' four' : ''}"><button class="btn" data-act="seen" aria-pressed="${s}">Déjà vu</button>${it.type === 'tv' ? `<button class="btn" data-act="now" aria-pressed="${now}">En cours</button>` : ''}<button class="btn" data-act="watch" aria-pressed="${it.status === 'watch'}">À voir</button><button class="btn" data-act="fav" aria-pressed="${!!it.fav}" aria-label="Coup de cœur"><svg viewBox="0 0 24 24"><path d="M12 21C5 15 2 12 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-3 7-10 13z"/></svg></button></div>
  ${trailerBtn(it)}
  ${now ? `<h2>Où j’en suis</h2><p class="soft">${esc(followText(it))}</p>${bar(it)}${f.next ? `<button class="btn hot wide" data-act="ep" data-id="${esc(id)}">${epName(f.next)} vu</button>` : ''}${f.l.length ? `<div class="two" style="margin-top:10px"><select class="field" id="atS" aria-label="Saison">${f.l.map(x => `<option value="${x.n}"${x.n === f.at.s ? ' selected' : ''}>Saison ${x.n}</option>`).join('')}</select><select class="field" id="atE" aria-label="Dernier épisode vu">${Array.from({ length: (f.l.find(x => x.n === f.at.s)?.c || 0) + 1 }, (_, i) => `<option value="${i}"${i === f.at.e ? ' selected' : ''}>${i ? 'Épisode ' + i + ' vu' : 'Pas commencée'}</option>`).join('')}</select></div>` : ''}` : ''}
  <h2>Noter</h2><div class="seats" role="group" aria-label="Ma note sur 10">${Array.from({ length: 10 }, (_, i) => `<button data-act="rate" data-v="${i + 1}" class="${i < (it.rating || 0) ? 'on' : ''}" aria-pressed="${it.rating === i + 1}">${i + 1}</button>`).join('')}</div>${groupBtn(it) ? `<div style="margin-top:12px">${groupBtn(it)}</div>` : ''}
  ${s ? `${it.seasons?.length ? `<h2>Saisons vues</h2><div class="chips">${it.seasons.map(x => `<button data-act="season" data-v="${x.n}" aria-pressed="${!!it.seen?.includes(x.n)}" aria-label="Saison ${x.n}${it.seen?.includes(x.n) && it.sr?.[x.n] ? ', note ' + it.sr[x.n] : ''}">S${x.n}${it.seen?.includes(x.n) && it.sr?.[x.n] ? `<span class="snote">${it.sr[x.n]}</span>` : ''}</button>`).join('')}</div>` : ''}
  <label for="date">Vu le</label><div id="drows"></div><div class="two"><button class="btn" data-act="today"></button><button class="btn" data-act="dadd">Autre date</button></div>` : ''}
  ${s || now ? `<label for="note">Mon avis</label><textarea class="field" id="note" placeholder="Ce que j’en ai pensé">${esc(it.note)}</textarea>` : ''}
  ${r?.overview ? `<h2>Synopsis</h2><p>${esc(r.overview)}</p>` : ''}
  <div class="facts">${it.genres?.length ? `<p><span class="soft">Genres</span> ${esc(it.genres.join(', '))}</p>` : ''}${makers.length ? `<p><span class="soft">${it.type === 'tv' ? 'Création' : 'Réalisation'}</span> ${names(makers)}</p>` : ''}${r ? `<p><span class="soft">En streaming</span> ${esc((streams.get(id) || []).slice(0, 6).map(x => x.name).join(', ')) || 'rien trouvé en France'} <span class="soft small">(source JustWatch)</span></p>${rentals.get(id)?.length ? `<p><span class="soft">À louer</span> ${esc(rentals.get(id).slice(0, 5).join(', '))}</p>` : ''}` : ''}</div>
  ${cast.length ? `<h2>Distribution</h2><div class="scroller">${cast.map(p => face(p, p.character)).join('')}</div>` : ''}
  ${recs.length ? `<h2>Dans le même esprit</h2><div class="scroller">${recs.map(card).join('')}</div>` : ''}`;
  if (s) { dl = dates(it); drawDates(); }
}
let dl = []; // dates affichées sur la fiche, dans l'ordre des lignes ; une ligne vide attend sa date
function drawDates() {
  if (!dl.length) dl = [''];
  $('#drows').innerHTML = dl.map((d, i) => `<div class="drow"><input class="field" type="date" id="date${i || ''}" data-i="${i}" max="${today()}" value="${esc(d)}" aria-label="${i ? 'Autre visionnage' : 'Vu le'}"><button class="btn" data-act="ddel" data-v="${i}" aria-label="Retirer cette date">×</button></div>`).join('');
  dateText();
}
function dateText() { // sans redessiner les champs : le sélecteur de date resterait fermé sur iPhone
  const n = dates({ again: dl }).length;
  view.querySelector('label[for=date]').textContent = n > 1 ? `Vu ${n} fois` : 'Vu le';
  view.querySelector('[data-act=today]').textContent = n ? 'Revu aujourd’hui' : 'Aujourd’hui';
  $('#drows').classList.toggle('none', dl.length === 1 && !dl[0]);
}
// épisodes vus : jusqu'où j'en suis pour une série en cours, saisons cochées sinon
const episodes = i => i.type !== 'tv' ? 0 : i.status === 'now' ? follow(i).done : aired(i).filter(s => i.seen?.includes(s.n)).reduce((n, s) => n + s.c, 0);
const minutes = i => (i.runtime || 0) * (i.type === 'movie' ? Math.max(1, dates(i).length) : episodes(i)); // un film revu compte à chaque fois
let filling = false;
function stats() {
  const has = t => Object.values(items).some(i => i.type === t && ['seen', 'now'].includes(i.status));
  const tv = prefs.bilan ? prefs.bilan === 'tv' : !has('movie') && has('tv'), type = tv ? 'tv' : 'movie';
  const l = all('seen').filter(i => i.type === type), now = all('now').filter(i => i.type === type), both = l.filter(i => i.rating && i.votes), rated = l.filter(i => i.rating);
  const nb = n => n.toLocaleString('fr-FR'), fig = (n, t) => `<div><span class="big">${n}</span><br>${t}</div>`;
  let h = `<header class="top"><h1>Bilan</h1></header><div class="seg" role="group" aria-label="Bilan des">${[['movie', 'Films'], ['tv', 'Séries']].map(([v, t]) => `<button data-act="bilan" data-v="${v}" aria-pressed="${v === type}">${t}</button>`).join('')}</div>`;
  if (l.length || now.length) {
    const mine = [...l, ...now], hours = Math.round(mine.reduce((n, i) => n + minutes(i), 0) / 60), eps = mine.reduce((n, i) => n + episodes(i), 0), gap = both.length ? mean(both.map(i => i.rating - i.vote)) : 0;
    const wait = tv ? mine.filter(i => !i.full).length : 0;
    h += `<div class="figs">${tv ? `<div class="lead"><span class="big">${nb(eps)}</span><br>${eps > 1 ? 'épisodes vus' : 'épisode vu'}${hours ? `, environ ${nb(hours)} h` : ''}</div>${fig(l.length, l.length > 1 ? 'séries vues' : 'série vue')}${fig(now.length, 'en cours')}`
      : `<div class="lead"><span class="big">${nb(hours)} h</span><br>de films, environ</div>${fig(l.length, l.length > 1 ? 'films vus' : 'film vu')}`}
    ${rated.length ? fig(dec(mean(rated.map(i => i.rating))), 'ma moyenne') : ''}${both.length ? fig(dec(mean(both.map(i => i.vote))), 'le public, mêmes titres') : ''}</div>
    ${wait ? `<p class="soft small again">Compte incomplet : il manque les épisodes de ${plural(wait, 'série')}, ajoutés dès que leur fiche est chargée.</p>` : ''}`;
    h += `<a class="btn wide again" href="#calendrier">${calIcon} Calendrier</a>`;
    if (rated.length) {
      const c = Array.from({ length: 10 }, (_, i) => rated.filter(x => x.rating === i + 1).length), m = Math.max(...c);
      h += `<h2>Mes notes</h2><div class="hist">${c.map((n, i) => { const t = `${n || ''}<i style="height:${n / m * 120}px"></i><span class="soft">${i + 1}</span>`; return n ? `<a href="#liste-${type}-note-${i + 1}" aria-label="Note ${i + 1} : ${plural(n, 'titre')}">${t}</a>` : `<div>${t}</div>`; }).join('')}</div><p class="soft small again">Touche une note, un genre ou une année pour voir les titres.</p>`;
    }
    const bars = (t, sort, pairs) => { const m = Math.max(...pairs.map(p => p[1])); return pairs.length ? `${t ? `<h2>${t}</h2>` : ''}<div class="bars">${pairs.map(([k, n, id]) => `<a href="#${id ? esc(id) : `liste-${type}-${sort}-${esc(encodeURIComponent(k))}`}"><span>${esc(k)}</span><i style="width:${n / m * 100}%"></i><span>${n}</span></a>`).join('')}</div>` : ''; };
    const tally = a => Object.entries(a.reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {}));
    const long = mine.map(i => [i.title, episodes(i), i.id]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
    h += bars('Épisodes vus par série', '', long.slice(0, 8));
    if (long.length > 8) h += `<details class="bio"><summary>Les ${long.length - 8} autres séries</summary>${bars('', '', long.slice(8))}</details>`;
    h += bars(tv ? 'Les plus revues' : 'Les plus revus', '', l.map(i => [i.title, dates(i).length, i.id]).filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 8));
    h += bars('Genres les plus vus', 'genre', tally(l.flatMap(i => i.genres || [])).sort((a, b) => b[1] - a[1]).slice(0, 6));
    h += bars(tv ? 'Vues par année' : 'Vus par année', 'an', tally(l.flatMap(i => [...new Set(dates(i).map(d => d.slice(0, 4)))])).sort((a, b) => b[0] - a[0]).slice(0, 8));
    const off = both.map(i => [i, i.rating - i.vote]).filter(x => Math.abs(x[1]) >= 1.5).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10);
    if (off.length) h += `<h2>En désaccord avec le public</h2><p class="soft" style="margin-bottom:12px">${Math.abs(gap) < .05 ? 'En moyenne, mes notes collent à celles du public.' : `En moyenne, je note ${dec(Math.abs(gap))} point ${gap > 0 ? 'au-dessus' : 'en dessous'} du public.`}</p><div class="scroller">${off.map(x => card(x[0])).join('')}</div>`;
  } else h += `<p class="soft" style="margin-top:20px">Les chiffres apparaîtront après ${tv ? 'la première série marquée comme vue ou en cours' : 'le premier film marqué comme vu'}.</p>`;
  h += `<h2>Thème</h2><div class="themes" role="group" aria-label="Thème">${themes.map(([id, l, b, i, c]) => `<button data-act="theme" data-v="${id}" aria-pressed="${id === theme}" style="--b:${b};--i:${i};--h:${c}">${l}</button>`).join('')}</div>`;
  h += `<h2>Sauvegarde</h2><p class="soft" style="margin-bottom:14px">Ta collection, tes notes et tes réglages n’existent que sur ce téléphone. Le fichier contient tout, sauf ta clé TMDB.</p><p style="margin-bottom:14px">${savedText()}</p><div class="stack"><button class="btn hot" data-act="export">Sauvegarder maintenant</button><button class="btn" data-act="import">Importer une sauvegarde</button><input type="file" id="file" accept=".json,application/json" hidden></div>
  <h2>Mon prénom</h2><input class="field" id="myname" aria-label="Mon prénom" maxlength="24" autocomplete="given-name" value="${esc(name)}">
  <h2>Catalogue</h2>${key ? '<p style="margin-bottom:14px">Clé TMDB enregistrée.</p><button class="btn wide" data-act="unkey">Changer de clé</button>' : keyForm()}
  <p class="soft small" style="margin-top:28px">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  view.innerHTML = h;
  const left = () => Object.values(items).filter(i => i.type === 'tv' && ['seen', 'now'].includes(i.status) && !i.full).length, before = left();
  if (tv && before && !filling) { filling = true; complete().then(() => { filling = false; if (route() === 'bilan' && left() < before && document.activeElement?.id !== 'myname') stats(); }); }
}

// Titres derrière une barre du bilan : #liste-movie-note-8, #liste-tv-genre-Drame, #liste-movie-an-2026
function statList(r) {
  const [, type, sort, raw] = r.match(/^liste-(movie|tv)-(note|genre|an)-(.+)$/), tv = type === 'tv';
  let v = raw; try { v = decodeURIComponent(raw); } catch {}
  const test = { note: i => i.rating === +v, genre: i => (i.genres || []).includes(v), an: i => dates(i).some(d => d.slice(0, 4) === v) }[sort];
  const l = all('seen').filter(i => i.type === type && test(i)).sort((a, b) => sort === 'an' ? dates(b).find(d => d.slice(0, 4) === v).localeCompare(dates(a).find(d => d.slice(0, 4) === v)) : (b.rating || 0) - (a.rating || 0) || a.title.localeCompare(b.title, 'fr'));
  view.innerHTML = `<header class="top"><h1>${sort === 'note' ? `${tv ? 'Notées' : 'Notés'} ${esc(v)} / 10` : sort === 'an' ? `${tv ? 'Vues' : 'Vus'} en ${esc(v)}` : esc(v)}</h1><button class="btn" data-act="back">Retour</button></header><p class="soft" style="margin-bottom:16px">${l.length ? plural(l.length, tv ? 'série' : 'film') : 'Aucun titre ici pour le moment.'}</p><div class="grid">${l.map(card).join('')}</div>`;
}

/* ---------- Calendrier ---------- */
// Un titre apparaît à sa date « Vu le », un épisode au jour où il a été coché.
let calM = '', calD = '', calAdd = false, calQ = '';
function calDays() {
  const m = new Map(), at = (d, it) => { if (!m.has(d)) m.set(d, new Map()); const l = m.get(d); if (!l.has(it.id)) l.set(it.id, { it, eps: [], whole: false }); return l.get(it.id); };
  for (const it of Object.values(items)) {
    if (it.status === 'watch') continue;
    if (it.status === 'seen') dates(it).forEach((d, i, l) => { const x = at(d, it); x.whole = true; x.again = i < l.length - 1; });
    for (const x of it.log || []) at(x.d, it).eps.push(x);
  }
  return m;
}
const calCount = l => {
  const films = l.filter(x => x.it.type === 'movie').length, whole = l.filter(x => x.it.type === 'tv' && x.whole && !x.eps.length).length, eps = l.reduce((n, x) => n + x.eps.length, 0);
  return [films && plural(films, 'film'), whole && plural(whole, 'série'), eps && plural(eps, 'épisode')].filter(Boolean).join(', ');
};
const monthName = m => { const t = new Date(m + '-01T00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); };
const shift = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
function calendar() {
  const now = today(), days = calDays();
  calM ||= now.slice(0, 7); calD ||= now;
  const months = [...new Set([calM, now.slice(0, 7), ...[...days.keys()].map(d => d.slice(0, 7))])].sort().reverse();
  const lead = (new Date(calM + '-01T00:00').getDay() + 6) % 7, len = new Date(+calM.slice(0, 4), +calM.slice(5), 0).getDate(), all = [...days].filter(([d]) => d.startsWith(calM)).flatMap(([, l]) => [...l.values()]);
  const cells = Array.from({ length: len }, (_, i) => {
    const d = `${calM}-${String(i + 1).padStart(2, '0')}`, l = [...(days.get(d)?.values() || [])], pic = l.find(x => x.it.poster);
    return `<button data-act="cday" data-v="${d}" aria-pressed="${d === calD}"${d === now ? ' aria-current="date"' : ''}${d > now ? ' disabled' : ''} class="${l.length ? 'has' : ''}" aria-label="${day(d)}${l.length ? ' : ' + calCount(l) : ''}">${pic ? `<img decoding="async" alt="" src="${esc(img(pic.it.poster, 'w154'))}">` : ''}<span>${i + 1}</span>${l.length > 1 ? `<i>${l.length}</i>` : ''}</button>`;
  }).join('');
  const undated = Object.values(items).filter(i => i.status === 'seen' && !i.date && !i.log?.length).length;
  view.innerHTML = `<header class="top"><h1>Calendrier</h1><button class="btn" data-act="back">Retour</button></header>
  <div class="month"><button class="btn" data-act="cmonth" data-v="-1" aria-label="Mois précédent">‹</button><select class="field" id="calm" aria-label="Mois">${months.map(m => `<option value="${m}"${m === calM ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select><button class="btn" data-act="cmonth" data-v="1" aria-label="Mois suivant"${calM >= now.slice(0, 7) ? ' disabled' : ''}>›</button></div>
  <p class="soft calsum">${calCount(all) || 'Rien de daté ce mois-ci'}</p>
  <div class="cal"><b>L</b><b>M</b><b>M</b><b>J</b><b>V</b><b>S</b><b>D</b>${lead ? `<u style="grid-column:span ${lead}"></u>` : ''}${cells}</div><div id="calday"></div>
  ${undated ? `<p class="soft small" style="margin-top:28px">${undated > 1 ? `${undated} titres vus n’ont` : '1 titre vu n’a'} pas encore de date. Choisis un jour pour les y ranger, ou remplis « Vu le » sur leur fiche.</p>` : ''}`;
  calDay();
}
function calDay() {
  const box = $('#calday');
  if (!calD.startsWith(calM)) { box.innerHTML = '<p class="soft" style="margin-top:22px">Touche un jour pour voir ce que tu as regardé.</p>'; return; }
  const l = [...(calDays().get(calD)?.values() || [])], t = new Date(calD + 'T00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const what = x => x.it.type === 'movie' ? (x.again ? 'Film, revu' : 'Film') : x.eps.length ? x.eps.sort((a, b) => a.s - b.s || a.e - b.e).map(epName).join(', ') : x.again ? 'Série, revue' : 'Série terminée';
  box.innerHTML = `<h2>${t[0].toUpperCase() + t.slice(1)}</h2>${l.map(x => `<div class="row"><a href="#${esc(x.it.id)}">${poster(x.it, 'w185')}<div><strong>${esc(x.it.title)}</strong><span class="soft small">${what(x)}</span></div></a>${x.it.rating ? `<span class="mine" aria-label="Ma note">${x.it.rating}</span>` : ''}</div>`).join('') || '<p class="soft">Rien de noté ce jour-là.</p>'}
  ${calAdd ? `<div class="caladd"><input class="field" id="calq" type="search" autocomplete="off" placeholder="Un titre déjà vu" aria-label="Chercher un titre déjà vu" value="${esc(calQ)}"><div id="calres"></div><button class="btn wide" data-act="cadd">Fermer</button></div>` : '<button class="btn wide again" data-act="cadd">Ajouter un titre à ce jour</button>'}`;
  if (calAdd) calFind();
}
function calFind() {
  const l = Object.values(items).filter(i => i.status === 'seen' && !dates(i).includes(calD) && fold(i.title).includes(fold(calQ.trim()))).sort((a, b) => !!a.date - !!b.date || b.added - a.added); // sans date d'abord
  $('#calres').innerHTML = (l.slice(0, 20).map(i => `<div class="row"><a href="#${esc(i.id)}">${poster(i, 'w185')}<div><strong>${esc(i.title)}</strong><span class="soft small">${kind(i.type)}${i.year ? ', ' + esc(i.year) : ''}${i.date ? `<br>Vu le ${day(i.date)}` : ''}</span></div></a><button class="btn" data-act="cput" data-id="${esc(i.id)}" aria-label="Ajouter ${esc(i.title)}">Ajouter</button></div>`).join('') || `<p class="soft">Aucun titre vu${calQ.trim() ? ' à ce nom' : ' à ajouter'}. S’il n’est pas dans ta collection, <a href="#chercher">ajoute-le d’abord</a>.</p>`) + (l.length > 20 ? `<p class="soft small">Et ${l.length - 20} autres : tape un nom pour les trouver.</p>` : '');
}

/* ---------- Tri par glissement ---------- */
// Titres les plus connus d'abord. Les titres passés et la page atteinte sont mémorisés.
let skipped = new Set(read('cine.skip', [])), reached = read('cine.deck', {}), deck = [], deckPage = 0, deckEnd = false, deckSeq = 0, past = [], tally = 0, loading = false;
const deckKey = () => [prefs.dtype || '', prefs.decade || '', prefs.country || ''].join('|');
const fresh = i => !items[i.id] && !skipped.has(i.id);
function swipe() {
  if (!key) { search(); return; }
  const opt = (l, cur) => l.map(([v, t]) => `<option value="${v}"${v === (cur || '') ? ' selected' : ''}>${t}</option>`).join('');
  view.innerHTML = `<header class="top"><h1>Déjà vu ?</h1><span class="soft" id="tally"></span></header>
  <div class="tools"><div class="three"><select class="field" id="dtype" aria-label="Type">${opt([['', 'Tout'], ['movie', 'Films'], ['tv', 'Séries']], prefs.dtype)}</select>
  <select class="field" id="decade" aria-label="Époque">${opt([['', 'Époque'], ...[2020, 2010, 2000, 1990, 1980, 1970].map(d => [String(d), 'Années ' + d]), ['old', 'Avant 1970']], prefs.decade)}</select>
  <select class="field" id="country" aria-label="Pays">${opt([['', 'Pays'], ['FR', 'France'], ['US', 'États-Unis'], ['GB', 'Royaume-Uni'], ['JP', 'Japon'], ['KR', 'Corée']], prefs.country)}</select></div></div>
  <div id="deck"></div>`;
  if (!deckPage) startDeck(); else drawDeck();
}
function startDeck() { deckSeq++; loading = false; deck = []; deckEnd = false; deckPage = Math.max(0, (reached[deckKey()] || 1) - 1); drawDeck(); }
async function loadDeck() {
  if (loading || deckEnd) return;
  loading = true;
  const me = deckSeq, d = prefs.decade, types = prefs.dtype ? [prefs.dtype] : ['movie', 'tv'];
  try {
    for (let n = 0; n < 8 && !deckEnd && deck.filter(fresh).length < 8; n++) {
      const pg = deckPage + 1;
      const rs = await Promise.all(types.map(t => {
        const f = t === 'tv' ? 'first_air_date' : 'primary_release_date', q = { sort_by: 'vote_count.desc', include_adult: 'false', page: pg };
        if (d === 'old') q[f + '.lte'] = '1969-12-31'; else if (d) { q[f + '.gte'] = d + '-01-01'; q[f + '.lte'] = +d + 9 + '-12-31'; }
        if (prefs.country) q.with_origin_country = prefs.country;
        return api('discover/' + t, q);
      }));
      if (me !== deckSeq) return;
      const lists = rs.map((r, i) => r.results.map(x => ({ ...brief(x, types[i]), pg }))), have = new Set(deck.map(i => i.id));
      for (let i = 0; i < 20; i++) for (const l of lists) if (l[i] && !have.has(l[i].id)) deck.push(l[i]);
      deckPage = pg; deckEnd = rs.every(r => pg >= Math.min(r.total_pages, 500));
    }
    loading = false; drawDeck();
  } catch (e) {
    if (me !== deckSeq) return;
    loading = false;
    if (route() === 'swipe' && !deck.some(fresh)) $('#deck').innerHTML = `<p class="soft">${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button>`;
  }
}
const asked = new Set(); // fiches déjà demandées pour les cartes du dessus
function groupSlot() { const g = $('#grp'), it = deck[0] && known.get(deck[0].id); if (g && it) g.innerHTML = groupBtn(it); }
function drawDeck() {
  const box = $('#deck'); if (!box || route() !== 'swipe') return;
  deck = deck.filter(fresh);
  $('#tally').textContent = tally ? plural(tally, 'ajout') : '';
  for (const c of deck.slice(0, 2)) if (!known.get(c.id)?.full && !asked.has(c.id)) { asked.add(c.id); details(c.id).then(() => { if (deck[0]?.id === c.id) groupSlot(); }, () => asked.delete(c.id)); }
  const undo = `<button class="btn" data-act="undo" ${past.length ? '' : 'disabled'} aria-label="Annuler le dernier geste"><svg viewBox="0 0 24 24"><path d="M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12h-3"/></svg></button>`;
  const it = deck[0], next = deck[1];
  if (it) {
    if (box.dataset.id !== it.id || !box.querySelector('.swipe')) {
      box.innerHTML = `<div class="pile">${next ? `<div class="under">${poster(next, 'w500')}</div>` : ''}<div class="swipe" tabindex="0" role="group" aria-label="${esc(it.title)}">${poster(it, 'w500')}<span class="tag yes">Déjà vu</span><span class="tag no">Pas vu</span><span class="tag later">À voir</span></div></div>
      <p class="cap"><strong>${esc(it.title)}</strong><span class="soft small">${kind(it.type)}${it.year ? ', ' + esc(it.year) : ''}, public ${pub(it)}</span></p>
      <div class="pick">${undo}<button class="btn" data-act="swno">Pas vu</button><button class="btn" data-act="swlater">À voir</button><button class="btn hot" data-act="swyes">Déjà vu</button></div>
      <p class="soft small rate">${it.type === 'tv' ? 'Vue, et je note toute la série :' : 'Vu, et je note directement :'}</p><div class="seats" role="group" aria-label="Déjà vu, avec ma note sur 10">${Array.from({ length: 10 }, (_, i) => `<button data-act="swrate" data-v="${i + 1}">${i + 1}</button>`).join('')}</div><div id="grp"></div>`;
      groupSlot();
      box.dataset.id = it.id; drag(box.querySelector('.swipe'));
    }
    if (deck.length < 6) loadDeck();
  } else {
    box.dataset.id = '';
    if (!deckEnd) { box.innerHTML = '<p class="soft">Chargement…</p>'; loadDeck(); }
    else box.innerHTML = `<h2 style="margin-top:0">Tout est trié</h2><p class="soft" style="margin-bottom:16px">Change d’époque ou de pays pour voir d’autres titres.</p><div class="stack"><button class="btn" data-act="reskip">Revoir les titres « pas vu »</button><button class="btn" data-act="undo" ${past.length ? '' : 'disabled'}>Annuler le dernier geste</button></div>`;
  }
}
function decide(dir, rating = 0) {
  const it = deck[0], el = $('.swipe'); if (!it || !el) return;
  past.push({ it, dir }); if (past.length > 50) past.shift();
  if (dir === 'no') { skipped.add(it.id); write('cine.skip', [...skipped]); }
  else { put(it.id, { status: dir === 'yes' ? 'seen' : 'watch', rating }, true); tally++; if (!known.get(it.id)?.full) details(it.id).catch(() => {}); }
  reached[deckKey()] = it.pg; write('cine.deck', reached);
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) { // la carte s'envole pendant que la suivante est déjà active
    const g = document.createElement('div');
    g.className = 'ghost'; g.append(...el.cloneNode(true).childNodes);
    g.style.cssText = `left:${el.parentNode.getBoundingClientRect().left}px;top:${el.parentNode.getBoundingClientRect().top}px;width:${el.offsetWidth}px;height:${el.offsetHeight}px;transform:${el.style.transform || 'none'}`;
    document.body.append(g);
    requestAnimationFrame(() => requestAnimationFrame(() => { g.style.transform = dir === 'later' ? 'translateY(-110vh)' : `translateX(${dir === 'yes' ? 120 : -120}vw) rotate(${dir === 'yes' ? 18 : -18}deg)`; g.style.opacity = 0; }));
    setTimeout(() => g.remove(), 320);
  }
  drawDeck();
}
function undoSwipe() {
  const p = past.pop(); if (!p) return;
  if (p.dir === 'no') { skipped.delete(p.it.id); write('cine.skip', [...skipped]); }
  else if (p.dir === 'group') { restore(p.before); tally = Math.max(0, tally - p.n); const ids = new Set(p.pile.map(i => i.id)); deck = [...p.pile, ...deck.filter(i => !ids.has(i.id))]; }
  else { delete items[p.it.id]; save(); tally = Math.max(0, tally - 1); }
  deck = [p.it, ...deck.filter(i => i.id !== p.it.id)]; drawDeck();
}
function drag(el) {
  let x0, y0, t0, on = false, dx = 0, dy = 0;
  const tags = { yes: el.querySelector('.yes'), no: el.querySelector('.no'), later: el.querySelector('.later') };
  const dirOf = m => dy < -m && -dy > Math.abs(dx) ? 'later' : dx > m ? 'yes' : dx < -m ? 'no' : '';
  const reset = () => { on = false; el.style.transition = 'transform .2s'; el.style.transform = ''; for (const k in tags) tags[k].style.opacity = 0; };
  el.addEventListener('pointerdown', e => { if (!e.isPrimary || e.button) return; on = true; dx = dy = 0; x0 = e.clientX; y0 = e.clientY; t0 = e.timeStamp; el.setPointerCapture(e.pointerId); el.style.transition = 'none'; });
  el.addEventListener('pointermove', e => {
    if (!on || !e.isPrimary) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    el.style.transform = `translate(${dx}px,${Math.min(dy, 30)}px) rotate(${dx / 18}deg)`;
    const d = dirOf(12); for (const k in tags) tags[k].style.opacity = k === d ? Math.min(1, Math.max(Math.abs(dx), -dy) / 90) : 0;
  });
  el.addEventListener('pointerup', e => {
    if (!on || !e.isPrimary) return;
    const quick = e.timeStamp - t0 < 250, d = dirOf(quick ? 45 : 90);
    if (d) { on = false; decide(d); } else { const tap = quick && Math.hypot(dx, dy) < 8; reset(); if (tap) location.hash = deck[0].id; }
  });
  el.addEventListener('pointercancel', reset);
}
addEventListener('keydown', e => {
  if (route() !== 'swipe' || $('#group') || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const d = { ArrowRight: 'yes', ArrowLeft: 'no', ArrowUp: 'later' }[e.key];
  if (d) { e.preventDefault(); decide(d); $('.swipe')?.focus({ preventScroll: true }); }
});

/* ---------- Personnes ---------- */
const jobName = d => ({ Acting: 'Interprétation', Directing: 'Réalisation', Writing: 'Scénario', Production: 'Production', Sound: 'Musique et son', Camera: 'Image', Editing: 'Montage' }[d] || '');
const initials = n => String(n || '').split(/\s+/).slice(0, 2).map(w => w[0] || '').join('');
const portrait = (p, w = 'w185') => `<span class="portrait">${esc(initials(p.name))}${p.profile_path ? `<img loading="lazy" alt="" src="${esc(img(p.profile_path, w))}">` : ''}</span>`;
const face = (p, sub) => `<a class="face" href="#person-${+p.id}">${portrait(p)}<b>${esc(p.name)}</b><span class="soft">${esc(sub)}</span></a>`;
const persons = new Map(); let pRole = '', pMore = false, pLast = '';
const behind = { Director: 'Réalisation', Creator: 'Création', Writer: 'Scénario', Screenplay: 'Scénario' };
function works(p, role) { // films et séries déjà sortis, sans plateaux télé ni apparitions en tant que soi-même
  const c = p.combined_credits || {}, m = new Map();
  const l = role === 'cast' ? (c.cast || []).filter(x => !/^(self|himself|herself|lui-même|elle-même|soi-même)\b/i.test(x.character || '')) : (c.crew || []).filter(x => behind[x.job]);
  for (const x of l) {
    const d = x.release_date || x.first_air_date;
    if (!['movie', 'tv'].includes(x.media_type) || !d || d > today() || (x.genre_ids || []).some(g => [10763, 10764, 10767].includes(g))) continue;
    const it = brief(x);
    if (!m.has(it.id)) m.set(it.id, it);
  }
  return [...m.values()];
}
async function personPage(id) {
  if (pLast !== id) { pLast = id; pRole = ''; pMore = false; }
  if (!persons.has(id)) {
    if (!key) { search(); return; }
    view.innerHTML = '<p class="soft">Chargement…</p>';
    try {
      const p = await api('person/' + id.slice(7), { append_to_response: 'combined_credits' });
      persons.set(id, p);
    } catch (e) { if (route() === id) view.innerHTML = `<p>${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button> <button class="btn" data-act="back">Retour</button>`; return; }
    if (route() !== id) return;
  }
  const p = persons.get(id), sets = { cast: works(p, 'cast'), crew: works(p, 'crew') };
  const role = pRole || (p.known_for_department === 'Acting' ? (sets.cast.length ? 'cast' : 'crew') : sets.crew.length ? 'crew' : 'cast');
  const mine = i => ['seen', 'now'].includes(items[i.id]?.status), list = sets[role];
  const seen = list.filter(mine).sort((a, b) => (items[b.id].rating || 0) - (items[a.id].rating || 0) || b.votes - a.votes), rest = list.filter(i => !mine(i)).sort((a, b) => b.votes - a.votes);
  const notes = seen.map(i => items[i.id].rating).filter(Boolean);
  const age = (a, b) => { const [y, m, d] = a.split('-').map(Number), [Y, M, D] = b.split('-').map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); };
  const long = d => new Date(d + 'T00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const life = !p.birthday ? '' : p.deathday ? `${long(p.birthday)} – ${long(p.deathday)}, à ${age(p.birthday, p.deathday)} ans` : `${age(p.birthday, today())} ans, ${long(p.birthday)}`;
  const shown = pMore ? rest : rest.slice(0, 12);
  view.innerHTML = `<div class="who"><button class="back" data-act="back" aria-label="Retour"><svg viewBox="0 0 24 24"><path d="m15 4-8 8 8 8"/></svg></button>${portrait(p, 'h632')}<h1>${esc(p.name)}</h1><p class="soft">${[jobName(p.known_for_department), esc(life)].filter(Boolean).join('<br>')}</p></div>
  ${p.biography ? `<details class="bio"><summary>Biographie</summary><p>${esc(p.biography).replace(/\n+/g, '<br><br>')}</p></details>` : ''}
  ${sets.cast.length && sets.crew.length ? `<div class="seg roles"><button data-act="prole" data-v="cast" aria-pressed="${role === 'cast'}">Devant la caméra</button><button data-act="prole" data-v="crew" aria-pressed="${role === 'crew'}">Derrière la caméra</button></div>` : ''}
  <div class="score"><div><span class="big">${seen.length}</span> <span class="soft">/ ${list.length}</span><br>Déjà vus</div><div><span class="big">${notes.length ? dec(mean(notes)) : '–'}</span> <span class="soft">/ 10</span><br>Ma moyenne</div></div>
  ${seen.length ? `<h2>Déjà vus</h2><div class="grid">${seen.map(card).join('')}</div>` : ''}
  ${rest.length ? `<h2>${seen.length ? 'Pas encore vus' : 'Filmographie'}</h2><div class="grid">${shown.map(card).join('')}</div>${shown.length < rest.length ? `<button class="btn wide again" data-act="pmore">Voir les ${rest.length - shown.length} autres</button>` : ''}` : ''}
  ${list.length ? '' : '<p class="soft">Aucun film ni série à afficher.</p>'}`;
}

/* ---------- Pour toi ---------- */
// Part des titres bien notés, croise leurs recommandations TMDB, puis pondère par les genres aimés ou non.
let forYou = read('cine.foryou', null), nope = new Set(read('cine.nope', [])), fyBusy = null;
const loved = () => Object.values(items).filter(i => i.status !== 'watch' && (i.rating >= 7 || (i.fav && !i.rating)));
const fyFresh = () => forYou?.day === today() && Math.abs(forYou.n - loved().length) < 3;
const fyList = () => (forYou?.list || []).filter(i => !items[i.id] && !nope.has(i.id));
async function makeForYou() {
  const base = loved(), power = i => (i.rating || 8) - 6 + (i.fav ? 1.5 : 0);
  const seeds = base.map(i => [i, power(i) + Math.random() * 2]).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);
  const names = {};
  for (const g of (await Promise.all(['movie', 'tv'].map(t => api(`genre/${t}/list`)))).flatMap(r => r.genres || [])) names[g.id] = g.name;
  const rated = Object.values(items).filter(i => i.rating), avg = rated.length ? mean(rated.map(i => i.rating)) : 7, by = {};
  for (const i of rated) for (const g of i.genres || []) (by[g] ??= []).push(i.rating - avg);
  const taste = g => { const l = by[g]; return l ? l.reduce((a, n) => a + n, 0) / (l.length + 3) : 0; }; // prudent quand un genre a peu de notes
  const rs = await Promise.all(seeds.map(i => api(`${i.type}/${i.tid}/recommendations`))), m = new Map();
  rs.forEach((r, n) => (r.results || []).forEach((x, rank) => {
    const type = x.media_type || seeds[n].type;
    if (!['movie', 'tv'].includes(type) || (x.vote_count || 0) < 50 || x.vote_average < 6) return;
    const it = brief(x, type), pts = power(seeds[n]) / (1 + rank / 12), e = m.get(it.id) || { it, pts: 0, why: [], g: x.genre_ids || [] };
    e.pts += pts; e.why.push([pts, seeds[n].id]); m.set(it.id, e);
  }));
  const list = [...m.values()].filter(e => !items[e.it.id] && !nope.has(e.it.id)).map(e => ({ ...e.it, full: undefined, why: e.why.sort((a, b) => b[0] - a[0]).slice(0, 2).map(w => w[1]), pts: e.pts + (e.g.length ? mean(e.g.map(g => taste(names[g]))) * 2 : 0) + (e.it.vote - 7) * .5 })).sort((a, b) => b.pts - a.pts).slice(0, 40);
  forYou = { day: today(), n: base.length, list }; write('cine.foryou', forYou);
}
function getForYou(force) {
  if (!force && fyFresh()) return Promise.resolve();
  return fyBusy ??= makeForYou().finally(() => { fyBusy = null; });
}
const whyText = i => {
  const w = i.why.map(id => items[id]).filter(Boolean);
  if (!w.length) return 'Dans tes goûts';
  const one = x => x.rating ? `mis ${x.rating} à «\u00a0${x.title}\u00a0»` : `aimé «\u00a0${x.title}\u00a0»`;
  return 'Parce que tu as ' + w.map(one).join(' et ');
};
const fyKnow = l => l.forEach(i => { if (!known.has(i.id)) known.set(i.id, { ...i }); });
async function fyStrip() { // bandeau dans Chercher
  const box = $('#foryou'); if (!box) return;
  if (query.trim() || loved().length < 3) { box.innerHTML = ''; return; }
  try { await getForYou(); } catch { return; }
  const b = $('#foryou'), l = fyList(); if (!b || query.trim() || !l.length) return;
  fyKnow(l);
  b.innerHTML = `<header class="top"><h2 style="margin:0">Pour toi</h2><a href="#pour-toi">Voir tout</a></header><div class="scroller">${l.slice(0, 12).map(card).join('')}</div><div class="gap"></div>`;
}
async function forYouPage(force) {
  if (!key) { search(); return; }
  const top = '<header class="top"><h1>Pour toi</h1></header>', n = loved().length;
  if (n < 3) { view.innerHTML = `${top}<p class="soft" style="margin-bottom:16px">Il me faut au moins 3 titres notés 7 ou plus pour cerner tes goûts. Tu en as ${n}.</p><a class="btn hot wide" href="#swipe">Trier et noter des titres</a>`; return; }
  if (force || !fyFresh()) view.innerHTML = `${top}<p class="soft">Je croise tes notes…</p>`;
  try { await getForYou(force); } catch (e) { if (route() === 'pour-toi') view.innerHTML = `${top}<p class="soft">${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button>`; return; }
  if (route() !== 'pour-toi') return;
  const l = fyList(); fyKnow(l);
  view.innerHTML = `${top}<p class="soft" style="margin-bottom:10px">D’après tes titres les mieux notés. La sélection change chaque jour.</p>${l.map(i => `<div class="row fy"><a href="#${esc(i.id)}">${poster(i, 'w185')}<div><strong>${esc(i.title)}</strong><span class="soft small">${kind(i.type)}${i.year ? ', ' + esc(i.year) : ''}, public ${pub(i)}</span><span class="why">${esc(whyText(i))}</span></div></a><div class="stack"><button class="btn" data-act="fywatch" data-id="${esc(i.id)}" aria-label="${esc(i.title)} : à voir">À voir</button><button class="btn" data-act="fyno" data-id="${esc(i.id)}" aria-label="${esc(i.title)} : pas pour moi">Non</button></div></div>`).join('') || '<p>Tu as fait le tour pour aujourd’hui.</p>'}<button class="btn wide again" data-act="fynew">Autre sélection</button>`;
}

/* ---------- Ce soir : questionnaire ---------- */
// Pour chaque envie : genres TMDB des films, des séries (null : n'existe pas côté séries), et noms français pour la liste À voir.
const moods = {
  rire: ['Rire', '35', '35', /comedie/], suspense: ['Suspense, enquête', '53|9648|80', '9648|80', /thriller|mystere|crime/],
  action: ['Action, aventure', '28|12', '10759', /action|aventure/], ailleurs: ['Science-fiction, fantastique', '878|14', '10765', /science|fantastique/],
  drame: ['Une histoire forte', '18', '18', /drame/], romance: ['Romance', '10749', null, /romance/], peur: ['Me faire peur', '27', null, /horreur/],
  anim: ['Animation', '16', '16', /animation/], famille: ['En famille', '10751', '10751|10762', /familial|kids/], docu: ['Documentaire', '99', '99', /documentaire/],
  surprise: ['Surprends-moi', '', '', /./],
};
const yearNow = () => new Date().getFullYear();
const spans = { recent: () => [yearNow() - 4, yearNow()], y2k: () => [2000, 2019], old: () => [1900, 1999] };
const lengths = { movie: { court: [40, 100], moyen: [100, 130], long: [130, 400] }, tv: { court: [5, 35], moyen: [36, 200], long: [36, 200] } };
const questions = [
  ['type', 'Film ou série ?', () => [['movie', 'Un film'], ['tv', 'Une série'], ['', 'Peu importe']]],
  ['mood', 'Envie de quoi ?', () => Object.entries(moods).filter(([, m]) => ans.type !== 'tv' || m[2] !== null).map(([k, m]) => [k, m[0]])],
  ['len', 'Combien de temps ?', () => ans.type === 'movie' ? [['court', 'Moins de 1 h 40'], ['moyen', 'Environ 2 h'], ['long', 'Plus de 2 h 10'], ['', 'Peu importe']] : ans.type === 'tv' ? [['court', 'Épisodes courts, 35 min maximum'], ['long', 'Épisodes plus longs'], ['', 'Peu importe']] : [['court', 'Plutôt court'], ['long', 'J’ai tout mon temps'], ['', 'Peu importe']]],
  ['era', 'De quelle époque ?', () => [['recent', 'Récent, moins de 5 ans'], ['y2k', 'Années 2000 et 2010'], ['old', 'Avant 2000'], ['', 'Peu importe']]],
  ['fame', 'Valeur sûre ou découverte ?', () => [['sure', 'Une valeur sûre'], ['gem', 'Une pépite peu connue'], ['', 'Les deux me vont']]],
  ['plat', 'Tes plateformes ?', () => []],
];
// Les principales plateformes par abonnement en France : nom affiché, identifiant TMDB, nom de secours. Le choix est gardé d'une fois sur l'autre.
const usual = [
  ['Netflix', 8, /^netflix$/], ['Prime Video', 119, /^amazon prime video$/], ['Disney+', 337, /^disney ?(\+|plus)$/], ['Canal+', 381, /^canal ?(\+|plus)$/],
  ['HBO Max', 1899, /^(hbo )?max$/], ['Apple TV+', 350, /^apple tv ?(\+|plus)$/], ['Paramount+', 531, /^paramount ?(\+|plus)/], ['Crunchyroll', 283, /^crunchyroll$/],
];
let plats = read('cine.plats', []).filter(x => Number.isInteger(x?.id)), offers = null, rent = read('cine.rent', false) === true;
async function loadOffers() {
  const rs = await Promise.all(['movie', 'tv'].map(t => api('watch/providers/' + t, { watch_region: 'FR' }))), l = rs.flatMap(r => r.results || []);
  offers = usual.flatMap(([name, id, re]) => { const x = l.find(o => o.provider_id === id) || l.find(o => re.test(fold(o.provider_name).trim())); return x ? [{ id: x.provider_id, name, logo: x.logo_path || '' }] : []; });
}
async function askPlats() {
  const box = () => route() === 'ce-soir' && questions[step]?.[0] === 'plat' && $('#plats');
  if (!offers) {
    try { await loadOffers(); } catch (e) { if (box()) box().innerHTML = `<p class="soft">${esc(e.message)}</p><button class="btn" data-act="retry">Réessayer</button>`; return; }
  }
  if (!box()) return;
  const kept = plats.flatMap(x => offers.filter(o => o.id === x.id).map(o => ({ id: o.id, name: o.name })));
  if (offers.length && JSON.stringify(kept) !== JSON.stringify(plats)) { plats = kept; write('cine.plats', plats); $('#platok').disabled = !plats.length && !rent; } // un ancien choix qui n'est plus proposé ne doit pas filtrer en cachette
  const on = o => plats.some(x => x.id === o.id);
  box().innerHTML = `<div class="choices many plats">${offers.map(o => `<button data-act="plat" data-v="${o.id}" aria-pressed="${on(o)}">${o.logo ? `<img alt="" src="${esc(img(o.logo, 'w92'))}">` : ''}<span>${esc(o.name)}</span></button>`).join('')}</div><button class="rent" data-act="rent" aria-pressed="${rent}"><span><strong>Aussi à la location</strong><br><span class="small">Ajoute des titres à louer à l’unité, en plus de tes abonnements</span></span></button><p class="soft small again">Disponibilités en France, fournies par JustWatch.</p>`;
}
let ans = {}, step = 0, pool = null, relaxed = '', quizSeq = 0;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const labelOf = q => q[0] === 'plat' ? ([...plats.filter(x => ans.plat.includes(x.id)).map(x => x.name), ...(ans.rent ? ['Location'] : [])].join(', ') || 'Toutes plateformes') : (q[2]().find(o => o[0] === ans[q[0]]) || ['', 'Peu importe'])[1];
function tonight() {
  if (!key) { search(); return; }
  if (step < questions.length) {
    const q = questions[step], l = q[2](), multi = q[0] === 'plat';
    view.innerHTML = `<header class="top"><h1 id="ask" tabindex="-1">${q[1]}</h1><span class="soft">${step + 1} sur ${questions.length}</span></header>
    <div class="steps" aria-hidden="true">${questions.map((_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>
    ${multi ? `<p class="soft" style="margin:-8px 0 16px">Plusieurs choix possibles. Ils seront gardés pour la prochaine fois.</p><div id="plats"><p class="soft">Chargement…</p></div><div class="stack" style="margin:16px 0"><button class="btn hot" id="platok" data-act="platok" ${plats.length || rent ? '' : 'disabled'}>Voir les propositions</button><button class="btn" data-act="noplat">Peu importe la plateforme</button></div>` : `<div class="choices${l.length > 5 ? ' many' : ''}">${l.map(([v, t]) => `<button data-act="answer" data-v="${v}" aria-pressed="${ans[q[0]] === v}">${t}</button>`).join('')}</div>`}
    ${step ? '<button class="btn" data-act="prev">Question précédente</button>' : ''}`;
    if (multi) askPlats();
  } else if (!pool) suggest(); else drawPick();
}
function answer(v) {
  const name = questions[step][0], editing = ans.done;
  ans[name] = v; pool = null;
  if (name === 'type') { // les réponses suivantes doivent rester possibles
    if (v === 'tv' && ans.mood && moods[ans.mood][2] === null) delete ans.mood;
    if (ans.len && !questions[2][2]().some(o => o[0] === ans.len)) delete ans.len;
  }
  const missing = questions.findIndex(q => ans[q[0]] === undefined);
  step = missing < 0 ? questions.length : editing ? missing : step + 1;
  if (missing < 0) ans.done = true;
  render(); scrollTo(0, 0); $('#ask')?.focus({ preventScroll: true });
}
const inWatch = () => all('watch').filter(i => {
  const [, , , re] = moods[ans.mood], y = +i.year, l = ans.len && lengths[i.type][ans.len], e = ans.era && spans[ans.era]();
  return (!ans.type || i.type === ans.type) && (ans.mood === 'surprise' || (i.genres || []).some(g => re.test(fold(g)))) && (!l || (i.runtime >= l[0] && i.runtime <= l[1])) && (!e || (y >= e[0] && y <= e[1])) && (ans.fame !== 'gem' || i.votes <= 1500) && (ans.fame !== 'sure' || i.vote >= 7);
});
function wish(t, drop, mode) { // mode : sub (mes abonnements), rent (location) ou any
  const m = moods[ans.mood], tv = t === 'tv', f = tv ? 'first_air_date' : 'primary_release_date', q = { include_adult: 'false', sort_by: 'popularity.desc', 'vote_average.gte': 6.3, 'vote_count.gte': tv ? 100 : 300 };
  const g = m[tv ? 2 : 1], no = [];
  if (g) q.with_genres = g;
  if (!['anim', 'famille', 'surprise'].includes(ans.mood)) no.push(16);
  if (tv) no.push(10763, 10764, 10767); // infos, téléréalité, talk-shows
  if (no.length) q.without_genres = no.join(',');
  if (mode === 'rent') Object.assign(q, { watch_region: 'FR', with_watch_monetization_types: 'rent' });
  if (mode === 'sub') Object.assign(q, { watch_region: 'FR', with_watch_providers: ans.plat.join('|'), with_watch_monetization_types: 'flatrate|free|ads' });
  if (ans.len && drop < 1) { const [a, b] = lengths[t][ans.len]; q['with_runtime.gte'] = a; q['with_runtime.lte'] = b; }
  if (ans.era && drop < 2) { const [a, b] = spans[ans.era](); q[f + '.gte'] = a + '-01-01'; q[f + '.lte'] = b + '-12-31'; }
  if (ans.fame === 'sure') Object.assign(q, { 'vote_average.gte': 7.2, 'vote_count.gte': tv ? 500 : 3000, sort_by: 'vote_count.desc' });
  if (ans.fame === 'gem' && drop < 3) Object.assign(q, { 'vote_average.gte': 6.8, 'vote_count.gte': tv ? 40 : 100, 'vote_count.lte': tv ? 400 : 1200, sort_by: 'vote_average.desc' });
  if (ans.fame === 'sure' && drop > 2) Object.assign(q, { 'vote_average.gte': 6.3, 'vote_count.gte': tv ? 100 : 300 });
  return q;
}
async function suggest() {
  const me = ++quizSeq, types = (ans.type ? [ans.type] : ['movie', 'tv']).filter(t => t === 'movie' || moods[ans.mood][2] !== null);
  view.innerHTML = '<header class="top"><h1>Ce soir</h1></header><p class="soft">Je cherche…</p>';
  try {
    let got = [], drop = 0, mine = shuffle(inWatch());
    const modes = [...(ans.plat.length ? ['sub'] : []), ...(ans.rent ? ['rent'] : [])];
    if (!modes.length) modes.push('any');
    if (modes[0] !== 'any') { // ma liste À voir : seulement ce qui passe sur mes plateformes, ou se loue si je l'accepte
      const ok = await Promise.all(mine.slice(0, 15).map(i => api(`${i.type}/${i.tid}/watch/providers`).then(w => streamsOf(w).some(x => ans.plat.includes(x.id)) || (ans.rent && rentOf(w).length > 0), () => false)));
      if (me !== quizSeq) return;
      mine = mine.slice(0, 15).filter((_, n) => ok[n]);
    }
    for (; drop < 4; drop++) {
      if ((drop === 1 && !ans.len) || (drop === 2 && !ans.era) || (drop === 3 && !ans.fame)) continue;
      const rs = await Promise.all(modes.flatMap(mode => types.map(t => [mode, t])).map(async ([mode, t]) => {
        const q = wish(t, drop, mode), a = await api('discover/' + t, { ...q, page: 1 }), last = Math.min(a.total_pages, 6);
        const b = last > 1 ? await api('discover/' + t, { ...q, page: 2 + Math.floor(Math.random() * (last - 1)) }) : { results: [] };
        return shuffle([...a.results, ...b.results].map(x => ({ ...brief(x, t), overview: x.overview || '' })));
      }));
      if (me !== quizSeq) return;
      const ids = new Set(got.map(i => i.id)); // les plus fidèles aux réponses restent devant
      const turn = l => { const x = l.shift(); if (x && !items[x.id] && !ids.has(x.id)) { ids.add(x.id); got.push(x); } };
      const main = rs.slice(0, types.length), extra = rs.slice(types.length); // deux titres sur abonnement pour un en location
      while (rs.some(l => l.length)) { main.forEach(turn); main.forEach(turn); extra.forEach(turn); }
      if (got.length >= 5) break;
    }
    relaxed = !drop || !got.length ? '' : [ans.len && 'la durée', ans.era && drop > 1 && 'l’époque', ans.fame && drop > 2 && 'la notoriété'].filter(Boolean).join(', ');
    pool = [...mine.slice(0, 3).map(i => ({ ...i, mine: true })), ...got];
    if (route() === 'ce-soir' && step === questions.length) drawPick();
  } catch (e) {
    if (me === quizSeq && route() === 'ce-soir') view.innerHTML = `<header class="top"><h1>Ce soir</h1></header><p class="soft">${esc(e.message)}</p><br><button class="btn" data-act="retry">Réessayer</button>`;
  }
}
function whereText(on, mine, lent) {
  const subs = l => 'Sur ' + l.slice(0, 3).map(x => x.name).join(', '), hire = 'À louer sur ' + lent.slice(0, 3).join(', ');
  if (mine.length) return subs(mine);
  if (ans.rent && lent.length) return hire;
  return on.length ? subs(on) : lent.length ? hire : 'Pas trouvé en streaming';
}
function drawPick() {
  pool = pool.filter(i => items[i.id]?.status !== 'seen');
  const it = pool[0], chips = `<h2>Mes réponses</h2><div class="chips">${questions.map((q, i) => `<button data-act="edit" data-v="${i}" aria-label="Modifier : ${esc(q[1])} ${esc(labelOf(q))}">${esc(labelOf(q))}</button>`).join('')}</div><button class="btn wide again" data-act="restart">Recommencer le questionnaire</button>`;
  if (!it) { view.innerHTML = `<header class="top"><h1>Ce soir</h1></header><p>Rien ne correspond${ans.plat.length ? ' sur tes plateformes' : ''}${ans.rent ? (ans.plat.length ? ' ou' : '') + ' en location' : ''}, ou tu as déjà tout vu. Change une réponse ci-dessous.</p>${chips}`; return; }
  const on = streams.get(it.id), mineOn = on?.filter(x => ans.plat.includes(x.id)), lent = rentals.get(it.id) || [], full = known.get(it.id)?.full ? known.get(it.id) : it, mins = full.runtime ? (it.type === 'tv' ? `épisodes de ${full.runtime} min` : `${Math.floor(full.runtime / 60)} h ${String(full.runtime % 60).padStart(2, '0')}`) : '';
  view.innerHTML = `<header class="top"><h1>Ce soir</h1><span class="soft">${items[it.id]?.status === 'watch' ? 'Dans ta liste À voir' : ''}</span></header>
  <a class="pickcard" href="#${esc(it.id)}">${poster(it, 'w500')}<div><h2>${esc(it.title)}</h2><p class="soft small">${[kind(it.type), esc(it.year), mins].filter(Boolean).join(', ')}</p><p class="pubnote"><span class="mine">${pub(it)}</span> public</p><p class="small">${on ? esc(whereText(on, mineOn, lent)) : ''}</p></div></a>
  ${it.overview || full.overview ? `<p class="syn">${esc(it.overview || full.overview)}</p>` : ''}
  <div class="stack"><button class="btn hot" data-act="other" ${pool.length > 1 ? '' : 'disabled'}>Une autre idée</button><div class="two"><button class="btn" data-act="pickwatch" aria-pressed="${items[it.id]?.status === 'watch'}">À voir</button><button class="btn" data-act="pickseen">Déjà vu</button></div>${trailerBtn(it)}</div>
  ${relaxed ? `<p class="soft small again">Peu de titres correspondaient : j’ai élargi ${relaxed}.</p>` : ''}
  ${pool.length > 1 ? `<h2>Aussi pour ce soir</h2><div class="grid">${pool.slice(1, 7).map(card).join('')}</div>` : ''}${chips}`;
  if (!streams.has(it.id)) details(it.id).then(({ it: d, r }) => { d.overview = r.overview || ''; if (route() === 'ce-soir' && pool?.[0]?.id === it.id && step === questions.length) drawPick(); }).catch(() => {});
}

/* ---------- Saisons et sagas : tout noter ou choisir ---------- */
// sr : note par saison. La note de la série devient la moyenne arrondie de ses saisons notées.
const groupBtn = it => (it.type === 'tv' ? it.seasons?.length > 1 : it.coll) ? `<button class="btn wide" data-act="group" data-id="${esc(it.id)}">${it.type === 'tv' ? 'Saisons' : 'Saga'} : tout noter ou choisir</button>` : '';
function restore(before) { for (const [id, old] of Object.entries(before)) { if (old) items[id] = old; else delete items[id]; } save(); }
function closeGroup() {
  const g = $('#group'); if (!g) return;
  g.remove(); [view, $('#tabs')].forEach(e => e.inert = false); document.documentElement.classList.remove('locked');
  view.querySelector('[data-act=group]')?.focus({ preventScroll: true });
}
async function openGroup(id) {
  const it = items[id] || known.get(id), tv = it.type === 'tv', g = document.createElement('div');
  closeGroup();
  g.id = 'group'; g.innerHTML = `<div class="panel" role="dialog" aria-modal="true" aria-labelledby="gt"><header class="top"><h2 id="gt" tabindex="-1">${esc(tv ? it.title : it.coll.name)}</h2><button class="btn" data-g="close">Fermer</button></header><div id="gbody"><p class="soft">Chargement…</p></div></div>`;
  document.body.append(g); [view, $('#tabs')].forEach(e => e.inert = true); document.documentElement.classList.add('locked'); $('#gt').focus();
  let rows;
  const value = i => i?.status === 'seen' ? i.rating || 0 : '';
  if (tv) rows = it.seasons.map(s => ({ k: s.n, name: 'Saison ' + s.n, sub: plural(s.c, 'épisode'), v: items[id] && items[id].status !== 'watch' && it.seen?.includes(s.n) ? it.sr?.[s.n] || 0 : '' }));
  const load = async () => {
    try {
      const c = await api('collection/' + it.coll.id);
      rows = (c.parts || []).filter(x => x.release_date && x.release_date <= today()).sort((a, b) => a.release_date.localeCompare(b.release_date)).map(x => { const m = brief(x, 'movie'); return { k: m.id, name: m.title, sub: `${m.year}, public ${pub(m)}`, poster: m, v: value(items[m.id]) }; });
      if (g.isConnected) draw();
    } catch (e) { if (g.isConnected) $('#gbody').innerHTML = `<p class="soft">${esc(e.message)}</p><br><button class="btn" data-g="retry">Réessayer</button>`; }
  };
  const count = () => {
    const l = rows.filter(x => x.v !== ''), n = l.filter(x => x.v).map(x => x.v), what = tv ? 'saison' : 'film';
    $('#gsum').textContent = !l.length ? (tv ? 'Aucune saison vue' : 'Aucun film vu') : `${plural(l.length, what)} vu${tv ? 'e' : ''}${l.length > 1 ? 's' : ''}` + (n.length ? tv ? `, note de la série : ${Math.round(mean(n))}` : `, moyenne ${dec(mean(n))}` : '');
  };
  const draw = () => {
    $('#gbody').innerHTML = `<p><strong>Tout noter d’un coup</strong></p><div class="seats" role="group" aria-label="Même note partout">${Array.from({ length: 10 }, (_, i) => `<button data-g="all" data-v="${i + 1}">${i + 1}</button>`).join('')}</div><div class="two"><button class="btn" data-g="all" data-v="0">Tout vu, sans note</button><button class="btn" data-g="all" data-v="">Tout décocher</button></div>
    <p class="pickone"><strong>Ou choisir</strong></p>${rows.map((x, i) => `<div class="grow${x.poster ? '' : ' plain'}">${x.poster ? poster(x.poster, 'w185') : ''}<div><strong>${esc(x.name)}</strong><span class="soft small">${esc(x.sub)}</span></div><select class="field" id="g${i}" data-i="${i}" aria-label="${esc(x.name)}"><option value="">Pas vu${tv ? 'e' : ''}</option><option value="0">Vu${tv ? 'e' : ''}, sans note</option>${Array.from({ length: 10 }, (_, n) => `<option value="${10 - n}">${10 - n} / 10</option>`).join('')}</select></div>`).join('')}
    <div class="gfoot"><p id="gsum" role="status"></p><button class="btn hot wide" data-g="save">Enregistrer</button></div>`;
    rows.forEach((x, i) => { $('#g' + i).value = String(x.v); }); count();
  };
  const store = () => {
    const before = {}, seen = rows.filter(x => x.v !== '');
    if (tv) {
      if (!seen.length) { toast('Choisis au moins une saison'); return; }
      const sr = Object.fromEntries(seen.filter(x => x.v).map(x => [x.k, x.v])), l = Object.values(sr);
      before[id] = items[id] && { ...items[id] };
      put(id, { status: items[id]?.status === 'now' ? 'now' : 'seen', seen: seen.map(x => x.k), sr, rating: l.length ? Math.round(mean(l)) : items[id]?.rating || 0 }, true);
    } else {
      for (const x of rows) {
        const old = items[x.k];
        if (x.v === value(old)) continue;
        before[x.k] = old && { ...old };
        if (x.v === '') delete items[x.k]; else put(x.k, { status: 'seen', rating: x.v }, true);
      }
      save();
    }
    const n = Object.keys(before).filter(k => items[k] && before[k]?.status !== 'seen').length, changed = Object.keys(before).length;
    closeGroup();
    if (!changed) return;
    if (route() === 'swipe') { past.push({ it: deck[0], dir: 'group', before, n, pile: [...deck] }); tally += n; }
    render(); complete();
    toast(tv ? 'Saisons enregistrées' : `${plural(changed, 'film')} enregistré${changed > 1 ? 's' : ''}`, 'Annuler', () => { if (route() === 'swipe' && past.at(-1)?.before === before) undoSwipe(); else { past = past.filter(p => p.before !== before); restore(before); render(); } });
  };
  g.addEventListener('click', e => {
    if (e.target === g) { closeGroup(); return; }
    const b = e.target.closest('[data-g]'); if (!b) return;
    const act = b.dataset.g;
    if (act === 'close') closeGroup();
    if (act === 'retry') { $('#gbody').innerHTML = '<p class="soft">Chargement…</p>'; load(); }
    if (act === 'all') { rows.forEach((x, i) => { x.v = b.dataset.v === '' ? '' : +b.dataset.v; $('#g' + i).value = b.dataset.v; }); g.querySelectorAll('.seats button').forEach(x => x.classList.toggle('on', +x.dataset.v <= +b.dataset.v)); count(); }
    if (act === 'save') store();
  });
  g.addEventListener('change', e => { const x = rows[e.target.dataset.i]; if (!x) return; x.v = e.target.value === '' ? '' : +e.target.value; g.querySelectorAll('.seats .on').forEach(y => y.classList.remove('on')); count(); });
  g.addEventListener('keydown', e => { if (e.key === 'Escape') closeGroup(); });
  g.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
  if (tv) draw(); else load();
}

/* ---------- Sauvegarde ---------- */
// Le fichier contient la collection et les réglages, jamais la clé TMDB.
const settings = () => ({ name, theme: read('cine.theme', ''), plats, rent, skip: [...skipped], nope: [...nope], deck: reached });
let savedAt = +read('cine.saved', 0) || 0;
const markSaved = t => { savedAt = t; write('cine.saved', t); if (['vus', 'bilan'].includes(route())) { const y = scrollY; render(); scrollTo(0, y); } };
const unsaved = () => Object.values(items).filter(i => (i.mod || i.added || 0) > savedAt).length;
function needSave() { // plus d'un mois, ou jamais fait avec 20 titres ou une semaine d'usage
  const l = Object.values(items), days = t => (Date.now() - t) / 864e5;
  if (l.length < 5 || !unsaved() || Date.now() < read('cine.snooze', 0)) return false;
  return savedAt ? days(savedAt) > 30 : l.length >= 20 || days(Math.min(...l.map(i => i.added || Date.now()))) > 7;
}
const savedText = () => savedAt ? `Dernière sauvegarde le ${new Date(savedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}. ${unsaved() ? plural(unsaved(), 'titre') + ' ajouté' + (unsaved() > 1 ? 's' : '') + ' ou modifié' + (unsaved() > 1 ? 's' : '') + ' depuis.' : 'Tout est à jour.'}` : 'Aucune sauvegarde pour l’instant.';
function mergeSettings(s) { // complète les réglages de ce téléphone sans remplacer ceux déjà choisis
  if (!s || typeof s !== 'object') return false;
  const before = JSON.stringify(settings()), ids = l => (Array.isArray(l) ? l : []).filter(x => /^(movie|tv)-\d+$/.test(x));
  if (!name && typeof s.name === 'string') { name = s.name.trim().slice(0, 24); write('cine.name', name); }
  if (!read('cine.theme', '') && themes.some(t => t[0] === s.theme)) { setTheme(s.theme); write('cine.theme', s.theme); }
  if (!plats.length && Array.isArray(s.plats)) { plats = s.plats.filter(x => Number.isInteger(x?.id) && typeof x.name === 'string').map(x => ({ id: x.id, name: x.name })); write('cine.plats', plats); }
  if (read('cine.rent', null) === null && typeof s.rent === 'boolean') { rent = s.rent; write('cine.rent', rent); }
  skipped = new Set([...skipped, ...ids(s.skip)]); write('cine.skip', [...skipped]);
  nope = new Set([...nope, ...ids(s.nope)]); write('cine.nope', [...nope]);
  reached = { ...Object.fromEntries(Object.entries(s.deck || {}).filter(([, v]) => Number.isInteger(v) && v > 0 && v <= 500)), ...reached }; write('cine.deck', reached);
  deck = []; deckPage = 0; deckEnd = false; past = []; deckSeq++; loading = false;
  return JSON.stringify(settings()) !== before;
}
function putSettings(s) { // retour exact à un état précédent
  name = s.name; plats = s.plats; rent = s.rent; skipped = new Set(s.skip); nope = new Set(s.nope); reached = s.deck; setTheme(s.theme); deck = []; deckPage = 0; deckSeq++; loading = false;
  for (const [k, v] of Object.entries({ name, theme: s.theme, plats, rent, skip: s.skip, nope: s.nope, deck: reached })) write('cine.' + k, v);
}
async function exportAll() {
  const at = Date.now(), fname = `bobine-${today()}.json`, file = new File([JSON.stringify({ app: 'cinematheque', /* repère interne, gardé pour relire les anciennes sauvegardes */ version: 2, date: at, items, settings: settings() }, null, 1)], fname, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); markSaved(at); toast('Sauvegarde créée'); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: fname });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  markSaved(at); toast('Sauvegarde créée');
}
const str = v => typeof v === 'string' ? v : '', num = v => Number.isFinite(v) ? v : 0;
function clean(i) { // n'accepte d'un fichier que des champs bien formés
  if (!i || !['movie', 'tv'].includes(i.type) || !Number.isInteger(i.tid) || !['seen', 'watch', 'now'].includes(i.status) || (i.status === 'now' && i.type !== 'tv')) return null;
  const o = { id: i.type + '-' + i.tid, type: i.type, tid: i.tid, title: str(i.title) || 'Sans titre', year: str(i.year), poster: /^\/[\w.-]+$/.test(i.poster) ? i.poster : '', vote: num(i.vote), votes: num(i.votes), status: i.status, rating: Math.min(10, Math.max(0, Math.round(num(i.rating)))), date: /^\d{4}-\d\d-\d\d$/.test(i.date) ? i.date : '', note: str(i.note), fav: !!i.fav, added: num(i.added), mod: num(i.mod), runtime: num(i.runtime), full: !!i.full, genres: (Array.isArray(i.genres) ? i.genres : []).filter(str) };
  const again = (Array.isArray(i.again) ? i.again : []).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)); if (again.length) o.again = again;
  if (i.type === 'tv') { o.seasons = (Array.isArray(i.seasons) ? i.seasons : []).map(s => ({ n: num(s?.n), c: num(s?.c) })); o.seen = (Array.isArray(i.seen) ? i.seen : []).filter(Number.isInteger); const log = (Array.isArray(i.log) ? i.log : []).filter(x => /^\d{4}-\d\d-\d\d$/.test(x?.d) && Number.isInteger(x.s) && Number.isInteger(x.e)).map(x => ({ d: x.d, s: x.s, e: x.e })); if (log.length) o.log = log; const ep = x => x && Number.isInteger(x.s) && Number.isInteger(x.e) ? { s: x.s, e: x.e, d: /^\d{4}-\d\d-\d\d$/.test(x.d) ? x.d : '' } : null; o.last = ep(i.last); o.next = ep(i.next); o.ended = !!i.ended; o.sr = Object.fromEntries(Object.entries(i.sr || {}).filter(([k, v]) => /^\d+$/.test(k) && Number.isInteger(v) && v >= 1 && v <= 10)); if (ep(i.at)) o.at = { s: i.at.s, e: i.at.e }; }
  return o;
}
async function importAll(f) {
  let data; try { data = JSON.parse(await f.text()); } catch { /* traité dessous */ }
  if (data?.app !== 'cinematheque' || !data.items) return toast('Ce fichier n’est pas une sauvegarde de l’application');
  const before = items, had = settings(), hadSaved = savedAt; let n = 0; items = { ...items };
  for (const x of Object.values(data.items)) { const i = clean(x); if (i && (!items[i.id] || i.mod > (items[i.id].mod || 0))) { items[i.id] = i; n++; } }
  if (!save()) { items = before; return; }
  const more = mergeSettings(data.settings);
  if (Number.isFinite(data.date) && data.date > savedAt && data.date <= Date.now()) { savedAt = data.date; write('cine.saved', savedAt); }
  render();
  toast(n ? plural(n, 'titre') + ' importé' + (n > 1 ? 's' : '') + (more ? ', réglages compris' : '') : more ? 'Réglages restaurés' : 'Tout était déjà à jour', n || more ? 'Annuler' : '', () => { items = before; save(); putSettings(had); savedAt = hadSaved; write('cine.saved', savedAt); render(); });
}

/* ---------- Navigation et actions ---------- */
const route = () => { const h = location.hash.slice(1); return /^(movie|tv|person)-\d+$|^liste-(movie|tv)-(note|genre|an)-.+$/.test(h) || ['chercher', 'a-voir', 'bilan', 'swipe', 'ce-soir', 'pour-toi', 'calendrier'].includes(h) ? h : 'vus'; };
const pos = {}; let cur = '', tab = 'vus', depth = 0;
function render() {
  const r = route();
  if (r === 'vus') library('seen'); else if (r === 'a-voir') library('watch'); else if (r === 'chercher') search(); else if (r === 'bilan') stats(); else if (r === 'swipe') swipe(); else if (r === 'ce-soir') tonight(); else if (r === 'pour-toi') forYouPage(); else if (r === 'calendrier') calendar(); else if (r.startsWith('liste-')) statList(r); else if (r.startsWith('person-')) personPage(r); else detail(r);
  if (r === 'swipe' || r === 'pour-toi') tab = 'chercher'; else if (r === 'calendrier') tab = 'vus'; else if (r.startsWith('liste-')) tab = 'bilan'; else if (!/^(movie|tv|person)-/.test(r)) tab = r;
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  moveLens();
}
history.scrollRestoration = 'manual';
addEventListener('scroll', () => { pos[cur] = scrollY; }, { passive: true });
/* ---------- Menu en verre ---------- */
function moveLens() { // la goutte glisse sous l'onglet actif et s'étire en route
  const nav = $('#tabs'), i = [...nav.querySelectorAll('a')].findIndex(a => a.hasAttribute('aria-current')), old = nav.style.getPropertyValue('--i');
  if (i < 0 || old === String(i)) return;
  nav.style.setProperty('--i', i);
  if (old && !matchMedia('(prefers-reduced-motion:reduce)').matches) nav.querySelector('.lens').animate({ scale: ['1 1', `${1.08 + Math.abs(i - old) * .03} .86`, '.95 1.06', '1 1'] }, { duration: 520, easing: 'ease-out' });
}
addEventListener('hashchange', () => { closeGroup(); const y = pos[route()] || 0, r = route(); cur = ''; depth++; $('#toast').className = ''; render(); scrollTo(0, /^(movie|tv)-/.test(r) ? 0 : y); cur = r; });
const status = () => route() === 'vus' ? 'seen' : 'watch';
view.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = route(), v = b.dataset.v, it = items[id];
  const acts = {
    cday() { calD = v; calAdd = false; calQ = ''; view.querySelectorAll('.cal [aria-pressed]').forEach(x => x.setAttribute('aria-pressed', x === b)); calDay(); },
    cmonth() { calM = shift(calM, +v); calAdd = false; calendar(); view.querySelector(`[data-act=cmonth][data-v="${v}"]`).focus({ preventScroll: true }); },
    cadd() { calAdd = !calAdd; calQ = ''; calDay(); if (calAdd) $('#calq').focus({ preventScroll: true }); },
    cput() {
      const q = b.dataset.id, old = { ...items[q] }, again = () => { const y = scrollY; calendar(); scrollTo(0, y); };
      setDates(q, [...dates(old), calD]); calAdd = false; calQ = ''; again();
      toast(`${old.title} rangé au ${day(calD)}`, 'Annuler', () => { items[q] = old; save(); if (route() === 'calendrier') again(); else render(); });
    },
    bilan() { prefs.bilan = v; write('cine.prefs', prefs); stats(); view.querySelector(`[data-act=bilan][data-v=${v}]`).focus({ preventScroll: true }); },
    type() { prefs.type = v; write('cine.prefs', prefs); b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); fill(status()); },
    more() { b.disabled = true; run(true).then(() => b.disabled = false); },
    retry() { id === 'chercher' ? run() : render(); },
    back() { if (depth) history.back(); else location.hash = tab; },
    quick() {
      const q = b.dataset.id, old = items[q];
      if (old?.status === 'seen') { drop(q); return; }
      put(q, { status: 'seen' }); b.setAttribute('aria-pressed', true); toast('Vu aujourd’hui, ajouté à ton calendrier', 'Noter', () => location.hash = q); details(q).catch(() => {});
    },
    seen() { it?.status === 'seen' ? drop(id) : (put(id, { status: 'seen' }), render()); },
    watch() { it?.status === 'watch' ? drop(id) : change(id, { status: 'watch' }); },
    now() { it?.status === 'now' ? drop(id) : (put(id, { status: 'now' }), render()); },
    ep() { const q = b.dataset.id, n = follow(items[q]).next; if (n) setAt(q, n, today()); },
    fav() { put(id, { status: it?.status || 'seen', fav: !it?.fav }); render(); },
    rate() { const n = +v; put(id, { status: it?.status === 'now' ? 'now' : 'seen', rating: it?.rating === n ? 0 : n }); render(); view.querySelector(`[data-act=rate][data-v="${n}"]`)?.focus({ preventScroll: true }); },
    season() { const n = +v, s = it.seen || []; put(id, { seen: s.includes(n) ? s.filter(x => x !== n) : [...s, n] }); render(); },
    today() {
      if (dl.includes(today())) { toast('Déjà noté aujourd’hui'); return; }
      dl = [today(), ...dl.filter(Boolean)]; setDates(id, dl); drawDates();
    },
    dadd() { if (!dl.includes('')) { dl.push(''); drawDates(); } const f = $('#drows').querySelectorAll('input')[dl.indexOf('')]; f.focus({ preventScroll: true }); try { f.showPicker?.(); } catch { /* le champ reste à toucher */ } },
    ddel() {
      const old = [...dl], gone = dl.splice(+v, 1)[0]; setDates(id, dl); drawDates();
      if (gone) toast('Date retirée', 'Annuler', () => { setDates(id, old); render(); });
    },
    swyes() { decide('yes'); }, swno() { decide('no'); }, swlater() { decide('later'); }, swrate() { decide('yes', +v); }, undo: undoSwipe, group() { openGroup(b.dataset.id); },
    reskip() { skipped = new Set(); reached = {}; past = []; write('cine.skip', []); write('cine.deck', {}); startDeck(); },
    answer() { answer(v); },
    plat() { const n = +v, o = offers.find(x => x.id === n), had = plats.some(x => x.id === n); plats = had ? plats.filter(x => x.id !== n) : [...plats, { id: n, name: o.name }]; write('cine.plats', plats); b.setAttribute('aria-pressed', !had); $('#platok').disabled = !plats.length && !rent; },
    rent() { rent = !rent; write('cine.rent', rent); b.setAttribute('aria-pressed', rent); $('#platok').disabled = !plats.length && !rent; },
    platok() { ans.rent = rent; answer(plats.map(x => x.id)); }, noplat() { ans.rent = false; answer([]); }, prev() { step--; render(); }, edit() { step = +v; render(); scrollTo(0, 0); },
    restart() { ans = {}; step = 0; pool = null; quizSeq++; render(); scrollTo(0, 0); },
    other() { pool.push(pool.shift()); drawPick(); scrollTo(0, 0); },
    pickwatch() { const q = pool[0].id; if (items[q]?.status === 'watch') drop(q); else { put(q, { status: 'watch' }); render(); toast('Ajouté à À voir'); } },
    pickseen() { const p = pool[0], old = items[p.id]; put(p.id, { status: 'seen' }); details(p.id).catch(() => {}); render(); scrollTo(0, 0); toast('Vu aujourd’hui, ajouté à ton calendrier', 'Annuler', () => { if (old) items[p.id] = old; else delete items[p.id]; save(); if (pool) pool.unshift(p); render(); }); },
    fynew() { forYouPage(true); scrollTo(0, 0); },
    fywatch() { const q = b.dataset.id; put(q, { status: 'watch' }); details(q).catch(() => {}); render(); toast('Ajouté à À voir', 'Annuler', () => { delete items[q]; save(); render(); }); },
    fyno() { const q = b.dataset.id, keep = () => write('cine.nope', [...nope]); nope.add(q); keep(); render(); toast('Ce titre ne sera plus proposé', 'Annuler', () => { nope.delete(q); keep(); render(); }); },
    snooze() { write('cine.snooze', Date.now() + 7 * 864e5); render(); toast('Rappel dans une semaine'); },
    prole() { pRole = v; pMore = false; render(); }, pmore() { pMore = true; render(); },
    theme() { setTheme(v); write('cine.theme', theme); b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); },
    export: exportAll,
    import() { $('#file').click(); },
    unkey() { b.outerHTML = keyForm(); $('#key').focus(); },
  };
  acts[b.dataset.act]?.();
});
function change(id, c) { const old = items[id]; put(id, c); render(); if (old) toast('Déplacé dans À voir', 'Annuler', () => { items[id] = old; save(); render(); }); }
let qT;
view.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'filter') { filter = t.value; fill(status()); }
  if (t.id === 'calq') { calQ = t.value; calFind(); }
  if (t.id === 'q') { query = t.value; if (query.trim()) $('#foryou').innerHTML = ''; else fyStrip(); clearTimeout(qT); qT = setTimeout(() => run(), 350); }
  if (t.id === 'myname') { name = t.value.trim(); write('cine.name', name); }
  if (t.id === 'note' && items[route()]) put(route(), { note: t.value });
});
view.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'sort' || t.id === 'genre') { prefs[t.id] = t.value; write('cine.prefs', prefs); fill(status()); }
  if (['dtype', 'decade', 'country'].includes(t.id)) { prefs[t.id] = t.value; write('cine.prefs', prefs); startDeck(); }
  if (t.type === 'date' && t.dataset.i && items[route()]) { dl[t.dataset.i] = t.value; setDates(route(), dl); dateText(); }
  if (t.id === 'calm') { calM = t.value; calAdd = false; calendar(); $('#calm').focus({ preventScroll: true }); }
  if (t.id === 'atS') setAt(route(), { s: +t.value, e: 0 });
  if (t.id === 'atE') setAt(route(), { s: +$('#atS').value, e: +t.value });
  if (t.id === 'file' && t.files[0]) { importAll(t.files[0]); t.value = ''; }
});
view.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true); // sans affiche : le titre dessous apparaît
view.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id !== 'keyform') return;
  const b = e.target.querySelector('button'), old = key; key = $('#key').value.trim(); b.disabled = true;
  try { await api('configuration'); write('cine.key', key); found = []; render(); toast('Catalogue branché'); complete(); }
  catch (err) { key = old; b.disabled = false; toast(err.message.startsWith('Clé') ? 'Clé refusée par TMDB. Vérifie le copier-coller.' : err.message); }
});
/* ---------- Écran d'accueil ---------- */
// Une fois par lancement. Le prénom reste sur le téléphone : il n'est pas dans le code.
let name = String(read('cine.name', '') || '');
const wall = el => { // trois colonnes d'affiches qui défilent, en boucle
  const own = shuffle(Object.values(items).filter(i => i.poster).map(i => i.poster)).slice(0, 18);
  const list = [...new Set([...own, ...(own.length < 18 ? read('cine.wall', []).filter(p => /^\/[\w.-]+$/.test(p)) : [])])].slice(0, 18);
  const tiles = Array.from({ length: 18 }, (_, i) => list.length ? list[(i + Math.floor(i / list.length)) % list.length] : '');
  el.innerHTML = [0, 1, 2].map(c => { const t = tiles.filter((_, i) => i % 3 === c).map(p => `<div>${p ? `<img decoding="async" alt="" src="${esc(img(p, 'w92'))}">` : ''}</div>`).join(''); return `<div class="col">${t}${t}</div>`; }).join('');
  return own.length;
};
function welcome() {
  try { if (sessionStorage.getItem('cine.in')) return; } catch { /* sans stockage de session, l'accueil s'affiche simplement */ }
  const w = document.createElement('form'), rest = [view, $('#tabs')];
  w.id = 'welcome'; w.setAttribute('aria-label', 'Accueil');
  w.innerHTML = `<div class="wall" aria-hidden="true"></div><div class="hello"><p class="brand"><svg viewBox="10 23 80 54" aria-hidden="true"><circle cx="37" cy="50" r="26" fill="#8f6fe8"/><circle cx="63" cy="50" r="26" fill="#cbb5ff"/><path d="M50 27.5a26 26 0 0 1 0 45 26 26 0 0 1 0-45z" fill="#f6f3fb"/><circle cx="50" cy="50" r="7.5" fill="#1b1030"/></svg>Bobine</p>${name ? `<h1 style="font-size:min(92px,calc(min(82vw, 420px) / ${Math.max(4, name.length)} / .6))">${esc(name)}</h1>` : '<label for="firstname">Quel est ton prénom ?</label><input class="field" id="firstname" maxlength="24" autocomplete="given-name" required>'}<button class="btn hot wide">Entrer</button></div>`;
  document.body.append(w); rest.forEach(e => e.inert = true); document.documentElement.classList.add('locked');
  const bg = w.querySelector('.wall');
  bg.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
  if (wall(bg) < 18 && key) api('trending/all/week').then(r => { const had = read('cine.wall', []).length; write('cine.wall', r.results.map(x => x.poster_path).filter(Boolean)); if (!had && w.isConnected) wall(bg); }).catch(() => {});
  w.addEventListener('submit', e => {
    e.preventDefault();
    const f = w.querySelector('#firstname');
    if (f) { if (!f.value.trim()) { f.value = ''; f.focus(); return; } name = f.value.trim(); write('cine.name', name); if (route() === 'bilan') render(); }
    try { sessionStorage.setItem('cine.in', '1'); } catch { /* idem */ }
    rest.forEach(x => x.inert = false); document.documentElement.classList.remove('locked');
    document.activeElement?.blur(); w.classList.add('out'); setTimeout(() => w.remove(), 450);
  });
}

cur = route(); render(); welcome(); complete().then(refreshNow);
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { if ($('#welcome')) location.reload(); }, { once: true }); // nouvelle version : prise tout de suite sur l'écran d'accueil
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
}

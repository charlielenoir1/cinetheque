'use strict';
{
/* ---------- Données (sur l'appareil uniquement) ---------- */
const $ = s => document.querySelector(s), view = $('#view'), sheet = $('#sheet');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Stockage plein : modification non enregistrée'); return false; } };
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const OFF = ['Congé', 'Férié', 'Maladie', 'Autre'];
const EPOCH = '0000-01-01', LONG = 14 * 60; // au-delà de 14 h, le départ a sans doute été oublié
// sessions : { id, date, start, end, pause, note }, heures en « HH:MM » ; une fin avant le début tombe le lendemain
// off : { date: motif } ; plans : heures prévues par jour (minutes, lundi d'abord), valables à partir de « from »
const blank = () => ({ sessions: [], off: {}, plans: [{ from: EPOCH, days: [420, 420, 420, 420, 420, 0, 0] }] });
let data, timer, byDay, first;
function load() { data = clean(read('heures.data', null)) || blank(); timer = read('heures.timer', null); index(); }
function index() {
  byDay = new Map();
  data.sessions.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  for (const s of data.sessions) { if (!byDay.has(s.date)) byDay.set(s.date, []); byDay.get(s.date).push(s); }
  first = [...byDay.keys(), ...Object.keys(data.off)].sort()[0] || '';
}
function save() { index(); write('heures.data', data); render(); }
function saveTimer() { if (timer) write('heures.timer', timer); else localStorage.removeItem('heures.timer'); }
const isDate = d => /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(noon(d)) && iso(noon(d)) === d, isTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
function clean(d) { // écarte tout ce qui n'a pas la forme attendue (sauvegarde importée, stockage abîmé)
  if (!d || !Array.isArray(d.sessions)) return null;
  const out = blank();
  for (const s of d.sessions) {
    if (!s || !isDate(s.date) || !isTime(s.start) || !isTime(s.end) || s.start === s.end) continue;
    const pause = Math.max(0, Math.round(+s.pause || 0));
    if (pause < span(s)) out.sessions.push({ id: String(s.id || uid()), date: s.date, start: s.start, end: s.end, pause, note: String(s.note || '') });
  }
  for (const [k, v] of Object.entries(d.off || {})) if (isDate(k)) out.off[k] = String(v);
  const plans = (Array.isArray(d.plans) ? d.plans : []).filter(p => p && typeof p.from === 'string' && Array.isArray(p.days) && p.days.length === 7 && p.days.every(n => n >= 0 && n <= 1440));
  if (plans.some(p => p.from === EPOCH)) out.plans = plans.sort((a, b) => a.from.localeCompare(b.from));
  return out;
}

/* ---------- Dates et durées ---------- */
const pad = n => String(n).padStart(2, '0');
function iso(d) { return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function noon(k) { return new Date(k + 'T12:00:00'); } // midi : les changements d'heure ne décalent jamais le jour
const add = (k, n) => { const d = noon(k); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (k, n) => { const d = noon(k), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return iso(d); };
const today = () => iso(new Date());
const wd = k => (noon(k).getDay() + 6) % 7;
const monday = k => add(k, -wd(k));
const monthStart = k => k.slice(0, 8) + '01', monthEnd = k => add(addMonths(monthStart(k), 1), -1);
const range = (a, b) => { const r = []; for (let d = a; d <= b; d = add(d, 1)) r.push(d); return r; };
const say = (k, o) => noon(k).toLocaleDateString('fr-FR', o);
function weekNo(k) { const th = add(monday(k), 3), y = th.slice(0, 4); return Math.round((noon(th) - noon(monday(y + '-01-04'))) / 6048e5 + .5); }
const mins = t => +t.slice(0, 2) * 60 + +t.slice(3);
function span(s) { const n = mins(s.end) - mins(s.start); return n > 0 ? n : n + 1440; }
const len = s => span(s) - s.pause;
const fmt = m => m < 60 ? `${m}\u00a0min` : `${Math.floor(m / 60)}\u00a0h${m % 60 ? '\u00a0' + pad(m % 60) : ''}`;
const signed = m => (m > 0 ? '+' : m < 0 ? '−' : '') + (m ? fmt(Math.abs(m)) : '0\u00a0h');
const clock = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- Calculs ---------- */
const live = () => timer ? Math.max(0, Math.floor(((timer.since || Date.now()) - timer.start - timer.paused) / 6e4)) : 0;
const now = () => Math.floor(Date.now() / 6e4) * 6e4; // pointages à la minute : la durée affichée est celle qui sera enregistrée
const timerDay = () => timer ? iso(new Date(timer.start)) : '';
const worked = d => (byDay.get(d) || []).reduce((n, s) => n + len(s), 0) + (d === timerDay() ? live() : 0);
const planned = d => data.off[d] ? 0 : data.plans.findLast(p => p.from <= d).days[wd(d)];
const due = d => first && d < first ? 0 : planned(d); // rien n'est attendu avant le premier jour suivi
const total = (days, f) => days.reduce((n, d) => n + f(d), 0);
function gap(a, b) { // écart entre travaillé et prévu ; null si rien n'est encore suivi sur la période
  const t = today(), from = first && first > a ? first : a, to = b > t ? t : b;
  if (!first || from > to) return null;
  return total(range(from, to), d => { const g = worked(d) - planned(d); return d === t ? Math.max(0, g) : g; }); // la journée en cours ne compte pas comme un retard
}
function clash(s) { // créneau existant qui chevauche s, y compris la veille et le lendemain
  const at = x => { const o = Math.round((noon(x.date) - noon(s.date)) / 864e5) * 1440 + mins(x.start); return [o, o + span(x)]; };
  const [a, b] = at(s);
  return [-1, 0, 1].flatMap(n => byDay.get(add(s.date, n)) || []).find(x => { const [c, d] = at(x); return x.id !== s.id && c < b && a < d; });
}
function check(s) {
  if (!isDate(s.date)) return 'Choisis une date.';
  if (!isTime(s.start) || !isTime(s.end)) return 'Indique l’heure de début et l’heure de fin.';
  if (s.start === s.end) return 'Le début et la fin sont à la même heure.';
  if (!(s.pause >= 0)) return 'La pause doit être un nombre de minutes.';
  if (s.pause >= span(s)) return 'La pause est plus longue que le créneau.';
  const c = clash(s);
  return c ? `Ce créneau en chevauche un autre : ${c.start} – ${c.end}${c.date === s.date ? '' : ' le ' + say(c.date, { day: 'numeric', month: 'long' })}.` : '';
}

/* ---------- Écrans ---------- */
let page = 'jour', at = ''; // at vide : aujourd'hui, même si minuit passe
const day = () => at || today();
const arrow = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d < 0 ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'}"/></svg>`;
const NAMES = { jour: ['Jour précédent', 'Jour suivant'], semaine: ['Semaine précédente', 'Semaine suivante'], mois: ['Mois précédent', 'Mois suivant'], annee: ['Année précédente', 'Année suivante'] };
const WHOLE = { semaine: monday, mois: monthStart, annee: k => k.slice(0, 4), jour: k => k };
function head(title, sub, prev, next) {
  const here = WHOLE[page](day()) === WHOLE[page](today());
  return `<header><div><h1>${title}</h1>${sub ? `<p class="soft small">${sub}</p>` : ''}</div><div class="step"><a href="#${page}/${prev}" aria-label="${NAMES[page][0]}">${arrow(-1)}</a>${here ? '' : `<a href="#${page}" style="padding:0 12px">Auj.</a>`}<a href="#${page}/${next}" aria-label="${NAMES[page][1]}">${arrow(1)}</a></div></header>`;
}
function summary(a, b) {
  const g = gap(a, b), all = first ? gap(first, today()) : null, current = a <= today() && b >= today();
  return `<p class="big">${fmt(total(range(a, b), worked))}</p><p class="soft">sur ${fmt(total(range(a, b), due))} prévues</p>
  <dl class="sum"><dt>${current ? 'Écart à ce jour' : 'Écart'}</dt><dd class="num">${g === null ? '–' : signed(g)}</dd>${all === null ? '' : `<dt>Solde depuis le ${say(first, { day: 'numeric', month: 'short', year: 'numeric' })}</dt><dd class="num">${signed(all)}</dd>`}</dl>`;
}
function bars(rows) { // rows : { href, name, sub, w, p, now, off }
  const max = Math.max(60, ...rows.map(r => Math.max(r.w, r.p)));
  return `<div class="list bars">${rows.map(r => `<a href="${r.href}"${r.now ? ' aria-current="date"' : ''} aria-label="${esc(`${r.name} ${r.sub || ''} : ${fmt(r.w)} sur ${fmt(r.p)} prévues${r.off ? ', ' + r.off : ''}`)}"><span class="name day">${r.name}${r.sub ? `<small>${r.sub}</small>` : ''}</span><span class="plot">${r.w ? `<i style="width:${r.w / max * 100}%"></i>` : ''}${r.p ? `<b style="left:${r.p / max * 100}%"></b>` : ''}</span><span class="val num${r.w ? '' : ' none'}">${r.w ? fmt(r.w) : r.off ? esc(r.off) : '–'}</span></a>`).join('')}</div><p class="key soft small">Heures prévues</p>`;
}
function band(d) {
  const list = (byDay.get(d) || []).map(s => [mins(s.start), mins(s.start) + span(s)]);
  if (d === timerDay()) { const a = mins(clock(timer.start)); list.push([a, a + Math.max(1, Math.floor(((timer.since || Date.now()) - timer.start) / 6e4)), 1]); }
  const from = Math.floor(Math.min(8 * 60, ...list.map(x => x[0])) / 120) * 2, to = Math.min(48, Math.ceil(Math.max(20 * 60, ...list.map(x => x[1])) / 120) * 2);
  const x = m => (m / 60 - from) / (to - from) * 100, by = to - from > 14 ? 4 : 2, ticks = [];
  for (let h = from; h <= to; h += by) ticks.push(`<span style="left:${x(h * 60)}%">${h % 24}\u00a0h</span>`);
  return `<div class="band" aria-hidden="true"><div class="track">${list.map(([a, b, on]) => `<i${on ? ' class="live"' : ''} style="left:${x(a)}%;width:${x(b) - x(a)}%"></i>`).join('')}</div><div class="hours">${ticks.join('')}</div></div>`;
}
function punch() {
  if (!timer) return `<div class="punch"><button class="btn hot wide" data-act="start">Pointer l’arrivée</button></div>`;
  const since = `${timerDay() === today() ? '' : say(timerDay(), { weekday: 'long' }) + ' '}à ${clock(timer.start)}`, off = Math.round(timer.paused / 6e4);
  return `<div class="punch"><p>${timer.since ? `En pause depuis ${clock(timer.since)}.` : `Au travail, arrivée ${since}.`}${off ? ` ${fmt(off)} de pause.` : ''} <button class="link" data-act="arrival">Corriger l’arrivée</button></p><div class="pair"><button class="btn" data-act="${timer.since ? 'resume' : 'pause'}">${timer.since ? 'Reprendre' : 'Pause'}</button><button class="btn hot" data-act="stop">Pointer le départ</button></div></div>`;
}
const screens = {
  jour() {
    const d = day(), t = today(), w = worked(d), p = planned(d), off = data.off[d], left = p - w, list = byDay.get(d) || [];
    let state = p ? `sur ${fmt(p)} prévues` : off ? `${esc(off)}, aucune heure prévue` : 'Aucune heure prévue';
    if (w && left < 0) state += `, ${signed(-left)}`;
    else if (w && d === t && left > 0) state += `, encore ${fmt(left)}${timer && !timer.since && timerDay() === t ? ` (jusqu’à ${clock(Date.now() + left * 6e4)})` : ''}`;
    return head(say(d, { weekday: 'long', day: 'numeric', month: 'long' }), d.slice(0, 4) === t.slice(0, 4) ? '' : d.slice(0, 4), add(d, -1), add(d, 1))
      + `<p class="big">${w ? fmt(w) : '0\u00a0h'}</p><p class="soft">${state}</p>${band(d)}${d === t ? punch() : ''}
      <h2>Créneaux</h2><div class="list">${list.map(s => `<button class="slot" data-act="edit" data-id="${esc(s.id)}"><span><strong class="num">${s.start} – ${s.end}</strong>${s.pause || s.note ? `<small>${[s.pause ? `Pause ${fmt(s.pause)}` : '', esc(s.note)].filter(Boolean).join(' · ')}</small>` : ''}</span><span class="num">${fmt(len(s))}</span></button>`).join('') || `<p class="void">${d === timerDay() ? 'Le créneau en cours s’ajoutera ici à ton départ.' : d === t ? 'Pointe ton arrivée, ou ajoute un créneau à la main.' : 'Aucun créneau ce jour-là.'}</p>`}</div>
      <div class="pair" style="margin-top:10px"><button class="btn" data-act="new">Ajouter un créneau</button>${off ? '<button class="btn" data-act="present">Retirer l’absence</button>' : '<button class="btn" data-act="off">Noter une absence</button>'}</div>`;
  },
  semaine() {
    const a = monday(day()), b = add(a, 6), same = a.slice(0, 7) === b.slice(0, 7);
    return head(`Semaine ${weekNo(a)}`, `${say(a, same ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} – ${say(b, { day: 'numeric', month: 'long', year: 'numeric' })}`, add(a, -7), add(a, 7))
      + summary(a, b) + bars(range(a, b).map(d => ({ href: '#jour/' + d, name: DAYS[wd(d)], sub: say(d, { day: 'numeric', month: 'short' }), w: worked(d), p: due(d), now: d === today(), off: data.off[d] })));
  },
  mois() {
    const a = monthStart(day()), b = monthEnd(a), t = today(), short = m => `${Math.floor(m / 60)}:${pad(m % 60)}`, rows = [];
    for (let m = monday(a); m <= b; m = add(m, 7)) {
      const days = range(m, add(m, 6)), sum = total(days.filter(d => d >= a && d <= b), worked);
      rows.push(`<tr>${days.map(d => { if (d < a || d > b) return '<td></td>'; const w = worked(d), off = data.off[d]; return `<td><a href="#jour/${d}"${d === t ? ' class="now" aria-current="date"' : ''} aria-label="${esc(`${say(d, { weekday: 'long', day: 'numeric', month: 'long' })} : ${w ? fmt(w) : off || 'rien'}`)}">${+d.slice(8)}${w ? `<b class="num">${short(w)}</b>` : off ? `<span class="off">Abs.</span>` : ''}</a></td>`; }).join('')}<td class="wk"><a href="#semaine/${m}" aria-label="Semaine ${weekNo(m)} : ${fmt(sum)} ce mois-ci">S${weekNo(m)}<b class="num">${sum ? short(sum) : '–'}</b></a></td></tr>`);
    }
    return head(say(a, { month: 'long', year: 'numeric' }), '', addMonths(a, -1), addMonths(a, 1)) + summary(a, b)
      + `<table class="cal"><thead><tr>${DAYS.map(d => `<th scope="col"><abbr title="${d}" style="text-decoration:none">${d[0].toUpperCase()}</abbr></th>`).join('')}<th scope="col" style="width:15%;text-align:right;padding-right:6px">Total</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  },
  annee() {
    const y = day().slice(0, 4), a = y + '-01-01', months = Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}-01`);
    return head(y, '', addMonths(a, -12), addMonths(a, 12)) + summary(a, y + '-12-31')
      + bars(months.map(m => { const days = range(m, monthEnd(m)); return { href: '#mois/' + m, name: say(m, { month: 'long' }), w: total(days, worked), p: total(days, due), now: m === monthStart(today()) }; }));
  },
  reglages() {
    const p = data.plans.findLast(p => p.from <= today()).days, at = read('heures.saved', 0);
    return `<header><h1>Réglages</h1></header>
      <h2 style="margin-top:0">Heures prévues</h2><form id="plan" class="stack" novalidate><p class="soft">Par exemple 7, 7,5 ou 7h30. Laisse 0 pour un jour non travaillé.</p>
      <div class="week">${DAYS.map((d, i) => `<label><span class="day" style="display:block">${d}</span><input class="field" name="d${i}" autocomplete="off" value="${p[i] ? fmt(p[i]) : 0}"></label>`).join('')}<strong>Total</strong><strong class="num" id="sum" style="text-align:right;padding-right:14px">${fmt(p.reduce((x, y) => x + y, 0))}</strong></div>
      <label>Appliquer<select class="field" name="scope"><option value="week">À partir de cette semaine</option><option value="all">Partout, semaines passées comprises</option></select></label>
      <p class="err" role="alert"></p><button class="btn hot">Enregistrer les heures prévues</button></form>
      <h2>Exporter</h2><div class="stack"><p class="soft">Un tableau de tous tes créneaux et absences, à ouvrir dans Excel ou Numbers.</p><button class="btn" data-act="csv">Exporter le tableau</button></div>
      <h2>Sauvegarde</h2><div class="stack"><p class="soft">Tes heures n’existent que sur cet appareil. ${at ? `Dernière sauvegarde le ${new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'Aucune sauvegarde pour l’instant.'}</p><button class="btn" data-act="backup">Sauvegarder</button><button class="btn" data-act="restore">Restaurer une sauvegarde</button><input type="file" id="file" accept=".json,application/json" hidden></div>`;
  }
};
function route() {
  const [p, d] = location.hash.slice(1).split('/');
  page = Object.hasOwn(screens, p) ? p : 'jour'; at = d && isDate(d) && d !== today() ? d : '';
  render(); scrollTo(0, 0);
}
function render() {
  const f = view.contains(document.activeElement) ? document.activeElement : null, k = f && (f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : f.dataset.act ? `[data-act="${f.dataset.act}"]` : f.getAttribute('href') ? `[href="${f.getAttribute('href')}"]` : '');
  view.innerHTML = screens[page]();
  if (k) view.querySelector(k)?.focus({ preventScroll: true });
  for (const a of $('#tabs').children) { // les onglets gardent la période consultée
    const id = a.getAttribute('href').slice(1).split('/')[0];
    a.setAttribute('href', '#' + id + (at && id !== 'reglages' ? '/' + at : ''));
    if (id === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

/* ---------- Fenêtres ---------- */
let editing = null, undo = null, toastTimer;
function toast(text, back) {
  undo = back || null;
  $('#toast').innerHTML = `<span>${esc(text)}</span>${back ? '<button data-act="undo">Annuler</button>' : ''}`;
  $('#toast').classList.add('on'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').classList.remove('on'); undo = null; }, back ? 7000 : 3500);
}
function open(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); }
function slotSheet(s, kind, title, error = '') { // kind : new, edit ou timer (pointage en cours à terminer)
  editing = { kind, id: s.id };
  open(`<form id="slot" class="stack" novalidate><h1 id="sheet-title">${title}</h1><label>Date<input class="field" type="date" name="date" value="${s.date}"></label>
    <div class="pair"><label>Début<input class="field" type="time" name="start" value="${s.start}"></label><label>Fin<input class="field" type="time" name="end" value="${s.end}"></label></div>
    <label>Pause, en minutes<input class="field" type="number" inputmode="numeric" min="0" name="pause" value="${s.pause || ''}" placeholder="0"></label>
    <label>Note<input class="field" name="note" maxlength="200" value="${esc(s.note)}" placeholder="Client, projet, lieu…"></label>
    <p class="err" role="alert">${esc(error)}</p><button class="btn hot">Enregistrer</button>
    <div class="pair">${kind === 'new' ? '' : `<button type="button" class="btn" data-act="remove">${kind === 'timer' ? 'Abandonner ce pointage' : 'Supprimer'}</button>`}<button type="button" class="btn" data-act="close"${kind === 'new' ? ' style="grid-column:span 2"' : ''}>Annuler</button></div></form>`);
}
const finished = end => ({ id: uid(), date: timerDay(), start: clock(timer.start), end, pause: Math.round(timer.paused / 6e4), note: '' });
const acts = {
  start() { timer = { start: now(), paused: 0, since: null }; saveTimer(); render(); },
  pause() { timer.since = now(); saveTimer(); render(); },
  resume() { timer.paused += now() - timer.since; timer.since = null; saveTimer(); render(); },
  stop() {
    const until = timer.since || now(), s = finished(clock(until)); // un départ pendant la pause compte depuis le début de la pause
    if (until - timer.start > LONG * 6e4) return slotSheet({ ...s, end: '' }, 'timer', 'Départ oublié ?', 'Ce pointage dure depuis plus de 14 heures. Indique l’heure de fin.');
    if (s.start === s.end || s.pause >= span(s)) { const old = timer; timer = null; saveTimer(); render(); return toast('Moins d’une minute : rien n’est enregistré', () => { timer = old; saveTimer(); render(); }); }
    const e = check(s);
    if (e) return slotSheet(s, 'timer', 'Terminer le pointage', e);
    const old = timer; data.sessions.push(s); timer = null; saveTimer(); save();
    toast(`${fmt(len(s))} enregistrées`, () => { data.sessions = data.sessions.filter(x => x.id !== s.id); timer = old; saveTimer(); save(); });
  },
  arrival() { open(`<form id="arrive" class="stack" novalidate><h1 id="sheet-title">Corriger l’arrivée</h1><label>Heure d’arrivée<input class="field" type="time" name="start" value="${clock(timer.start)}"></label><p class="err" role="alert"></p><button class="btn hot">Enregistrer</button><button type="button" class="btn" data-act="close">Annuler</button></form>`); },
  new() {
    const d = day(), list = byDay.get(d) || [], last = data.sessions.findLast(s => s.date < d); // journée vide : reprend les horaires du dernier jour saisi
    const s = list.length ? { start: list.at(-1).end, end: '', pause: 0 } : last ? { start: last.start, end: last.end, pause: last.pause } : { start: '09:00', end: '', pause: 0 };
    slotSheet({ id: uid(), date: d, note: '', ...s }, 'new', 'Nouveau créneau');
  },
  edit(b) { slotSheet(data.sessions.find(s => s.id === b.dataset.id), 'edit', 'Modifier le créneau'); },
  remove() {
    sheet.close();
    if (editing.kind === 'timer') { const old = timer; timer = null; saveTimer(); render(); return toast('Pointage abandonné', () => { timer = old; saveTimer(); render(); }); }
    const s = data.sessions.find(x => x.id === editing.id);
    data.sessions = data.sessions.filter(x => x !== s); save();
    toast('Créneau supprimé', () => { data.sessions.push(s); save(); });
  },
  off() { const d = day(); open(`<form id="away" class="stack" novalidate><h1 id="sheet-title">Noter une absence</h1><p class="soft">Aucune heure n’est attendue ces jours-là.</p><label>Motif<select class="field" name="why">${OFF.map(o => `<option>${o}</option>`).join('')}</select></label><div class="pair"><label>Du<input class="field" type="date" name="from" value="${d}"></label><label>Au<input class="field" type="date" name="to" value="${d}"></label></div><p class="err" role="alert"></p><button class="btn hot">Enregistrer</button><button type="button" class="btn" data-act="close">Annuler</button></form>`); },
  present() { const d = day(), was = data.off[d]; delete data.off[d]; save(); toast('Absence retirée', () => { data.off[d] = was; save(); }); },
  close() { sheet.close(); },
  undo() { const f = undo; $('#toast').classList.remove('on'); undo = null; f?.(); },
  csv() {
    if (!first) return toast('Rien à exporter pour l’instant');
    const cell = v => { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const rows = [...data.sessions.map(s => [s.date, DAYS[wd(s.date)], s.start, s.end, s.pause, (len(s) / 60).toFixed(2).replace('.', ','), s.note]), ...Object.entries(data.off).map(([d, w]) => [d, DAYS[wd(d)], '', '', '', '', w])].sort((a, b) => (a[0] + a[2]).localeCompare(b[0] + b[2]));
    give('\ufeff' + [['Date', 'Jour', 'Début', 'Fin', 'Pause (min)', 'Durée (h)', 'Note'], ...rows].map(r => r.map(cell).join(';')).join('\r\n'), `heures-${today()}.csv`, 'text/csv');
  },
  async backup() { if (await give(JSON.stringify({ app: 'heures', version: 1, ...data }), `heures-sauvegarde-${today()}.json`, 'application/json')) { write('heures.saved', Date.now()); render(); } },
  restore() { $('#file').click(); }
};
async function give(text, name, type) { // feuille de partage sur téléphone, téléchargement ailleurs
  const file = new File([text], name, { type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); toast('Fichier créé'); return true;
}
function parse(v) { // « 7 », « 7,5 », « 7h30 », « 7:30 », « 45 min » → minutes
  v = v.replace(/\s/g, '').toLowerCase().replace(',', '.');
  let m, n = NaN;
  if (!v) n = 0; else if ((m = v.match(/^(\d{1,2})[h:](\d{1,2})?$/))) n = +(m[2] || 0) < 60 ? m[1] * 60 + +(m[2] || 0) : NaN;
  else if ((m = v.match(/^(\d+)min$/))) n = +m[1]; else if (/^\d+(\.\d+)?$/.test(v)) n = Math.round(v * 60);
  return n <= 1440 ? n : NaN;
}
const forms = {
  slot(f, fail) {
    const s = { id: editing.id, date: f.date.value, start: f.start.value, end: f.end.value, pause: f.pause.validity.badInput ? NaN : Math.round(+f.pause.value), note: f.note.value.trim() }, e = check(s);
    if (e) return fail(e);
    data.sessions = data.sessions.filter(x => x.id !== s.id); data.sessions.push(s);
    if (editing.kind === 'timer') { timer = null; saveTimer(); }
    sheet.close(); save(); toast(`${fmt(len(s))} enregistrées`);
  },
  arrive(f, fail) {
    if (!isTime(f.start.value)) return fail('Indique une heure.');
    const d = new Date(timer.start); d.setHours(+f.start.value.slice(0, 2), +f.start.value.slice(3), 0, 0);
    if (d > (timer.since || Date.now()) - timer.paused) return fail('Cette heure est trop tardive pour ce pointage.');
    timer.start = +d; saveTimer(); sheet.close(); render();
  },
  away(f, fail) {
    const a = f.from.value, b = f.to.value;
    if (!isDate(a) || !isDate(b)) return fail('Choisis les deux dates.');
    if (b < a) return fail('La fin est avant le début.');
    if (b > add(a, 366)) return fail('Une absence peut durer un an au plus.');
    const days = range(a, b).filter(d => a === b || data.off[d] || planned(d)); // sur une période, les jours déjà libres restent libres
    if (!days.length) return fail('Aucun jour travaillé sur cette période.');
    for (const d of days) data.off[d] = f.why.value;
    sheet.close(); save(); toast(days.length > 1 ? `${days.length} jours d’absence notés` : 'Absence notée');
  },
  plan(f, fail) {
    const days = DAYS.map((_, i) => parse(f['d' + i].value)), bad = days.findIndex(isNaN);
    if (bad >= 0) { f['d' + bad].focus(); return fail(`Durée illisible pour ${DAYS[bad]}. Écris par exemple 7h30.`); }
    const from = f.scope.value === 'all' ? EPOCH : monday(today());
    data.plans = [...data.plans.filter(p => p.from < from), { from, days }];
    save(); toast('Heures prévues enregistrées');
  }
};

/* ---------- Événements ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) acts[b.dataset.act](b); else if (e.target === sheet) sheet.close();
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const err = e.target.querySelector('.err'); err.textContent = '';
  forms[e.target.id](e.target.elements, t => { err.textContent = t; });
});
document.addEventListener('input', e => {
  if (e.target.form?.id !== 'plan') return;
  const n = DAYS.reduce((t, _, i) => t + parse(e.target.form.elements['d' + i].value), 0);
  $('#sum').textContent = isNaN(n) ? '–' : fmt(n);
});
document.addEventListener('change', async e => {
  if (e.target.id !== 'file' || !e.target.files[0]) return;
  let d = null;
  try { d = JSON.parse(await e.target.files[0].text()); } catch { /* traité juste après */ }
  e.target.value = '';
  const next = d?.app === 'heures' && clean(d);
  if (!next) return toast('Ce fichier n’est pas une sauvegarde de tes heures');
  const old = data; data = next; save();
  toast(`${data.sessions.length} créneaux restaurés`, () => { data = old; save(); });
});
let minute = '';
function tick() { // une minute de plus ou un nouveau jour : l'écran se met à jour, sauf pendant la saisie des réglages
  const m = today() + clock(Date.now());
  if (m !== minute && page !== 'reglages' && !document.hidden) { minute = m; render(); }
}
setInterval(tick, 1000);
document.addEventListener('visibilitychange', tick);
addEventListener('storage', e => { if (!e.key || e.key.startsWith('heures.')) { load(); if (page !== 'reglages') render(); } });
addEventListener('hashchange', route);
load(); route();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}

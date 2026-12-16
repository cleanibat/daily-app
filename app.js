// Boucle — app perso (web app installable). Données : Supabase via la fonction "api".
const API = "https://roydmzpaflqocaaeppmi.supabase.co/functions/v1/api";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let KEY = localStorage.getItem("daily_key") || "";
let S = JSON.parse(localStorage.getItem("daily_state") || "null"); // dernier état connu (affichage instantané)
let view = "today";

// ---------- dates (heure locale de l'appareil) ----------
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// une journée se termine à 5 h du matin : cocher à 1 h compte pour la veille
const DAY_END_HOUR = 5;
const today = () => iso(new Date(Date.now() - DAY_END_HOUR * 3600000));
const parse = (s) => new Date(s + "T12:00:00");
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const diff = (a, b) => Math.round((parse(a) - parse(b)) / 86400000); // a - b en jours
const fmt = (s, o = { weekday: "short", day: "numeric", month: "short" }) => parse(s).toLocaleDateString("fr-FR", o).replace(/\.$/, "");
const ago = (s) => { const n = diff(today(), s); return n === 0 ? "aujourd'hui" : n === 1 ? "hier" : `il y a ${n} j`; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- API ----------
async function api(action, body = {}) {
  const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", "x-key": KEY }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { logout(); throw new Error("Clé invalide"); }
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}
async function refresh() {
  try {
    S = await api("state");
    localStorage.setItem("daily_state", JSON.stringify(S));
    render();
  } catch (e) { if (KEY) toast("Hors ligne : " + e.message); }
}
async function act(action, body, msg) {
  try { await api(action, body); if (msg) toast(msg); await refresh(); }
  catch (e) { toast("Échec : " + e.message); }
}

function toast(m) {
  const t = $("#toast"); t.textContent = m; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------- calculs ----------
const logsOf = (id) => (S?.logs || []).filter((l) => l.tracker_id === id).sort((a, b) => (a.day < b.day ? 1 : -1));
function intervalStatus(t) {
  const logs = logsOf(t.id);
  const last = logs[0]?.day;
  const n = t.interval_days || 1;
  if (!last) return { cls: "due", txt: "<b>Jamais noté</b>", sub: "Touche « Fait » pour démarrer le suivi", left: 0, pct: 0, last };
  const next = addDays(last, n);
  const left = diff(next, today());
  const since = diff(today(), last);
  const pct = Math.min(100, Math.max(4, (since / n) * 100));
  const sub = `Dernière fois : ${fmt(last)} · ${ago(last)}${hasDose(t) ? ` · ${amt(dayTotal(t, last), t)}` : ""}`;
  if (last === today()) return { cls: "ok", txt: `<b>Fait aujourd'hui</b>`, sub: `Prochain : ${n === 1 ? "demain" : fmt(next)}`, left, pct: 4, last, doneToday: true };
  if (left < 0) return { cls: "late", txt: `<b>En retard de ${-left} j</b>`, sub, left, pct, last };
  if (left === 0) return { cls: "due", txt: `<b>À faire aujourd'hui</b>`, sub, left, pct, last };
  return { cls: "", txt: `Prochain ${left === 1 ? "<b>demain</b>" : `dans <b>${left} j</b>`}`, sub, left, pct, last };
}
function streak(id) {
  const set = new Set(logsOf(id).map((l) => l.day));
  let d = set.has(today()) ? today() : addDays(today(), -1), n = 0;
  while (set.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
// ---------- doses ----------
const UNIT_GROUPS = [
  ["Poids", ["µg", "mg", "g", "kg"]],
  ["Liquide", ["gouttes", "ml", "cl", "L"]],
  ["Autres", ["gélules", "comprimés", "cuillères", "doses", "UI"]],
];
const nfmt = (v) => String(Math.round(Number(v) * 100) / 100).replace(".", ",");
const hasDose = (t) => t && t.dose != null && t.dose !== "";
const amt = (v, t) => (v == null || v === "" ? "" : `${nfmt(v)}${t.unit ? " " + t.unit : ""}`);
// une prise notée avant le réglage de la dose compte comme la dose par défaut
const dayTotal = (t, d) => logsOf(t.id).filter((l) => l.day === d).reduce((n, l) => n + (l.amount != null ? Number(l.amount) : Number(t.dose) || 0), 0);
// dose à prendre aujourd'hui : la dose par défaut, doublée le lendemain d'un oubli si le rattrapage est activé
function suggested(t) {
  if (!hasDose(t)) return { amount: null, catchUp: false };
  const base = Number(t.dose), logs = logsOf(t.id), days = new Set(logs.map((l) => l.day));
  let catchUp = false;
  if (t.catch_up && logs.length && !days.has(today())) {
    if (t.kind === "interval") catchUp = intervalStatus(t).left < 0;
    else catchUp = !days.has(addDays(today(), -1)) && logs.some((l) => l.day < addDays(today(), -1));
  }
  return { amount: catchUp ? base * 2 : base, catchUp };
}
const dayRow = (d) => (S?.days || []).find((x) => x.day === d) || {};
const hm = (min) => (min == null ? "–" : `${Math.floor(min / 60)} h ${pad(Math.round(min % 60))}`);

// ---------- rendu ----------
function render() {
  if (!S) return;
  if (view === "today") renderToday();
  if (view === "history") renderHistory();
  if (view === "settings") renderSettings();
}

function renderToday() {
  const t = today();
  const trackers = (S.trackers || []).filter((x) => x.active);
  const intervals = trackers.filter((x) => x.kind === "interval")
    .map((x) => ({ x, s: intervalStatus(x) }))
    .sort((a, b) => (a.s.doneToday ? 1 : 0) - (b.s.doneToday ? 1 : 0) || a.s.left - b.s.left);
  const habits = trackers.filter((x) => x.kind === "habit");
  const dueCount = intervals.filter((i) => i.s.left <= 0 && !i.s.doneToday).length;
  const d = dayRow(t);
  const yd = dayRow(addDays(t, -1));
  const wk = (S.workouts || []);
  const lastW = wk[0];
  const weekStart = addDays(t, -((parse(t).getDay() + 6) % 7));
  const weekW = wk.filter((w) => w.day >= weekStart);
  const sleep = d.sleep_min ?? null;
  const healthDay = (S.days || []).find((x) => x.steps != null || x.sleep_min != null);

  $("#v-today").innerHTML = `
    <h1 class="date">${cap(fmt(t, { weekday: "long", day: "numeric", month: "long" }))}</h1>
    <p class="sub">${dueCount ? `${dueCount} chose${dueCount > 1 ? "s" : ""} à faire aujourd'hui` : "Tout est à jour 👌"}</p>

    <h2>À suivre <button data-a="add-interval">+ Ajouter</button></h2>
    <div class="card">
      ${intervals.map(({ x, s }) => `
        <div class="row">
          <div class="emoji">${esc(x.emoji)}</div>
          <div class="grow" data-a="detail" data-id="${x.id}">
            <div class="name">${esc(x.name)} <span class="cal-ico">📅</span></div>
            <div class="meta ${s.cls}">${s.txt} <span class="note-s">· ${x.interval_days === 1 ? "chaque jour" : x.interval_days === 2 ? "1 jour sur 2" : `tous les ${x.interval_days} j`}</span></div>
            <div class="meta">${s.sub}</div>
            ${(() => { const g = suggested(x); return g.catchUp ? `<div class="meta late"><b>Rattrapage : ${amt(g.amount, x)}</b> pour compenser l'oubli</div>` : ""; })()}
            <div class="bar ${s.cls}"><i style="width:${s.pct}%"></i></div>
          </div>
          <button class="done-btn ${s.doneToday ? "ok" : s.cls || "go"}" data-a="${s.doneToday ? "undo" : "done"}" data-id="${x.id}">${s.doneToday ? `✓ ${hasDose(x) ? amt(dayTotal(x, t), x) : "Fait"}` : hasDose(x) ? amt(suggested(x).amount, x) : "Fait"}</button>
        </div>`).join("") || `<div class="empty">Rien à suivre pour l'instant.</div>`}
    </div>

    <h2>Habitudes <button data-a="add-habit">+ Ajouter</button></h2>
    <div class="card">
      ${habits.filter(hasDose).map((h) => {
        const on = logsOf(h.id).some((l) => l.day === t); const st = streak(h.id); const g = suggested(h);
        return `<div class="row">
          <div class="emoji">${esc(h.emoji)}</div>
          <div class="grow" data-a="detail" data-id="${h.id}">
            <div class="name">${esc(h.name)} <span class="cal-ico">📅</span></div>
            <div class="meta ${on ? "ok" : g.catchUp ? "late" : ""}">${on ? `<b>Pris aujourd'hui</b> · ${amt(dayTotal(h, t), h)}` : g.catchUp ? `<b>Rattrapage : ${amt(g.amount, h)}</b> · oublié hier` : "Pas encore pris aujourd'hui"}</div>
            <div class="meta">Chaque jour · ${amt(h.dose, h)}${st > 1 ? ` · 🔥 ${st} j` : ""}</div>
          </div>
          <button class="done-btn ${on ? "ok" : g.catchUp ? "late" : "go"}" data-a="toggle" data-id="${h.id}">${on ? `✓ ${amt(dayTotal(h, t), h)}` : amt(g.amount, h)}</button>
        </div>`;
      }).join("")}
      ${habits.filter((h) => !hasDose(h)).length ? `<div class="chips">${habits.filter((h) => !hasDose(h)).map((h) => {
        const on = logsOf(h.id).some((l) => l.day === t); const st = streak(h.id);
        return `<button class="chip ${on ? "on" : ""}" data-a="toggle" data-id="${h.id}">${esc(h.emoji)} ${esc(h.name)}${st > 1 ? ` <small>🔥${st}</small>` : ""}</button>`;
      }).join("")}</div>` : habits.length ? "" : `<div class="empty">Ajoute une habitude à cocher chaque jour (eau, lecture…).</div>`}
    </div>

    <h2>Sport <button data-a="add-workout">+ Séance</button></h2>
    <div class="card">
      <div class="row">
        <div class="emoji">🏋️</div>
        <div class="grow">
          <div class="name">${lastW ? `${esc(lastW.type)}${lastW.minutes ? ` · ${lastW.minutes} min` : ""}` : "Aucune séance enregistrée"}</div>
          <div class="meta">${lastW ? `Dernière séance ${fmt(lastW.day)} (<b>${ago(lastW.day)}</b>)` : "Elles arrivent d'Apple Santé ou s'ajoutent à la main"} · ${weekW.length} cette semaine</div>
        </div>
      </div>
      ${d.exercise_min != null ? `<div class="row"><div class="emoji">⏱️</div><div class="grow"><div class="name">${d.exercise_min} min d'exercice</div><div class="meta">Aujourd'hui${d.active_kcal ? ` · ${d.active_kcal} kcal actives` : ""}</div></div></div>` : ""}
    </div>

    <h2>Santé</h2>
    <div class="stats">
      <div class="stat"><div class="v">${(d.steps ?? yd.steps) != null ? Number(d.steps ?? yd.steps).toLocaleString("fr-FR") : "–"}</div><div class="l">pas ${d.steps == null && yd.steps != null ? "(hier)" : ""}</div></div>
      <div class="stat"><div class="v">${hm(sleep)}</div><div class="l">sommeil</div></div>
      <div class="stat tap" data-a="weight"><div class="v">${lastWeight() ?? "–"}${lastWeight() ? "<small> kg</small>" : ""}</div><div class="l">poids · ${weightHint()}</div></div>
    </div>
    ${healthDay ? "" : `<p class="note-s" style="margin:8px 6px">Pas encore de données Apple Santé : configure le Raccourci dans Réglages.</p>`}

    <h2>Humeur & énergie</h2>
    <div class="card pad">
      <div class="lbl"><span>Humeur</span></div>
      <div class="scale" data-k="mood">${["😞", "😕", "😐", "🙂", "😄"].map((e, i) => `<button class="${d.mood === i + 1 ? "on" : ""}" data-v="${i + 1}">${e}</button>`).join("")}</div>
      <div class="lbl" style="margin-top:14px"><span>Énergie</span></div>
      <div class="scale" data-k="energy">${["😴", "🥱", "🙂", "💪", "⚡️"].map((e, i) => `<button class="${d.energy === i + 1 ? "on" : ""}" data-v="${i + 1}">${e}</button>`).join("")}</div>
      <textarea class="note" id="dayNote" placeholder="Une note sur la journée…">${esc(d.note || "")}</textarea>
    </div>`;
}
// ---------- poids ----------
// une pesée isolée varie d'un jour à l'autre : on raisonne en moyennes sur 2 semaines
let wPeriod = 90;
const weights = () => (S.days || []).filter((x) => x.weight != null).map((x) => ({ d: x.day, v: Number(x.weight) })).sort((a, b) => (a.d < b.d ? -1 : 1));
const avg = (ws) => ws.reduce((n, w) => n + w.v, 0) / ws.length;
const kg = (v, sign = false) => `${sign && v > 0 ? "+" : ""}${(Math.round(v * 10) / 10).toFixed(1).replace(".", ",").replace("-", "−")} kg`;
// moyenne lissée à une date : pesées des 7 jours précédents
function smoothAt(ws, d) { const pts = ws.filter((w) => w.d >= addDays(d, -6) && w.d <= d); return pts.length ? avg(pts) : null; }
// écart entre la moyenne récente (14 j) et la moyenne autour d'il y a `days` jours
function weightTrend(days) {
  const ws = weights(); if (ws.length < 2) return null;
  const last = ws.at(-1).d, recent = ws.filter((w) => w.d >= addDays(last, -13));
  const target = addDays(today(), -days);
  const past = ws.filter((w) => w.d >= addDays(target, -10) && w.d <= addDays(target, 10) && w.d < addDays(last, -13));
  return past.length ? { delta: avg(recent) - avg(past), from: past[0].d } : null;
}
// à défaut de recul : écart depuis les premières pesées
function weightSinceStart() {
  const ws = weights(); if (ws.length < 2) return null;
  const first = ws[0].d, last = ws.at(-1).d;
  if (first >= addDays(last, -13)) return null;
  return { delta: avg(ws.filter((w) => w.d >= addDays(last, -13))) - avg(ws.filter((w) => w.d <= addDays(first, 13))), from: first };
}
function weightHint() {
  const t = weightTrend(30); if (t) return `${kg(t.delta, true)} / 30 j`;
  const s = weightSinceStart(); if (s) return `${kg(s.delta, true)} depuis le ${fmt(s.from, { day: "numeric", month: "short" })}`;
  return "toucher pour noter";
}
function weightChart(period) {
  const ws = weights().filter((w) => w.d >= addDays(today(), -period));
  if (!ws.length) return `<div class="empty">Pas encore de pesée sur cette période. Touche « poids » sur l'écran du jour pour en noter une.</div>`;
  const start = addDays(today(), -period), span = period;
  const sm = ws.map((w) => ({ d: w.d, v: smoothAt(weights(), w.d) }));
  const vals = ws.map((w) => w.v).concat(sm.map((w) => w.v));
  const min = Math.min(...vals) - 0.5, max = Math.max(...vals) + 0.5;
  const X = (d) => (diff(d, start) / span) * 300, Y = (v) => 100 - ((v - min) / (max - min)) * 90;
  const dots = ws.map((w) => `<circle cx="${X(w.d)}" cy="${Y(w.v)}" r="2.2" fill="var(--accent)" opacity=".35"/>`).join("");
  const path = sm.length > 1 ? `<polyline points="${sm.map((w) => `${X(w.d)},${Y(w.v)}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>` : "";
  const tr = weightTrend(period) || (period >= 90 ? weightSinceStart() : null);
  const lastW = weights().at(-1);
  return `<div class="chart"><svg viewBox="0 0 300 108" preserveAspectRatio="none" style="height:130px">${dots}${path}</svg>
    <div class="lbl" style="margin:6px 4px 0"><span>${kg(min + 0.5)} – ${kg(max - 0.5)}</span><span>Points : pesées · ligne : moyenne 7 j</span></div>
    <div class="w-sum">${tr ? `<b>${kg(tr.delta, true)}</b> ${weightTrend(period) ? `en ${period >= 365 ? "1 an" : period >= 180 ? "6 mois" : period >= 90 ? "3 mois" : "1 mois"}` : `depuis le ${fmt(tr.from, { day: "numeric", month: "short" })}`}` : "Pas encore assez de recul pour une tendance"} · dernière pesée ${kg(lastW.v)} le ${fmt(lastW.d, { day: "numeric", month: "short" })}</div></div>`;
}
function weightSheet() {
  const ws = weights(), last = ws.at(-1);
  sheet(`
    <h3>⚖️ Poids</h3>
    <p class="note-s" style="margin-top:-8px">Une pesée bouge d'un jour à l'autre : c'est la tendance sur plusieurs semaines qui compte.</p>
    <div class="dose-box">
      <div class="inline" style="align-items:flex-end">
        <label class="field"><span>Poids (kg)</span><input id="w-kg" type="text" inputmode="decimal" placeholder="${last ? nfmt(last.v) : "75,0"}"></label>
        <label class="field"><span>Jour</span><input id="w-day" type="date" value="${today()}" max="${today()}"></label>
      </div>
      <button class="btn primary block" id="w-save">Enregistrer la pesée</button>
    </div>
    <div class="w-trends">${[[30, "1 mois"], [90, "3 mois"], [180, "6 mois"], [365, "1 an"]].map(([d, l]) => { const t = weightTrend(d); return `<div><span class="note-s">${l}</span><b>${t ? kg(t.delta, true) : "–"}</b></div>`; }).join("")}</div>
    ${ws.length ? `<div class="lbl" style="margin-top:14px"><span>Dernières pesées</span></div><ul class="list-dates">${ws.slice(-8).reverse().map((w) => `<li><span>${cap(fmt(w.d, { weekday: "long", day: "numeric", month: "long" }))} · <b>${kg(w.v)}</b></span><button data-wdel="${w.d}">Retirer</button></li>`).join("")}</ul>` : ""}
  `, (el) => {
    $("#w-save", el).onclick = async () => {
      const v = Number($("#w-kg", el).value.replace(",", ".")); const d = $("#w-day", el).value || today();
      if (!(v > 20 && v < 400)) return toast("Indique ton poids en kg");
      closeSheet(); await act("day_save", { day: d, weight: Math.round(v * 10) / 10 }, `⚖️ ${kg(v)} noté`);
    };
    $$("[data-wdel]", el).forEach((b) => (b.onclick = async () => { closeSheet(); await act("day_save", { day: b.dataset.wdel, weight: "" }, "Pesée retirée"); }));
  });
}
function lastWeight() { const w = (S.days || []).find((x) => x.weight != null); return w ? String(w.weight).replace(".", ",") : null; }

// ---------- historique ----------
function heat(set, weeks = 17) {
  const t = today();
  const end = addDays(t, 6 - ((parse(t).getDay() + 6) % 7)); // dimanche de cette semaine
  const start = addDays(end, -(weeks * 7 - 1));
  let h = "";
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i);
    h += `<i class="${d > t ? "fut" : set.has(d) ? "on" : ""} ${d === t ? "today" : ""}" title="${d}"></i>`;
  }
  return `<div class="heat">${h}</div>`;
}
function bars(points, { unit = "", color = "var(--accent)", h = 120, fmtV = (v) => v } = {}) {
  const vals = points.map((p) => p.v).filter((v) => v != null);
  if (!vals.length) return `<div class="empty">Pas encore de données.</div>`;
  const max = Math.max(...vals), w = 100 / points.length;
  const r = points.map((p, i) => p.v == null ? "" : `<rect x="${i * w + w * 0.15}%" y="${h - 16 - (p.v / max) * (h - 28)}" width="${w * 0.7}%" height="${(p.v / max) * (h - 28)}" rx="2" fill="${color}"><title>${p.d} : ${fmtV(p.v)}${unit}</title></rect>`).join("");
  return `<div class="chart"><svg height="${h}">${r}
    <text class="ax" x="0" y="${h - 2}">${fmt(points[0].d, { day: "numeric", month: "short" })}</text>
    <text class="ax" x="100%" y="${h - 2}" text-anchor="end">aujourd'hui</text>
    <text class="ax" x="100%" y="10" text-anchor="end">max ${fmtV(max)}${unit}</text></svg></div>`;
}
function line(points, { unit = "" } = {}) {
  const ps = points.filter((p) => p.v != null);
  if (ps.length < 2) return `<div class="empty">${ps.length ? `Dernier : ${String(ps[0].v).replace(".", ",")}${unit}` : "Pas encore de données."}</div>`;
  const min = Math.min(...ps.map((p) => p.v)) - 0.5, max = Math.max(...ps.map((p) => p.v)) + 0.5;
  const n = points.length - 1;
  const pts = points.map((p, i) => p.v == null ? null : `${(i / n) * 300},${100 - ((p.v - min) / (max - min)) * 90}`).filter(Boolean).join(" ");
  return `<div class="chart"><svg viewBox="0 0 300 112" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="lbl" style="margin:4px 4px 0"><span>${ps[0].v.toString().replace(".", ",")}${unit} le ${fmt(ps[0].d, { day: "numeric", month: "short" })}</span><span>${ps.at(-1).v.toString().replace(".", ",")}${unit}</span></div></div>`;
}
function series(n, key) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = addDays(today(), -i); const r = dayRow(d); out.push({ d, v: typeof key === "function" ? key(d, r) : r[key] ?? null }); }
  return out;
}
function renderHistory() {
  const trackers = (S.trackers || []).filter((x) => x.active);
  const wdays = new Set((S.workouts || []).map((w) => w.day));
  $("#v-history").innerHTML = `
    <h1 class="date">Historique</h1><p class="sub">17 dernières semaines</p>
    ${trackers.map((x) => {
      const logs = logsOf(x.id);
      const set = new Set(logs.map((l) => l.day));
      const last30 = logs.filter((l) => diff(today(), l.day) < 30).length;
      return `<div class="card" style="margin-bottom:10px" data-a="detail" data-id="${x.id}"><div class="hhead"><div class="name">${esc(x.emoji)} ${esc(x.name)} <span class="note-s">›</span></div><div class="meta">${x.kind === "habit" && streak(x.id) > 1 ? `🔥 ${streak(x.id)} j · ` : ""}${last30} fois / 30 j</div></div>${heat(set)}</div>`;
    }).join("")}
    <div class="card" style="margin-bottom:10px"><div class="hhead"><div class="name">🏋️ Sport</div><div class="meta">${(S.workouts || []).filter((w) => diff(today(), w.day) < 30).length} séances / 30 j</div></div>${heat(wdays)}</div>
    <h2>Pas · 30 jours</h2><div class="card">${bars(series(30, "steps"), { fmtV: (v) => Math.round(v).toLocaleString("fr-FR") })}</div>
    <h2>Sommeil · 30 jours</h2><div class="card">${bars(series(30, (d, r) => (r.sleep_min != null ? r.sleep_min / 60 : null)), { unit: " h", color: "#3b8fd6", fmtV: (v) => v.toFixed(1).replace(".", ",") })}</div>
    <h2>Minutes d'exercice · 30 jours</h2><div class="card">${bars(series(30, "exercise_min"), { unit: " min", color: "#e0703a" })}</div>
    <h2>Poids <span class="w-per">${[[30, "1 m"], [90, "3 m"], [180, "6 m"], [365, "1 an"]].map(([d, l]) => `<button class="${wPeriod === d ? "on" : ""}" data-a="wperiod" data-p="${d}">${l}</button>`).join("")}</span></h2><div class="card">${weightChart(wPeriod)}</div>
    <h2>Humeur · 30 jours</h2><div class="card">${bars(series(30, "mood"), { color: "#d6a21e", fmtV: (v) => v })}</div>
    <h2>Dernières séances</h2><div class="card">${(S.workouts || []).slice(0, 12).map((w) => `<div class="row"><div class="grow"><div class="name">${esc(w.type)}${w.minutes ? ` · ${w.minutes} min` : ""}</div><div class="meta">${fmt(w.day)} · ${w.source === "santé" ? "Apple Santé" : "ajoutée à la main"}</div></div>${w.source === "manuel" ? `<button class="note-s" data-a="del-workout" data-id="${w.id}">Supprimer</button>` : ""}</div>`).join("") || `<div class="empty">Aucune séance.</div>`}</div>`;
}

// ---------- réglages ----------
function renderSettings() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const pushOk = "PushManager" in window && "serviceWorker" in navigator;
  $("#v-settings").innerHTML = `
    <h1 class="date">Réglages</h1><p class="sub">Ce que l'app suit et comment elle te prévient</p>
    <h2>Suivis <button data-a="add-interval">+ Ajouter</button></h2>
    <div class="card">${(S.trackers || []).map((x) => `
      <div class="row" data-a="edit" data-id="${x.id}">
        <div class="emoji">${esc(x.emoji)}</div>
        <div class="grow"><div class="name">${esc(x.name)}${x.active ? "" : " <span class='note-s'>(en pause)</span>"}</div>
        <div class="meta">${x.kind === "habit" ? "Habitude quotidienne" : `Tous les ${x.interval_days} j`}${x.remind && x.kind === "interval" ? " · rappel 🔔" : ""}</div></div>
        <span class="note-s">›</span>
      </div>`).join("")}</div>

    <h2>Notifications</h2>
    <div class="card pad">
      <p style="margin:0 0 10px">Rappel à <b>9 h</b> pour ce qui est dû, puis à <b>21 h</b> si ce n'est toujours pas fait.</p>
      ${!pushOk ? `<p class="note-s">Ce navigateur ne gère pas les notifications.</p>` :
        !standalone && /iPhone|iPad/.test(navigator.userAgent) ? `<p class="note-s">Sur iPhone, ajoute d'abord l'app à l'écran d'accueil (Partager → « Sur l'écran d'accueil »), puis ouvre-la depuis l'icône pour activer les notifications.</p>` :
        `<div class="btns"><button class="btn primary" data-a="push-on">${Notification.permission === "granted" ? "Réactiver" : "Activer"}</button><button class="btn" data-a="push-test">Tester</button></div>`}
    </div>

    <h2>Apple Santé</h2>
    <div class="card pad">
      <p style="margin:0 0 6px">Un Raccourci iOS envoie chaque soir tes pas, ton sommeil, ton poids, tes minutes d'exercice et tes séances (Apple Watch, Strong…).</p>
      <button class="btn block" data-a="health-help">Voir comment le configurer</button>
    </div>

    <h2>Cet appareil</h2>
    <div class="card pad">
      <div class="btns" style="margin-top:0"><button class="btn" data-a="reload">Recharger</button><button class="btn danger" data-a="logout">Se déconnecter</button></div>
    </div>`;
}

// ---------- feuilles (bottom sheets) ----------
function sheet(html, onMount) {
  const s = $("#sheet"), card = $(".sheet-card", s);
  card.innerHTML = `<button class="sheet-x" aria-label="Fermer" data-close>✕</button>` + html;
  card.style.transform = ""; card.scrollTop = 0; s.hidden = false;
  $("[data-close]", card).onclick = closeSheet;
  onMount?.(card);
}
function closeSheet() { const s = $("#sheet"); s.hidden = true; $(".sheet-card", s).style.transform = ""; }

// fermer la fiche en la balayant vers le bas (quand elle est en haut de son défilement)
(() => {
  const card = $(".sheet-card");
  let y0 = null, dy = 0;
  card.addEventListener("touchstart", (e) => {
    if (card.scrollTop > 0 || e.target.closest("input, textarea")) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0; card.style.transition = "none";
  }, { passive: true });
  card.addEventListener("touchmove", (e) => {
    if (y0 === null) return;
    dy = e.touches[0].clientY - y0;
    if (dy > 0) { card.style.transform = `translateY(${dy}px)`; if (e.cancelable) e.preventDefault(); }
  }, { passive: false });
  card.addEventListener("touchend", () => {
    if (y0 === null) return;
    card.style.transition = "transform .2s";
    if (dy > 90) { card.style.transform = "translateY(100%)"; setTimeout(closeSheet, 180); }
    else card.style.transform = "";
    y0 = null;
  });
})();

function trackerSheet(t) {
  const isNew = !t.id;
  sheet(`
    <h3>${isNew ? "Nouveau suivi" : "Modifier"}</h3>
    <div class="seg" id="kind" style="margin-bottom:14px">
      <button data-k="interval" class="${t.kind === "interval" ? "on" : ""}">Tous les X jours</button>
      <button data-k="habit" class="${t.kind === "habit" ? "on" : ""}">Habitude quotidienne</button>
    </div>
    <div class="inline">
      <label class="field" style="flex:0 0 80px"><span>Emoji</span><input id="f-emoji" value="${esc(t.emoji || "")}" maxlength="4" style="text-align:center;font-size:22px"></label>
      <label class="field"><span>Nom</span><input id="f-name" value="${esc(t.name || "")}" placeholder="Ex. Vitamine D"></label>
    </div>
    <label class="field" id="f-int-wrap"><span>Tous les combien de jours ?</span><input id="f-int" type="number" min="1" inputmode="numeric" value="${t.interval_days || 2}"></label>
    <label class="switch" id="f-rem-wrap"><span>Me le rappeler (9 h / 21 h)</span><input id="f-rem" type="checkbox" ${t.remind !== false ? "checked" : ""}></label>
    <label class="switch"><span>Avec une dose (g, gélules…)</span><input id="f-hasdose" type="checkbox" ${hasDose(t) ? "checked" : ""}></label>
    <div id="f-dose-wrap">
      <div class="inline">
        <label class="field"><span>Dose par défaut</span><input id="f-dose" type="text" inputmode="decimal" value="${hasDose(t) ? nfmt(t.dose) : ""}" placeholder="5"></label>
        <label class="field"><span>Unité</span><input id="f-unit" value="${esc(t.unit || "")}" placeholder="g, mg, ml…"></label>
      </div>
      ${UNIT_GROUPS.map(([label, units]) => `<div class="unit-row"><span class="note-s">${label}</span><div class="chips" style="padding:4px 0 8px">${units.map((u) => `<button type="button" class="chip unit ${t.unit === u ? "on" : ""}" data-u="${esc(u)}">${esc(u)}</button>`).join("")}</div></div>`).join("")}
      <p class="note-s" style="margin:0 0 8px">Une autre unité ? Tape-la dans le champ « Unité ».</p>
      <label class="switch"><span>Rattraper un oubli (dose doublée le lendemain)</span><input id="f-catch" type="checkbox" ${t.catch_up ? "checked" : ""}></label>
    </div>
    ${isNew ? "" : `<label class="switch"><span>Actif</span><input id="f-act" type="checkbox" ${t.active ? "checked" : ""}></label>`}
    <div class="btns"><button class="btn primary" id="f-save">Enregistrer</button></div>
    ${isNew ? "" : `<div class="btns"><button class="btn danger block" id="f-del">Supprimer (et son historique)</button></div>`}
  `, (el) => {
    let kind = t.kind;
    const syncDose = () => { $("#f-dose-wrap", el).hidden = !$("#f-hasdose", el).checked; };
    $("#f-hasdose", el).onchange = syncDose; syncDose();
    // pastilles d'unités : un toucher remplit le champ, le champ reste libre
    const syncUnits = () => $$(".chip.unit", el).forEach((c) => c.classList.toggle("on", c.dataset.u === $("#f-unit", el).value.trim()));
    $$(".chip.unit", el).forEach((c) => (c.onclick = () => { $("#f-unit", el).value = c.dataset.u; syncUnits(); }));
    $("#f-unit", el).oninput = syncUnits;
    const sync = () => { $("#f-int-wrap", el).hidden = kind !== "interval"; $("#f-rem-wrap", el).hidden = kind !== "interval"; $$("#kind button", el).forEach((b) => b.classList.toggle("on", b.dataset.k === kind)); };
    $$("#kind button", el).forEach((b) => (b.onclick = () => { kind = b.dataset.k; sync(); }));
    sync();
    $("#f-save", el).onclick = async () => {
      const name = $("#f-name", el).value.trim(); if (!name) return toast("Donne-lui un nom");
      const withDose = $("#f-hasdose", el).checked;
      const dose = withDose ? Number($("#f-dose", el).value.replace(",", ".")) : null;
      if (withDose && !(dose > 0)) return toast("Indique la dose par défaut");
      closeSheet();
      await act("tracker_save", { tracker: { id: t.id, name, emoji: $("#f-emoji", el).value.trim() || "✅", kind, interval_days: Number($("#f-int", el).value) || 1, remind: kind === "interval" && $("#f-rem", el).checked, active: isNew ? true : $("#f-act", el).checked, dose, unit: withDose ? $("#f-unit", el).value.trim() : null, catch_up: withDose && $("#f-catch", el).checked, sort: t.sort ?? (S.trackers?.length || 0) + 1 } }, "Enregistré");
    };
    $("#f-del", el)?.addEventListener("click", async () => { if (!confirm(`Supprimer « ${t.name} » et tout son historique ?`)) return; closeSheet(); await act("tracker_delete", { id: t.id }, "Supprimé"); });
  });
}
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function detailSheet(t) {
  let month = today().slice(0, 7); // AAAA-MM affiché
  sheet(`
    <h3>${esc(t.emoji)} ${esc(t.name)}</h3>
    <p class="note-s" style="margin-top:-8px">${t.kind === "habit" ? "Habitude quotidienne" : t.interval_days === 2 ? "1 jour sur 2" : `Tous les ${t.interval_days} j`} · touche un jour pour le cocher ou le décocher</p>
    ${hasDose(t) ? `
    <div class="dose-box">
      <div class="lbl"><span>Noter une prise</span><span id="d-hint"></span></div>
      <div class="inline" style="align-items:flex-end">
        <label class="field"><span>Quantité (${esc(t.unit || "dose")})</span><input id="d-amt" type="text" inputmode="decimal"></label>
        <label class="field"><span>Jour</span><input id="d-day" type="date" value="${today()}" max="${today()}"></label>
      </div>
      <div class="chips" style="padding:0 0 10px" id="d-quick">${[0.5, 1, 2, 3].map((m) => `<button class="chip" data-m="${m}">×${nfmt(m)} · ${amt(Number(t.dose) * m, t)}</button>`).join("")}</div>
      <button class="btn primary block" id="d-add">Noter cette prise</button>
    </div>` : ""}
    <div id="cal"></div>
    <div id="d-list"></div>
    <div class="btns"><button class="btn block" id="d-edit">Modifier ce suivi</button></div>
  `, (el) => {
    const draw = () => {
      const box = $("#cal", el); if (!box) return;
      const done = new Set(logsOf(t.id).map((l) => l.day));
      // jours prévus : à partir de la dernière fois, tous les N jours
      const planned = new Set();
      if (t.kind === "interval") {
        const last = logsOf(t.id)[0]?.day;
        let d = last ? addDays(last, t.interval_days || 1) : today();
        if (d < today()) d = today();
        for (let i = 0; i < 60 && d <= addDays(today(), 400); i++) { planned.add(d); d = addDays(d, t.interval_days || 1); }
      }
      const first = parse(month + "-01");
      const offset = (first.getDay() + 6) % 7; // lundi = 0
      const nDays = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      let cells = "";
      for (let i = 0; i < offset; i++) cells += "<span></span>";
      let count = 0, total = 0;
      for (let k = 1; k <= nDays; k++) {
        const d = `${month}-${pad(k)}`;
        const fut = d > today();
        if (done.has(d)) count++;
        const tot = hasDose(t) && done.has(d) ? dayTotal(t, d) : null;
        if (tot) total += tot;
        const odd = tot != null && tot !== Number(t.dose);
        cells += `<button class="${done.has(d) ? "on" : ""} ${d === today() ? "today" : ""} ${planned.has(d) && !done.has(d) ? "plan" : ""} ${odd ? "odd" : ""}" data-day="${d}" ${fut ? "disabled" : ""}>${k}${odd ? `<small>${nfmt(tot)}</small>` : ""}</button>`;
      }
      const label = first.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
      const isCur = month === today().slice(0, 7);
      box.innerHTML = `
        <div class="cal-head"><button data-m="-1" aria-label="Mois précédent">‹</button><b>${cap(label)}</b><button data-m="1" aria-label="Mois suivant">›</button></div>
        <div class="cal">${["L", "M", "M", "J", "V", "S", "D"].map((x) => `<i>${x}</i>`).join("")}${cells}</div>
        <div class="cal-legend"><span><i class="lg on"></i>Fait</span>${t.kind === "interval" ? `<span><i class="lg plan"></i>Prévu</span>` : ""}<span class="note-s">${count} fois${hasDose(t) && total ? ` · ${amt(total, t)}` : ""} ${isCur ? "ce mois-ci" : "ce mois"}</span></div>`;
      const lst = $("#d-list", el);
      if (lst && hasDose(t)) {
        const recent = logsOf(t.id).slice(0, 8);
        lst.innerHTML = recent.length ? `<div class="lbl" style="margin-top:16px"><span>Dernières prises</span></div><ul class="list-dates">${recent.map((l) => `<li><span>${cap(fmt(l.day, { weekday: "long", day: "numeric", month: "long" }))} · <b>${amt(l.amount ?? t.dose, t)}</b></span><button data-del="${l.id}">Retirer</button></li>`).join("")}</ul>` : "";
        $$("[data-del]", lst).forEach((b) => (b.onclick = async () => {
          const id = Number(b.dataset.del); S.logs = S.logs.filter((l) => l.id !== id); draw(); render();
          try { await api("unlog", { id }); } catch (e) { toast("Échec : " + e.message); }
          await refresh(); draw();
        }));
      }
      $$("[data-m]", box).forEach((x) => (x.onclick = () => { const d = parse(month + "-01"); d.setMonth(d.getMonth() + Number(x.dataset.m)); month = iso(d).slice(0, 7); draw(); }));
      $$("[data-day]", box).forEach((x) => (x.onclick = async () => {
        const d = x.dataset.day;
        if (done.has(d)) S.logs = S.logs.filter((l) => !(l.tracker_id === t.id && l.day === d));
        else S.logs.push({ id: -Date.now(), tracker_id: t.id, day: d, amount: hasDose(t) ? Number(t.dose) : null });
        navigator.vibrate?.(10); draw(); render();
        try { await api("toggle", { tracker_id: t.id, day: d, amount: hasDose(t) ? Number(t.dose) : null }); } catch (e) { toast("Échec : " + e.message); }
        await refresh(); draw();
      }));
    };
    draw();
    if (hasDose(t)) {
      const g = suggested(t);
      $("#d-amt", el).value = nfmt(g.amount);
      $("#d-hint", el).textContent = g.catchUp ? "Rattrapage proposé" : "";
      $$("#d-quick .chip", el).forEach((c) => (c.onclick = () => { $("#d-amt", el).value = nfmt(Number(t.dose) * Number(c.dataset.m)); $$("#d-quick .chip", el).forEach((x) => x.classList.toggle("on", x === c)); }));
      $("#d-add", el).onclick = async () => {
        const v = Number($("#d-amt", el).value.replace(",", ".")); const d = $("#d-day", el).value || today();
        if (!(v > 0)) return toast("Indique une quantité");
        S.logs.push({ id: -Date.now(), tracker_id: t.id, day: d, amount: v }); draw(); render();
        toast(`${t.emoji} ${amt(v, t)} noté`);
        try { await api("log", { tracker_id: t.id, day: d, amount: v }); } catch (e) { toast("Échec : " + e.message); }
        await refresh(); draw();
      };
    }
    $("#d-edit", el).onclick = () => trackerSheet(t);
  });
}

function workoutSheet() {
  const types = ["Musculation", "Course", "Vélo", "Marche", "Natation", "Sport co", "Autre"];
  sheet(`
    <h3>Ajouter une séance</h3>
    <div class="chips" style="padding:0 0 12px" id="w-types">${types.map((x, i) => `<button class="chip ${i === 0 ? "on" : ""}">${x}</button>`).join("")}</div>
    <div class="inline">
      <label class="field"><span>Durée (min)</span><input id="w-min" type="number" inputmode="numeric" value="60"></label>
      <label class="field"><span>Jour</span><input id="w-day" type="date" value="${today()}" max="${today()}"></label>
    </div>
    <p class="note-s" style="margin-top:0">Les séances Apple Watch et Strong arrivent toutes seules via Apple Santé : ici c'est pour celles qui manquent.</p>
    <div class="btns"><button class="btn primary" id="w-save">Ajouter</button></div>
  `, (el) => {
    let type = types[0];
    $$("#w-types .chip", el).forEach((c) => (c.onclick = () => { type = c.textContent; $$("#w-types .chip", el).forEach((x) => x.classList.toggle("on", x === c)); }));
    $("#w-save", el).onclick = async () => { closeSheet(); await act("workout_add", { type, minutes: $("#w-min", el).value, day: $("#w-day", el).value }, "Séance ajoutée 💪"); };
  });
}

function healthSheet() {
  sheet(`
    <h3>Relier Apple Santé</h3>
    <p class="note-s" style="margin-top:-8px">À faire une fois sur l'iPhone, dans l'app Raccourcis. Le Raccourci « Boucle → Santé » se lance tout seul chaque soir.</p>
    <p><b>Adresse</b></p><div class="code">${API}</div>
    <p><b>Clé</b> (en-tête <code>x-key</code>)</p><div class="code">${esc(KEY)}</div>
    <div class="btns"><button class="btn" id="h-copy-url">Copier l'adresse</button><button class="btn" id="h-copy-key">Copier la clé</button></div>
    <p class="note-s" style="margin-top:14px">Le guide pas à pas est dans le fichier <b>RACCOURCI_SANTE.md</b> du projet. Option sans bricolage : l'app « Health Auto Export » (format REST API) avec la même adresse et l'en-tête <code>x-key</code>, corps JSON avec <code>"action":"health"</code>.</p>
  `, (el) => {
    $("#h-copy-url", el).onclick = () => navigator.clipboard.writeText(API).then(() => toast("Adresse copiée"));
    $("#h-copy-key", el).onclick = () => navigator.clipboard.writeText(KEY).then(() => toast("Clé copiée"));
  });
}

// ---------- notifications ----------
function b64uToBytes(s) { const p = "=".repeat((4 - (s.length % 4)) % 4); const b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return toast("Notifications refusées (Réglages iOS → Notifications → Boucle)");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(S.vapid_public) });
    await api("subscribe", { subscription: sub.toJSON() });
    toast("Notifications activées 🔔");
    renderSettings();
  } catch (e) { toast("Échec : " + e.message); }
}

// ---------- évènements ----------
document.addEventListener("click", async (e) => {
  const tab = e.target.closest(".tabs button");
  if (tab) { view = tab.dataset.v; $$(".tabs button").forEach((b) => b.classList.toggle("on", b === tab)); $$(".view").forEach((v) => (v.hidden = v.id !== "v-" + view)); window.scrollTo(0, 0); render(); return; }
  if (e.target.closest(".sheet-bg")) return closeSheet();

  const sc = e.target.closest(".scale button");
  if (sc) {
    const k = sc.parentElement.dataset.k; const v = Number(sc.dataset.v);
    const cur = dayRow(today())[k];
    $$("button", sc.parentElement).forEach((b) => b.classList.toggle("on", b === sc && cur !== v));
    return act("day_save", { day: today(), [k]: cur === v ? "" : v });
  }

  const a = e.target.closest("[data-a]"); if (!a) return;
  const id = Number(a.dataset.id); const tr = (S?.trackers || []).find((x) => x.id === id);
  switch (a.dataset.a) {
    case "done": a.textContent = "✓"; a.className = "done-btn ok"; navigator.vibrate?.(15); return act("log", { tracker_id: id, day: today(), amount: suggested(tr).amount }, hasDose(tr) ? `${tr.emoji} ${amt(suggested(tr).amount, tr)} noté` : `${tr.emoji} noté`);
    case "undo": { const l = logsOf(id).find((x) => x.day === today()); if (l) return act("unlog", { id: l.id }, "Annulé"); return; }
    case "toggle": { const g = suggested(tr); if (a.classList.contains("chip")) a.classList.toggle("on"); navigator.vibrate?.(10); return act("toggle", { tracker_id: id, day: today(), amount: g.amount }); }
    case "detail": return detailSheet(tr);
    case "edit": return trackerSheet(tr);
    case "add-interval": return trackerSheet({ kind: "interval", interval_days: 2, remind: true, emoji: "💊" });
    case "add-habit": return trackerSheet({ kind: "habit", remind: false, emoji: "💧" });
    case "add-workout": return workoutSheet();
    case "del-workout": return act("workout_delete", { id }, "Séance supprimée");
    case "push-on": return enablePush();
    case "push-test": try { const r = await api("test_push"); toast(r.sent ? "Notification envoyée" : "Aucun appareil abonné : active d'abord"); } catch (err) { toast(err.message); } return;
    case "health-help": return healthSheet();
    case "weight": return weightSheet();
    case "wperiod": wPeriod = Number(a.dataset.p); return renderHistory();
    case "reload": location.reload(); return;
    case "logout": if (confirm("Se déconnecter de cet appareil ?")) logout(); return;
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "dayNote") act("day_save", { day: today(), note: e.target.value.trim() }, "Note enregistrée");
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && KEY) refresh(); });

// ---------- démarrage ----------
function logout() { localStorage.removeItem("daily_key"); localStorage.removeItem("daily_state"); KEY = ""; S = null; showLogin(); }
function showLogin() { $("#login").hidden = false; $("#app").hidden = true; $("#tabs").hidden = true; }
function showApp() { $("#login").hidden = true; $("#app").hidden = false; $("#tabs").hidden = false; if (S) render(); else $("#v-today").innerHTML = `<p class="loading">Chargement…</p>`; refresh(); }

$("#loginBtn").onclick = async () => {
  KEY = $("#key").value.trim(); $("#loginErr").textContent = "";
  try { S = await api("state"); localStorage.setItem("daily_key", KEY); localStorage.setItem("daily_state", JSON.stringify(S)); showApp(); }
  catch (e) { KEY = ""; $("#loginErr").textContent = e.message === "Clé invalide" ? "Clé invalide" : e.message; showLogin(); }
};
$("#key").addEventListener("keydown", (e) => e.key === "Enter" && $("#loginBtn").click());

const hk = new URLSearchParams(location.hash.slice(1)).get("k");
if (hk) { KEY = hk; localStorage.setItem("daily_key", hk); history.replaceState(null, "", location.pathname); }
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
KEY ? showApp() : showLogin();

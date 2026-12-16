// Boucle — API unique. Auth : en-tête x-key (comparé au hash stocké dans config).
// Le cron (pg_cron toutes les heures) appelle { action: "cron" } avec l'en-tête x-cron.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-key, x-cron",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const TZ = "Europe/Paris";
const DAY_END_HOUR = 5; // une journée se termine à 5 h du matin (salle à minuit = la veille)
const today = (d = new Date()) => new Intl.DateTimeFormat("fr-CA", { timeZone: TZ }).format(new Date(d.getTime() - DAY_END_HOUR * 3600000)); // YYYY-MM-DD
const dayOf = (s: string) => { const t = Date.parse(s.replace(" ", "T").replace(/ ([+-]\d{2})(\d{2})$/, "$1:$2")); return Number.isFinite(t) ? today(new Date(t)) : s.slice(0, 10); };
const parisHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).find((x) => x.type === "hour")!.value);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400000);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const isDay = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

let cfgCache: Record<string, string> | null = null;
async function cfg() {
  if (!cfgCache) {
    const { data } = await db.from("config").select("key,value");
    cfgCache = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  }
  return cfgCache;
}
async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- échéances ----------
async function dueItems() {
  const t = today();
  const { data: trackers } = await db.from("trackers").select("*").eq("active", true).eq("kind", "interval").eq("remind", true);
  const out: { id: number; name: string; emoji: string; left: number; doneToday: boolean; dose: string }[] = [];
  for (const tr of trackers ?? []) {
    const { data: last } = await db.from("logs").select("day").eq("tracker_id", tr.id).order("day", { ascending: false }).limit(1);
    const lastDay = last?.[0]?.day as string | undefined;
    const left = lastDay ? dayDiff(addDays(lastDay, tr.interval_days ?? 1), t) : 0;
    // dose à prendre : dose par défaut, doublée le lendemain d'un oubli si le rattrapage est activé
    const amount = tr.dose != null ? Number(tr.dose) * (tr.catch_up && lastDay && left < 0 ? 2 : 1) : null;
    const dose = amount != null ? ` ${String(Math.round(amount * 100) / 100).replace(".", ",")}${tr.unit ? " " + tr.unit : ""}` : "";
    out.push({ id: tr.id, name: tr.name, emoji: tr.emoji, left, doneToday: lastDay === t, dose: dose + (amount != null && tr.catch_up && lastDay && left < 0 ? " (rattrapage)" : "") });
  }
  return out;
}

async function sendPush(title: string, body: string) {
  const c = await cfg();
  webpush.setVapidDetails("mailto:daily-app@users.noreply.github.com", c.vapid_public, c.vapid_private);
  const { data: subs } = await db.from("push_subs").select("*");
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, url: "./" }),
        { TTL: 6 * 3600 },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("push", code, (e as Error).message);
    }
  }
  return sent;
}

async function cron(force?: string) {
  const c = await cfg();
  const [morning, evening] = (c.push_hours ?? "9,21").split(",").map(Number);
  const h = parisHour();
  const slot = force ?? (h === morning ? "morning" : h === evening ? "evening" : null);
  if (!slot) return { skipped: h };
  const items = await dueItems();
  if (slot === "morning") {
    const due = items.filter((i) => i.left <= 0 && !i.doneToday);
    if (!due.length) return { slot, sent: 0 };
    const body = due.map((i) => `${i.emoji} ${i.name}${i.dose}${i.left < 0 && !i.dose.includes("rattrapage") ? ` (en retard de ${-i.left} j)` : ""}`).join(" · ");
    return { slot, sent: await sendPush("Aujourd'hui", body) };
  }
  const left = items.filter((i) => i.left <= 0 && !i.doneToday);
  if (!left.length) return { slot, sent: 0 };
  return { slot, sent: await sendPush("Pas encore fait", left.map((i) => `${i.emoji} ${i.name}${i.dose}`).join(" · ")) };
}

// ---------- import Apple Santé ----------
// Format A (Raccourci) : { day?, steps, sleep_min | sleep_hours, weight, exercise_min, active_kcal, workouts?: [{type, minutes, kcal, start}] }
// Format B (Health Auto Export) : { data: { metrics: [{ name, data: [{ date, qty }] }], workouts: [...] } }
const num = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", ".").replace(/[^\d.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
async function importHealth(p: Record<string, unknown>) {
  // envoi « réveil » : un seul par journée (une alarme de 19 h 50 ne doit pas refaire l'envoi)
  if (p.mode === "reveil" && !p.force) {
    // après 17 h, une alarme n'est pas un réveil (rendez-vous du soir) : on ignore
    if (parisHour() >= 17) return { skipped: "alarme du soir, pas un réveil" };
    const { data: last } = await db.from("config").select("value").eq("key", "last_reveil_day").maybeSingle();
    if (last?.value === today()) return { skipped: "déjà reçu aujourd'hui" };
    await db.from("config").upsert({ key: "last_reveil_day", value: today() }, { onConflict: "key" });
  }
  const rows = new Map<string, Record<string, number | null>>();
  const row = (d: string) => rows.get(d) ?? (rows.set(d, {}), rows.get(d)!);
  const workouts: { day: string; type: string; minutes: number | null; kcal: number | null; start_at: string | null }[] = [];

  const data = p.data as { metrics?: unknown[]; workouts?: unknown[] } | undefined;
  if (data && (data.metrics || data.workouts)) {
    const map: Record<string, [string, (q: number) => number]> = {
      step_count: ["steps", (q) => q],
      sleep_analysis: ["sleep_min", (q) => q * 60],
      weight_body_mass: ["weight", (q) => q],
      apple_exercise_time: ["exercise_min", (q) => q],
      active_energy: ["active_kcal", (q) => q],
    };
    for (const m of (data.metrics ?? []) as { name: string; units?: string; data: Record<string, unknown>[] }[]) {
      const target = map[m.name];
      if (!target) continue;
      for (const pt of m.data ?? []) {
        const d = String(pt.date ?? "").slice(0, 10);
        const q = num(pt.qty ?? pt.totalSleep ?? pt.asleep);
        if (!isDay(d) || q === null) continue;
        let v = target[1](q);
        if (m.name === "active_energy" && m.units === "kJ") v = v / 4.184;
        const r = row(d);
        r[target[0]] = (target[0] === "weight" ? 0 : (r[target[0]] ?? 0)) + v;
      }
    }
    for (const w of (data.workouts ?? []) as Record<string, unknown>[]) {
      const start = String(w.start ?? "");
      const d = dayOf(start);
      if (!isDay(d)) continue;
      const dur = num(w.duration);
      const kcal = num((w.activeEnergyBurned as { qty?: unknown })?.qty ?? w.activeEnergy);
      workouts.push({ day: d, type: String(w.name ?? "Séance"), minutes: dur === null ? null : Math.round(dur > 600 ? dur / 60 : dur), kcal: kcal === null ? null : Math.round(kcal), start_at: start.replace(" ", "T").replace(/ ([+-]\d{2})(\d{2})$/, "$1:$2") || null });
    }
  } else {
    const reveil = p.mode === "reveil";
    const d = isDay(p.day) ? (p.day as string) : reveil ? addDays(today(), -1) : today();
    const r = row(d);
    const rs = reveil ? row(today()) : r; // la nuit va sur le jour du réveil
    if (num(p.steps) !== null) r.steps = num(p.steps);
    // le Raccourci peut envoyer la durée en secondes, minutes ou heures : on la ramène en minutes
    if (num(p.sleep_min) !== null) { const v = num(p.sleep_min)!; rs.sleep_min = v > 1440 ? v / 60 : v > 0 && v <= 16 ? v * 60 : v; }
    else if (num(p.sleep_hours) !== null) rs.sleep_min = num(p.sleep_hours)! * 60;
    // 0 = pas de pesée dans Santé : on n'écrase pas le poids
    if ((num(p.weight) ?? 0) > 0) rs.weight = num(p.weight);
    if (rs.sleep_min === 0) delete rs.sleep_min; // 0 = pas de nuit enregistrée
    if (num(p.exercise_min) !== null) r.exercise_min = num(p.exercise_min);
    if (num(p.active_kcal) !== null) r.active_kcal = num(p.active_kcal);
    for (const w of (Array.isArray(p.workouts) ? p.workouts : []) as Record<string, unknown>[]) {
      workouts.push({ day: d, type: String(w.type ?? "Séance"), minutes: num(w.minutes), kcal: num(w.kcal), start_at: (w.start as string) ?? null });
    }
  }

  for (const [day, r] of rows) {
    const clean: Record<string, unknown> = { day, updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(r)) if (v !== null) clean[k] = k === "weight" ? Math.round(v * 10) / 10 : Math.round(v);
    await db.from("days").upsert(clean, { onConflict: "day" });
  }
  if (workouts.length) {
    const ds = [...new Set(workouts.map((w) => w.day))];
    await db.from("workouts").delete().eq("source", "santé").in("day", ds);
    await db.from("workouts").insert(workouts.map((w) => ({ ...w, source: "santé" })));
  }
  return { days: rows.size, workouts: workouts.length };
}

// quantité d'une prise : celle envoyée, sinon la dose par défaut du suivi (rien si le suivi n'a pas de dose)
async function amountFor(p: Record<string, unknown>) {
  if (num(p.amount) !== null) return num(p.amount);
  const { data } = await db.from("trackers").select("dose").eq("id", p.tracker_id).single();
  return data?.dose ?? null;
}

// ---------- état ----------
async function state() {
  const t = today();
  const from = addDays(t, -400);
  const [trackers, logs, days, workouts] = await Promise.all([
    db.from("trackers").select("*").order("sort").order("id"),
    db.from("logs").select("id,tracker_id,day,done_at,note,amount").gte("day", from).order("day", { ascending: false }),
    db.from("days").select("*").gte("day", addDays(t, -400)).order("day", { ascending: false }),
    db.from("workouts").select("*").gte("day", addDays(t, -120)).order("day", { ascending: false }),
  ]);
  const c = await cfg();
  return { today: t, trackers: trackers.data, logs: logs.data, days: days.data, workouts: workouts.data, vapid_public: c.vapid_public, push_hours: c.push_hours };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let p: Record<string, unknown> = {};
  try { p = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }
  if (!p.action && p.data) p.action = "health"; // Health Auto Export
  const c = await cfg();

  if (p.action === "cron") {
    if (req.headers.get("x-cron") !== c.cron_secret) return json({ error: "interdit" }, 401);
    return json(await cron(p.force as string | undefined));
  }
  const key = req.headers.get("x-key") ?? (p.key as string | undefined) ?? "";
  if (!key || (await sha256(key)) !== c.api_key_sha256) return json({ error: "clé invalide" }, 401);

  try {
    switch (p.action) {
      case "state":
        return json(await state());
      case "log": {
        const day = isDay(p.day) ? p.day : today();
        const { data, error } = await db.from("logs").insert({ tracker_id: p.tracker_id, day, note: p.note ?? null, amount: await amountFor(p) }).select().single();
        if (error) throw error;
        return json(data);
      }
      case "unlog":
        await db.from("logs").delete().eq("id", p.id);
        return json({ ok: true });
      case "toggle": {
        const day = isDay(p.day) ? p.day : today();
        const { data: ex } = await db.from("logs").select("id").eq("tracker_id", p.tracker_id).eq("day", day);
        if (ex?.length) { await db.from("logs").delete().in("id", ex.map((e) => e.id)); return json({ done: false }); }
        await db.from("logs").insert({ tracker_id: p.tracker_id, day, amount: await amountFor(p) });
        return json({ done: true });
      }
      case "tracker_save": {
        const t = p.tracker as Record<string, unknown>;
        const row = { name: t.name, emoji: t.emoji || "✅", kind: t.kind, interval_days: t.kind === "interval" ? Number(t.interval_days) || 1 : null, remind: !!t.remind, active: t.active !== false, sort: Number(t.sort) || 0, dose: num(t.dose), unit: num(t.dose) === null ? null : String(t.unit ?? "").trim() || null, catch_up: num(t.dose) !== null && !!t.catch_up };
        const q = t.id ? db.from("trackers").update(row).eq("id", t.id) : db.from("trackers").insert(row);
        const { error } = await q;
        if (error) throw error;
        return json({ ok: true });
      }
      case "tracker_delete":
        await db.from("trackers").delete().eq("id", p.id);
        return json({ ok: true });
      case "day_save": {
        const day = isDay(p.day) ? p.day : today();
        const row: Record<string, unknown> = { day, updated_at: new Date().toISOString() };
        for (const k of ["mood", "energy", "note", "weight"]) if (k in p) row[k] = p[k] === "" ? null : p[k];
        const { error } = await db.from("days").upsert(row, { onConflict: "day" });
        if (error) throw error;
        return json({ ok: true });
      }
      case "workout_add": {
        const { error } = await db.from("workouts").insert({ day: isDay(p.day) ? p.day : today(), type: p.type || "Séance", minutes: num(p.minutes), source: "manuel" });
        if (error) throw error;
        return json({ ok: true });
      }
      case "workout_delete":
        await db.from("workouts").delete().eq("id", p.id);
        return json({ ok: true });
      case "subscribe": {
        const s = p.subscription as { endpoint: string; keys: { p256dh: string; auth: string } };
        await db.from("push_subs").upsert({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth }, { onConflict: "endpoint" });
        return json({ ok: true });
      }
      case "test_push":
        return json({ sent: await sendPush("Boucle", "Les notifications marchent ✅") });
      case "push_now":
        return json(await cron(p.slot === "evening" ? "evening" : "morning"));
      case "health":
        return json(await importHealth(p));
      default:
        return json({ error: "action inconnue" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});

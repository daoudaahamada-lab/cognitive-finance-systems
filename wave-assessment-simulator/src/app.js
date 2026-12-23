/* ===== helpers ===== */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const pct = x => Math.round(x * 100);
const words = t => (t.trim().match(/\S+/g) || []).length;
const mmss = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const plural = (n, w) => n + " " + w + (n > 1 ? "s" : "");

const DUR = { sim: 40 * 60, style: 15 * 60, prep: 30, answer: 120 };
const NAMES = { sim: "Work Simulation", style: "Work Style Assessment", int: "GenAI interviewer" };
const simById = id => SIM.find(x => x.id === id);
const slotOf = it => SLOTS.find(s => s.id === it.id.slice(0, 2));
const intById = id => INTERVIEW.find(x => x.id === id);
const pairOf = pid => { const [t, i] = pid.split(":"); const theme = THEMES.find(x => x.id === t); return { theme, p: theme.pairs[i][0], q: theme.pairs[i][1] }; };

/* ===== storage ===== */
// Falls back to memory when the browser blocks localStorage (embedded previews, some private windows).
const mem = {};
const storageOK = (() => { try { localStorage.setItem("wave.test", "1"); localStorage.removeItem("wave.test"); return true; } catch (e) { return false; } })();
const store = {
  get(k, d) { let v = mem[k]; if (v === undefined && storageOK) try { v = localStorage.getItem("wave." + k); } catch (e) {} try { return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { const t = JSON.stringify(v); if (storageOK) try { localStorage.setItem("wave." + k, t); delete mem[k]; return; } catch (e) {} mem[k] = t; },
  del(k) { delete mem[k]; if (storageOK) try { localStorage.removeItem("wave." + k); } catch (e) {} }
};
// In-page question: native confirm() is silently blocked in embedded previews.
function ask(text, yes, no = "Annuler") {
  return new Promise(res => {
    const d = document.createElement("dialog"); d.className = "ask";
    d.innerHTML = `<p>${esc(text)}</p><div class="row end">${no ? `<button class="btn" value="0">${esc(no)}</button>` : ""}<button class="btn main" value="1">${esc(yes)}</button></div>`;
    const end = v => { d.remove(); res(v); };
    d.addEventListener("click", e => { const b = e.target.closest("button"); if (b) end(b.value === "1"); });
    d.addEventListener("cancel", e => { e.preventDefault(); end(false); });
    document.body.append(d); d.showModal();
  });
}
const seen = store.get("seen", {});
const markSeen = id => { if (S.marked[id]) return; S.marked[id] = 1; seen[id] = (seen[id] || 0) + 1; store.set("seen", seen); };
// Draw n ids, always among those seen the fewest times: no repeat until a slot is exhausted.
const draw = (ids, n) => shuffle(ids).sort((a, b) => (seen[a] || 0) - (seen[b] || 0)).slice(0, n);
const themeIds = t => t.pairs.map((_, i) => t.id + ":" + i);
function freshTests() {
  const left = ids => ids.filter(i => !seen[i]).length;
  return Math.min(...SLOTS.map(s => left(SIM.filter(i => i.id.startsWith(s.id)).map(i => i.id))), ...THEMES.map(t => Math.floor(left(themeIds(t)) / t.n)));
}

/* ===== session ===== */
let S = null, view = "home", report = null, AUDIO = {}, rec = null, stream = null, micError = "";
let dirty = 0;
const save = () => { if (S) store.set("current", S); };
const mod = () => S.mods[S.m];
const training = () => S.mode === "train";

function newSession(mode, mods) {
  S = { id: Date.now(), date: new Date().toISOString(), mode, mods, m: 0, phase: "intro", marked: {} };
  if (mods.includes("sim")) {
    const ids = SLOTS.map(s => draw(SIM.filter(i => i.id.startsWith(s.id)).map(i => i.id), 1)[0]);
    const order = {};
    ids.forEach(id => { const o = simById(id).opts; if (o) order[id] = shuffle(o.map((_, i) => i)); });
    S.sim = { ids, order, i: 0, ans: {}, left: DUR.sim, fb: false };
  }
  if (mods.includes("style")) {
    // Rounds keep rewordings of the same theme apart.
    const pool = THEMES.map(t => ({ id: t.id, list: draw(themeIds(t), t.n) }));
    const ids = [];
    for (let r = 0; r < 3; r++) {
      let round = shuffle(pool.filter(t => t.list[r]).map(t => t.list[r]));
      const last = ids[ids.length - 1];
      if (last && last.split(":")[0] === round[0].split(":")[0]) round.push(round.shift());
      ids.push(...round);
    }
    S.style = { ids, flip: ids.map(() => Math.random() < .5), i: 0, side: null, ans: {}, left: DUR.style, fb: false };
  }
  if (mods.includes("int")) S.int = { ids: ["I1", "I2", "I3"].map(s => draw(INTERVIEW.filter(q => q.slot === s).map(q => q.id), 1)[0]), i: 0, step: "prep", left: DUR.prep, input: "text", ans: {} };
  AUDIO = {}; view = "test"; save();
}

/* ===== scoring: simulation ===== */
const RATE = [1, .7, .3, 0, 0];
function scoreItem(it, a) {
  const type = slotOf(it).type;
  if (a == null) return 0;
  if (type === "rate") return avg(it.opts.map((o, i) => a[i] ? RATE[Math.abs(a[i] - o[1])] : 0));
  if (type === "table") return it.opts[a][1];
  if (type === "email") return analyseEmail(it, a).score;
  if (Object.keys(a).length < 4) return 0;
  let ok = 0;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (a[i] < a[j]) ok++;
  return .6 * ok / 6 + (a[0] === 1 ? .2 : 0) + (a[3] === 4 ? .2 : 0);
}

const FILLERS = [/i am writing (to|in order)/i, /do(n't| not) hesitate/i, /in order to/i, /as you (may|might|probably) know/i, /\bbasically\b/i, /i just wanted/i, /kindly note/i, /at this point in time/i, /i hope this (e-?mail|message) finds you/i, /due to the fact that/i];
function analyseEmail(it, text) {
  const t = (text || "").trim(), n = words(t);
  const zero = n < 15;
  const body = t.replace(/^\s*subject\s*:.*\n?/i, "").trim();
  const sentences = body.split(/[.!?]+\s+|\n+/).filter(s => words(s) > 2);
  const len = sentences.length ? avg(sentences.map(words)) : 0;
  const greet = /^(hi|hello|dear|good (morning|afternoon)|ms|mr|ciao|hey)\b/i.test(body);
  const sign = /(regards|thanks|thank you|best|sincerely|cheers|daouda)[\s,.!]*(\n[^\n]*){0,2}\s*$/i.test(body);
  const blocks = body.split(/\n+/).filter(s => s.trim()).length;
  const lead = it.lead.test(body.replace(/^[^\n]{0,40}\n+/, "").split(/\s+/).slice(0, 45).join(" "));
  const C = {};
  const add = (k, list) => { C[k] = { score: zero ? 0 : list.reduce((s, x) => s + x[0] * x[1], 0) / 100, miss: list.filter(x => x[1] < 1).map(x => x[2]) }; };
  add("Clarté", [[25, +lead, "Donnez le message principal dès les deux premières phrases."], [25, len <= 20 ? 1 : len <= 26 ? .5 : 0, "Raccourcissez vos phrases (" + Math.round(len) + " mots en moyenne, visez 20 au plus)."], [20, +(blocks >= 4), "Séparez les idées en paragraphes courts ou en liste."], [15, +greet, "Ajoutez une formule d'appel."], [15, +sign, "Terminez par une formule de fin et votre nom."]]);
  const fill = FILLERS.filter(r => r.test(t)).length;
  const base = n >= 70 && n <= 165 ? 1 : (n >= 50 && n <= 200) ? .75 : n >= 30 && n <= 260 ? .45 : .15;
  add("Concision", [[80, base, n < 70 ? "Trop court (" + n + " mots) : il manque sans doute des informations utiles." : "Trop long (" + n + " mots) : visez 80 à 150 mots."], [20, Math.max(0, 1 - fill / 2), "Supprimez les formules creuses (« I am writing to », « do not hesitate »...)."]]);
  add("Orientation client", [[35, Math.min(1, (t.match(/\byou(r|rs)?\b/gi) || []).length / 3), "Parlez davantage du destinataire (« you », « your team »)."], [35, +it.cust.test(t), "Dites ce que cela change concrètement pour lui ou pour ses équipes."], [30, +/(thank|sorry|apolog|understand|appreciate|realise|realize|i know)/i.test(t), "Reconnaissez sa situation, sa contrainte ou son effort."]]);
  add("Prochaine étape", [[35, +/(\b\d{1,2}(st|nd|rd|th)?\s*(of\s*)?(january|february|march|april|may|june|july|august|september|october|november|december)\b|(monday|tuesday|wednesday|thursday|friday|tomorrow|today|tonight)|\b\d{1,2}[:.]\d\d\b)/i.test(t), "Donnez une date ou une heure."], [35, +/(could you|can you|please|would you|let me know|are you (free|available))/i.test(t), "Demandez une action précise au destinataire."], [30, +/\b(i|we)('ll| will| can| suggest| propose| recommend| would)\b/i.test(t), "Dites ce que vous ferez vous-même ensuite."]]);
  const got = it.points.map(p => [p[0], !zero && p[1].test(t)]);
  C["Faits essentiels"] = { score: got.filter(g => g[1]).length / got.length, miss: got.filter(g => !g[1]).map(g => "Absent ou non détecté : " + g[0] + ".") };
  const flags = zero ? [] : it.red.filter(r => t.split(/[.!?\n]+/).some(s => r[1].test(s) && !/\b(not|cannot|no|never|without|unable)\b|n't/i.test(s.replace(/no longer our|not (negotiable|allowed|my)/gi, "")))).map(r => r[0]);
  return { C, flags, n, score: Math.max(0, avg(Object.values(C).map(c => c.score)) - .15 * flags.length) };
}

/* ===== scoring: work style ===== */
const closeness = (a, b) => a * b > 0 ? (a === b ? 1 : .9) : [0, 0, .4, .2, 0][Math.abs(a - b)];
// v: -2..2, positive means pole p
function scoreStyle(X) {
  const lp = {}, contra = [], cons = [], trap = [], byTheme = {};
  X.ids.forEach((pid, i) => {
    const v = X.ans[pid]; if (!v) return;
    const { theme } = pairOf(pid);
    (byTheme[theme.id] = byTheme[theme.id] || []).push({ pid, v, no: i + 1 });
    if (theme.kind === "trap") trap.push(favour(v));
    new Set([...Object.keys(theme.p), ...Object.keys(theme.q)]).forEach(k => {
      const w = (theme.p[k] || 0) - (theme.q[k] || 0);
      const o = lp[k] = lp[k] || { s: 0, w: 0, n: 0 };
      o.s += Math.abs(w) * favour(v * Math.sign(w)); o.w += Math.abs(w); o.n++;
    });
  });
  Object.entries(byTheme).forEach(([t, list]) => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) cons.push(closeness(list[i].v, list[j].v));
    const pos = list.filter(x => x.v > 0), neg = list.filter(x => x.v < 0);
    if (pos.length && neg.length) {
      const big = l => l.slice().sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0];
      const a = big(pos), b = big(neg);
      contra.push({ theme: THEMES.find(x => x.id === t), a, b, sev: Math.abs(a.v - b.v) });
    }
  });
  const done = Object.keys(X.ans).length, share = done / X.ids.length;
  const consistency = cons.length ? avg(cons) : 0, align = avg(trap);
  const L = {}; Object.keys(lp).forEach(k => L[k] = lp[k].s / lp[k].w);
  return { lp: L, contra: contra.sort((a, b) => b.sev - a.sev), consistency, align, done, trapMiss: trap.filter(x => x < .5).length, trapN: trap.length, score: (.6 * consistency + .4 * align) * share };
}
const favour = v => ({ "-2": 0, "-1": .25, "1": .75, "2": 1 })[v];

/* ===== scoring: interview ===== */
const STAR = ["La situation et l'enjeu sont clairs", "Mes actions personnelles sont décrites (« I », pas seulement « we »)", "Le résultat est donné", "Un fait vérifiable est cité (chiffre, date, durée)", "La réponse est assez développée"];
function checkInterview(a) {
  if (!a) return STAR.map(() => false);
  if (a.audio) return a.self || STAR.map(() => false);
  const t = a.text || "", n = words(t);
  if (n < 15) return STAR.map(() => false);
  return [
    new Set((t.match(/\b(when|while|client|customer|project|team|company|goal|challenge|needed to|had to|wanted|problem|situation)\b/gi) || []).map(x => x.toLowerCase())).size >= 2,
    (t.match(/\bI (\w+ly )?(\w+ed|built|led|made|took|spoke|wrote|ran|set|chose|found|met|sat|told|gave|brought|went|held|cut|began|showed|put|got|sent|did)\b/g) || []).length >= 3,
    /\b(result|in the end|outcome|finally|led to|allowed|reduced|increased|improved|delivered|saved|since then|learn(ed|t))\b/i.test(t),
    /\d|\b(two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|half|weeks?|months?|days?)\b/i.test(t),
    n >= 70
  ];
}

/* ===== global result ===== */
const TYPES = {
  rate: ["Notation des réponses", "Notez chaque réponse séparément. Réservez le 5 à celle qui agit, informe et fixe la suite, et le 1 à celle qui cache un risque ou promet l'impossible. Les réponses « correctes mais incomplètes » valent 3 ou 4."],
  rank: ["Classement des options", "Placez d'abord les extrêmes : la meilleure traite la cause et prévient les bonnes personnes, la pire cache, attend ou contourne. Départagez ensuite les deux du milieu."],
  table: ["Lecture de tableaux", "Avant de lire les options, écrivez l'objectif et la formule. Calculez ensuite l'effet absolu, vérifiez le dénominateur et cherchez un groupe de comparaison."],
  email: ["E-mails", "Structure à répéter : le message principal, les faits utiles au lecteur, votre recommandation, puis une demande datée. Relisez en cherchant la phrase à supprimer."]
};
function compute(X) {
  const R = { lp: {} }, sim = {}, prio = [];
  if (X.sim) {
    const items = X.sim.ids.map(id => { const it = simById(id); return { it, type: slotOf(it).type, a: X.sim.ans[id], s: scoreItem(it, X.sim.ans[id]) }; });
    const types = {};
    Object.keys(TYPES).forEach(t => types[t] = avg(items.filter(i => i.type === t).map(i => i.s)));
    items.forEach(i => i.it.lp.forEach(k => (sim[k] = sim[k] || []).push(i.s)));
    R.sim = { items, types, score: avg(items.map(i => i.s)), blank: items.filter(i => i.a == null || i.a === "").length };
    Object.entries(types).forEach(([t, s]) => { if (s < .75) prio.push({ kind: "type", sev: (.75 - s) * 1.3, title: TYPES[t][0] + " : " + pct(s) + " %", text: TYPES[t][1] }); });
    if (R.sim.blank) prio.push({ kind: "time", sev: .2 + R.sim.blank / 14, title: "Gestion du temps : " + plural(R.sim.blank, "item") + " sans réponse", text: "Vous avez 14 items en 40 minutes. Visez 2 minutes par item à choix et 6 minutes par e-mail, et n'attendez pas la certitude pour valider." });
  }
  if (X.style) {
    const st = R.style = scoreStyle(X.style);
    if (st.done && st.consistency < .85) prio.push({ kind: "cons", sev: (.85 - st.consistency) * 1.5, title: "Cohérence Work Style : " + pct(st.consistency) + " %", text: "Décidez avant le test de votre tendance sur les thèmes contradictoires listés plus bas, et tenez-la quelle que soit la formulation. Gardez « Most like me » pour ce qui est vrai presque toujours." });
    if (st.trapN && st.align < .7) prio.push({ kind: "trap", sev: (.7 - st.align) * 1.2, title: "Formulations pièges : " + st.trapMiss + " sur " + st.trapN, text: "Repérez les phrases avec condition (« when », « once », « with the right resources ») ou confort (« keep meetings positive »). Elles paraissent raisonnables mais signalent un principe plus faible. Répondez selon ce que vous faites vraiment." });
    const left = X.style.ids.length - st.done;
    if (left) prio.push({ kind: "time", sev: .15 + left / 40, title: "Work Style : " + plural(left, "paire") + " sans réponse", text: "Vous avez environ 22 secondes par paire. Lisez les deux phrases une fois et choisissez votre première réaction." });
  }
  if (X.int) {
    const checks = X.int.ids.map(id => checkInterview(X.int.ans[id]));
    R.int = { checks, score: avg(checks.map(c => c.filter(Boolean).length / 5)) };
    const w = STAR.map((_, i) => checks.filter(c => c[i]).length), worst = w.indexOf(Math.min(...w));
    if (R.int.score < .8) prio.push({ kind: "int", sev: (.8 - R.int.score) * .8, title: "Entretien : structure des réponses", text: "Point le plus souvent absent : « " + STAR[worst] + " ». Préparez trois épisodes réels avec une phrase de situation, trois actions personnelles et un résultat que vous pouvez justifier." });
  }
  Object.keys(LP).forEach(k => {
    const a = sim[k] ? avg(sim[k]) : null, b = R.style && k in R.style.lp ? R.style.lp[k] : null;
    if (a == null && b == null) return;
    const c = a == null ? b : b == null ? a : (a + b) / 2;
    R.lp[k] = { sim: a, style: b, all: c, n: sim[k] ? sim[k].length : 0 };
    // A low score coming only from Work Style is relative, so it weighs less.
    prio.push({ kind: "lp", sev: (.7 - c) * (a == null ? .6 : 1), title: LP[k][0] + " : " + pct(c) + " %", text: LP[k][1] });
  });
  prio.sort((a, b) => b.sev - a.sev);
  R.prio = []; const count = {};
  prio.forEach(p => { if (R.prio.length < 3 && (count[p.kind] || 0) < (p.kind === "lp" ? 2 : 1)) { count[p.kind] = (count[p.kind] || 0) + 1; R.prio.push(p); } });
  prio.forEach(p => { if (R.prio.length < 3 && !R.prio.includes(p)) R.prio.push(p); });
  return R;
}

/* ===== shared fragments ===== */
const level = s => s >= .75 ? "good" : s >= .5 ? "mid" : "low";
const tag = s => `<span class="tag ${level(s)}">${pct(s)} %</span>`;
const lpNames = list => list.map(k => LP[k][0]).join(", ");
const isNum = c => /^[€\d.,%\s-]+$/.test(c) && /\d/.test(c);
function dataTable(t) {
  const num = t.head.map((_, i) => t.rows.every(r => isNum(r[i])));
  return `<div class="scroll"><table><thead><tr>${t.head.map((h, i) => `<th scope="col"${num[i] ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map((c, i) => `<td${num[i] ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function stimulus(it) {
  return `<article class="panel msg" lang="en"><div class="head"><div><h2>${esc(it.subj)}</h2><p>${esc(it.from)}, ${esc(it.role)}</p></div><p>${slotOf(it).time}</p></div>
  ${Array.isArray(it.body) ? `<div class="chat">${it.body.map(m => `<div><b>${esc(m[0])}</b>${esc(m[1])}</div>`).join("")}</div>` : `<p class="body">${esc(it.body)}</p>`}
  ${it.table ? dataTable(it.table) : ""}${it.brief ? `<p class="brief">${esc(it.brief)}</p>` : ""}</article>`;
}
function correction(it, a) {
  const type = slotOf(it).type;
  let h = "";
  const why = i => `<p class="small why" lang="fr">${esc(OPTWHY[it.id][i])}</p>`;
  if (type === "rate" || type === "rank") {
    const rate = type === "rate", cls = ["good", "mid", "low", "low", "low"], none = rate ? "aucune" : "aucun";
    const rows = it.opts.map((o, i) => ({ i, t: rate ? o[0] : o, e: rate ? o[1] : i + 1 })).sort((x, y) => rate ? y.e - x.e : x.e - y.e);
    h = `<div class="scroll"><table><thead><tr><th>Réponse et explication</th><th class="n">${rate ? "Votre note" : "Votre rang"}</th><th class="n">Attendu</th></tr></thead><tbody>${rows.map(x => `<tr><td><span lang="en">${esc(x.t)}</span>${why(x.i)}</td><td class="n">${a && a[x.i] ? `<span class="tag ${cls[Math.abs(a[x.i] - x.e)]}">${a[x.i]}</span>` : none}</td><td class="n"><strong>${x.e}</strong></td></tr>`).join("")}</tbody></table></div>`;
  }
  if (type === "table") h = `${a == null ? "<p>Vous n'avez pas répondu.</p>" : ""}<div class="stack">${it.opts.map((o, i) => `<div class="ans ${i === 0 ? "right" : i === a ? "wrong" : ""}"><p>${i === 0 ? `<span class="tag good">${a === 0 ? "Votre réponse, correcte" : "Bonne réponse"}</span> ` : i === a ? '<span class="tag low">Votre réponse</span> ' : ""}<span lang="en">${esc(o[0])}</span></p>${why(i)}</div>`).join("")}</div><p class="brief" style="margin:0"><strong>Le calcul.</strong> ${esc(CALC[it.id])}</p>`;
  if (type === "email") {
    const r = analyseEmail(it, a);
    h = `<div class="stack"><h3>Votre e-mail (${plural(r.n, "mot")})</h3><div class="mail" lang="en">${a ? esc(a) : "Aucun texte"}</div></div>
    <div class="scroll"><table><thead><tr><th>Critère</th><th>Score</th><th>À améliorer</th></tr></thead><tbody>${Object.entries(r.C).map(([k, c]) => `<tr><td>${k}</td><td>${tag(c.score)}</td><td>${c.miss.length ? c.miss.map(esc).join("<br>") : "Rien à signaler."}</td></tr>`).join("")}</tbody></table></div>
    ${r.flags.length ? `<p class="notice"><strong>Point d'alerte :</strong> ${r.flags.map(esc).join(" ; ")}. (15 points en moins par alerte)</p>` : ""}
    <div class="stack"><h3>Exemple de réponse solide</h3><div class="mail" lang="en">${esc(it.model)}</div></div>
    <p class="small soft">Analyse automatique par règles (longueur, structure, mots attendus) : elle peut manquer une reformulation. Comparez toujours avec l'exemple.</p>`;
  }
  return h + `<p><strong>À retenir.</strong> ${esc(it.why)}</p><p class="small soft">Principes évalués : ${lpNames(it.lp)}</p>`;
}

/* ===== header and timer ===== */
const clockRuns = () => view === "test" && S && S.phase === "run" && !(mod() !== "int" && S[mod()].fb) && !(mod() === "int" && (S.int.step === "fb" || S.int.wait));
function header() {
  const el = $("#bar");
  if (view !== "test") { el.innerHTML = `<div class="bar"><strong>Simulateur Program Manager, WAVE</strong><span class="muted">Outil d'entraînement non officiel</span><span class="grow"></span>${view === "report" ? '<button data-act="home">Accueil</button>' : ""}</div>`; return; }
  const m = mod(), X = S[m], total = X.ids.length;
  el.innerHTML = `<div class="bar" lang="en"><strong>${NAMES[m]}</strong>${S.phase === "run" ? `<span class="muted">${{ sim: "Item", style: "Pair", int: "Question" }[m]} ${X.i + 1} of ${total}</span>` : ""}<span class="grow"></span>${S.phase === "run" ? `<span class="timer" role="timer" aria-label="Time left"></span>` : ""}<button data-act="quit">Save and exit</button></div>${S.phase === "run" ? `<div class="prog"><i style="width:${X.i / total * 100}%"></i></div>` : ""}`;
  paintTimer();
}
function paintTimer() {
  const t = $(".timer"); if (!t) return;
  const X = S[mod()], paused = !clockRuns();
  t.textContent = mmss(X.left) + (paused ? " (paused)" : "");
  t.classList.toggle("low", X.left < (mod() === "int" ? 10 : 300));
}
let last = Date.now();
setInterval(() => {
  const now = Date.now(), dt = (now - last) / 1000; last = now;
  if (!clockRuns()) return;
  const X = S[mod()];
  X.left -= dt; dirty += dt;
  if (X.left <= 0) { X.left = 0; mod() === "int" ? intNext() : endModule(true); return; }
  paintTimer();
  if (dirty > 3) { dirty = 0; save(); }
}, 250);

/* ===== views ===== */
function render(fresh) {
  const key = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.k : null;
  header();
  const app = $("#app");
  app.lang = view === "test" ? "en" : "fr";
  app.innerHTML = view === "home" ? home() : view === "report" ? reportView() : S.phase === "intro" ? intro() : { sim: simView, style: styleView, int: intView }[mod()]();
  if (fresh) { window.scrollTo(0, 0); app.focus({ preventScroll: true }); }
  else if (key) { const e = app.querySelector(`[data-k="${key}"]`); if (e) e.focus({ preventScroll: true }); }
  if (S && view === "test" && S.phase === "run" && mod() === "int" && S.int.step === "answer") { const t = $("textarea"); if (t) t.focus(); }
}

let homeSel = { mode: "exam", sim: true, style: true, int: false };
function home() {
  const cur = store.get("current", null), hist = store.get("history", []), fresh = freshTests();
  const chk = (k, t, d) => `<label class="pick"><input type="checkbox" data-sel="${k}" ${homeSel[k] ? "checked" : ""}><span><strong>${t}</strong><br><span class="soft small">${d}</span></span></label>`;
  const rad = (k, t, d) => `<label class="pick"><input type="radio" name="mode" data-mode="${k}" ${homeSel.mode === k ? "checked" : ""}><span><strong>${t}</strong><br><span class="soft small">${d}</span></span></label>`;
  return `<div class="page"><div class="stack"><h1>Préparez l'évaluation en ligne, Program Manager WAVE</h1>
  <p class="lede">Le test est en anglais, la correction en français. Les scénarios, les personnes et les chiffres sont fictifs. Les réponses attendues sont une interprétation des Leadership Principles, pas le barème d'Amazon.</p></div>
  ${storageOK ? "" : `<p class="notice">Ce navigateur bloque la sauvegarde locale : vos scores restent visibles jusqu'à la fermeture de cette page. Pour les garder, ouvrez le fichier directement dans Chrome, Edge, Firefox ou Safari.</p>`}
  ${cur ? `<section class="panel row"><div style="flex:1;min-width:240px"><h2>Test en cours</h2><p class="soft">${cur.mode === "exam" ? "Mode examen" : "Mode entraînement"}, commencé le ${dateFr(cur.date)}. Vous êtes au module ${NAMES[cur.mods[cur.m]]}.</p></div><button class="btn" data-act="drop">Abandonner</button><button class="btn main" data-act="resume">Reprendre</button></section>` : ""}
  <section class="panel stack" style="gap:22px"><div class="two"><fieldset><legend>Modules</legend>
  ${chk("sim", "Work Simulation", "40 min, 14 items dont 2 e-mails")}${chk("style", "Work Style Assessment", "15 min, 40 paires d'affirmations")}${chk("int", "GenAI interviewer (optionnel)", "3 questions, 30 s de préparation et 2 min de réponse")}</fieldset>
  <fieldset><legend>Mode</legend>${rad("exam", "Examen", "Aucun retour avant la fin")}${rad("train", "Entraînement", "Correction après chaque item, chronomètre en pause pendant la lecture")}</fieldset></div>
  <div class="row"><button class="btn main" data-act="start">Commencer le test</button><span class="soft small">${fresh > 0 ? "Tests possibles sans revoir un item : " + fresh : "Toutes les questions ont été vues : le tirage reprend les moins vues."}</span></div></section>
  <section class="stack"><h2>Historique</h2>${hist.length ? `<div class="panel scroll" style="padding:0"><table><thead><tr><th>Date</th><th>Mode</th><th class="n">Simulation</th><th class="n">Work Style</th><th class="n">Cohérence</th><th class="n">Entretien</th><th></th></tr></thead><tbody>${hist.map(h => `<tr><td>${dateFr(h.S.date)}</td><td>${h.S.mode === "exam" ? "Examen" : "Entraînement"}</td>${["sim", "style", "cons", "int"].map(k => `<td class="n">${h.sum[k] == null ? "non passé" : h.sum[k] + " %"}</td>`).join("")}<td><button class="btn small" data-act="open" data-v="${h.S.id}">Voir le rapport</button></td></tr>`).join("")}</tbody></table></div><div><button class="btn small" data-act="clear">Effacer l'historique</button></div>` : `<p class="soft">Vos scores apparaîtront ici après votre premier test.</p>`}</section></div>`;
}
const dateFr = d => new Date(d).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function intro() {
  const m = mod(), X = S[m];
  const T = {
    sim: `<p>You are a Program Manager in WAVE, a team in International Operations that builds AI tools for sites, transport and planning teams outside the United States. You will work through one day of emails, chats and data.</p><ul><li>14 items in 40 minutes, including two short emails to write.</li><li>Rate responses from 1 (very ineffective) to 5 (very effective), rank options, or choose one decision.</li><li>You cannot go back to a previous item.</li><li>A calculator, pen and paper are useful for the data items.</li></ul>`,
    style: `<p>You will see 40 pairs of statements. For each pair, choose the statement that describes you better, then say whether it is <strong>more like me</strong> or <strong>most like me</strong>.</p><ul><li>You have 15 minutes, about 22 seconds per pair.</li><li>There is always a choice to make, even when both statements fit.</li><li>Keyboard: A or B, then 1 (more) or 2 (most).</li></ul>`,
    int: `<p>You will answer three questions about your experience. For each one, you have 30 seconds to prepare and 2 minutes to answer. The answer starts automatically when the preparation ends.</p><ul><li>Use real examples and only facts you can support.</li><li>Audio stays in this browser tab. It is lost if you reload or close the page.</li></ul><fieldset style="margin-top:8px"><legend>How do you want to answer?</legend><label class="pick"><input type="radio" name="inp" data-input="text" ${X.input === "text" ? "checked" : ""}><span>Type my answers</span></label><label class="pick"><input type="radio" name="inp" data-input="audio" ${X.input === "audio" ? "checked" : ""}><span>Record my voice</span></label></fieldset>${micError ? `<p class="notice" role="alert">${micError}</p>` : ""}`
  }[m];
  const started = X.i > 0 || (X.left < DUR[m]);
  return `<div class="page" style="max-width:760px"><section class="panel stack" style="gap:18px"><h1>${NAMES[m]}</h1>${T}<div class="row"><button class="btn main" data-act="begin">${started ? "Continue" : "Start the timer"}</button>${S.mods.length > 1 ? `<span class="soft small">Module ${S.m + 1} of ${S.mods.length}</span>` : ""}</div></section></div>`;
}

function simReady(it, a) {
  const t = slotOf(it).type;
  if (a == null) return false;
  return t === "table" ? true : t === "email" ? words(a) > 0 : Object.keys(a).length === 4;
}
function simView() {
  const X = S.sim, it = simById(X.ids[X.i]), a = X.ans[it.id], type = slotOf(it).type, ord = X.order[it.id];
  markSeen(it.id);
  const box = SLOTS.map((s, n) => { const o = simById(X.ids[n]); return `<li class="${n === X.i ? "on" : ""}"${n === X.i ? ' aria-current="true"' : ""}><span>${s.time}</span><div>${n <= X.i ? `<b>${esc(o.from)}</b><span>${n < X.i ? "Done: " : ""}${esc(o.subj)}</span>` : "<span>Not received yet</span>"}</div></li>`; }).join("");
  let body = "";
  if (type === "rate" || type === "rank") {
    const vals = type === "rate" ? [1, 2, 3, 4, 5] : [1, 2, 3, 4];
    const txt = i => type === "rate" ? it.opts[i][0] : it.opts[i];
    body = `<div class="ends small"><span${type === "rank" ? ' style="width:186px"' : ""}>${type === "rate" ? "<em>Very ineffective</em><em>Very effective</em>" : "<em>Best</em><em>Worst</em>"}</span></div>` + ord.map(i => `<div class="opt"><p>${esc(txt(i))}</p><div class="scale" role="group" aria-label="${type === "rate" ? "Effectiveness" : "Rank"}">${vals.map(v => `<button data-act="val" data-i="${i}" data-v="${v}" data-k="${i}-${v}" aria-pressed="${!!a && a[i] === v}" aria-label="${type === "rate" ? "Rating" : "Rank"} ${v}">${v}</button>`).join("")}</div></div>`).join("");
  } else if (type === "table") body = `<div class="stack" style="margin-top:14px">${ord.map(i => `<button class="choice" data-act="choose" data-i="${i}" data-k="c${i}" aria-pressed="${a === i}">${esc(it.opts[i][0])}</button>`).join("")}</div>`;
  else body = `<div class="stack" style="margin-top:14px"><textarea data-input-for="${it.id}" aria-label="Your email" spellcheck="false" placeholder="Subject: ...">${esc(a || "")}</textarea><p class="small soft" id="wc">${words(a || "")} words</p></div>`;
  const lastItem = X.i === X.ids.length - 1;
  return `<div class="desk"><nav class="inbox" aria-label="Inbox"><h2>Inbox</h2><ol>${box}</ol></nav><div class="work">${stimulus(it)}
  ${X.fb ? `<section class="fb" lang="fr" role="status"><div class="row"><h2>Correction</h2>${tag(scoreItem(it, a))}</div>${correction(it, a)}<div class="row end"><button class="btn main" data-act="simnext">${lastItem ? "Terminer le module" : "Item suivant"}</button></div></section>`
    : `<section class="panel"><h3>${esc(it.q)}</h3>${body}<div class="row end" style="margin-top:18px"><button class="btn main" id="go" data-act="simok" data-k="go" ${simReady(it, a) ? "" : "disabled"}>${training() ? "Check my answer" : lastItem ? "Finish module" : "Submit and continue"}</button></div></section>`}</div></div>`;
}

const chosen = (pid, v) => { const o = pairOf(pid); return v > 0 ? o.p : o.q; };
// Explains one pair. lp/lq: letters shown for poles p and q ("" in the report).
function advice(pid, v, lp, lq) {
  const { theme, p, q } = pairOf(pid), n = +pid.split(":")[1];
  const en = t => `« <span lang="en">${esc(t.replace(/\.$/, ""))}</span> »`, L = l => l ? l + ", " : "";
  if (theme.kind === "trap") {
    const T = TRAPWHY[theme.id];
    return `<p><strong>Bonne réponse :</strong> ${L(lp)}${en(p)}. Elle permet de ${T.good.replace(/\.$/, "")}.</p>
    <p><strong>${v > 0 ? "Le piège était" : "Pourquoi votre choix est un piège :"}</strong> ${v > 0 ? L(lq) + en(q) + ". " : ""}${esc(T.why[n])}</p>
    <p><strong>Intensité.</strong> « Most like me » si c'est vrai presque toujours et que vous avez un exemple réel, sinon « More like me ».</p>`;
  }
  return `<p><strong>Deux bonnes réponses.</strong> Les deux phrases sont positives : aucune n'est un piège. ${esc(theme.note)}</p><p><strong>Votre choix.</strong> ${esc(DILEMMA[theme.id][v > 0 ? 0 : 1])}</p>`;
}
function styleView() {
  const X = S.style, pid = X.ids[X.i], { theme, p, q } = pairOf(pid), flip = X.flip[X.i], v = X.ans[pid];
  markSeen(pid);
  const A = flip ? q : p, B = flip ? p : q;
  const side = X.side || (v ? ((v > 0) !== flip ? "A" : "B") : null);
  const str = !X.side && v ? Math.abs(v) : 0;
  const card = (s, t) => `<button class="choice" data-act="side" data-v="${s}" data-k="s${s}" aria-pressed="${side === s}" ${X.fb ? "disabled" : ""}${X.fb && theme.kind === "trap" && (s === "A") !== flip ? ' data-best="1"' : ""}><b>${s}</b><span>${esc(t)}</span></button>`;
  let fb = "";
  if (X.fb) {
    const prev = X.ids.slice(0, X.i).filter(x => x.startsWith(theme.id + ":") && X.ans[x]);
    const clash = prev.filter(x => X.ans[x] * v < 0);
    const poles = o => Object.entries(o).map(([k, w]) => LP[k][0] + (w < 0 ? " (signal faible)" : "")).join(", ");
    fb = `<section class="fb" lang="fr" role="status"><div class="row"><h2>${esc(theme.fr)}</h2><span class="tag ${theme.kind === "dilemma" ? "mid" : v > 0 ? "good" : "low"}">${theme.kind === "dilemma" ? "Dilemme" : v > 0 ? "Piège évité" : "Piège"}</span></div>
    ${advice(pid, v, flip ? "B" : "A", flip ? "A" : "B")}
    <p><strong>Votre cohérence.</strong> ${!prev.length ? "Première apparition de ce thème. Il reviendra sous une autre forme : gardez la même ligne." : clash.length ? `Contradiction avec la paire ${X.ids.indexOf(clash[0]) + 1}, où vous aviez choisi « <span lang="en">${esc(chosen(clash[0], X.ans[clash[0]]).replace(/\.$/, ""))}</span> ». ${theme.kind === "dilemma" ? `Pour rester cohérent, il fallait choisir ${(X.ans[clash[0]] > 0) !== flip ? "A" : "B"} ici.` : `La ligne à tenir sur ce thème est celle de la réponse ${flip ? "B" : "A"}.`}` : "Réponse cohérente avec vos choix précédents sur ce thème."}</p>
    <p class="small soft">A : ${poles(flip ? theme.q : theme.p)}. B : ${poles(flip ? theme.p : theme.q)}.</p><div class="row end"><button class="btn main" data-act="stylenext" data-k="sn">${X.i === X.ids.length - 1 ? "Terminer le module" : "Paire suivante"}</button></div></section>`;
  }
  return `<div class="page"><h1 style="font-size:1.25rem">Which statement describes you better?</h1><div class="pair">${card("A", A)}${card("B", B)}</div>
  ${X.fb ? fb : `<div class="much" role="group" aria-label="How much like you">${[1, 2].map(n => `<button class="btn" data-act="much" data-v="${n}" data-k="m${n}" aria-pressed="${str === n}" ${side ? "" : "disabled"}>${n === 1 ? "More like me" : "Most like me"}</button>`).join("")}</div>
  <div class="row">${X.i && !training() ? '<button class="btn" data-act="styleback">Previous pair</button>' : ""}<span class="soft small">${side ? "" : "Choose A or B first."}</span></div>`}</div>`;
}

function intView() {
  const X = S.int, it = intById(X.ids[X.i]);
  markSeen(it.id);
  const a = X.ans[it.id] || {};
  const lastQ = X.i === X.ids.length - 1;
  let h = "";
  if (X.step === "prep") h = `<p>Preparation time. ${X.input === "audio" ? "Recording" : "Your answer"} starts automatically in 30 seconds.</p><div><button class="btn main" data-act="intnext">Start answering now</button></div>`;
  if (X.step === "answer") h = X.input === "audio" ? `<p role="status"><strong>Recording.</strong> Speak in English, for up to 2 minutes.</p><div><button class="btn main" data-act="intnext">Finish my answer</button></div>` : `<textarea data-int="${it.id}" aria-label="Your answer" spellcheck="false">${esc(a.text || "")}</textarea><div class="row"><button class="btn main" data-act="intnext">Submit my answer</button><span class="small soft" id="wc">${words(a.text || "")} words</span></div>`;
  if (X.step === "fb") h = `<section class="fb" lang="fr" role="status">${intFeedback(it, X.ans[it.id], X.i)}<div class="row end"><button class="btn main" data-act="intgo">${lastQ ? "Terminer le module" : "Question suivante"}</button></div></section>`;
  return `<div class="page" style="max-width:820px"><section class="panel stack" style="gap:20px"><h1 style="font-size:1.35rem">${esc(it.q)}</h1>${h}</section></div>`;
}
function intFeedback(it, a, i) {
  const c = checkInterview(a), url = AUDIO[it.id];
  return `<h2>Retour sur votre réponse</h2>${a && a.audio ? `${url ? `<audio controls src="${url}"></audio>` : `<p class="soft">L'enregistrement n'est plus disponible : il n'est gardé que pendant la session.</p>`}<fieldset><legend>Réécoutez-vous et cochez ce qui est présent</legend>${STAR.map((s, n) => `<label class="pick"><input type="checkbox" data-self="${i}" data-n="${n}" ${c[n] ? "checked" : ""}><span>${s}</span></label>`).join("")}</fieldset>`
    : `<div class="mail" lang="en">${a && a.text ? esc(a.text) : "Aucune réponse"}</div><ul class="checks">${STAR.map((s, n) => `<li><span class="tag ${c[n] ? "good" : "low"}">${c[n] ? "Présent" : "Absent"}</span><span>${s}</span></li>`).join("")}</ul><p class="small soft">Détection automatique par mots-clés : fiez-vous aussi à votre relecture.</p>`}
  <p><strong>Ce qui ferait une bonne réponse.</strong> ${esc(it.tip)}</p><div class="stack"><h3>Trame à remplir avec vos vrais faits</h3><div class="scroll"><table><tbody>${FRAME.map(f => `<tr><td style="white-space:nowrap">${f[0]}</td><td lang="en">${esc(f[1])}</td></tr>`).join("")}</tbody></table></div></div><p class="small soft">Principes visés : ${lpNames(it.lp)}</p>`;
}

function reportView() {
  const X = report, R = compute(X);
  const sum = (t, s) => `<div><span>${t}</span><b>${pct(s)} %</b></div>`;
  const meter = s => s == null ? '<span class="soft">non évalué</span>' : `<div class="meter"><i><u style="width:${pct(s)}%"></u></i><span>${pct(s)} %</span></div>`;
  const lps = Object.entries(R.lp).sort((a, b) => a[1].all - b[1].all);
  let h = `<div class="page"><div class="stack"><h1>Votre rapport</h1><p class="soft">${X.mode === "exam" ? "Mode examen" : "Mode entraînement"}, ${dateFr(X.date)}</p></div>
  <section class="panel sums">${R.sim ? sum("Work Simulation", R.sim.score) : ""}${R.style ? sum("Work Style", R.style.score) + sum("Indice de cohérence", R.style.consistency) : ""}${R.int ? sum("Entretien", R.int.score) : ""}</section>
  ${R.prio.length ? `<section class="panel stack" style="gap:16px"><h2>Vos 3 points à travailler en priorité</h2><ol class="prio">${R.prio.map(p => `<li><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p></li>`).join("")}</ol></section>` : ""}`;
  if (lps.length) h += `<section class="stack"><h2>Score par Leadership Principle</h2><p class="lede small">Du plus faible au plus fort. Dans le Work Style, choisir un principe en écarte parfois un autre : un score bas y signifie « moins souvent choisi », pas « mauvais ».</p><div class="panel scroll" style="padding:0"><table><thead><tr><th>Principe</th><th>Simulation</th><th>Work Style</th><th>Ensemble</th></tr></thead><tbody>${lps.map(([k, v]) => `<tr><td>${LP[k][0]}</td><td>${meter(v.sim)}</td><td>${meter(v.style)}</td><td>${meter(v.all)}</td></tr>`).join("")}</tbody></table></div></section>`;
  if (R.sim) {
    h += `<section class="stack"><h2>Work Simulation, item par item</h2><p class="soft small">${Object.entries(R.sim.types).map(([t, s]) => TYPES[t][0] + " : " + pct(s) + " %").join(" · ")}</p>${R.sim.items.map((x, n) => `<details><summary>${tag(x.s)}${n + 1}. ${esc(slotOf(x.it).theme)} : <span lang="en">${esc(x.it.subj)}</span></summary><div>${stimulus(x.it)}<p lang="en"><strong>${esc(x.it.q)}</strong></p>${correction(x.it, x.a)}</div></details>`).join("")}</section>`;
  }
  if (R.style) {
    const st = R.style, weak = Object.entries(st.lp).filter(e => e[1] < .45).sort((a, b) => a[1] - b[1]);
    const say = o => { const p = pairOf(o.pid); return `« <span lang="en">${esc(o.v > 0 ? p.p : p.q)}</span> » (paire ${o.no}, <span lang="en">${Math.abs(o.v) === 2 ? "most" : "more"} like me</span>)`; };
    h += `<section class="stack"><h2>Work Style</h2><div class="panel stack" style="gap:20px">
    <div class="stack"><h3>Cohérence : ${pct(st.consistency)} %</h3><p>${!st.done ? "Aucune réponse enregistrée." : st.consistency >= .85 ? "Vos réponses restent stables quand un thème revient sous une autre forme." : st.consistency >= .7 ? "Votre profil est lisible, avec quelques hésitations sur les reformulations." : "Vos réponses changent souvent de sens selon la formulation. Des réponses au hasard donneraient environ 58 %."} ${st.done < X.style.ids.length ? "Paires répondues : " + st.done + " sur " + X.style.ids.length + "." : ""}</p></div>
    <div class="stack"><h3>Contradictions détectées : ${st.contra.length}</h3>${st.contra.length ? `<ul class="contra">${st.contra.map(c => `<li><strong>${esc(c.theme.fr)}</strong><br>${say(c.a)}<br>${say(c.b)}<br>${c.theme.kind === "trap" ? `<strong>Ligne à tenir :</strong> celle de la première phrase. Il faut ${esc(TRAPWHY[c.theme.id].good)}` : "<strong>Ligne à tenir :</strong> l'une ou l'autre, mais la même à chaque fois. Choisissez celle qui décrit ce que vous faites le plus souvent."}</li>`).join("")}</ul>` : "<p>Aucune.</p>"}</div>
    <div class="stack"><h3>Formulations pièges choisies : ${st.trapMiss} sur ${st.trapN}</h3>${X.style.ids.filter(p => X.style.ans[p] < 0 && pairOf(p).theme.kind === "trap").map(p => `<div class="ans wrong"><p><span class="tag low">Votre choix, paire ${X.style.ids.indexOf(p) + 1}</span> <span lang="en">${esc(pairOf(p).q)}</span></p>${advice(p, X.style.ans[p], "", "")}</div>`).join("") || (st.done ? "<p>Vous les avez toutes évitées.</p>" : "<p>Aucune réponse à analyser.</p>")}</div>
    <div class="stack"><h3>Principes sur lesquels vous paraissez faible</h3>${weak.length ? `<ul class="contra">${weak.map(([k, s]) => `<li><strong>${LP[k][0]}</strong> (${pct(s)} %). ${esc(LP[k][1])}</li>`).join("")}</ul>` : "<p>Aucun principe sous 45 %.</p>"}</div></div></section>`;
  }
  if (X.int) h += `<section class="stack"><h2>Entretien GenAI</h2>${X.int.ids.map((id, i) => `<div class="panel stack" style="gap:14px"><h3 lang="en">${esc(intById(id).q)}</h3>${intFeedback(intById(id), X.int.ans[id], i)}</div>`).join("")}</section>`;
  return h + `<div class="row"><button class="btn main" data-act="home">Revenir à l'accueil</button></div></div>`;
}

/* ===== flow ===== */
function endModule() {
  stopMic();
  if (S.m < S.mods.length - 1) { S.m++; S.phase = "intro"; save(); return render(true); }
  delete S.marked;
  report = S; S = null; store.del("current"); archive(report); view = "report"; render(true);
}
function archive(X) {
  const R = compute(X), hist = store.get("history", []).filter(h => h.S.id !== X.id);
  hist.push({ S: X, sum: { sim: R.sim ? pct(R.sim.score) : null, style: R.style ? pct(R.style.score) : null, cons: R.style ? pct(R.style.consistency) : null, int: R.int ? pct(R.int.score) : null } });
  store.set("history", hist.sort((a, b) => b.S.id - a.S.id).slice(0, 40));
}
function step(X) { if (X.i >= X.ids.length - 1) return endModule(); X.i++; X.fb = false; X.side = null; save(); render(true); }

/* ===== interview ===== */
async function openMic() {
  try {
    if (!navigator.mediaDevices || !window.MediaRecorder) throw 0;
    let late = false;
    const asked = navigator.mediaDevices.getUserMedia({ audio: true }).then(s => { if (late) s.getTracks().forEach(t => t.stop()); return s; });
    asked.catch(() => {});
    stream = await Promise.race([asked, new Promise((_, no) => setTimeout(() => { late = true; no(new Error("timeout")); }, 30000))]);
    new MediaRecorder(stream); return true;
  } catch (e) {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    micError = "The microphone is not available here. Your answers will be typed instead: press the button to start. To record your voice, open the file directly in your browser and allow the microphone.";
    if (S && S.int) S.int.input = "text"; return false;
  }
}
function stopMic() { stopRec(); if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }
function startRec(id) {
  const chunks = []; rec = new MediaRecorder(stream);
  const r = rec; r.ondataavailable = e => chunks.push(e.data);
  r.onstop = () => { AUDIO[id] = URL.createObjectURL(new Blob(chunks, { type: r.mimeType })); if (view === "report" || (view === "test" && S.phase === "run" && mod() === "int" && S.int.step === "fb")) render(); };
  r.start();
}
function stopRec() { if (rec && rec.state !== "inactive") rec.stop(); rec = null; }
let stepAt = 0;
function intClick() { if (Date.now() - stepAt > 400) intNext(); } // a double click must not skip the answer
function intNext() {
  stepAt = Date.now();
  const X = S.int, id = X.ids[X.i];
  if (X.step === "prep") {
    X.step = "answer"; X.left = DUR.answer;
    if (X.input === "audio") { X.ans[id] = { audio: true, self: STAR.map(() => false) }; startRec(id); } else X.ans[id] = { text: "" };
    save(); return render(true);
  }
  if (X.step === "answer") {
    if (X.input === "audio") { X.ans[id].self[4] = DUR.answer - X.left >= 60; stopRec(); }
    if (training()) { X.step = "fb"; save(); return render(true); }
  }
  intGo();
}
function intGo() { const X = S.int; if (X.i >= X.ids.length - 1) return endModule(); X.i++; X.step = "prep"; X.left = DUR.prep; save(); render(true); }

/* ===== events ===== */
const showFb = () => { const y = $(".fb").getBoundingClientRect().top + scrollY - 70; if (y + 200 > innerHeight) scrollTo(0, y); };
const ACT = {
  async start() {
    const mods = ["sim", "style", "int"].filter(k => homeSel[k]);
    if (!mods.length) return ask("Choisissez au moins un module.", "Compris", "");
    if (store.get("current", null) && !await ask("Un test est en cours. Le remplacer par un nouveau ?", "Remplacer")) return;
    newSession(homeSel.mode, mods); render(true);
  },
  resume() { S = store.get("current", null); if (!S) return render(true); S.phase = "intro"; view = "test"; if (mod() === "int" && S.int.step === "answer") { S.int.step = "prep"; S.int.left = DUR.prep; } render(true); },
  async drop() { if (await ask("Abandonner le test en cours ? Il ne sera pas noté.", "Abandonner", "Garder")) { store.del("current"); render(); } },
  async begin() {
    micError = "";
    if (mod() === "int" && S.int.input === "audio" && !stream) { const s = S, b = $('[data-act="begin"]'); b.disabled = true; b.textContent = "Waiting for the microphone..."; const ok = await openMic(); if (S !== s || view !== "test") return stopMic(); if (!ok) return render(); }
    last = Date.now(); S.phase = "run"; save(); render(true);
  },
  quit() { save(); stopMic(); S = null; view = "home"; render(true); },
  home() { view = "home"; report = null; render(true); },
  open(d) { const h = store.get("history", []).find(x => String(x.S.id) === d.v); if (h) { report = h.S; view = "report"; render(true); } },
  async clear() { if (await ask("Effacer tous les scores et la liste des questions déjà vues ?", "Effacer")) { store.del("history"); store.del("seen"); Object.keys(seen).forEach(k => delete seen[k]); render(); } },
  val(d) {
    const X = S.sim, id = X.ids[X.i], a = X.ans[id] = X.ans[id] || {}, v = +d.v;
    if (slotOf(simById(id)).type === "rank") Object.keys(a).forEach(k => { if (a[k] === v) delete a[k]; });
    a[d.i] = v; save(); render();
  },
  choose(d) { const X = S.sim; X.ans[X.ids[X.i]] = +d.i; save(); render(); },
  simok() { const X = S.sim; if (training()) { X.fb = true; save(); render(); showFb(); } else step(X); },
  simnext() { step(S.sim); },
  side(d) { S.style.side = d.v; render(); },
  much(d) {
    const X = S.style, pid = X.ids[X.i], flip = X.flip[X.i], v = X.ans[pid];
    const side = X.side || (v ? ((v > 0) !== flip ? "A" : "B") : null); if (!side) return;
    X.ans[pid] = ((side === "A") !== flip ? 1 : -1) * d.v; X.side = null;
    if (training()) { X.fb = true; save(); render(); showFb(); $('[data-act="stylenext"]').focus({ preventScroll: true }); } else step(X);
  },
  stylenext() { step(S.style); },
  styleback() { const X = S.style; X.i--; X.side = null; save(); render(true); },
  intnext: intClick, intgo: intGo
};
document.addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (b && !b.disabled) ACT[b.dataset.act](b.dataset); });
document.addEventListener("input", e => {
  const d = e.target.dataset;
  if (d.inputFor) { S.sim.ans[d.inputFor] = e.target.value; $("#go").disabled = !words(e.target.value); $("#wc").textContent = words(e.target.value) + " words"; dirty += 1; }
  if (d.int) { S.int.ans[d.int].text = e.target.value; $("#wc").textContent = words(e.target.value) + " words"; dirty += 1; }
});
document.addEventListener("change", e => {
  const d = e.target.dataset;
  if (d.sel) homeSel[d.sel] = e.target.checked;
  if (d.mode) homeSel.mode = d.mode;
  if (d.input) S.int.input = d.input;
  if (d.self) { const X = view === "report" ? report : S; X.int.ans[X.int.ids[d.self]].self[d.n] = e.target.checked; if (view === "report") { archive(X); const y = scrollY; render(); scrollTo(0, y); } else save(); }
});
document.addEventListener("keydown", e => {
  if (view !== "test" || !S || S.phase !== "run" || mod() !== "style" || S.style.fb || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === "a" || k === "b") ACT.side({ v: k.toUpperCase() });
  if (k === "1" || k === "2") ACT.much({ v: +k });
});
window.addEventListener("pagehide", save);
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
const oops = m => { if ($("#oops")) return; const n = document.createElement("p"); n.id = "oops"; n.className = "notice"; n.textContent = "Une erreur est survenue (" + m + "). Rechargez la page : votre test en cours est sauvegardé."; $("#app").prepend(n); };
window.addEventListener("error", e => oops(e.message));
window.addEventListener("unhandledrejection", e => oops(e.reason && e.reason.message || "inconnue"));
render(true);

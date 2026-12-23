// Usage: node build.js   Checks the question banks, then writes simulateur-wave.html
const fs = require("fs"), path = require("path"), assert = require("assert");
const src = f => fs.readFileSync(path.join(__dirname, "src", f), "utf8");
const banks = ["bank-sim.js", "bank-style.js", "bank-interview.js", "bank-explain.js"].map(src).join("\n");
const { SLOTS, SIM, LP, THEMES, INTERVIEW, OPTWHY, CALC, TRAPWHY, DILEMMA } = new Function(banks + "\nreturn { SLOTS, SIM, LP, THEMES, INTERVIEW, OPTWHY, CALC, TRAPWHY, DILEMMA };")();

const uniq = (a, what) => assert.strictEqual(new Set(a).size, a.length, "duplicate " + what);
uniq(SIM.map(i => i.id), "item id");
for (const s of SLOTS) {
  const items = SIM.filter(i => i.id.startsWith(s.id));
  assert.strictEqual(items.length, 3, s.id + " needs 3 variants");
  for (const it of items) {
    assert(it.lp.every(k => LP[k]) && it.why && it.q && it.subj, it.id);
    if (s.type === "email") assert(it.points.length === 5 && it.model && it.lead && it.cust && it.red, it.id);
    else assert.strictEqual(it.opts.length, 4, it.id);
    if (s.type === "rate") assert(it.opts.every(o => o[1] >= 1 && o[1] <= 5), it.id);
    if (s.type === "table") assert(it.opts[0][1] === 1 && it.opts.slice(1).every(o => o[1] < 1), it.id);
    if (it.table) assert(it.table.rows.every(r => r.length === it.table.head.length), it.id);
  }
}
assert.strictEqual(THEMES.reduce((n, t) => n + t.n, 0), 40, "a test needs 40 pairs");
for (const t of THEMES) assert.strictEqual(t.pairs.length, 3 * t.n, t.id + " needs 3 tests of pairs");
uniq(THEMES.flatMap(t => t.pairs.flat()), "statement");
const covered = new Set(THEMES.flatMap(t => [...Object.keys(t.p), ...Object.keys(t.q)]));
assert(Object.keys(LP).length === 16 && Object.keys(LP).every(k => covered.has(k)), "every LP needs a theme");
for (const s of ["I1", "I2", "I3"]) assert.strictEqual(INTERVIEW.filter(q => q.slot === s).length, 3, s);

for (const it of SIM) if (it.opts) assert(OPTWHY[it.id] && OPTWHY[it.id].length === 4 && (it.id[0] !== "T" || CALC[it.id]), "explanations " + it.id);
for (const t of THEMES) assert(t.kind === "trap" ? TRAPWHY[t.id].why.length === t.pairs.length : DILEMMA[t.id].length === 2, "explanations " + t.id);

const html = src("template.html").replace("/*STYLE*/", () => src("style.css")).replace("/*SCRIPT*/", () => banks + "\n" + src("app.js"))
  .replace(/« /g, "«\u00a0").replace(/ »/g, "\u00a0»"); // French quotes never break across lines
fs.writeFileSync(path.join(__dirname, "simulateur-wave.html"), html);
console.log("OK:", SIM.length, "items,", THEMES.flatMap(t => t.pairs).length, "pairs,", INTERVIEW.length, "questions,", Math.round(html.length / 1024), "KB");

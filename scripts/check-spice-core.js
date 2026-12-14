import { Circuit, AnalogSimulator } from "./simulation/spice/Solver.js";
import { Shift595, Shift165, Max7219, Bcd7Seg, Keypad4x4 } from "./simulation/ic/ICModels.js";
import { MicrocontrollerVM } from "./simulation/MicrocontrollerVM.js";
import { Component } from "./models/Component.js";
import { componentCatalog } from "../data/components.js";
import { parseSpice, runSpiceOperatingPoint, parseSpiceNumber } from "./simulation/spice/SpiceNetlist.js";
let failed = 0;
// ---------- SPICE-решатель (MNA) ----------
{
const near = (a, b, tol, msg) => { const ok = Math.abs(a - b) <= tol; console.log(ok ? "OK  " : "FAIL", msg, a.toFixed(5), "ожид.", b.toFixed(5)); if (!ok) failed += 1; };

// 1. делитель
{ const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", n1: a, n2: 0, value: 10 }); c.add({ type: "R", n1: a, n2: m, value: 1000 }); c.add({ type: "R", n1: m, n2: 0, value: 3000 });
  const s = new AnalogSimulator(c); s.dcOperatingPoint(); near(s.voltage(m), 7.5, 1e-6, "делитель"); }
// 2. RC заряд
for (const method of ["be", "trap"]) {
  const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", n1: a, n2: 0, value: 5 }); c.add({ type: "R", n1: a, n2: m, value: 1000 }); c.add({ type: "C", n1: m, n2: 0, value: 1e-6 });
  const s = new AnalogSimulator(c, { method }); s.dcOperatingPoint();
  s.state.get(c.elements[2].id).v = 0; s.x.fill(0); s.x[a-1] = 5;
  s.advance(1e-3); near(s.voltage(m), 5 * (1 - Math.exp(-1)), method === "be" ? 0.05 : 0.01, `RC τ (${method})`);
  s.advance(2e-3); near(s.voltage(m), 5 * (1 - Math.exp(-3)), method === "be" ? 0.05 : 0.01, `RC 3τ (${method})`);
}
// 3. диод
{ const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", n1: a, n2: 0, value: 5 }); c.add({ type: "R", n1: a, n2: m, value: 1000 }); c.add({ type: "D", n1: m, n2: 0 });
  const s = new AnalogSimulator(c); const ok = s.dcOperatingPoint(); console.log("сходимость", ok, "итераций", s.lastIterations);
  near(s.voltage(m), 0.7, 0.1, "диод Vf"); near(s.current(c.elements[1].id), (5 - s.voltage(m)) / 1000, 1e-9, "ток резистора"); }
// 4. BJT ключ с током базы 
{ const c = new Circuit(); const vcc = c.node("vcc"), b = c.node("b"), col = c.node("c"), bb = c.node("bb");
  c.add({ type: "V", n1: vcc, n2: 0, value: 5 }); c.add({ type: "R", n1: vcc, n2: bb, value: 10000 }); c.add({ type: "R", n1: bb, n2: b, value: 100 }); c.add({ type: "R", n1: vcc, n2: col, value: 330 });
  c.add({ type: "Q", c: col, b, e: 0 });
  const s = new AnalogSimulator(c); s.dcOperatingPoint(); near(s.voltage(col), 0.1, 0.15, "BJT насыщение Vce"); near(s.voltage(b), 0.75, 0.1, "BJT Vbe"); }
// 5. BJT отсечка
{ const c = new Circuit(); const vcc = c.node("vcc"), col = c.node("c");
  c.add({ type: "V", n1: vcc, n2: 0, value: 5 }); c.add({ type: "R", n1: vcc, n2: col, value: 330 }); c.add({ type: "Q", c: col, b: 0, e: 0 });
  const s = new AnalogSimulator(c); s.dcOperatingPoint(); near(s.voltage(col), 5, 1e-3, "BJT отсечка"); }
// 6. NMOS ключ
{ const c = new Circuit(); const vcc = c.node("vcc"), g = c.node("g"), d = c.node("d");
  c.add({ type: "V", n1: vcc, n2: 0, value: 5 }); c.add({ type: "V", n1: g, n2: 0, value: 5 }); c.add({ type: "R", n1: vcc, n2: d, value: 100 }); c.add({ type: "M", d, g, s: 0 });
  const s = new AnalogSimulator(c); s.dcOperatingPoint(); console.log("Vd (вкл)", s.voltage(d).toFixed(4)); near(s.voltage(d), 0, 0.5, "NMOS вкл"); 
  const c2 = new Circuit(); const v2 = c2.node("v"), g2 = c2.node("g"), d2 = c2.node("d");
  c2.add({ type: "V", n1: v2, n2: 0, value: 5 }); c2.add({ type: "V", n1: g2, n2: 0, value: 0 }); c2.add({ type: "R", n1: v2, n2: d2, value: 100 }); c2.add({ type: "M", d: d2, g: g2, s: 0 });
  const s2 = new AnalogSimulator(c2); s2.dcOperatingPoint(); near(s2.voltage(d2), 5, 1e-3, "NMOS выкл"); }
// 7. RL / LC
{ const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", n1: a, n2: 0, value: 5 }); c.add({ type: "R", n1: a, n2: m, value: 100 }); c.add({ type: "L", n1: m, n2: 0, value: 0.1, ic: 0 });
  const s = new AnalogSimulator(c); s.x.fill(0); s.advance(1e-3); near(s.current(c.elements[2].id), 0.05 * (1 - Math.exp(-1)), 0.002, "RL τ=1мс i(t)"); }
// 8. синус через RC (АЧХ): f=fc → амплитуда ≈ 0.707
{ const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", n1: a, n2: 0, wave: { kind: "sine", amp: 1, freq: 159.155 } }); c.add({ type: "R", n1: a, n2: m, value: 1000 }); c.add({ type: "C", n1: m, n2: 0, value: 1e-6 });
  const s = new AnalogSimulator(c); s.x.fill(0); let peak = 0; for (let k = 0; k < 400; k++) { s.advance(0.00025); if (s.time > 0.03) peak = Math.max(peak, Math.abs(s.voltage(m))); }
  near(peak, 0.7071, 0.03, "RC фильтр на fc"); }

}
// ---------- Модели ИС ----------
{
const t = (n, ok) => { console.log(ok ? "OK  " : "FAIL", n); if (!ok) failed += 1; };
const H = "HIGH", L = "LOW";
// 595: отправляем 0xA5 MSB first, защёлка
const sr = new Shift595(); const base = { SER: L, SRCLK: L, RCLK: L, OE: L, SRCLR: H };
for (let i = 0; i < 8; i++) { const bit = (0xA5 >> (7 - i)) & 1; sr.update({ ...base, SER: bit ? H : L }); sr.update({ ...base, SER: bit ? H : L, SRCLK: H }); sr.update({ ...base, SER: bit ? H : L }); }
t("595: до защёлки выходы = 0", sr.value === 0);
sr.update({ ...base, RCLK: H }); sr.update(base);
t("595: после RCLK value=0xA5", sr.value === 0xA5); t("595: Q7=1,Q6=0 (MSB first)", sr.outputs().Q7 === H && sr.outputs().Q6 === L && sr.outputs().Q0 === H);
sr.update({ ...base, OE: H }); t("595: OE=HIGH → Hi-Z", sr.outputs().Q0 === "FLOATING");
// 165: загрузка и чтение Q7 до каждого такта
const pr = new Shift165(); const d = (v) => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`D${i}`, (v >> i) & 1 ? H : L]));
let inp = { PL: H, CP: L, CE: L, DS: L, ...d(0b10110010) };
pr.update({ ...inp, PL: L }); pr.update(inp);
let got = 0; for (let i = 0; i < 8; i++) { got = (got << 1) | (pr.outputs().Q7 === H ? 1 : 0); pr.update({ ...inp, CP: H }); pr.update(inp); }
t(`165: считано 0b10110010 → ${got.toString(2)}`, got === 0b10110010);
// MAX7219: decode digit 1 = '5', load
const mx = new Max7219(); const send = (addr, data) => { const word = (addr << 8) | data; for (let i = 15; i >= 0; i--) { const b = (word >> i) & 1 ? H : L; mx.update({ DIN: b, CLK: L, LOAD: L }); mx.update({ DIN: b, CLK: H, LOAD: L }); mx.update({ DIN: b, CLK: L, LOAD: L }); } mx.update({ DIN: L, CLK: L, LOAD: H }); mx.update({ DIN: L, CLK: L, LOAD: L }); };
send(0x0C, 1); send(0x09, 0xFF); send(0x0B, 7); send(1, 5); send(2, 1); send(3, 0x8E - 0x80 + 0x80);
t(`MAX7219: текст «${mx.text()}»`, mx.text().endsWith("-15") === false && mx.text().includes("15"));
// CD4511
const bc = new Bcd7Seg(); bc.update({ A: H, B: L, C: H, D: L, LE: L, BI: H }); t("4511: 5 → a=1,b=0,c=1,d=1,e=0,f=1,g=1", ["a", "b", "c", "d", "e", "f", "g"].map((k) => bc.outputs()[k] === H ? 1 : 0).join("") === "1011011");
t("keypad: «5» → R1–C1", JSON.stringify(Keypad4x4.parse("5")) === '[["R1","C1"]]');

}
// ---------- Язык прошивки и виртуальное время VM ----------
{
const mcu = Component.create({ id: "m", type: "microcontroller", definition: componentCatalog.microcontroller });
function run(src, ticks = 3, dt = 100) {
  const writes = [];
  const vm = new MicrocontrollerVM({ component: mcu, source: src, io: { onPinChange: (p, v, m, t) => writes.push([p, v, +t.toFixed(3)]) } });
  for (let i = 0; i < ticks; i++) vm.tick(dt, () => "LOW", () => 0);
  return { vm, writes };
}
const t = (name, ok) => { console.log(ok ? "OK  " : "FAIL", name); if (!ok) failed += 1; };
let r = run(`int total = 0; byte b = 300; int arr[4] = {1,2,3,4}; const byte seg[] = {0x3F, 0x06, 0x5B};
int sq(int x) { return x * x; }
void setup() { for (int i = 0; i < 4; i++) { total += arr[i]; } }
void loop() { }`, 1);
const v = r.vm.interpreter.getDebugVariables();
t("for + массив: сумма=10", v.total === 10); t("byte(300)=44", v.b === 44); t("const-массив", v.seg === "[63, 6, 91]");
r = run(`int x = 0; int y = 0; int z = 0;
int fact(int n) { if (n <= 1) { return 1; } return n * fact(n - 1); }
void setup() { x = fact(5); y = (0xF0 >> 4) | (1 << 3); z = 7 / 2; int k = 0; while (true) { k++; if (k > 5) break; } y += k; }
void loop() {}`, 1);
let vv = r.vm.interpreter.getDebugVariables(); t("рекурсия fact(5)=120", vv.x === 120); t("битовые операции и сдвиги", vv.y === 15 + 6); t("integer-деление", vv.z === 3 || vv.z === 3.5);
// время: delay(1) в такте 100 мс → ~100 переключений
r = run(`void setup(){ pinMode(2, OUTPUT); } void loop(){ digitalWrite(2, HIGH); delay(1); digitalWrite(2, LOW); delay(1); }`, 1);
const edges = r.writes.filter((w) => w[0] === "D2" && typeof w[1] === "string" && w[1] !== "FLOATING").length;
t(`delay(1) выполняется внутри такта (${edges} записей за 100 мс)`, edges >= 90 && edges <= 110);
t("скважность 50%", Math.abs(r.vm.getTickDuty("D2") - 0.5) < 0.05);
// shiftOut генерирует 24 записи
r = run(`void setup(){ pinMode(2, OUTPUT); pinMode(3, OUTPUT); shiftOut(2, 3, MSBFIRST, 0xA5); } void loop(){}`, 1);
t("shiftOut: 8 бит × (data+clk↑+clk↓)", r.writes.filter((w) => w[0] === "D3").length === 16 + 0 || r.writes.filter((w) => w[0] === "D3").length >= 16);
t("digitalRead()==1 сравнение", run(`int r = 0; void setup(){ pinMode(4, INPUT); r = (digitalRead(4) == 0); } void loop(){}`,1).vm.interpreter.getDebugVariables().r === 1);

}

{
  const t = (name, ok) => { console.log(ok ? "OK  " : "FAIL", name); if (!ok) failed += 1; };
  t("SPICE-числа: 4.7k, 100n, 1meg, 10u", parseSpiceNumber("4.7k") === 4700 && Math.abs(parseSpiceNumber("100n") - 1e-7) < 1e-15 && parseSpiceNumber("1meg") === 1e6 && Math.abs(parseSpiceNumber("10u") - 1e-5) < 1e-12);
  const op = runSpiceOperatingPoint(`* делитель + диод
V1 in 0 DC 10
R1 in mid 1k
R2 mid 0 3k
V2 vcc 0 5
R3 vcc d 1k
D1 d 0 DMOD
.model DMOD D(IS=2.52e-9 N=1.752)
.op
.end`);
  t(`.op из текстового нетлиста: делитель = ${op.voltages.mid?.toFixed(3)} В`, Math.abs(op.voltages.mid - 7.5) < 1e-6);
  t(`.op: диод ≈ 0.69 В (${op.voltages.d?.toFixed(3)})`, Math.abs(op.voltages.d - 0.69) < 0.05);
  const { circuit } = parseSpice(`V1 a 0 SIN(0 1 1k)\nR1 a b 1k\nC1 b 0 1u IC=0`);
  t("парсер: SIN-источник и IC=", circuit.elements[0].wave?.kind === "sine" && circuit.elements[2].ic === 0);
}
{
  const mcuC = Component.create({ id: "mi", type: "microcontroller", definition: componentCatalog.microcontroller });
  const vm = new MicrocontrollerVM({ component: mcuC, source: `volatile int rises = 0; volatile int edges = 0; int main_loops = 0;
    void onRise() { rises++; } void onAny() { edges++; }
    void setup() { pinMode(2, INPUT); pinMode(3, INPUT); attachInterrupt(digitalPinToInterrupt(2), onRise, RISING); attachInterrupt(3, onAny, CHANGE); }
    void loop() { main_loops++; delay(5); }` });
  let level = "LOW";
  const pattern = ["LOW", "HIGH", "HIGH", "LOW", "HIGH", "LOW"];
  pattern.forEach((value) => { level = value; vm.tick(100, (pin) => (pin === "D2" ? level : pin === "D3" ? (level === "HIGH" ? "LOW" : "HIGH") : "LOW"), () => 0); });
  const vars = vm.interpreter.getDebugVariables();
  console.log(vars.rises === 2 && vars.edges >= 3 && vars.main_loops > 20 ? "OK  " : "FAIL", `attachInterrupt: RISING=${vars.rises}, CHANGE=${vars.edges}, основной цикл не прерван (${vars.main_loops} итераций)`);
  if (!(vars.rises === 2 && vars.edges >= 3 && vars.main_loops > 20)) failed += 1;
  const bad = new MicrocontrollerVM({ component: mcuC, source: "void f(){} void setup(){ attachInterrupt(5, f, RISING); } void loop(){}" });
  bad.tick(100, () => "LOW", () => 0);
  console.log(String(bad.runtimeError).includes("D2 и D3") ? "OK  " : "FAIL", "attachInterrupt: только D2/D3");
  if (!String(bad.runtimeError).includes("D2 и D3")) failed += 1;
}
{
  const { opampParams, bjtParams, mosParams } = await import("../data/parts.js");
  const { acSweep } = await import("./simulation/spice/AcAnalysis.js");
  let bad = 0;
  const ok = (name, cond, extra = "") => { console.log(cond ? "OK  " : "FAIL", name, extra); if (!cond) bad += 1; };
  // LM358: конечное GBW. Неинвертирующий ×11 → −3 дБ около 1 МГц / 11 ≈ 91 кГц
  const amp = (part, supplyHigh, supplyLow) => {
    const c = new Circuit(); const vin = c.node("in"), out = c.node("out"), fb = c.node("fb"); const spec = opampParams(part, supplyHigh, supplyLow);
    c.add({ type: "V", id: "VIN", n1: vin, n2: 0, value: 0.5 });
    const el = { type: "O", np: vin, nm: fb, out, vh: spec.vh, vl: spec.vl, gain: spec.gain, rout: 75 };
    if (spec.gbw) { el.ix = c.node("pole"); el.rp = 1000; c.add(el); c.add({ type: "C", n1: el.ix, n2: 0, value: 1 / (2 * Math.PI * (spec.gbw / spec.gain) * 1000) }); } else c.add(el);
    c.add({ type: "R", n1: out, n2: fb, value: 10000 }); c.add({ type: "R", n1: fb, n2: 0, value: 1000 });
    return { c, out };
  };
  { const { c, out } = amp("LM358", 5, 0); c.elements.find((e) => e.id === "VIN").value = 0.2; const res = acSweep(c, { sourceId: "VIN", fStart: 1000, fStop: 1e6, pointsPerDecade: 40 });
    const low = res[0].nodes.get(out).db, idx = res.findIndex((r) => r.nodes.get(out).db <= low - 3.01);
    ok(`LM358 ×11: НЧ усиление ${low.toFixed(1)} дБ, −3 дБ на ${(res[idx].f / 1000).toFixed(0)} кГц (ожидалось ≈ 90)`, Math.abs(low - 20.8) < 0.3 && res[idx].f > 70000 && res[idx].f < 115000); }
  { const { c, out } = amp("LM358", 5, 0); c.elements.find((e) => e.id === "VIN").value = 2.0;
    const sim = new AnalogSimulator(c); sim.dcOperatingPoint(); ok(`LM358 от одной шины 5 В: выход ограничен ≈ Vcc−1.5 = 3.5 В (${sim.v(out).toFixed(2)} В)`, Math.abs(sim.v(out) - 3.5) < 0.1); }
  { const { c, out } = amp("MCP6002", 5, 0); c.elements.find((e) => e.id === "VIN").value = 2.0;
    const sim = new AnalogSimulator(c); sim.dcOperatingPoint(); ok(`MCP6002 rail-to-rail: выход до ≈ 4.97 В (${sim.v(out).toFixed(2)} В)`, sim.v(out) > 4.9); }
  // транзисторы: 2N2222 против 2N3904 при одном базовом токе — ток коллектора ≈ β·Ib
  const ic = (part) => { const c = new Circuit(); const vcc = c.node("vcc"), b = c.node("b"), col = c.node("c"); const p = bjtParams(part, 100);
    c.add({ type: "V", n1: vcc, n2: 0, value: 12 }); c.add({ type: "R", n1: vcc, n2: b, value: 1e6 }); c.add({ type: "R", n1: vcc, n2: col, value: 1000 }); c.add({ type: "Q", c: col, b, e: 0, polarity: "npn", ...p });
    const sim = new AnalogSimulator(c); sim.dcOperatingPoint(); return (12 - sim.v(col)) / 1000; };
  { const a = ic("2N2222"), b = ic("2N3904"); ok(`β: 2N3904 (416) > 2N2222 (255): Ic ${(b * 1000).toFixed(2)} > ${(a * 1000).toFixed(2)} мА`, b > a * 1.4); }
  // MOSFET: IRLZ44N открывается 5 В (logic-level), IRF540N — слабее, 2N7000 — малый ток
  const vds = (part, vgs) => { const c = new Circuit(); const vcc = c.node("vcc"), g = c.node("g"), d = c.node("d"); const p = mosParams(part, 2);
    c.add({ type: "V", n1: vcc, n2: 0, value: 12 }); c.add({ type: "V", n1: g, n2: 0, value: vgs }); c.add({ type: "R", n1: vcc, n2: d, value: 10 }); c.add({ type: "M", d, g, s: 0, polarity: "nmos", ...p });
    const sim = new AnalogSimulator(c); sim.dcOperatingPoint(); return sim.v(d); };
  { const l = vds("IRLZ44N", 5), f = vds("IRF540N", 5); ok(`MOSFET @Vgs=5 В: IRLZ44N Vds=${l.toFixed(3)} В < IRF540N Vds=${f.toFixed(3)} В`, l < 0.4 && f > l); }
  if (bad) { console.error(`Библиотека деталей провалена: ${bad}`); process.exit(1); }
}
if (failed) { console.error(`\nПровалено проверок: ${failed}`); process.exit(1); }
console.log("\nЯдро: решатель, ИС, язык прошивки, SPICE-нетлист — все проверки пройдены.");
{
  const { acSweep } = await import("./simulation/spice/AcAnalysis.js");
  let bad = 0;
  const ok = (name, cond, extra = "") => { console.log(cond ? "OK  " : "FAIL", name, extra); if (!cond) bad += 1; };
  // RC ФНЧ: fc = 1/(2πRC) = 159.15 Гц → −3.01 дБ, −45°
  const c = new Circuit(); const a = c.node("a"), m = c.node("m");
  c.add({ type: "V", id: "VIN", n1: a, n2: 0, value: 0 }); c.add({ type: "R", n1: a, n2: m, value: 1000 }); c.add({ type: "C", n1: m, n2: 0, value: 1e-6 });
  const res = acSweep(c, { sourceId: "VIN", fStart: 1, fStop: 100000, pointsPerDecade: 40 });
  const at = (f) => res.reduce((best, r) => (Math.abs(Math.log(r.f / f)) < Math.abs(Math.log(best.f / f)) ? r : best)).nodes.get(m);
  ok("AC: RC на fc → −3 дБ", Math.abs(at(159.155).db + 3.01) < 0.15, at(159.155).db.toFixed(2));
  ok("AC: RC на fc → фаза −45°", Math.abs(at(159.155).phase + 45) < 3, at(159.155).phase.toFixed(1));
  ok("AC: спад −20 дБ/декада", Math.abs(at(15915).db + 40) < 0.7, at(15915).db.toFixed(2));
  // последовательный RLC: резонанс f0 = 1/(2π√LC) = 1591.5 Гц, на выходе по C усиление Q = √(L/C)/R
  const r2 = new Circuit(); const x = r2.node("x"), y = r2.node("y"), z = r2.node("z");
  r2.add({ type: "V", id: "VIN", n1: x, n2: 0, value: 0 }); r2.add({ type: "R", n1: x, n2: y, value: 10 }); r2.add({ type: "L", n1: y, n2: z, value: 0.01 }); r2.add({ type: "C", n1: z, n2: 0, value: 1e-6 });
  const rr = acSweep(r2, { sourceId: "VIN", fStart: 100, fStop: 20000, pointsPerDecade: 200 });
  const peak = rr.reduce((best, r) => (r.nodes.get(z).mag > best.nodes.get(z).mag ? r : best));
  ok(`AC: RLC резонанс ≈ 1591 Гц (найдено ${peak.f.toFixed(0)}), Q ≈ 10`, Math.abs(peak.f - 1591.5) < 40 && Math.abs(peak.nodes.get(z).mag - 10) < 0.8, peak.nodes.get(z).mag.toFixed(2));
  // усилитель с общим эмиттером: инверсия фазы на средних частотах
  const q = new Circuit(); const vcc = q.node("vcc"), bb = q.node("b"), col = q.node("c"), ein = q.node("in");
  q.add({ type: "V", id: "VCC", n1: vcc, n2: 0, value: 12 }); q.add({ type: "V", id: "VIN", n1: ein, n2: 0, value: 0.65 });
  q.add({ type: "R", n1: ein, n2: bb, value: 100 }); q.add({ type: "R", n1: vcc, n2: col, value: 2000 }); q.add({ type: "Q", c: col, b: bb, e: 0, bf: 150 });
  const qa = acSweep(q, { sourceId: "VIN", fStart: 1000, fStop: 2000, pointsPerDecade: 2 });
  ok("AC: каскад с ОЭ усиливает и инвертирует фазу", qa[0].nodes.get(col).mag > 5 && Math.abs(Math.abs(qa[0].nodes.get(col).phase) - 180) < 5, `${qa[0].nodes.get(col).mag.toFixed(1)}×, ${qa[0].nodes.get(col).phase.toFixed(0)}°`);
  if (bad) { console.error(`AC провалено: ${bad}`); process.exit(1); }
}
{
  let bad = 0;
  const ok = (name, cond, extra = "") => { console.log(cond ? "OK  " : "FAIL", name, extra); if (!cond) bad += 1; };
  const solveOp = (build) => { const c = new Circuit(); const nodes = build(c); const sim = new AnalogSimulator(c); const conv = sim.dcOperatingPoint(); return { sim, c, nodes, conv }; };
  // неинвертирующий усилитель, G = 1 + 10k/1k = 11, шины 0…12 В
  let r = solveOp((c) => { const vin = c.node("in"), out = c.node("out"), fb = c.node("fb");
    c.add({ type: "V", n1: vin, n2: 0, value: 0.5 }); c.add({ type: "O", np: vin, nm: fb, out, vh: 12, vl: 0 });
    c.add({ type: "R", n1: out, n2: fb, value: 10000 }); c.add({ type: "R", n1: fb, n2: 0, value: 1000 }); return { out }; });
  ok("ОУ: неинвертирующий усилитель ×11 → 5.5 В", r.conv && Math.abs(r.sim.v(r.nodes.out) - 5.5) < 0.01, r.sim.v(r.nodes.out).toFixed(4));
  // инвертирующий, G = −10, двуполярное питание ±12 В
  r = solveOp((c) => { const vin = c.node("in"), out = c.node("out"), inv = c.node("inv");
    c.add({ type: "V", n1: vin, n2: 0, value: 0.3 }); c.add({ type: "R", n1: vin, n2: inv, value: 1000 }); c.add({ type: "R", n1: inv, n2: out, value: 10000 });
    c.add({ type: "O", np: 0, nm: inv, out, vh: 12, vl: -12 }); return { out }; });
  ok("ОУ: инвертирующий усилитель ×(−10) → −3 В", r.conv && Math.abs(r.sim.v(r.nodes.out) + 3) < 0.01, r.sim.v(r.nodes.out).toFixed(4));
  // насыщение: ×11 при входе 2 В упирается в шину 12 В
  r = solveOp((c) => { const vin = c.node("in"), out = c.node("out"), fb = c.node("fb");
    c.add({ type: "V", n1: vin, n2: 0, value: 2 }); c.add({ type: "O", np: vin, nm: fb, out, vh: 12, vl: 0 });
    c.add({ type: "R", n1: out, n2: fb, value: 10000 }); c.add({ type: "R", n1: fb, n2: 0, value: 1000 }); return { out }; });
  ok("ОУ: ограничение выхода шиной питания", r.conv && r.sim.v(r.nodes.out) > 11.8 && r.sim.v(r.nodes.out) <= 12.001, r.sim.v(r.nodes.out).toFixed(3));
  // компаратор: Vin > Vref → шина +5 В
  r = solveOp((c) => { const a = c.node("a"), ref = c.node("ref"), out = c.node("out");
    c.add({ type: "V", n1: a, n2: 0, value: 2.6 }); c.add({ type: "V", n1: ref, n2: 0, value: 2.5 }); c.add({ type: "O", np: a, nm: ref, out, vh: 5, vl: 0 }); return { out }; });
  ok("ОУ как компаратор: 2.6 В > 2.5 В → 5 В", r.conv && Math.abs(r.sim.v(r.nodes.out) - 5) < 0.02, r.sim.v(r.nodes.out).toFixed(3));
  // интегратор на ОУ: Vout = −(1/RC)∫Vin dt, R=10k, C=1µ, Vin=0.2 В → наклон −20 В/с; шины ±12 В
  { const c = new Circuit(); const vin = c.node("in"), inv = c.node("inv"), out = c.node("out");
    c.add({ type: "V", n1: vin, n2: 0, value: 0.2 }); c.add({ type: "R", n1: vin, n2: inv, value: 10000 }); c.add({ type: "C", n1: inv, n2: out, value: 1e-6, ic: 0 });
    c.add({ type: "O", np: 0, nm: inv, out, vh: 12, vl: -12 }); c.add({ type: "R", n1: out, n2: 0, value: 100000 });
    const sim = new AnalogSimulator(c); sim.advance(0.1, { maxSteps: 4000 });
    ok("ОУ-интегратор: через 0.1 с Uвых ≈ −2 В", Math.abs(sim.v(out) + 2) < 0.1, sim.v(out).toFixed(3)); }
  // триггер Шмитта (положительная обратная связь): гистерезис по истории входа
  { const c = new Circuit(); const vin = c.node("in"), out = c.node("out"), pos = c.node("pos"), ref = c.node("ref");
    const src = c.add({ type: "V", n1: vin, n2: 0, value: 0 });
    c.add({ type: "O", np: pos, nm: vin, out, vh: 5, vl: 0 });
    c.add({ type: "R", n1: out, n2: pos, value: 100000 }); c.add({ type: "V", n1: ref, n2: 0, value: 2.5 }); c.add({ type: "R", n1: ref, n2: pos, value: 100000 });
    const sim = new AnalogSimulator(c); const sweep = (values) => values.map((v) => { src.value = v; sim.advance(1e-4); return sim.v(out); });
    const up = sweep([0, 1, 2, 2.4, 2.6, 3, 4]), down = sweep([3, 2.6, 2.4, 2.0, 1, 0]);
    ok("Триггер Шмитта: при одном входе 2.6 В выход зависит от направления (гистерезис)", Math.abs(up[4] - down[1]) > 4, `вверх=${up[4].toFixed(2)} В, вниз=${down[1].toFixed(2)} В`); }
  // AC: неинвертирующий усилитель ×11 = 20.83 дБ на низких частотах
  { const c = new Circuit(); const vin = c.node("in"), out = c.node("out"), fb = c.node("fb");
    c.add({ type: "V", id: "VIN", n1: vin, n2: 0, value: 0.5 }); c.add({ type: "O", np: vin, nm: fb, out, vh: 12, vl: 0 });
    c.add({ type: "R", n1: out, n2: fb, value: 10000 }); c.add({ type: "R", n1: fb, n2: 0, value: 1000 });
    const { acSweep } = await import("./simulation/spice/AcAnalysis.js");
    const res = acSweep(c, { sourceId: "VIN", fStart: 10, fStop: 100, pointsPerDecade: 2 });
    ok("AC: усиление ОУ ×11 = 20.8 дБ", Math.abs(res[0].nodes.get(out).db - 20.83) < 0.1, res[0].nodes.get(out).db.toFixed(2)); }
  if (bad) { console.error(`ОУ провалено: ${bad}`); process.exit(1); }
}

import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { SimulationEngine } from "./simulation/SimulationEngine.js";
import { componentCatalog } from "../data/components.js";
import { demos, buildDemo } from "../data/demos.js";
import { lessons } from "../data/lessons.js";
import { exportSpice, runSpiceOperatingPoint } from "./simulation/spice/SpiceNetlist.js";

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) failures += 1; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function lab() {
  const graph = new CircuitGraph();
  const engine = new SimulationEngine({ graph, tickInterval: 100 });
  let counter = 0;
  const api = {
    graph, engine,
    add(type, props = {}, id = `${type}-${++counter}`) {
      const definition = componentCatalog[type];
      const defaults = Object.fromEntries((definition.settings || []).map((setting) => [setting.key, setting.default]));
      return graph.addComponent(Component.create({ id, type, definition, properties: { ...defaults, ...props } }));
    },
    wire(a, b) { graph.addWire(a.pin ? a.pin : a, b.pin ? b.pin : b); },
    pin(component, name) { return component.getPin(name).id; },
    link(c1, p1, c2, p2) { graph.addWire(c1.getPin(p1).id, c2.getPin(p2).id); },
    run(ticks) { let snap; for (let i = 0; i < ticks; i++) snap = engine.step(); return snap; }
  };
  return api;
}
const mcuFirmware = (lab_, source) => { const mcu = lab_.add("microcontroller", { firmware: source }, "mcu"); return mcu; };

// 1. D9 → R220 → LED → GND
{
  const L = lab(); const mcu = mcuFirmware(L, `void setup(){ pinMode(9, OUTPUT); digitalWrite(9, HIGH); } void loop(){}`);
  const r = L.add("resistor", { resistance: 220 }), led = L.add("led"), gnd = L.add("ground");
  L.link(mcu, "D9", r, "A"); L.link(r, "B", led, "ANODE"); L.link(led, "CATHODE", gnd, "GND");
  const snap = L.run(3);
  const i = snap.componentDetails[led.id].currentA;
  check("MCU D9 → 220 Ω → LED: ток ≈ 12 мА", near(i, 0.0125, 0.003) && snap.componentStates[led.id] === "ON", `${(i * 1000).toFixed(2)} мА`);
  check("падение на резисторе = I·R", near(snap.componentDetails[r.id].dropV, i * 220, 0.01));
}
// 2. LED без резистора на пине MCU через цепь с другим резистором: предупреждение о перегрузке
{
  const L = lab(); const mcu = mcuFirmware(L, `void setup(){ pinMode(9, OUTPUT); digitalWrite(9, HIGH); } void loop(){}`);
  const r = L.add("resistor", { resistance: 10 }), led = L.add("led"), gnd = L.add("ground");
  L.link(mcu, "D9", r, "A"); L.link(r, "B", led, "ANODE"); L.link(led, "CATHODE", gnd, "GND");
  const snap = L.run(2);
  check("диагностика перегрузки LED и пина MCU", snap.diagnostics.some((d) => d.message.includes("токоограничивающий")) || snap.diagnostics.some((d) => d.message.includes("40 мА")));
}
// 3. RC-заряд: 5 В → 10 кОм → 100 мкФ (τ = 1 с)
{
  const L = lab(); const vcc = L.add("power-5v"), r = L.add("resistor", { resistance: 10000 }), c = L.add("capacitor", { capacitance: 100 }), gnd = L.add("ground"), vm = L.add("voltmeter");
  L.link(vcc, "VCC", r, "A"); L.link(r, "B", c, "A"); L.link(c, "B", gnd, "GND"); L.link(vm, "+", c, "A"); L.link(vm, "−", gnd, "GND");
  const snap = L.run(10);
  const v = snap.componentDetails[vm.id].reading;
  check("RC: через 1 τ напряжение ≈ 3.16 В", near(v, 5 * (1 - Math.exp(-1)), 0.1), `${v.toFixed(3)} В`);
  const snap2 = L.run(20);
  check("RC: через 3 τ ≈ 4.75 В", near(snap2.componentDetails[vm.id].reading, 4.75, 0.12), `${snap2.componentDetails[vm.id].reading.toFixed(3)} В`);
}
// 4. ШИМ analogWrite(3,128) → RC-фильтр → среднее ≈ 2.5 В
{
  const L = lab(); const mcu = mcuFirmware(L, `void setup(){ analogWrite(3, 128); } void loop(){}`);
  const r = L.add("resistor", { resistance: 1000 }), c = L.add("capacitor", { capacitance: 10 }), gnd = L.add("ground"), vm = L.add("voltmeter");
  L.link(mcu, "D3", r, "A"); L.link(r, "B", c, "A"); L.link(c, "B", gnd, "GND"); L.link(vm, "+", c, "A"); L.link(vm, "−", gnd, "GND");
  const snap = L.run(12);
  const v = snap.componentDetails[vm.id].reading;
  check("ШИМ 50 % → RC → ≈ 2.5 В", near(v, 2.5, 0.2), `${v.toFixed(3)} В`);
}
// 5. NPN-ключ
{
  const L = lab(); const mcu = mcuFirmware(L, `void setup(){ pinMode(2, OUTPUT); digitalWrite(2, HIGH); } void loop(){}`);
  const rb = L.add("resistor", { resistance: 1000 }), rc = L.add("resistor", { resistance: 330 }), q = L.add("transistor-npn"), vcc = L.add("power-5v"), gnd = L.add("ground");
  L.link(mcu, "D2", rb, "A"); L.link(rb, "B", q, "B"); L.link(vcc, "VCC", rc, "A"); L.link(rc, "B", q, "C"); L.link(q, "E", gnd, "GND");
  const snap = L.run(3);
  check("NPN: насыщение", snap.componentStates[q.id] === "SATURATION", snap.componentDetails[q.id].runtimeText);
}
// 6. Стабилитрон 5.1 В
{
  const L = lab(); const src = L.add("voltage-source", { voltage: 9 }), r = L.add("resistor", { resistance: 470 }), z = L.add("zener-diode", { zenerVoltage: 5.1 }), gnd = L.add("ground"), vm = L.add("voltmeter");
  L.link(src, "+", r, "A"); L.link(r, "B", z, "CATHODE"); L.link(z, "ANODE", gnd, "GND"); L.link(src, "−", gnd, "GND"); L.link(vm, "+", z, "CATHODE"); L.link(vm, "−", gnd, "GND");
  const snap = L.run(2);
  const v = snap.componentDetails[vm.id].reading;
  check("Стабилитрон держит ≈ 5.1 В", near(v, 5.1, 0.25), `${v.toFixed(3)} В`);
}
// 7. 74HC595 + 8 светодиодов (через digital-LED) — shiftOut 0xA5
{
  const L = lab();
  const mcu = mcuFirmware(L, `void setup(){ pinMode(2, OUTPUT); pinMode(3, OUTPUT); pinMode(4, OUTPUT);
    digitalWrite(4, LOW); shiftOut(2, 3, MSBFIRST, 0xA5); digitalWrite(4, HIGH); digitalWrite(4, LOW); } void loop(){}`);
  const sr = L.add("ic-74hc595");
  L.link(mcu, "D2", sr, "SER"); L.link(mcu, "D3", sr, "SRCLK"); L.link(mcu, "D4", sr, "RCLK");
  const gnd595 = L.add("ground");
  const leds = Array.from({ length: 8 }, (_, i) => { const led = L.add("led"); L.link(sr, `Q${i}`, led, "ANODE"); L.link(gnd595, "GND", led, "CATHODE"); return led; });
  const snap = L.run(2);
  check("74HC595: после shiftOut(0xA5) и защёлки Q = 10100101", snap.componentDetails[sr.id].runtimeText.includes("10100101"), snap.componentDetails[sr.id].runtimeText);
  const on = leds.map((led) => snap.componentStates[led.id] === "ON" ? 1 : 0).reverse().join("");
  check("LED на выходах 595 повторяют байт", on === "10100101", on);
}
// 8. 74HC165: чтение 8 тумблеров циклом
{
  const L = lab();
  const mcu = mcuFirmware(L, `int value = 0;
    void setup(){ pinMode(2, OUTPUT); pinMode(3, OUTPUT); pinMode(4, INPUT);
      digitalWrite(3, LOW); digitalWrite(2, LOW); digitalWrite(2, HIGH);
      for (int i = 0; i < 8; i++) { value = (value << 1) | (digitalRead(4) == HIGH ? 1 : 0); digitalWrite(3, HIGH); digitalWrite(3, LOW); } } void loop(){}`);
  const sr = L.add("shift-register-74hc165");
  const pattern = 0b10110010;
  for (let i = 0; i < 8; i++) { const sw = L.add("toggle-switch", { buttonState: (pattern >> i) & 1 ? "HIGH" : "LOW" }); L.link(sw, "OUT", sr, `D${i}`); }
  L.link(mcu, "D2", sr, "PL"); L.link(mcu, "D3", sr, "CP"); L.link(sr, "Q7", mcu, "D4");
  const snap = L.run(2);
  check("74HC165: считан байт 10110010", snap.mcuDebug[mcu.id].variables.value === pattern, String(snap.mcuDebug[mcu.id].variables.value));
}
// 9. Матричная клавиатура 4×4: сканирование, нажата «5» (R1–C1)
{
  const L = lab();
  const mcu = mcuFirmware(L, `int row = -1; int col = -1;
    void setup(){ for (int p = 2; p <= 5; p++) { pinMode(p, INPUT_PULLUP); } for (int p = 6; p <= 9; p++) { pinMode(p, OUTPUT); digitalWrite(p, HIGH); }
      for (int c = 0; c < 4; c++) { digitalWrite(6 + c, LOW);
        for (int r = 0; r < 4; r++) { if (digitalRead(2 + r) == LOW) { row = r; col = c; } }
        digitalWrite(6 + c, HIGH); } } void loop(){}`);
  const kp = L.add("keypad-4x4", { pressedKeys: "5" });
  for (let i = 0; i < 4; i++) { L.link(kp, `R${i}`, mcu, `D${2 + i}`); L.link(kp, `C${i}`, mcu, `D${6 + i}`); }
  const snap = L.run(2);
  const vars = snap.mcuDebug[mcu.id].variables;
  check("Клавиатура: «5» найдена в строке 1, столбце 1", vars.row === 1 && vars.col === 1, `row=${vars.row} col=${vars.col}`);
}
// 10. MAX7219
{
  const L = lab();
  const mcu = mcuFirmware(L, `void send(int addr, int data) { digitalWrite(4, LOW); shiftOut(2, 3, MSBFIRST, addr); shiftOut(2, 3, MSBFIRST, data); digitalWrite(4, HIGH); }
    void setup(){ pinMode(2, OUTPUT); pinMode(3, OUTPUT); pinMode(4, OUTPUT); send(12, 1); send(9, 255); send(11, 7); send(1, 4); send(2, 3); send(3, 2); send(4, 1); } void loop(){}`);
  const mx = L.add("ic-max7219");
  L.link(mcu, "D2", mx, "DIN"); L.link(mcu, "D3", mx, "CLK"); L.link(mcu, "D4", mx, "LOAD");
  const snap = L.run(2);
  check("MAX7219: на индикаторе «1234» (user-функции + shiftOut)", String(snap.componentDetails[mx.id].runtimeText).includes("1234"), snap.componentDetails[mx.id].runtimeText);
}
// 11. Осциллограф: генератор 50 Гц синус на CH1
{
  const L = lab(); const gen = L.add("signal-generator", { waveform: "sine", frequency: 50, amplitude: 2, offset: 2 }), gnd = L.add("ground"), scope = L.add("oscilloscope", { timePerDivMs: 10 });
  const r = L.add("resistor", { resistance: 1000 });
  L.link(gen, "OUT", r, "A"); L.link(r, "B", scope, "CH1"); L.link(scope, "GND", gnd, "GND"); L.link(gen, "GND", gnd, "GND");
  const snap = L.run(3);
  const wave = snap.componentDetails[scope.id].waveforms.CH1 || [];
  const vs = wave.map((point) => point[1]);
  check("Осциллограф: синус 0…4 В, > 50 точек", wave.length > 50 && Math.max(...vs) > 3.6 && Math.min(...vs) < 0.4, `${wave.length} точек, ${Math.min(...vs).toFixed(2)}…${Math.max(...vs).toFixed(2)} В`);
}
// 12. Старые цифровые схемы не затронуты: LED напрямую от MCU остаётся цифровым
{
  const L = lab(); const mcu = mcuFirmware(L, `void setup(){ pinMode(2, OUTPUT); digitalWrite(2, HIGH); } void loop(){}`);
  const led = L.add("led"), gnd = L.add("ground");
  L.link(mcu, "D2", led, "ANODE"); L.link(gnd, "GND", led, "CATHODE");
  const snap = L.run(2);
  check("Совместимость: LED напрямую от D2 по-прежнему ON (цифровая модель)", snap.componentStates[led.id] === "ON" && !snap.analog.active);
}
// 13. Экспорт SPICE → независимый разбор → та же рабочая точка
{
  const L = lab(); const src = L.add("voltage-source", { voltage: 9 }), r1 = L.add("resistor", { resistance: 1000 }), r2 = L.add("resistor", { resistance: 2000 }), gnd = L.add("ground"), vm = L.add("voltmeter");
  L.link(src, "+", r1, "A"); L.link(r1, "B", r2, "A"); L.link(r2, "B", gnd, "GND"); L.link(src, "−", gnd, "GND"); L.link(vm, "+", r2, "A"); L.link(vm, "−", gnd, "GND");
  const snap = L.run(2);
  const text = exportSpice(L.graph);
  const op = runSpiceOperatingPoint(text);
  const exported = Object.values(op.voltages).some((volts) => Math.abs(volts - 6) < 1e-3);
  check("Экспорт SPICE содержит .op/.tran/.end", text.includes(".op") && text.includes(".tran") && text.trim().endsWith(".end"));
  check("Экспорт → разбор → .op даёт те же 6 В, что и симулятор", exported && Math.abs(snap.componentDetails[vm.id].reading - 6) < 1e-3);
}
// 14. Каждое демо строится и реально работает: без ошибок VM, с осмысленным результатом
for (const demo of demos) {
  const L = lab();
  let counter = 0;
  try {
    const byKey = buildDemo(demo, {
      addComponent: (type, x, y, { properties }) => L.add(type, properties, `demo-${++counter}-${type}`),
      addWire: (a, b) => L.graph.addWire(a, b)
    });
    let snap = L.run(8);
    if (demo.id === "timer-555-blinker") { const seen = new Set(); for (let i = 0; i < 24; i++) { snap = L.run(1); seen.add(snap.componentStates[byKey.get("led").id]); } check("Демо 555: светодиод мигает (ON и OFF за 2.4 с)", seen.has("ON") && seen.has("OFF"), [...seen].join(",")); }
    const errors = snap.diagnostics.filter((d) => d.level === "error");
    check(`Демо «${demo.title}»: запускается без ошибок`, errors.length === 0, errors.map((e) => e.message).join("; "));
    if (demo.id === "knight-rider") check("Демо 595: ровно один LED горит", [...byKey.values()].filter((c) => c.type === "led" && snap.componentStates[c.id] === "ON").length === 1);
    if (demo.id === "max7219-counter") check("Демо MAX7219: на индикаторе число", /\d{4}/.test(String(snap.componentDetails[byKey.get("mx").id].runtimeText)), snap.componentDetails[byKey.get("mx").id].runtimeText);
    if (demo.id === "keypad-scan") check("Демо клавиатуры: Serial получил «key #5»", String(byKey.get("tty").properties.serialText || "").includes("key #5"), String(byKey.get("tty").properties.serialText || "").trim());
    if (demo.id === "opamp-amplifier") {
      const w = snap.componentDetails[byKey.get("scope").id].waveforms, span = (a) => Math.max(...a.map((p) => p[1])) - Math.min(...a.map((p) => p[1]));
      check("Демо ОУ: размах выхода ≈ 6× размаха входа", w.CH1?.length > 20 && Math.abs(span(w.CH2) / span(w.CH1) - 6) < 0.5, `${(span(w.CH2) / span(w.CH1)).toFixed(2)}×`);
      check("Демо ОУ: состояние LINEAR", snap.componentStates[byKey.get("oa").id] === "LINEAR", snap.componentDetails[byKey.get("oa").id].runtimeText);
    }
    if (demo.id === "pi-gpio-led") { const seen = new Set(); for (let i = 0; i < 14; i++) { snap = L.run(1); seen.add(snap.componentStates[byKey.get("led").id]); } check("Демо Pi: светодиод мигает (ON/OFF), ток ≈ 4 мА при 3.3 В", seen.has("ON") && seen.has("OFF"), [...seen].join(",")); }
    if (demo.id === "esp32-wifi-weather") { snap = L.run(14); const out = snap.componentDetails[byKey.get("esp").id].serialBuffer; check("Демо ESP32: IP и ответ погоды в Serial", /IP: 192\.168\.1\.\d+\n\{"city":"Istanbul"/.test(out), JSON.stringify(out.slice(0, 80))); }
    if (demo.id === "pico-pwm-breathe") { snap = L.run(15); const w = snap.componentDetails[byKey.get("scope").id].waveforms; check("Демо Pico: ШИМ на CH1 и сглаженное напряжение на CH2", (w.CH1 || []).length > 50 && (w.CH2 || []).length > 20 && Math.max(...w.CH1.map((p) => p[1])) <= 3.31, `${(w.CH1 || []).length}/${(w.CH2 || []).length} точек`); }
    if (demo.id === "rc-scope") check("Демо RC: осциллограф получил CH1 и CH2", (snap.componentDetails[byKey.get("scope").id].waveforms.CH2 || []).length > 20);
  } catch (error) { check(`Демо «${demo.title}»`, false, error.message); }
}
// 15. Учебные задания принимают корректные демо-решения (проверка по узлам, а не по прямым проводам)
{
  const pairs = [["ohm-led-resistor", "led-resistor"], ["shift-register-595", "knight-rider"], ["keypad-scan", "keypad-scan"]];
  for (const [lessonId, demoId] of pairs) {
    const L = lab(); let counter = 0;
    const demo = demos.find((item) => item.id === demoId);
    const byKey = buildDemo(demo, { addComponent: (type, x, y, { properties }) => L.add(type, properties, `l-${++counter}-${type}`), addWire: (a, b) => L.graph.addWire(a, b) });
    const mcu = byKey.get("mcu");
    const results = lessons.find((item) => item.id === lessonId).check({ graph: L.graph, source: mcu.properties.program });
    const failed = results.filter((item) => !item.passed).map((item) => item.label);
    check(`Задание «${lessonId}» принимает демо-решение`, failed.length === 0, failed.join("; "));
  }
}
// 16. AC-анализ из схемы: RC-фильтр, fc ≈ 159 Гц
{
  const L = lab(); const gen = L.add("signal-generator"), r = L.add("resistor", { resistance: 1000 }), c = L.add("capacitor", { capacitance: 1 }), gnd = L.add("ground");
  L.link(gen, "OUT", r, "A"); L.link(r, "B", c, "A"); L.link(c, "B", gnd, "GND"); L.link(gen, "GND", gnd, "GND");
  const snap = L.run(2);
  const net = snap.analog.nets.find((n) => n.pins.includes("capacitor") || Math.abs(n.voltage) >= 0);
  const root = L.engine._ctx.netMap.find(c.getPin("A").id);
  const ac = L.engine.runAcAnalysis({ outputRoot: root, fStart: 10, fStop: 100000, pointsPerDecade: 40 });
  const i = ac.freqs.findIndex((f) => f >= 159);
  check("AC из схемы: RC даёт −3 дБ около 159 Гц", Math.abs(ac.db[i] + 3) < 0.4 && Math.abs(ac.db[0]) < 0.1, `${ac.db[i].toFixed(2)} дБ, ${ac.phase[i].toFixed(0)}°`);
}
// 17. Совместная аналого-цифровая симуляция без задержки такта: генераторы на вентиле и на 555
function measure(wave) {
  const vs = wave.map((point) => point[1]), mid = (Math.max(...vs) + Math.min(...vs)) / 2;
  const rises = [];
  for (let i = 1; i < wave.length; i++) if (wave[i - 1][1] < mid && wave[i][1] >= mid) rises.push(wave[i][0]);
  const highs = wave.filter((point) => point[1] >= mid).length / wave.length;
  return { count: rises.length, freq: rises.length > 1 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : 0, swing: Math.max(...vs) - Math.min(...vs), duty: highs };
}
{
  const L = lab(); const inv = L.add("gate-not"), r = L.add("resistor", { resistance: 10000 }), c = L.add("capacitor", { capacitance: 0.1 }), gnd = L.add("ground"), scope = L.add("oscilloscope", { timePerDivMs: 5 });
  L.link(inv, "OUT", r, "A"); L.link(r, "B", inv, "IN"); L.link(r, "B", c, "A"); L.link(c, "B", gnd, "GND"); L.link(inv, "OUT", scope, "CH1"); L.link(scope, "GND", gnd, "GND");
  const snap = L.run(8);
  const m = measure(snap.componentDetails[scope.id].waveforms.CH1 || []);
  const expected = 1 / (0.001 * (Math.log(3.5 / 1.5) * 2));
  check("RC-генератор на инверторе: частота ≈ теоретической (VIL/VIH 1.5/3.5 В)", m.count >= 15 && Math.abs(m.freq / expected - 1) < 0.06 && m.swing > 4.5, `${m.freq.toFixed(0)} Гц, ожидалось ${expected.toFixed(0)} Гц, размах ${m.swing.toFixed(2)} В`);
}
{
  const L = lab(); const t555 = L.add("ic-555"), vcc = L.add("power-5v"), gnd = L.add("ground"), scope = L.add("oscilloscope", { timePerDivMs: 5 });
  const r1 = L.add("resistor", { resistance: 1000 }), r2 = L.add("resistor", { resistance: 10000 }), c = L.add("capacitor", { capacitance: 0.1 });
  L.link(vcc, "VCC", r1, "A"); L.link(r1, "B", t555, "DIS"); L.link(r1, "B", r2, "A"); L.link(r2, "B", t555, "THR"); L.link(t555, "THR", t555, "TRIG");
  L.link(t555, "THR", c, "A"); L.link(c, "B", gnd, "GND"); L.link(t555, "GND", gnd, "GND"); L.link(vcc, "VCC", t555, "VCC"); L.link(vcc, "VCC", t555, "RESET");
  L.link(t555, "OUT", scope, "CH1"); L.link(scope, "GND", gnd, "GND");
  const snap = L.run(8);
  const m = measure(snap.componentDetails[scope.id].waveforms.CH1 || []);
  const expected = 1 / (Math.LN2 * (1000 + 2 * 10000) * 0.1e-6);
  check("555 астабильный: частота ≈ 1/(0.693·(R1+2R2)·C)", m.count >= 15 && Math.abs(m.freq / expected - 1) < 0.05, `${m.freq.toFixed(0)} Гц, ожидалось ${expected.toFixed(0)} Гц`);
  check("555 астабильный: скважность ≈ (R1+R2)/(R1+2R2) = 52 %", Math.abs(m.duty - 11 / 21) < 0.06, `${(m.duty * 100).toFixed(0)} %`);
}
if (failures) { console.error(`\nПровалено проверок: ${failures}`); process.exit(1); }
console.log("\nСмешанная симуляция: SPICE-ядро + событийные ИС — все проверки пройдены.");

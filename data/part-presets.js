import { BJT_PARTS, MOS_PARTS, OPAMP_PARTS, DIODE_PARTS, ZENER_PARTS, LED_COLORS } from "./parts.js";
import { formatEngineering } from "../scripts/core/Engineering.js";

/**
 * Каталог деталей: генерируется из стандартных рядов номиналов и таблиц реальных деталей.
 * Каждая позиция — готовая настройка базового компонента (type + props), поэтому имеет полноценную модель.
 */
export const PRESET_CATEGORIES = Object.freeze([
  { id: "resistors", title: "Резисторы E24/E96", icon: "Ω" }, { id: "capacitors", title: "Конденсаторы", icon: "C" }, { id: "inductors", title: "Индуктивности E12", icon: "L" },
  { id: "diodes", title: "Диоды", icon: "▷|" }, { id: "zeners", title: "Стабилитроны", icon: "Z" }, { id: "leds", title: "Светодиоды", icon: "●" },
  { id: "bjt", title: "Биполярные транзисторы", icon: "Q" }, { id: "mosfet", title: "MOSFET", icon: "M" }, { id: "opamps", title: "Операционные усилители", icon: "OA" },
  { id: "logic", title: "Логика 74xx / 40xx", icon: "&" }, { id: "sources", title: "Источники и батареи", icon: "V" }, { id: "generators", title: "Генераторы сигналов", icon: "∿" }, { id: "boards", title: "Платы (Arduino · ESP · Raspberry Pi)", icon: "▤" }
]);

const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
const E96 = [100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174, 178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309, 316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549, 562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976];

const round = (v) => Number(v.toPrecision(6));
const compactOhm = (ohms) => (ohms >= 1e6 ? `${round(ohms / 1e6)}M`.replace(".", "M").replace(/M$/, "M") : ohms >= 1e3 ? `${round(ohms / 1e3)}k`.replace(".", "k").replace(/k$/, "k") : `${round(ohms)}R`.replace(".", "R"));
const presets = [];
const add = (preset) => presets.push({ ...preset, search: `${preset.title} ${preset.subtitle} ${preset.tags || ""} ${preset.type}`.toLowerCase() });

// ---- Резисторы ----
const seenR = new Set();
const addResistor = (ohms, series) => {
  const key = round(ohms);
  if (seenR.has(key) || key < 1 || key > 1e7) return;
  seenR.add(key);
  add({ id: `res-${key}`, category: "resistors", type: "resistor", title: `Резистор ${formatEngineering(key, "Ω")}`, subtitle: `${series} · 0.25 Вт · ${series === "E24" ? "±5 %" : "±1 %"}`, props: { resistance: key }, tags: `resistor ом ohm ${key} ${compactOhm(key)} ${round(key / 1e3)}k` });
};
for (const base of E24) for (const mult of [0.1, 1, 10, 100, 1e3, 1e4, 1e5]) addResistor(base * mult, "E24");
for (const base of E96) for (const mult of [0.1, 1, 10, 100, 1e3, 1e4]) addResistor(base * mult, "E96");
addResistor(1e7, "E24");

// ---- Конденсаторы (в мкФ) ----
const capLabel = (uF) => formatEngineering(uF * 1e-6, "F");
for (const base of E24) for (const decadePF of [1, 10, 100, 1000, 10000, 100000]) {
  const pF = base * decadePF / 10; if (pF < 1 || pF > 910000) continue;
  const uF = round(pF * 1e-6);
  add({ id: `cap-ceramic-${pF}`, category: "capacitors", type: "capacitor", title: `Конденсатор ${capLabel(uF)}`, subtitle: `керамический ${pF >= 1e4 ? "X7R" : "C0G/NP0"} · 50 В · E24`, props: { capacitance: uF }, tags: `capacitor ёмкость ceramic ${pF}pf ${round(pF / 1000)}nf ${uF}uf` });
}
for (const base of E12) for (const decade of [0.1, 1, 10, 100, 1000]) {
  const uF = round(base * decade / 10); if (uF < 1 || uF > 10000) continue;
  add({ id: `cap-elec-${uF}`, category: "capacitors", type: "capacitor", title: `Конденсатор ${capLabel(uF)} электролитический`, subtitle: `электролит · ${uF >= 470 ? 25 : 16} В · E12`, props: { capacitance: uF }, tags: `capacitor электролит electrolytic ${uF}uf` });
}
// ---- Индуктивности (в мГн) ----
for (const base of E12) for (const decade of [0.001, 0.01, 0.1, 1, 10, 100]) {
  const mH = round(base * decade / 10); if (mH < 0.001 || mH > 100) continue;
  add({ id: `ind-${mH}`, category: "inductors", type: "inductor", title: `Индуктивность ${formatEngineering(mH * 1e-3, "H")}`, subtitle: "дроссель · E12", props: { inductance: mH }, tags: `inductor дроссель катушка ${mH}mh` });
}
// ---- Диоды / стабилитроны / светодиоды ----
for (const [name, part] of Object.entries(DIODE_PARTS)) add({ id: `diode-${name}`, category: "diodes", type: "diode", title: name, subtitle: part.label.split(" · ").slice(1).join(" · "), props: { part: name }, tags: `diode диод ${name}` });
for (const [name, volts] of Object.entries(ZENER_PARTS)) add({ id: `zener-${name}`, category: "zeners", type: "zener-diode", title: `${name} · ${volts} В`, subtitle: `стабилитрон ${/^1N/.test(name) ? "1 Вт" : "0.5 Вт"}`, props: { part: name, zenerVoltage: volts }, tags: `zener стабилитрон ${volts}v ${name}` });
for (const [color, led] of Object.entries(LED_COLORS)) for (const size of ["3 мм", "5 мм", "10 мм"]) add({ id: `led-${color}-${size}`, category: "leds", type: "led", title: `Светодиод ${led.label.split(" (")[0].toLowerCase()} ${size}`, subtitle: `Vf ≈ ${led.vf} В · 20 мА`, props: { color }, tags: `led светодиод ${color} ${size}` });
// ---- Транзисторы / ОУ ----
for (const [name, part] of Object.entries(BJT_PARTS)) add({ id: `bjt-${name}`, category: "bjt", type: part.polarity === "npn" ? "transistor-npn" : "transistor-pnp", title: name, subtitle: part.label.split(" · ").slice(1).join(" · "), props: { part: name }, tags: `transistor транзистор bjt ${part.polarity} ${name}` });
for (const [name, part] of Object.entries(MOS_PARTS)) add({ id: `mos-${name}`, category: "mosfet", type: part.polarity === "nmos" ? "mosfet-n" : "mosfet-p", title: name, subtitle: part.label.split(" · ").slice(1).join(" · "), props: { part: name }, tags: `mosfet полевой транзистор ${part.polarity} ${name}` });
for (const [name, part] of Object.entries(OPAMP_PARTS)) {
  const single = part.dropLow < 1;
  add({ id: `opamp-${name}`, category: "opamps", type: "op-amp", title: name, subtitle: `${part.label.split(" · ").slice(1).join(" · ")} · питание ${single ? "0…5 В" : "±15 В"}`, props: { part: name, supplyHigh: single ? 5 : 15, supplyLow: single ? 0 : -15 }, tags: `opamp операционный усилитель ${name}` });
}
// ---- Логика ----
const GATES = [["00", "gate-nand", "NAND"], ["02", "gate-nor", "NOR"], ["04", "gate-not", "NOT"], ["08", "gate-and", "AND"], ["32", "gate-or", "OR"], ["86", "gate-xor", "XOR"], ["07", "buffer-gate", "буфер"], ["266", "gate-xnor", "XNOR"]];
for (const family of ["LS", "HC", "HCT", "ALS", "AHC", "F", "S", "LVC", "ACT", "AC"]) for (const [number, type, fn] of GATES) add({ id: `logic-74${family}${number}`, category: "logic", type, title: `74${family}${number}`, subtitle: `${fn} · один вентиль корпуса`, props: {}, tags: `logic логика ${fn} 74${family}${number}` });
for (const [number, type, fn] of [["4001", "gate-nor", "NOR"], ["4011", "gate-nand", "NAND"], ["4069", "gate-not", "NOT"], ["4081", "gate-and", "AND"], ["4071", "gate-or", "OR"], ["4070", "gate-xor", "XOR"], ["4077", "gate-xnor", "XNOR"]]) for (const prefix of ["CD", "HCF", "MC"]) add({ id: `logic-${prefix}${number}`, category: "logic", type, title: `${prefix}${number}`, subtitle: `${fn} · CMOS 4000`, props: {}, tags: `logic cmos ${fn} ${prefix}${number}` });
// ---- Источники ----
const SOURCES = [["Батарейка AA/AAA", 1.5], ["Литиевая CR2032", 3], ["Li-Ion 1S", 3.7], ["Li-Po 2S", 7.4], ["Li-Po 3S", 11.1], ["Крона", 9], ["Свинцовый АКБ 6 В", 6], ["Автомобильный АКБ", 12], ["USB", 5], ["Шина 1.8 В", 1.8], ["Шина 2.5 В", 2.5], ["Шина 3.3 В", 3.3], ["Шина 5 В", 5], ["Шина 12 В", 12], ["Шина 15 В", 15], ["Шина −5 В", -5], ["Шина −12 В", -12], ["Шина −15 В", -15], ["Шина 24 В (пром.)", 24], ["Шина 48 В (PoE)", 48], ["Солнечная панель 6 В", 6], ["Блок питания 19 В", 19], ["Блок питания 9 В", 9], ["Блок питания 24 В", 24]];
SOURCES.forEach(([name, volts], index) => add({ id: `src-${index}`, category: "sources", type: "voltage-source", title: `${name} · ${volts} В`, subtitle: "источник постоянного напряжения", props: { voltage: volts }, tags: `source источник питание battery ${volts}v` }));
const WAVES = [["sine", "синус"], ["square", "меандр"], ["triangle", "треугольник"], ["sawtooth", "пила"]];
for (const [wave, name] of WAVES) for (const freq of [1, 2, 5, 10, 20, 50, 60, 100, 200, 440, 500, 1000, 2000, 5000, 10000, 20000]) add({ id: `gen-${wave}-${freq}`, category: "generators", type: "signal-generator", title: `Генератор ${name} ${formatEngineering(freq, "Hz")}`, subtitle: "0…5 В (амплитуда 2.5 В, смещение 2.5 В)", props: { waveform: wave, frequency: freq, amplitude: 2.5, offset: 2.5 }, tags: `generator генератор ${wave} ${freq}hz` });
export const partPresets = Object.freeze(presets);
export const presetById = new Map(presets.map((preset) => [preset.id, preset]));
/** Платы добавляются как есть: подпись берётся из каталога компонентов. */
export function boardPresets(catalog, boardTypes) {
  return [...boardTypes].map((type) => ({ id: `board-${type}`, category: "boards", type, title: catalog[type].title, subtitle: catalog[type].subtitle, props: {}, search: `${catalog[type].title} ${catalog[type].subtitle} ${type} плата board`.toLowerCase() }));
}

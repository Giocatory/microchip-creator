import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { SimulationEngine } from "./simulation/SimulationEngine.js";
import { componentCatalog, MICROCONTROLLER_TYPES } from "../data/components.js";
import { partPresets, boardPresets, PRESET_CATEGORIES } from "../data/part-presets.js";
import { BJT_PARTS, MOS_PARTS, OPAMP_PARTS, DIODE_PARTS, ZENER_PARTS } from "../data/parts.js";
import { parseEngineering, formatEngineering } from "./core/Engineering.js";

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) failures += 1; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// ---- инженерная запись ----
check("Ввод номиналов: 4.7k / 4k7 / 1M / 2.2meg / 1m", parseEngineering("4.7k") === 4700 && parseEngineering("4k7") === 4700 && parseEngineering("1M") === 1e6 && parseEngineering("2.2meg") === 2.2e6 && near(parseEngineering("1m"), 0.001));
check("Ввод ёмкости в µF: 100n → 0.1, 10µF → 10, 4u7 → 4.7, «100» = 100 µF", near(parseEngineering("100n", { scale: 1e6 }), 0.1) && near(parseEngineering("10µF", { scale: 1e6 }), 10) && near(parseEngineering("4u7", { scale: 1e6 }), 4.7) && parseEngineering("100", { scale: 1e6 }) === 100);
check("Ввод индуктивности в mH: 10µH → 0.01, 2.2m → 2.2", near(parseEngineering("10µH", { scale: 1e3 }), 0.01) && near(parseEngineering("2.2m", { scale: 1e3 }), 2.2));
check("Некорректный ввод → NaN", Number.isNaN(parseEngineering("abc")) && Number.isNaN(parseEngineering("")));
check("Форматирование: 4700 Ω → «4.7 kΩ», 1e-7 F → «100 nF», 0.00001 H → «10 µH»", formatEngineering(4700, "Ω") === "4.7 kΩ" && formatEngineering(1e-7, "F") === "100 nF" && formatEngineering(1e-5, "H") === "10 µH");

// ---- каталог ----
const boards = boardPresets(componentCatalog, MICROCONTROLLER_TYPES);
const all = [...partPresets, ...boards];
const baseCount = Object.keys(componentCatalog).length;
check(`Каталог: ${all.length} деталей + ${baseCount} базовых компонентов = ${all.length + baseCount} позиций (≥ 20× от исходных 72)`, all.length + baseCount >= 72 * 20, `${((all.length + baseCount) / 72).toFixed(1)}×`);
check("Каталог: уникальные идентификаторы", new Set(all.map((p) => p.id)).size === all.length);
check("Каталог: все категории заполнены", PRESET_CATEGORIES.every((c) => all.some((p) => p.category === c.id)));
const badType = all.filter((p) => !componentCatalog[p.type]);
check("Каталог: каждая позиция ссылается на существующий компонент", badType.length === 0, badType.slice(0, 3).map((p) => p.id).join(","));
const badProps = all.filter((p) => Object.keys(p.props).some((key) => !(componentCatalog[p.type].settings || []).some((s) => s.key === key)));
check("Каталог: свойства позиций совпадают с настройками компонентов", badProps.length === 0, badProps.slice(0, 3).map((p) => p.id).join(","));
const tables = { bjt: BJT_PARTS, mosfet: MOS_PARTS, opamps: OPAMP_PARTS, diodes: DIODE_PARTS, zeners: ZENER_PARTS };
const badPart = all.filter((p) => tables[p.category] && !(p.props.part in tables[p.category]));
check("Каталог: все названия деталей есть в библиотеке моделей", badPart.length === 0);
const res = partPresets.filter((p) => p.category === "resistors").map((p) => p.props.resistance);
check("Резисторы: есть 330 Ω, 4.7 kΩ, 10 kΩ, 1 MΩ, 1.43 kΩ (E96)", [330, 4700, 10000, 1e6, 1430].every((v) => res.includes(v)), `${res.length} номиналов`);
check("Поиск: «4k7» находит резистор 4.7 kΩ, «2n2222» и «lm358» — детали, «esp32» — плату", all.some((p) => p.search.includes("4k7") && p.props.resistance === 4700) && all.some((p) => p.search.includes("2n2222")) && all.some((p) => p.search.includes("lm358")) && boards.some((p) => p.search.includes("esp32")));

// ---- каждая N-я позиция реально работает в симуляции ----
function lab() { const graph = new CircuitGraph(); const engine = new SimulationEngine({ graph, tickInterval: 100 }); let n = 0; return { graph, engine, add(type, props = {}) { const d = componentCatalog[type]; const defaults = Object.fromEntries((d.settings || []).map((s) => [s.key, s.default])); return graph.addComponent(Component.create({ id: `${type}-${++n}`, type, definition: d, properties: { ...defaults, ...props } })); }, link(a, pa, b, pb) { graph.addWire(a.getPin(pa).id, b.getPin(pb).id); } }; }
let ran = 0, broken = [];
for (let i = 0; i < all.length; i += 7) {
  const p = all[i], L = lab();
  try {
    const c = L.add(p.type, p.props);
    if (MICROCONTROLLER_TYPES.has(p.type)) { /* плата без программы */ }
    else if (["resistor", "capacitor", "inductor"].includes(p.type)) { const src = L.add("voltage-source", { voltage: 5 }), g = L.add("ground"); L.link(src, "+", c, "A"); L.link(c, "B", g, "GND"); L.link(src, "−", g, "GND"); }
    L.engine.step(); L.engine.step(); ran += 1;
  } catch (error) { broken.push(`${p.id}: ${error.message}`); }
}
check(`Каталог: ${ran} выборочных позиций собираются и симулируются без ошибок`, broken.length === 0, broken.slice(0, 3).join(" | "));
// электрическая проверка пресетов: делитель из двух E24-резисторов
{
  const L = lab(); const pick = (v) => partPresets.find((p) => p.type === "resistor" && p.props.resistance === v);
  const src = L.add("voltage-source", { voltage: 5 }), r1 = L.add("resistor", pick(10000).props), r2 = L.add("resistor", pick(4700).props), g = L.add("ground"), vm = L.add("voltmeter");
  L.link(src, "+", r1, "A"); L.link(r1, "B", r2, "A"); L.link(r2, "B", g, "GND"); L.link(src, "−", g, "GND"); L.link(vm, "+", r2, "A"); L.link(vm, "−", g, "GND");
  L.engine.step(); const v = L.engine.step().componentDetails[vm.id].reading;
  check("Пресеты резисторов 10 kΩ + 4.7 kΩ дают делитель 5 В · 4.7/14.7 = 1.599 В", near(v, 5 * 4700 / 14700, 1e-3), `${v.toFixed(4)} В`);
}
// ОУ из каталога в режиме повторителя ±15 В: LM741 держит ±13 В, TL072 — ±13.5 В
{
  const swing = (name) => { const p = partPresets.find((x) => x.id === `opamp-${name}`); const L = lab(); const src = L.add("voltage-source", { voltage: 20 }), g = L.add("ground"), oa = L.add("op-amp", p.props), vm = L.add("voltmeter");
    L.link(src, "+", oa, "IN+"); L.link(src, "−", g, "GND"); L.link(oa, "OUT", oa, "IN−"); L.link(vm, "+", oa, "OUT"); L.link(vm, "−", g, "GND"); L.engine.step(); return L.engine.step().componentDetails[vm.id].reading; };
  const lm741 = swing("LM741"), tl072 = swing("TL072");
  check(`ОУ из каталога: повторитель при входе 20 В ограничен шинами (LM741 ≈ 13 В, TL072 ≈ 13.5 В)`, near(lm741, 13, 0.03) && near(tl072, 13.5, 0.03), `${lm741.toFixed(2)} В / ${tl072.toFixed(2)} В`);
}
if (failures) { console.error(`\nПровалено проверок каталога: ${failures}`); process.exit(1); }
console.log("\nКаталог: номиналы, поиск, модели и пресеты — все проверки пройдены.");

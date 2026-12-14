import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { buildPath, insertionIndex } from "./ui/WireRenderer.js";
import { componentCatalog } from "../data/components.js";
import { PanelResizer, clampSize } from "./ui/PanelResizer.js";

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) failures += 1; };

const graph = new CircuitGraph();
const make = (type, id) => graph.addComponent(Component.create({ id, type, definition: componentCatalog[type], properties: {} }));
const r = make("resistor", "r1"), c = make("capacitor", "c1");
const wire = graph.addWire(r.getPin("B").id, c.getPin("A").id, { points: [{ x: 100, y: 40 }, { x: 160, y: 80 }], style: "orthogonal" });
const json = JSON.parse(JSON.stringify(graph.toJSON()));
check("Провод хранит точки изгиба и стиль в JSON", json.wires[0].points.length === 2 && json.wires[0].style === "orthogonal");
const g2 = new CircuitGraph();
for (const data of json.components) g2.addComponent(Component.fromJSON(data));
const w2 = g2.addWire(json.wires[0].fromPinId, json.wires[0].toPinId, { id: json.wires[0].id, points: json.wires[0].points, style: json.wires[0].style });
check("Загрузка восстанавливает изгибы", w2.points[1].x === 160 && w2.style === "orthogonal");
const plain = new CircuitGraph(); plain.addComponent(Component.create({ id: "a", type: "resistor", definition: componentCatalog.resistor, properties: {} })); plain.addComponent(Component.create({ id: "b", type: "resistor", definition: componentCatalog.resistor, properties: {} }));
check("Провод без изгибов не раздувает JSON", !("points" in plain.addWire("a:B", "b:A").toJSON()) && !("style" in plain.wires.values().next().value.toJSON()));
const from = { x: 0, y: 0 }, to = { x: 200, y: 0 };
check("Путь: без точек — кубическая кривая Безье", /^M 0 0 C /.test(buildPath(from, to)));
check("Путь: ломаная проходит через все точки", buildPath(from, to, [{ x: 50, y: 50 }, { x: 150, y: 50 }], "straight") === "M 0 0 L 50 50 L 150 50 L 200 0");
check("Путь: ортогональный без точек — три отрезка с изломом по центру", buildPath(from, to, [], "orthogonal") === "M 0 0 L 100 0 L 100 0 L 200 0");
const smooth = buildPath(from, to, [{ x: 100, y: 80 }], "smooth");
check("Путь: плавная кривая Катмулла–Рома — по сегменту на пару точек", (smooth.match(/ C /g) || []).length === 2 && smooth.endsWith("200 0"));
check("Новая точка вставляется в ближайший сегмент", insertionIndex(from, to, [{ x: 100, y: 0 }], { x: 160, y: 5 }) === 1 && insertionIndex(from, to, [{ x: 100, y: 0 }], { x: 30, y: 5 }) === 0);
// Размеры панелей и компонентов
{
  const style = {}; const root = { style: { setProperty: (k, v) => { style[k] = v; } } };
  const memory = new Map(); const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };
  const panels = new PanelResizer({ root, storage });
  check("Панели: значения по умолчанию применены как CSS-переменные", style["--sidebar-width"] === "270px" && style["--inspector-width"] === "330px");
  check("Панели: размер ограничен допустимым диапазоном", clampSize("--sidebar-width", 20) === 200 && clampSize("--inspector-width", 5000) === 760);
  panels._apply("--inspector-width", 520); panels._save();
  const again = new PanelResizer({ root: { style: { setProperty: (k, v) => { style[`2${k}`] = v; } } }, storage });
  check("Панели: ширина сохраняется между запусками", style["2--inspector-width"] === "520px" && again.sizes["--inspector-width"] === 520);
  const comp = Component.create({ id: "sz", type: "resistor", definition: componentCatalog.resistor, properties: {} });
  check("Компонент без пользовательского размера не пишет size в JSON", !("size" in comp.toJSON()));
  comp.size = { width: 240, height: 130 };
  const back = Component.fromJSON(JSON.parse(JSON.stringify(comp.toJSON())));
  check("Пользовательский размер компонента сохраняется и восстанавливается", back.size?.width === 240 && back.size?.height === 130);
}
if (failures) { console.error(`\nПровалено проверок UI-логики: ${failures}`); process.exit(1); }
console.log("\nUI-логика: гнутые провода — все проверки пройдены.");

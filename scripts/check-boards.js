import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { SimulationEngine } from "./simulation/SimulationEngine.js";
import { componentCatalog, MICROCONTROLLER_TYPES } from "../data/components.js";
import { BOARDS } from "../data/boards.js";

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) failures += 1; };

function lab() {
  const graph = new CircuitGraph(), engine = new SimulationEngine({ graph, tickInterval: 100 });
  let n = 0;
  return {
    graph, engine,
    add(type, props = {}) {
      const definition = componentCatalog[type];
      const defaults = Object.fromEntries((definition.settings || []).map((s) => [s.key, s.default]));
      return graph.addComponent(Component.create({ id: `${type}-${++n}`, type, definition, properties: { ...defaults, ...props } }));
    },
    link(a, pa, b, pb) { graph.addWire(a.getPin(pa).id, b.getPin(pb).id); },
    run(ticks) { let snap; for (let i = 0; i < ticks; i++) snap = engine.step(); return snap; },
    serial(mcu) { return this.engine.lastSnapshot.componentDetails[mcu.id].serialBuffer; }
  };
}
const fw = (L, type, source, extra = {}) => L.add(type, { program: source, firmware: source, language: "arduino", ...extra });

// 1. Скетч «как в Tinkercad»: #include, #define, Serial.*, суффикс f, const char*, тернарный оператор
{
  const L = lab();
  const mcu = fw(L, "microcontroller", `#include <Wire.h>
#define LED_PIN 13
#define THRESH 512
const char* msg = "Hello";
float k = 0.5f;
void setup() { Serial.begin(9600); pinMode(LED_PIN, OUTPUT); Serial.println(msg); Serial.print(255, HEX); Serial.println(); Serial.println(3.14159, 2); }
void loop() { int v = analogRead(A0); digitalWrite(LED_PIN, v > THRESH ? HIGH : LOW); delay(100); }`);
  const snap = L.run(2);
  const out = L.serial(mcu);
  check("Скетч Tinkercad-стиля: Serial.println/print(HEX)/дробные цифры", out.startsWith("Hello\nFF\n3.14\n"), JSON.stringify(out));
  check("Скетч: нет ошибок выполнения", !snap.diagnostics.some((d) => d.level === "error"));
}
// 2. ESP32: 12-бит АЦП, 3.3 В
{
  const L = lab(); const esp = fw(L, "esp32-devkit", `void setup(){ Serial.begin(115200); } void loop(){ Serial.println(analogRead(34)); delay(200); }`);
  const rail = L.add("power-3v3"); L.link(rail, "VCC", esp, "GPIO34");
  L.run(2);
  check("ESP32: analogRead(34) от 3.3 В = 4095 (12 бит)", L.serial(esp).split("\n")[0] === "4095", L.serial(esp).split("\n")[0]);
  const bad = fw(L, "esp32-devkit", `void setup(){ analogRead(23); } void loop(){}`); L.run(1);
  check("ESP32: analogRead(23) — понятная ошибка (нет АЦП)", L.engine.lastSnapshot.diagnostics.some((d) => d.message.includes("не поддерживает АЦП")));
}
// 3. NodeMCU: метки D1…D8 → GPIO, LED_BUILTIN = GPIO2
{
  const L = lab(); const mcu = fw(L, "esp8266-nodemcu", `void setup(){ pinMode(D1, OUTPUT); digitalWrite(D1, HIGH); pinMode(LED_BUILTIN, OUTPUT); digitalWrite(LED_BUILTIN, LOW); } void loop(){}`);
  const snap = L.run(2);
  check("NodeMCU: D1 → GPIO5 (HIGH), LED_BUILTIN → GPIO2", snap.pinStates[mcu.getPin("GPIO5").id] === "HIGH" && snap.pinStates[mcu.getPin("GPIO2").id] === "LOW");
}
// 4. Mega 2560: 54 цифровых / 16 аналоговых, PWM только на своих пинах
{
  const L = lab(); const mcu = fw(L, "arduino-mega", `void setup(){ pinMode(53, OUTPUT); digitalWrite(53, HIGH); pinMode(22, OUTPUT); analogWrite(44, 128); Serial.begin(9600); Serial.println(analogRead(A15)); } void loop(){}`);
  const snap = L.run(2);
  check("Mega: D53 и ШИМ на D44", snap.pinStates[mcu.getPin("D53").id] === "HIGH" && snap.componentDetails[mcu.id].gpio.D44.value === 128);
  const bad = fw(L, "arduino-mega", `void setup(){ analogWrite(1, 10); } void loop(){}`); L.run(1);
  check("Mega: analogWrite(1) → ошибка PWM", L.engine.lastSnapshot.diagnostics.some((d) => d.message.includes("не поддерживает PWM")));
}
// 5. 5 В на 3.3 В-пин: предупреждение
{
  const L = lab(); const esp = fw(L, "esp32-devkit", `void setup(){ pinMode(4, INPUT); } void loop(){}`);
  const vcc = L.add("power-5v"), r = L.add("resistor", { resistance: 1000 });
  L.link(vcc, "VCC", r, "A"); L.link(r, "B", esp, "GPIO4");
  const snap = L.run(2);
  check("ESP32: 5 В на GPIO4 → ошибка «не 5 В-толерантный»", snap.diagnostics.some((d) => d.level === "error" && d.message.includes("не 5 В-толерантный")), snap.diagnostics.map((d) => d.message).join(" | "));
  const L2 = lab(); const uno = fw(L2, "microcontroller", `void setup(){ pinMode(4, INPUT); } void loop(){}`);
  const v2 = L2.add("power-5v"), r2 = L2.add("resistor", { resistance: 1000 }); L2.link(v2, "VCC", r2, "A"); L2.link(r2, "B", uno, "D4");
  check("Uno: 5 В на D4 — норма (без предупреждения)", !L2.run(2).diagnostics.some((d) => d.message.includes("толерантный")));
}
// 6. Лимит тока пина зависит от платы (Pico 12 мА, Uno 40 мА)
{
  const make = (type, pin, ohms = 47) => { const L = lab(); const mcu = fw(L, type, `void setup(){ pinMode(${pin}, OUTPUT); digitalWrite(${pin}, HIGH); } void loop(){}`);
    const r = L.add("resistor", { resistance: ohms }), led = L.add("led"), gnd = L.add("ground");
    L.link(mcu, type === "pi-pico" ? `GP${pin}` : `D${pin}`, r, "A"); L.link(r, "B", led, "ANODE"); L.link(led, "CATHODE", gnd, "GND");
    return L.run(3).diagnostics.filter((d) => d.level === "error").map((d) => d.message); };
  const pico = make("pi-pico", 15), uno = make("microcontroller", 9, 150);
  check("Pico: LED через 47 Ом (≈16 мА) превышает лимит 12 мА", pico.some((m) => m.includes("12 мА")), pico.join(" | "));
  check("Uno: тот же LED через 150 Ом (≈ 20 мА) укладывается в 40 мА", uno.length === 0, uno.join(" | "));
}
// 7. Виртуальный WiFi (ESP32) и отказ на плате без WiFi
{
  const L = lab(); const esp = fw(L, "esp32-devkit", `void setup(){ Serial.begin(115200); WiFi.begin("lab-net", "secret"); while (WiFi.status() != WL_CONNECTED) { delay(250); } Serial.println(WiFi.localIP()); Serial.println(http.get("http://api.local/ping")); } void loop(){}`);
  L.run(18);
  check("ESP32 WiFi: подключение, IP и виртуальный HTTP", /^192\.168\.1\.\d+\npong\n/.test(L.serial(esp)), JSON.stringify(L.serial(esp)));
  const L2 = lab(); fw(L2, "microcontroller", `void setup(){ WiFi.begin("x","y"); } void loop(){}`);
  check("Uno: WiFi.begin() → понятная ошибка", L2.run(1).diagnostics.some((d) => d.message.includes("не имеет WiFi")));
}
// 8. Каждая плата создаётся, получает питание и выполняет «мигалку»
for (const type of MICROCONTROLLER_TYPES) {
  const board = BOARDS[type];
  const L = lab(); const mcu = fw(L, type, `void setup(){ pinMode(LED_BUILTIN, OUTPUT); } void loop(){ digitalWrite(LED_BUILTIN, HIGH); delay(50); digitalWrite(LED_BUILTIN, LOW); delay(50); }`);
  if (board.language === "python" && !board.languages.includes("arduino")) continue; // Raspberry Pi: только Python
  try {
    const snap = L.run(3);
    const ok = !snap.diagnostics.some((d) => d.level === "error") && mcu.pins.length >= 15;
    check(`Плата ${board.title}: ${mcu.pins.length} пинов, ${board.vdd} В, АЦП ${board.adcBits || "—"} бит — мигалка без ошибок`, ok, snap.diagnostics.filter((d) => d.level === "error").map((d) => d.message).join("; "));
  } catch (error) { check(`Плата ${board.title}`, false, error.message); }
}
if (failures) { console.error(`\nПровалено проверок плат: ${failures}`); process.exit(1); }
console.log("\nПлаты: Arduino-семейство, ESP32/ESP8266, Pico — все проверки пройдены.");

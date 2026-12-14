import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { ProjectStore } from "./core/ProjectStore.js";
import { SimulationEngine, LogicState, resolveLogicGate } from "./simulation/SimulationEngine.js";
import { MicrocontrollerVM } from "./simulation/MicrocontrollerVM.js";
import { compileFirmware } from "./compiler/Interpreter.js";
import { componentCatalog } from "../data/components.js";
import { DEFAULT_FIRMWARE, BUTTON_LED_FIRMWARE } from "../data/firmware-examples.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const jsFiles = collectJavaScript(root);
for (const file of jsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  verifyRelativeImports(file, root);
}

const graph = new CircuitGraph();
const button = Component.create({
  id: "test-button", type: "button", definition: componentCatalog.button,
  properties: { buttonState: LogicState.HIGH }
});
const power = Component.create({ id: "test-power", type: "power-5v", definition: componentCatalog["power-5v"] });
const gate = Component.create({ id: "test-and", type: "gate-and", definition: componentCatalog["gate-and"] });
const gateOr = Component.create({ id: "test-or", type: "gate-or", definition: componentCatalog["gate-or"] });
const led = Component.create({ id: "test-led", type: "led", definition: componentCatalog.led });
[button, power, gate, gateOr, led].forEach((component) => graph.addComponent(component));

graph.addWire(button.getPin("OUT").id, gate.getPin("A").id);
graph.addWire(power.getPin("VCC").id, gate.getPin("B").id);
graph.addWire(gate.getPin("OUT").id, led.getPin("ANODE").id);
graph.addWire(button.getPin("OUT").id, gateOr.getPin("A").id); // Выход допускает fan-out.

if (graph.components.size !== 5 || graph.wires.size !== 4) throw new Error("Тестовая схема построена некорректно.");
const path = graph.traverseFrom(button.id).map((component) => component.id);
if (!path.includes(gate.id) || !path.includes(gateOr.id) || !path.includes(led.id)) {
  throw new Error("BFS не обходит ориентированную цепочку до потребителей.");
}

let duplicateInputRejected = false;
try {
  graph.addWire(button.getPin("OUT").id, gate.getPin("A").id);
} catch {
  duplicateInputRejected = true;
}
if (!duplicateInputRejected) throw new Error("Вход не должен принимать два источника.");

let invalidDirectionRejected = false;
try {
  graph.addWire(gate.getPin("A").id, led.getPin("ANODE").id);
} catch {
  invalidDirectionRejected = true;
}
if (!invalidDirectionRejected) throw new Error("Соединение вход-вход должно быть отклонено.");

const serialized = graph.toJSON();
const restored = new CircuitGraph();
serialized.components.forEach((data) => restored.addComponent(Component.fromJSON(data)));
serialized.wires.forEach((wire) => restored.addWire(wire.fromPinId, wire.toPinId, { id: wire.id }));
if (restored.components.size !== 5 || restored.wires.size !== 4) throw new Error("Сериализация/восстановление схемы не прошли проверку.");

const fakeStorage = createMemoryStorage();
const store = new ProjectStore(fakeStorage);
store.save(restored, { x: 10, y: 20, zoom: 1.2 }, "Проверочный проект");
const saved = store.load();
if (!saved || saved.name !== "Проверочный проект" || saved.graph.wires.length !== 4) {
  throw new Error("ProjectStore не сохранил/не восстановил данные.");
}
const savedButton = saved.graph.components.find((item) => item.id === button.id);
if (savedButton?.properties?.buttonState !== LogicState.HIGH) {
  throw new Error("ProjectStore должен сохранять свойства цифровых источников.");
}

// Проверка движка трёхзначной цифровой симуляции.
const simGraph = new CircuitGraph();
const simButton = Component.create({
  id: "sim-button", type: "button", definition: componentCatalog.button,
  properties: { buttonState: LogicState.LOW }
});
const simPower = Component.create({ id: "sim-power", type: "power-5v", definition: componentCatalog["power-5v"] });
const simGround = Component.create({ id: "sim-ground", type: "ground", definition: componentCatalog.ground });
const simGate = Component.create({ id: "sim-and", type: "gate-and", definition: componentCatalog["gate-and"] });
const simLed = Component.create({ id: "sim-led", type: "led", definition: componentCatalog.led });
const simMotor = Component.create({ id: "sim-motor", type: "motor", definition: componentCatalog.motor });
[simButton, simPower, simGround, simGate, simLed, simMotor].forEach((component) => simGraph.addComponent(component));
simGraph.addWire(simButton.getPin("OUT").id, simGate.getPin("A").id);
simGraph.addWire(simPower.getPin("VCC").id, simGate.getPin("B").id);
simGraph.addWire(simGate.getPin("OUT").id, simLed.getPin("ANODE").id);
simGraph.addWire(simGround.getPin("GND").id, simLed.getPin("CATHODE").id);
simGraph.addWire(simPower.getPin("VCC").id, simMotor.getPin("+").id);
simGraph.addWire(simGround.getPin("GND").id, simMotor.getPin("−").id);

const engine = new SimulationEngine({ graph: simGraph });
let snapshot = engine.step();
if (snapshot.pinStates[simGate.getPin("OUT").id] !== LogicState.LOW) {
  throw new Error("AND должен выдавать LOW, если один из входов LOW.");
}
if (snapshot.componentStates[simLed.id] !== "OFF") throw new Error("LED должен быть выключен при LOW на аноде.");
if (simGate.getPin("OUT").state !== LogicState.LOW) throw new Error("Pin.state должен отражать вычисленный уровень.");
if (snapshot.wireStates[[...simGraph.wires.values()].find((wire) => wire.fromPinId === simGate.getPin("OUT").id).id] !== LogicState.LOW) {
  throw new Error("Состояние сигнала должно распространяться на провод.");
}
if (snapshot.componentStates[simMotor.id] !== "FORWARD") throw new Error("Мотор должен вращаться вперёд при HIGH на + и LOW на −.");

simButton.properties.buttonState = LogicState.HIGH;
snapshot = engine.step();
if (snapshot.pinStates[simGate.getPin("OUT").id] !== LogicState.HIGH) {
  throw new Error("AND должен выдавать HIGH, если оба входа HIGH.");
}
if (snapshot.componentStates[simLed.id] !== "ON") throw new Error("LED должен включаться при HIGH на аноде и LOW на катоде.");
if (snapshot.tick !== 2) throw new Error("Пошаговая симуляция должна увеличивать номер такта.");
engine.stop();
if ([...simGraph.pins.values()].some((pin) => pin.state !== LogicState.FLOATING)) {
  throw new Error("Остановка должна сбрасывать все пины в FLOATING.");
}

if (resolveLogicGate("gate-and", [LogicState.LOW, LogicState.FLOATING]) !== LogicState.LOW) {
  throw new Error("Трёхзначная логика AND: LOW AND FLOATING должно давать LOW.");
}
if (resolveLogicGate("gate-or", [LogicState.HIGH, LogicState.FLOATING]) !== LogicState.HIGH) {
  throw new Error("Трёхзначная логика OR: HIGH OR FLOATING должно давать HIGH.");
}
if (resolveLogicGate("gate-not", [LogicState.FLOATING]) !== LogicState.FLOATING) {
  throw new Error("NOT должен сохранять FLOATING на неопределённом входе.");
}
if (resolveLogicGate("gate-xor", [LogicState.HIGH, LogicState.FLOATING]) !== LogicState.FLOATING) {
  throw new Error("XOR должен выдавать FLOATING при неопределённом входе.");
}

const cycleGraph = new CircuitGraph();
const cycleA = Component.create({ id: "cycle-a", type: "gate-and", definition: componentCatalog["gate-and"] });
const cycleB = Component.create({ id: "cycle-b", type: "gate-and", definition: componentCatalog["gate-and"] });
[cycleA, cycleB].forEach((component) => cycleGraph.addComponent(component));
cycleGraph.addWire(cycleA.getPin("OUT").id, cycleB.getPin("A").id);
cycleGraph.addWire(cycleB.getPin("OUT").id, cycleA.getPin("A").id);
const cycleSnapshot = new SimulationEngine({ graph: cycleGraph }).step();
if (!cycleSnapshot.diagnostics.some((item) => item.level === "error")) {
  throw new Error("Движок должен диагностировать циклическую комбинационную связь.");
}

const gateOrWires = restored.getComponent(gateOr.id).pins.flatMap((pin) => [...pin.connections]);
restored.removeComponent(gateOr.id);
if (restored.components.has(gateOr.id) || gateOrWires.some((id) => restored.wires.has(id))) {
  throw new Error("Удаление компонента должно удалять связанные провода.");
}

// Проверка компилятора и Arduino-подобной виртуальной машины.
compileFirmware(DEFAULT_FIRMWARE);
compileFirmware(BUTTON_LED_FIRMWARE);
let syntaxErrorDetected = false;
try {
  compileFirmware("void setup() { pinMode(2, OUTPUT); }"); // Нет loop().
} catch (error) {
  syntaxErrorDetected = error.message.includes("loop()");
}
if (!syntaxErrorDetected) throw new Error("Компилятор должен требовать setup() и loop().");

const vmComponent = Component.create({
  id: "vm-board", type: "microcontroller", definition: componentCatalog.microcontroller
});
const blinkVM = new MicrocontrollerVM({ component: vmComponent, source: DEFAULT_FIRMWARE });
let vmState = blinkVM.tick(100, () => LogicState.FLOATING);
if (blinkVM.getMode("D2") !== "OUTPUT" || blinkVM.getOutput("D2") !== LogicState.HIGH || vmState !== "WAITING") {
  throw new Error("Прошивка blink должна установить D2 в HIGH и приостановиться на delay(500).");
}
for (let index = 0; index < 4; index += 1) blinkVM.tick(100, () => LogicState.FLOATING);
if (blinkVM.getOutput("D2") !== LogicState.HIGH) throw new Error("delay(500) не должен завершиться раньше 500 мс.");
vmState = blinkVM.tick(100, () => LogicState.FLOATING);
if (blinkVM.getOutput("D2") !== LogicState.LOW || vmState !== "WAITING") {
  throw new Error("После delay(500) прошивка должна переключить D2 в LOW и начать следующий delay.");
}

const inputVM = new MicrocontrollerVM({ component: vmComponent, source: BUTTON_LED_FIRMWARE });
inputVM.tick(100, () => LogicState.LOW);
if (inputVM.getOutput("D2") !== LogicState.LOW) throw new Error("digitalRead(LOW) должен привести к LOW на D2.");
inputVM.tick(100, () => LogicState.HIGH);
if (inputVM.getOutput("D2") !== LogicState.HIGH) throw new Error("digitalRead(HIGH) должен привести к HIGH на D2.");

const runtimeErrorVM = new MicrocontrollerVM({
  component: vmComponent,
  source: "void setup() { digitalWrite(2, HIGH); }\nvoid loop() {}"
});
runtimeErrorVM.tick(100, () => LogicState.FLOATING);
if (!runtimeErrorVM.error?.includes("OUTPUT")) throw new Error("digitalWrite без pinMode(OUTPUT) должен выдавать понятную ошибку.");

const firmwareGraph = new CircuitGraph();
const fwButton = Component.create({
  id: "fw-button", type: "button", definition: componentCatalog.button,
  properties: { buttonState: LogicState.LOW }
});
const fwMcu = Component.create({
  id: "fw-mcu", type: "microcontroller", definition: componentCatalog.microcontroller,
  properties: { program: BUTTON_LED_FIRMWARE, firmware: BUTTON_LED_FIRMWARE }
});
const fwLed = Component.create({ id: "fw-led", type: "led", definition: componentCatalog.led });
const fwGround = Component.create({ id: "fw-ground", type: "ground", definition: componentCatalog.ground });
[fwButton, fwMcu, fwLed, fwGround].forEach((component) => firmwareGraph.addComponent(component));
firmwareGraph.addWire(fwButton.getPin("OUT").id, fwMcu.getPin("D3").id);
firmwareGraph.addWire(fwMcu.getPin("D2").id, fwLed.getPin("ANODE").id);
firmwareGraph.addWire(fwGround.getPin("GND").id, fwLed.getPin("CATHODE").id);
firmwareGraph.addWire(fwGround.getPin("GND").id, fwMcu.getPin("GND").id);
const firmwareEngine = new SimulationEngine({ graph: firmwareGraph, tickInterval: 100 });
let firmwareSnapshot = firmwareEngine.step();
if (firmwareSnapshot.componentStates[fwLed.id] !== "OFF") {
  throw new Error("Интеграция MCU: LED должен быть выключен при LOW на входной кнопке.");
}
fwButton.properties.buttonState = LogicState.HIGH;
firmwareSnapshot = firmwareEngine.step();
if (firmwareSnapshot.componentStates[fwLed.id] !== "ON") {
  throw new Error("Интеграция MCU: LED должен включаться после digitalRead(HIGH).");
}
firmwareEngine.stop();

const firmwareStore = new ProjectStore(createMemoryStorage());
firmwareStore.save(firmwareGraph, null, "MCU прошивка");
const firmwareSaved = firmwareStore.load();
const restoredFirmware = firmwareSaved.graph.components.find((item) => item.id === fwMcu.id);
if (restoredFirmware?.properties?.firmware !== BUTTON_LED_FIRMWARE || restoredFirmware?.properties?.program !== BUTTON_LED_FIRMWARE) {
  throw new Error("ProjectStore должен сохранять и исходный текст программы, и загруженную прошивку MCU.");
}

const noFirmwareGraph = new CircuitGraph();
noFirmwareGraph.addComponent(Component.create({
  id: "empty-mcu", type: "microcontroller", definition: componentCatalog.microcontroller,
  properties: { program: DEFAULT_FIRMWARE, firmware: "" }
}));
const noFirmwareSnapshot = new SimulationEngine({ graph: noFirmwareGraph }).step();
if (!noFirmwareSnapshot.diagnostics.some((item) => item.message.includes("прошивка не загружена"))) {
  throw new Error("Движок должен предупредить, если в MCU не загружена прошивка.");
}


// Расширенная проверка v0.5: датчики, PWM, дисплеи и интерфейсные шины.
const catalogCount = Object.keys(componentCatalog).length;
if (catalogCount < 40) throw new Error(`Библиотека v0.5 должна содержать не менее 40 компонентов, сейчас: ${catalogCount}.`);
if (!componentCatalog["arduino-nano"] || !componentCatalog["lcd-1602"] || !componentCatalog["oled-128x64"] || !componentCatalog["rfid-reader"]) {
  throw new Error("В каталоге должны присутствовать Arduino Nano, LCD, OLED и RFID.");
}

const pwmGraph = new CircuitGraph();
const pwmPot = Component.create({ id: "pwm-pot", type: "potentiometer", definition: componentCatalog.potentiometer, properties: { value: 1023 } });
const pwmBoard = Component.create({ id: "pwm-board", type: "arduino-nano", definition: componentCatalog["arduino-nano"], properties: { firmware: `int sensorValue = 0;\nint pwmValue = 0;\nvoid setup() {}\nvoid loop() { sensorValue = analogRead(A0); pwmValue = map(sensorValue, 0, 1023, 0, 255); analogWrite(3, pwmValue); delay(100); }` } });
const pwmLed = Component.create({ id: "pwm-led", type: "led", definition: componentCatalog.led });
const pwmGround = Component.create({ id: "pwm-ground", type: "ground", definition: componentCatalog.ground });
[pwmPot, pwmBoard, pwmLed, pwmGround].forEach((item) => pwmGraph.addComponent(item));
pwmGraph.addWire(pwmPot.getPin("SIG"), pwmBoard.getPin("A0"));
pwmGraph.addWire(pwmBoard.getPin("D3"), pwmLed.getPin("ANODE"));
pwmGraph.addWire(pwmGround.getPin("GND"), pwmLed.getPin("CATHODE"));
const pwmEngine = new SimulationEngine({ graph: pwmGraph });
const pwmSnapshot = pwmEngine.step();
const pwmDebug = pwmSnapshot.mcuDebug[pwmBoard.id];
if (pwmSnapshot.componentStates[pwmLed.id] !== "ON" || pwmDebug.gpio.D3.value !== 255 || pwmDebug.variables.sensorValue !== 1023) {
  throw new Error("PWM scenario: analogRead(A0) → map() → analogWrite(D3) должен включить LED на максимальной яркости.");
}
pwmEngine.stop();

const lcdGraph = new CircuitGraph();
const lcdBoard = Component.create({ id: "lcd-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `void setup() { lcdInit(0x27, 16, 2); lcdPrint("HELLO WORLD"); }\nvoid loop() { delay(100); }` } });
const lcd = Component.create({ id: "lcd-device", type: "lcd-1602", definition: componentCatalog["lcd-1602"] });
[lcdBoard, lcd].forEach((item) => lcdGraph.addComponent(item));
lcdGraph.addWire(lcdBoard.getPin("A4"), lcd.getPin("SDA"));
lcdGraph.addWire(lcdBoard.getPin("A5"), lcd.getPin("SCL"));
const lcdEngine = new SimulationEngine({ graph: lcdGraph });
const lcdSnapshot = lcdEngine.step();
if (!String(lcd.properties.displayText || "").includes("HELLO WORLD") || !lcdSnapshot.busEvents.some((event) => event.message.includes("LCD"))) {
  throw new Error("I2C scenario: lcdInit()/lcdPrint() должны вывести текст на LCD 1602.");
}
lcdEngine.stop();

const uartGraph = new CircuitGraph();
const uartBoard = Component.create({ id: "uart-board", type: "arduino-nano", definition: componentCatalog["arduino-nano"], properties: { firmware: `void setup() { serialBegin(9600); serialPrintln("UART OK"); }\nvoid loop() { delay(100); }` } });
const terminal = Component.create({ id: "uart-device", type: "uart-terminal", definition: componentCatalog["uart-terminal"] });
[uartBoard, terminal].forEach((item) => uartGraph.addComponent(item));
uartGraph.addWire(uartBoard.getPin("D1"), terminal.getPin("RX"));
const uartEngine = new SimulationEngine({ graph: uartGraph });
const uartSnapshot = uartEngine.step();
if (!String(terminal.properties.serialText || "").includes("UART OK") || !uartSnapshot.mcuDebug[uartBoard.id].serialBuffer.includes("UART OK")) {
  throw new Error("UART scenario: serialPrintln() должен передать текст в терминал.");
}
uartEngine.stop();

const spiGraph = new CircuitGraph();
const spiBoard = Component.create({ id: "spi-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `int uid = 0;\nvoid setup() { uid = spiTransfer(0x55); }\nvoid loop() { delay(100); }` } });
const rfid = Component.create({ id: "spi-rfid", type: "rfid-reader", definition: componentCatalog["rfid-reader"], properties: { cardPresent: true, cardId: "A1 B2 C3 D4" } });
[spiBoard, rfid].forEach((item) => spiGraph.addComponent(item));
spiGraph.addWire(spiBoard.getPin("D10"), rfid.getPin("SDA/SS"));
spiGraph.addWire(spiBoard.getPin("D11"), rfid.getPin("MOSI"));
spiGraph.addWire(rfid.getPin("MISO"), spiBoard.getPin("D12"));
spiGraph.addWire(spiBoard.getPin("D13"), rfid.getPin("SCK"));
const spiEngine = new SimulationEngine({ graph: spiGraph });
const spiSnapshot = spiEngine.step();
if (spiSnapshot.mcuDebug[spiBoard.id].variables.uid !== 0xA1 || !spiSnapshot.busEvents.some((event) => event.message.includes("SPI TX"))) {
  throw new Error("SPI scenario: обмен с RFID RC522 должен возвращать UID карты.");
}
spiEngine.stop();

const servoGraph = new CircuitGraph();
const servoBoard = Component.create({ id: "servo-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `void setup() { servoWrite(9, 135); }\nvoid loop() { delay(100); }` } });
const servo = Component.create({ id: "servo-device", type: "servo", definition: componentCatalog.servo });
[servoBoard, servo].forEach((item) => servoGraph.addComponent(item));
servoGraph.addWire(servoBoard.getPin("D9"), servo.getPin("SIG"));
const servoSnapshot = new SimulationEngine({ graph: servoGraph }).step();
if (servoSnapshot.componentDetails[servo.id]?.angle !== 135) throw new Error("servoWrite() должен установить сервопривод в заданный угол.");

const digitalSensorGraph = new CircuitGraph();
const sensorBoard = Component.create({ id: "sensor-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `int motion = 0;\nvoid setup() { pinMode(3, INPUT); }\nvoid loop() { motion = digitalRead(3); delay(100); }` } });
const pir = Component.create({ id: "pir", type: "pir-sensor", definition: componentCatalog["pir-sensor"], properties: { motion: true } });
[sensorBoard, pir].forEach((item) => digitalSensorGraph.addComponent(item));
digitalSensorGraph.addWire(pir.getPin("OUT"), sensorBoard.getPin("D3"));
const digitalSensorSnapshot = new SimulationEngine({ graph: digitalSensorGraph }).step();
if (digitalSensorSnapshot.mcuDebug[sensorBoard.id].variables.motion !== "HIGH") throw new Error("PIR-сенсор должен передавать HIGH на GPIO при обнаружении движения.");


const ultrasonicGraph = new CircuitGraph();
const ultrasonicBoard = Component.create({ id: "sonar-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `int duration = 0;\nvoid setup() { pinMode(3, OUTPUT); pinMode(2, INPUT); }\nvoid loop() { digitalWrite(3, HIGH); duration = pulseIn(2, HIGH, 30000); digitalWrite(3, LOW); delay(100); }` } });
const sonar = Component.create({ id: "sonar-device", type: "ultrasonic", definition: componentCatalog.ultrasonic, properties: { distanceCm: 125 } });
[ultrasonicBoard, sonar].forEach((item) => ultrasonicGraph.addComponent(item));
ultrasonicGraph.addWire(ultrasonicBoard.getPin("D3"), sonar.getPin("TRIG"));
ultrasonicGraph.addWire(sonar.getPin("ECHO"), ultrasonicBoard.getPin("D2"));
const ultrasonicSnapshot = new SimulationEngine({ graph: ultrasonicGraph }).step();
if (ultrasonicSnapshot.mcuDebug[ultrasonicBoard.id].variables.duration !== 7250 || ultrasonicSnapshot.diagnostics.some((item) => item.level === "error")) {
  throw new Error("HC-SR04: pulseIn() должен вернуть длительность эха, рассчитанную по заданному расстоянию.");
}

const eepromGraph = new CircuitGraph();
const eepromBoard = Component.create({ id: "eeprom-board", type: "microcontroller", definition: componentCatalog.microcontroller, properties: { firmware: `void setup() { i2cWrite(0x50, 42); }\nvoid loop() { delay(100); }` } });
const eeprom = Component.create({ id: "eeprom", type: "i2c-eeprom", definition: componentCatalog["i2c-eeprom"] });
[eepromBoard, eeprom].forEach((item) => eepromGraph.addComponent(item));
eepromGraph.addWire(eepromBoard.getPin("A4"), eeprom.getPin("SDA"));
eepromGraph.addWire(eepromBoard.getPin("A5"), eeprom.getPin("SCL"));
new SimulationEngine({ graph: eepromGraph }).step();
if (eeprom.properties.memoryValue !== 42) throw new Error("I2C EEPROM должен принимать значение через i2cWrite().");

console.log(`Каталог: ${catalogCount} компонентов, Arduino Uno/Nano, сенсоры и модули — OK.`);
console.log("Аналоговый ввод → map() → PWM → LED — OK.");
console.log("I2C LCD 1602: lcdInit()/lcdPrint() — OK.");
console.log("UART serialBegin()/serialPrintln() — OK.");
console.log("SPI RFID RC522: spiTransfer() и UID — OK.");
console.log("Servo servoWrite(), цифровые датчики и ультразвуковой pulseIn() — OK.");
console.log("I2C EEPROM: запись через i2cWrite() — OK.");

console.log(`Проверено ${jsFiles.length} JavaScript-файлов и их относительные импорты.`);
console.log("CircuitGraph: ориентированный BFS, fan-out, направления пинов и уникальность входа — OK.");
console.log("Сериализация графа, восстановление пинов/проводов и каскадное удаление — OK.");
console.log("ProjectStore: LocalStorage API (memory mock) — OK.");
console.log("SimulationEngine: такты, HIGH/LOW/FLOATING, AND/OR/NOT/XOR, LED, мотор, цикл и диагностика — OK.");
console.log("Firmware compiler/VM: setup(), loop(), pinMode(), digitalWrite(), digitalRead(), delay(), if/else и ошибки выполнения — OK.");
console.log("MCU integration: кнопка D3 → прошивка → GPIO D2 → LED — OK.");
console.log("ProjectStore: исходный код и загруженная прошивка микроконтроллера сохраняются — OK.");

function collectJavaScript(directory) {
  const result = [];
  for (const entry of readdirSync(directory)) {
    if ([".git", "node_modules"].includes(entry)) continue;
    const absolute = join(directory, entry);
    const stats = statSync(absolute);
    if (stats.isDirectory()) result.push(...collectJavaScript(absolute));
    else if (entry.endsWith(".js")) result.push(absolute);
  }
  return result;
}

function verifyRelativeImports(file, projectRoot) {
  const source = readFileSync(file, "utf8");
  const pattern = /(?:import\s+(?:[^"']+\s+from\s+)?|export\s+[^"']+\s+from\s+)\s*["'](\.{1,2}\/[^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    const target = resolve(dirname(file), match[1]);
    if (!target.startsWith(projectRoot) || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Не найден относительный импорт ${match[1]} в ${file}`);
    }
  }
}

function createMemoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

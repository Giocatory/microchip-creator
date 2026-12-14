import { MicrocontrollerVM } from "./MicrocontrollerVM.js";
import { getBoard } from "../../data/boards.js";
import { MICROCONTROLLER_TYPES, LOGIC_COMPONENT_TYPES, ANALOG_SENSOR_TYPES, DIGITAL_SENSOR_TYPES, LIVE_IC_TYPES, NET_ONLY_TYPES, PROBE_TYPES } from "../../data/components.js";
import { NetMap, LiveNets } from "./NetMap.js";
import { MixedSignalBridge, analyzeAnalogDomain } from "./MixedSignal.js";
import { acSweep } from "./spice/AcAnalysis.js";
import { Shift595, Shift165, Max7219, Bcd7Seg, Keypad4x4, SevenSeg4Digit } from "./ic/ICModels.js";

export const LogicState = Object.freeze({ HIGH: "HIGH", LOW: "LOW", FLOATING: "FLOATING" });
const { HIGH, LOW, FLOATING } = LogicState;
const LOGIC_TYPES = LOGIC_COMPONENT_TYPES;
const MCU_PIN_RE = { test: () => true }; // оставлено для совместимости; фактическая проверка — isGpio(component, name)
const isGpio = (component, name) => Boolean(getBoard(component?.type)?.isGpio(name));

/** Смешанная симуляция: событийная цифровая часть (MCU-VM, ИС с точными фронтами) + SPICE-ядро (MNA) для аналоговых узлов. */
export class SimulationEngine {
  constructor({ eventEmitter, graph, tickInterval = 100 }) {
    if (!graph) throw new TypeError("SimulationEngine: необходим CircuitGraph.");
    this.events = eventEmitter;
    this.graph = graph;
    this.tickInterval = Math.max(50, Number(tickInterval) || 100);
    this.tickNumber = 0;
    this.running = false;
    this.timerId = null;
    this.lastSnapshot = null;
    this.microcontrollers = new Map();
    this.busEvents = [];
    this.icModels = new Map();
    this.bridge = new MixedSignalBridge();
    this.analogEnabled = true;
    this.prevAnalog = null;
    this.probes = new Map();
    this.simTime = 0;
    this._ctx = null;
  }

  start() {
    if (this.running) return this.lastSnapshot;
    this._prepareMicrocontrollers(true);
    this.running = true;
    this.events?.emit("simulation:started", { tick: this.tickNumber });
    this.tick();
    this.timerId = globalThis.setInterval(() => {
      try { this.tick(); }
      catch (error) {
        this.stop();
        this.events?.emit("simulation:error", { message: error.message });
      }
    }, this.tickInterval);
    return this.lastSnapshot;
  }

  stop() {
    if (this.timerId !== null) globalThis.clearInterval(this.timerId);
    this.timerId = null;
    const wasRunning = this.running;
    this.running = false;
    this.microcontrollers.clear();
    this.icModels.clear();
    this.bridge.reset();
    this.prevAnalog = null;
    this.busEvents = [];
    const snapshot = this._createStoppedSnapshot();
    this.lastSnapshot = snapshot;
    this.events?.emit("simulation:stopped", snapshot);
    if (wasRunning) this.events?.emit("simulation:state", { running: false, tick: this.tickNumber });
    return snapshot;
  }

  step() {
    if (this.running) throw new Error("Остановите непрерывную симуляцию перед пошаговым выполнением.");
    this._prepareMicrocontrollers(false);
    return this.tick();
  }

  _prepareMicrocontrollers(reset = false) {
    if (reset) {
      this.microcontrollers.clear();
      this.icModels.clear();
      this.bridge.reset();
      this.prevAnalog = null;
      this.probes.clear();
    }
    const activeIds = new Set();
    for (const component of this.graph.components.values()) {
      if (!MICROCONTROLLER_TYPES.has(component.type)) continue;
      activeIds.add(component.id);
      const source = String(component.properties?.firmware || "").trim();
      if (!source) { this.microcontrollers.delete(component.id); continue; }
      const current = this.microcontrollers.get(component.id);
      if (reset || !current || current.source !== source) {
        const bridge = {};
        const vm = new MicrocontrollerVM({
          component, source,
          io: this._createMCUIO(component, bridge)
        });
        bridge.vm = vm;
        this.microcontrollers.set(component.id, vm);
      }
    }
    for (const id of this.microcontrollers.keys()) if (!activeIds.has(id)) this.microcontrollers.delete(id);
  }

  _createMCUIO(controller, bridge) {
    const recordBus = (message, level = "info") => {
      this.busEvents.push({ tick: this.tickNumber, level, source: controller.name, message });
      if (this.busEvents.length > 80) this.busEvents.shift();
    };
    const i2cDevices = () => this._findI2CDevices(controller);
    const findAddress = (address) => i2cDevices().find((device) => deviceI2CAddress(device) === Number(address));
    const applyDisplay = (device, lines) => {
      device.properties.displayLines = lines.slice(0, 4).map((line) => String(line).slice(0, 32));
      device.properties.displayText = device.properties.displayLines.join("\n");
      device.properties.lastUpdatedTick = this.tickNumber;
    };
    bridge.cursor = { column: 0, row: 0, address: null };
    return {
      onPinChange: () => this._onMcuPinChange(controller),
      readAnalog: () => 0,
      pulseIn: (pinName, state, timeout) => this._readPulse(controller, pinName, state, timeout),
      serialBegin: (baud) => {
        for (const device of this._findUARTDevices(controller)) device.properties.baudRate = baud;
        recordBus(`UART настроен: ${baud} baud`);
      },
      serialPrint: (text, newline) => {
        const payload = `${text}${newline ? "\n" : ""}`;
        for (const device of this._findUARTDevices(controller)) {
          device.properties.serialText = `${device.properties.serialText || ""}${payload}`.slice(-12000);
        }
        recordBus(`UART TX: ${String(text).slice(0, 70)}`);
      },
      i2cWrite: (address, value) => {
        const device = findAddress(address);
        if (!device) { recordBus(`I2C NACK: адрес 0x${Number(address).toString(16)}`, "warning"); return; }
        if (device.type === "i2c-eeprom") device.properties.memoryValue = value;
        device.properties.lastI2CWrite = value;
        recordBus(`I2C → 0x${Number(address).toString(16).toUpperCase()}: ${value}`);
      },
      i2cRead: (address) => {
        const device = findAddress(address);
        if (!device) { recordBus(`I2C NACK: адрес 0x${Number(address).toString(16)}`, "warning"); return -1; }
        recordBus(`I2C ← 0x${Number(address).toString(16).toUpperCase()}`);
        if (device.type === "i2c-eeprom") return Number(device.properties.memoryValue) || 0;
        if (device.type === "rtc-ds3231") return 12;
        if (device.type === "temperature-sensor") return Math.round((Number(device.properties.temperature) || 0) * 10);
        return Number(device.properties.lastI2CWrite) || 0;
      },
      spiTransfer: (value) => {
        const devices = this._findSPIDevices(controller);
        recordBus(`SPI TX: 0x${Number(value).toString(16).toUpperCase()}`);
        const rfid = devices.find((device) => device.type === "rfid-reader");
        if (rfid?.properties.cardPresent) return Number.parseInt(String(rfid.properties.cardId || "A1").replace(/\s/g, "").slice(0, 2), 16) || 0xA1;
        for (const device of devices) device.properties.lastSPIByte = value;
        return 0;
      },
      lcdInit: (address, columns, rows) => {
        const device = findAddress(address) || i2cDevices().find((item) => item.type === "lcd-1602");
        if (!device) { recordBus(`LCD: устройство 0x${Number(address).toString(16)} не найдено`, "warning"); return; }
        bridge.cursor.address = deviceI2CAddress(device);
        bridge.cursor.column = 0; bridge.cursor.row = 0;
        device.properties.displayColumns = Math.max(8, Math.min(32, columns || 16));
        device.properties.displayRows = Math.max(1, Math.min(4, rows || 2));
        applyDisplay(device, Array.from({ length: device.properties.displayRows }, () => ""));
        recordBus(`LCD ${device.properties.displayColumns}×${device.properties.displayRows} инициализирован`);
      },
      lcdSetCursor: (column, row) => {
        bridge.cursor.column = Math.max(0, Math.min(31, column));
        bridge.cursor.row = Math.max(0, Math.min(3, row));
      },
      lcdPrint: (text) => {
        const device = i2cDevices().find((item) => item.type === "lcd-1602" &&
          (bridge.cursor.address === null || deviceI2CAddress(item) === bridge.cursor.address));
        if (!device) { recordBus("LCD PRINT: LCD 1602 не подключён", "warning"); return; }
        const rows = Number(device.properties.displayRows) || 2;
        const columns = Number(device.properties.displayColumns) || 16;
        const lines = (device.properties.displayLines || Array(rows).fill("")).slice(0, rows);
        while (lines.length < rows) lines.push("");
        const row = Math.min(bridge.cursor.row, rows - 1);
        const prefix = (lines[row] || "").padEnd(columns, " ").slice(0, bridge.cursor.column);
        const merged = `${prefix}${String(text)}`.slice(0, columns).padEnd(columns, " ");
        lines[row] = merged;
        applyDisplay(device, lines);
        bridge.cursor.column = Math.min(columns - 1, bridge.cursor.column + String(text).length);
      },
      lcdClear: () => {
        const device = i2cDevices().find((item) => item.type === "lcd-1602");
        if (device) applyDisplay(device, Array.from({ length: Number(device.properties.displayRows) || 2 }, () => ""));
      },
      oledClear: () => {
        const device = i2cDevices().find((item) => item.type === "oled-128x64");
        if (device) applyDisplay(device, []);
      },
      oledText: (x, y, text) => {
        const device = i2cDevices().find((item) => item.type === "oled-128x64");
        if (!device) { recordBus("OLED: дисплей не подключён по I2C", "warning"); return; }
        const lines = device.properties.displayLines || [];
        lines.push(`(${x},${y}) ${text}`);
        applyDisplay(device, lines.slice(-4));
      }
    };
  }

  _findI2CDevices(controller) {
    const connected = this._connectedTargets(controller, [
      ["A4", "SDA"], ["A5", "SCL"]
    ]);
    return [...connected].filter((component) => ["lcd-1602", "oled-128x64", "i2c-eeprom", "rtc-ds3231", "temperature-sensor"].includes(component.type));
  }

  _findSPIDevices(controller) {
    const connected = this._connectedTargets(controller, [
      ["D10", "CS"], ["D10", "SDA/SS"], ["D11", "MOSI"], ["D12", "MISO"], ["D13", "SCK"]
    ]);
    return [...connected].filter((component) => ["spi-display", "rfid-reader"].includes(component.type));
  }

  _findUARTDevices(controller) {
    const connected = this._connectedTargets(controller, [
      ["D1", "RX"], ["D0", "TX"], // Generic UART terminal (TX/RX labels)
      ["D1", "RXD"], ["D0", "TXD"]  // HC-05 module (TXD/RXD labels)
    ]);
    return [...connected].filter((component) => ["uart-terminal", "bluetooth-hc05", "wifi-esp8266"].includes(component.type));
  }

  _connectedTargets(controller, pairs) {
    const targets = new Set();
    for (const wire of this.graph.wires.values()) {
      const from = this.graph.getPin(wire.fromPinId);
      const to = this.graph.getPin(wire.toPinId);
      if (!from || !to) continue;
      if (from.componentId === controller.id) {
        if (pairs.some(([source, target]) => from.name === source && to.name === target)) {
          const component = this.graph.getComponent(to.componentId);
          if (component) targets.add(component);
        }
      } else if (to.componentId === controller.id) {
        if (pairs.some(([source, target]) => to.name === source && from.name === target)) {
          const component = this.graph.getComponent(from.componentId);
          if (component) targets.add(component);
        }
      }
    }
    return targets;
  }

  _readPulse(controller, pinName, state, timeout) {
    const pin = controller.getPin(pinName);
    if (!pin) return 0;
    for (const wireId of pin.connections) {
      const wire = this.graph.wires.get(wireId);
      if (!wire) continue;
      const otherId = wire.fromPinId === pin.id ? wire.toPinId : wire.fromPinId;
      const other = this.graph.getPin(otherId);
      const component = other ? this.graph.getComponent(other.componentId) : null;
      if (component?.type === "ultrasonic" && state === HIGH) {
        const pulse = Math.round((Number(component.properties.distanceCm) || 0) * 58);
        return Math.min(pulse, Number(timeout) || 1000000);
      }
    }
    return 0;
  }

  tick() {
    this.tickNumber += 1;
    this.busEvents = [];
    const pinStates = new Map();
    const wireStates = new Map();
    const componentStates = new Map();
    const componentDetails = {};
    const diagnostics = [];
    const incomingWireByPin = new Map();

    for (const pin of this.graph.pins.values()) pinStates.set(pin.id, FLOATING);
    for (const wire of this.graph.wires.values()) incomingWireByPin.set(wire.toPinId, wire);
    this._beginTickContext();
    const { order, cyclicComponentIds } = this._topologicalOrder();

    for (const component of order) this._evaluateComponent(component, pinStates, incomingWireByPin, componentStates, componentDetails, diagnostics);

    for (const componentId of cyclicComponentIds) {
      const component = this.graph.getComponent(componentId);
      if (!component) continue;
      component.pins.forEach((pin) => pinStates.set(pin.id, FLOATING));
      componentStates.set(componentId, FLOATING);
    }

    const analogSummary = this._runAnalogPass(pinStates, componentStates, componentDetails, diagnostics);
    this._recordProbes(this.simTime + this.tickInterval / 1000, null, null, "tick-end");
    this._fillInstrumentDetails(componentStates, componentDetails);

    for (const [pinId, state] of pinStates) {
      const pin = this.graph.getPin(pinId);
      if (pin) pin.state = state;
    }

    for (const wire of this.graph.wires.values()) {
      const fromPin = this.graph.getPin(wire.fromPinId);
      const toPin = this.graph.getPin(wire.toPinId);
      const isCyclic = cyclicComponentIds.has(fromPin?.componentId) || cyclicComponentIds.has(toPin?.componentId);
      const state = isCyclic ? FLOATING : (pinStates.get(wire.fromPinId) ?? FLOATING);
      wireStates.set(wire.id, state);
      wire.state = state;
    }

    if (cyclicComponentIds.size) {
      const names = [...cyclicComponentIds].map((id) => this.graph.getComponent(id)?.name || id).join(", ");
      diagnostics.push({ level: "error", message: `Обнаружен цикл комбинационной зависимости: ${names}. Сигналы переведены в FLOATING.` });
    }
    this._collectDiagnostics(pinStates, componentStates, incomingWireByPin, diagnostics, cyclicComponentIds);

    const mcuDebug = Object.fromEntries([...this.microcontrollers].map(([id, vm]) => [id, vm.getDebugSnapshot()]));
    const snapshot = {
      tick: this.tickNumber,
      timestamp: new Date().toISOString(),
      active: true,
      running: this.running,
      pinStates: Object.fromEntries(pinStates),
      wireStates: Object.fromEntries(wireStates),
      componentStates: Object.fromEntries(componentStates),
      componentDetails,
      mcuDebug,
      busEvents: [...this.busEvents],
      analog: analogSummary,
      diagnostics
    };
    this.lastSnapshot = snapshot;
    this.events?.emit("simulation:tick", snapshot);
    return snapshot;
  }

  _evaluateComponent(component, pinStates, incomingWireByPin, componentStates, componentDetails, diagnostics) {
    const inputValue = (pinName) => {
      const pin = component.getPin(pinName);
      if (!pin) return FLOATING;
      const analogVoltage = this.prevAnalog?.pinVoltage.get(pin.id);
      if (analogVoltage !== undefined && !this._ctx.domain.solved.has(component.id)) {
        const scaled = analogVoltage / 5 * 1023;
        pinStates.set(pin.id, scaled);
        return scaled;
      }
      const wire = incomingWireByPin.get(pin.id);
      const value = wire ? (pinStates.get(wire.fromPinId) ?? FLOATING) : FLOATING;
      pinStates.set(pin.id, value);
      return value;
    };
    const setPin = (name, value) => {
      const pin = component.getPin(name);
      if (pin) pinStates.set(pin.id, value);
    };
    const setAllOutputs = (value) => component.pins.forEach((pin) => {
      if (pin.direction === "output" || pin.direction === "inout") pinStates.set(pin.id, value);
    });

    if (LIVE_IC_TYPES.has(component.type)) { this._evaluateLiveIC(component, pinStates, componentStates, componentDetails, diagnostics); return; }
    if (component.type === "power-5v") { setAllOutputs(HIGH); componentStates.set(component.id, HIGH); return; }
    if (component.type === "power-3v3") { setAllOutputs(HIGH); componentStates.set(component.id, "3.3V"); return; }
    if (component.type === "ground") { setAllOutputs(LOW); componentStates.set(component.id, LOW); return; }
    if (["button", "toggle-switch"].includes(component.type)) {
      const state = normalizeState(component.properties?.buttonState, LOW);
      setAllOutputs(state); componentStates.set(component.id, state); return;
    }

    if (ANALOG_SENSOR_TYPES.has(component.type)) {
      const analogByPin = {
        potentiometer: { SIG: Number(component.properties.value) || 0 },
        "temperature-sensor": { AO: scale(Number(component.properties.temperature), -40, 125) },
        photoresistor: { AO: scale(100 - (Number(component.properties.lightLevel) || 0), 0, 100) },
        "humidity-sensor": { AO: scale(Number(component.properties.humidity), 0, 100) },
        "soil-sensor": { AO: scale(100 - (Number(component.properties.moisture) || 0), 0, 100) },
        "gas-sensor": { AO: scale(Number(component.properties.gasLevel), 0, 1000) },
        "sound-sensor": { AO: Number(component.properties.soundLevel) || 0 },
        "pressure-sensor": { AO: scale(Number(component.properties.pressure), 300, 1200) },
        "joystick-module": { VRX: Number(component.properties.xValue) || 512, VRY: Number(component.properties.yValue) || 512 }
      }[component.type] || {};
      for (const [name, value] of Object.entries(analogByPin)) setPin(name, value);
      const digital = sensorDigitalValue(component);
      if (component.getPin("DO")) setPin("DO", digital);
      if (component.getPin("SW")) setPin("SW", component.properties.switchState || LOW);
      const principal = Object.values(analogByPin)[0] ?? digital;
      componentStates.set(component.id, `SENSOR ${principal}`);
      componentDetails[component.id] = { values: analogByPin, digital, properties: { ...component.properties } };
      return;
    }

    if (DIGITAL_SENSOR_TYPES.has(component.type)) {
      const digital = sensorDigitalValue(component);
      if (component.type === "rotary-encoder") {
        const position = Number(component.properties.position) || 0;
        setPin("CLK", Math.abs(position) % 2 ? HIGH : LOW);
        setPin("DT", position % 4 >= 2 || position % 4 <= -2 ? HIGH : LOW);
        setPin("SW", component.properties.switchState || LOW);
      } else {
        setPin("OUT", digital);
      }
      componentStates.set(component.id, digital);
      componentDetails[component.id] = { digital, properties: { ...component.properties } };
      return;
    }

    if (["ultrasonic"].includes(component.type)) {
      const trig = inputValue("TRIG");
      const distance = Number(component.properties.distanceCm) || 0;
      setPin("ECHO", distance < 400 ? HIGH : LOW);
      componentStates.set(component.id, `DIST ${distance} cm`);
      componentDetails[component.id] = { distanceCm: distance, trigger: trig };
      return;
    }

    if (LOGIC_TYPES.has(component.type)) {
      const inputs = component.pins.filter((pin) => pin.direction === "input").map((pin) => inputValue(pin.name));
      const output = resolveLogicGate(component.type, inputs);
      setAllOutputs(output);
      componentStates.set(component.id, output);
      return;
    }

    if (component.type === "led") {
      const anode = inputValue("ANODE");
      const cathode = inputValue("CATHODE");
      const intensity = analogIntensity(anode);
      const state = cathode === LOW && intensity > 0 ? "ON" : resolveLoad(toDigital(anode), toDigital(cathode)) === LOW ? "OFF" : FLOATING;
      componentStates.set(component.id, state);
      componentDetails[component.id] = { intensity, anode, cathode };
      return;
    }

    if (component.type === "rgb-led") {
      const r = analogIntensity(inputValue("R"));
      const g = analogIntensity(inputValue("G"));
      const b = analogIntensity(inputValue("B"));
      inputValue("GND");
      componentStates.set(component.id, r + g + b > 0 ? "RGB ON" : "OFF");
      componentDetails[component.id] = { r, g, b, hex: `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` };
      return;
    }

    if (component.type === "motor") {
      const positive = inputValue("+");
      const negative = inputValue("−");
      let state = resolveMotor(toDigital(positive), toDigital(negative));
      if (typeof positive === "number" && positive > 0 && toDigital(negative) === LOW) state = "FORWARD";
      if (typeof negative === "number" && negative > 0 && toDigital(positive) === LOW) state = "REVERSE";
      componentStates.set(component.id, state);
      componentDetails[component.id] = { positive, negative, speed: Math.max(analogIntensity(positive), analogIntensity(negative)) };
      return;
    }

    if (component.type === "servo") {
      inputValue("VCC"); inputValue("GND");
      const signal = inputValue("SIG");
      const servoPin = component.getPin("SIG");
      const servoWire = servoPin ? incomingWireByPin.get(servoPin.id) : null;
      const servoSource = servoWire ? this.graph.getPin(servoWire.fromPinId) : null;
      const sourceVM = servoSource ? this.microcontrollers.get(servoSource.componentId) : null;
      const outputKind = sourceVM ? sourceVM.getOutputKind(servoSource.name) : "PWM";
      const servoAngle = Math.max(0, Math.min(180, Math.round(typeof signal === "number" ? (outputKind === "SERVO" ? signal : signal / 255 * 180) : 0)));
      componentStates.set(component.id, signal === FLOATING ? "SERVO IDLE" : `SERVO ${servoAngle}°`);
      componentDetails[component.id] = { angle: servoAngle };
      return;
    }

    if (component.type === "buzzer") {
      const positive = inputValue("+"); inputValue("−");
      const frequency = typeof positive === "number" ? positive : positive === HIGH ? 1000 : 0;
      componentStates.set(component.id, frequency > 0 ? `TONE ${Math.round(frequency)}Hz` : "SILENT");
      componentDetails[component.id] = { frequency };
      return;
    }

    if (component.type === "fan") {
      const positive = inputValue("+"); const negative = inputValue("−");
      const speed = negative === LOW ? analogIntensity(positive) : 0;
      componentStates.set(component.id, speed > 0 ? `FAN ${Math.round(speed / 255 * 100)}%` : "FAN STOP");
      componentDetails[component.id] = { speed };
      return;
    }

    if (component.type === "relay-module") {
      inputValue("VCC"); inputValue("GND");
      const control = toDigital(inputValue("IN"));
      const active = component.properties.activeLow ? control === LOW : control === HIGH;
      componentStates.set(component.id, active ? "RELAY ON" : "RELAY OFF");
      return;
    }

    if (component.type === "dc-driver") {
      const enable = inputValue("ENA");
      const input1 = inputValue("IN1");
      const input2 = inputValue("IN2");
      const enabled = toDigital(enable) === HIGH || (typeof enable === "number" && enable > 0);
      const out1 = enabled ? input1 : LOW;
      const out2 = enabled ? input2 : LOW;
      setPin("OUT1", out1);
      setPin("OUT2", out2);
      const state = !enabled ? "DRIVER DISABLED" : toDigital(input1) === HIGH && toDigital(input2) === LOW ? "FORWARD" : toDigital(input1) === LOW && toDigital(input2) === HIGH ? "REVERSE" : "BRAKE/STOP";
      componentStates.set(component.id, state);
      componentDetails[component.id] = { enabled, out1, out2, pwm: typeof enable === "number" ? enable : (enabled ? 255 : 0) };
      return;
    }

    if (component.type === "seven-segment") {
      const segments = ["A", "B", "C", "D", "E", "F", "G"].map((name) => toDigital(inputValue(name)) === HIGH);
      inputValue("GND");
      componentStates.set(component.id, `SEG ${segments.filter(Boolean).length}/7`);
      componentDetails[component.id] = { segments };
      return;
    }

    if (component.type === "neopixel-strip") {
      inputValue("5V"); inputValue("GND");
      const data = inputValue("DIN");
      componentStates.set(component.id, toDigital(data) === HIGH ? `PIXELS ${component.properties.pixelCount || 8}` : "PIXELS IDLE");
      return;
    }

    if (component.type === "uart-terminal") {
      inputValue("RX"); inputValue("TX");
      componentStates.set(component.id, "UART READY");
      componentDetails[component.id] = { baudRate: component.properties.baudRate || 9600, serialText: component.properties.serialText || "" };
      return;
    }

    if (["lcd-1602", "oled-128x64", "i2c-eeprom", "rtc-ds3231"].includes(component.type)) {
      inputValue("VCC"); inputValue("GND"); inputValue("SDA"); inputValue("SCL");
      const lines = component.properties.displayLines || [];
      const hasText = lines.some((line) => String(line).trim());
      componentStates.set(component.id, component.type === "i2c-eeprom" ? "EEPROM READY" : component.type === "rtc-ds3231" ? "RTC READY" : hasText ? "DISPLAY ACTIVE" : "DISPLAY READY");
      componentDetails[component.id] = { lines, address: component.properties.i2cAddress, text: component.properties.displayText || "" };
      return;
    }

    if (component.type === "rfid-reader") {
      component.pins.forEach((pin) => { if (pin.direction === "input") inputValue(pin.name); });
      componentStates.set(component.id, component.properties.cardPresent ? "CARD PRESENT" : "RFID READY");
      componentDetails[component.id] = { cardPresent: Boolean(component.properties.cardPresent), cardId: component.properties.cardId || "" };
      return;
    }

    if (component.type === "bluetooth-hc05" || component.type === "wifi-esp8266") {
      component.pins.forEach((pin) => { if (pin.direction === "input") inputValue(pin.name); });
      componentStates.set(component.id, component.type === "bluetooth-hc05" ? "BT READY" : "WIFI READY");
      return;
    }

    if (component.type === "transistor-npn" || component.type === "mosfet-n") {
      const control = toDigital(inputValue(component.type === "transistor-npn" ? "B" : "G"));
      const active = control === HIGH;
      componentStates.set(component.id, active ? "SWITCH ON" : "SWITCH OFF");
      componentDetails[component.id] = { active };
      for (const pin of component.pins) if (pin.name === "C" || pin.name === "D") pinStates.set(pin.id, active ? HIGH : FLOATING);
      return;
    }

    if (component.type === "diode") {
      const anode = inputValue("ANODE");
      const cathode = inputValue("CATHODE");
      componentStates.set(component.id, toDigital(anode) === HIGH && (toDigital(cathode) === LOW || cathode === FLOATING) ? "FORWARD" : "BLOCKED");
      return;
    }

    if (MICROCONTROLLER_TYPES.has(component.type)) {
      const board = getBoard(component.type);
      for (const pin of component.pins) {
        if (incomingWireByPin.has(pin.id)) inputValue(pin.name);
        else if (board.isGpio(pin.name)) {
          const av = this.prevAnalog?.pinVoltage.get(pin.id);
          if (av !== undefined && this.microcontrollers.get(component.id)?.getMode(pin.name) !== "OUTPUT") pinStates.set(pin.id, av / board.vdd * 1023);
        }
      }
      for (const name of Object.keys(board.powerOut)) setPin(name, HIGH);
      for (const name of board.ground) setPin(name, LOW);
      const vm = this.microcontrollers.get(component.id);
      if (!vm) {
        component.pins.filter((pin) => board.isGpio(pin.name)).forEach((pin) => pinStates.set(pin.id, FLOATING));
        componentStates.set(component.id, "NO_FIRMWARE");
        return;
      }
      const readDigital = (pinName) => {
        const pin = component.getPin(pinName);
        if (!pin) return FLOATING;
        if (this._ctx.liveRoots.has(this._ctx.netMap.find(pin.id))) return this._ctx.live.level(pin.id);
        let state = pinStates.get(pin.id) ?? FLOATING;
        if (state === FLOATING && vm.getMode(pinName) === "INPUT_PULLUP") return HIGH;
        return toDigital(state);
      };
      const readAnalog = (pinName) => {
        const pin = component.getPin(pinName);
        if (!pin) return 0;
        if (this._ctx.liveRoots.has(this._ctx.netMap.find(pin.id))) return this._ctx.live.level(pin.id) === HIGH ? 1023 : 0;
        const state = pinStates.get(pin.id) ?? FLOATING;
        if (typeof state === "number") return state <= 255 && vm.getMode(pinName) === "OUTPUT" ? state / 255 * 1023 : state;
        return state === HIGH ? 1023 : 0;
      };
      const runtimeState = vm.tick(this.tickInterval, readDigital, readAnalog);
      for (const pin of component.pins) {
        if (!board.isGpio(pin.name)) continue;
        const mode = vm.getMode(pin.name);
        if (mode === "OUTPUT") pinStates.set(pin.id, vm.getOutput(pin.name));
        else if (mode === "INPUT_PULLUP" && (pinStates.get(pin.id) ?? FLOATING) === FLOATING) pinStates.set(pin.id, HIGH);
      }
      componentStates.set(component.id, vm.error ? "ERROR" : runtimeState);
      componentDetails[component.id] = vm.getDebugSnapshot();
      if (vm.error) diagnostics.push({ level: "error", message: `${component.name}: ${vm.error}` });
      return;
    }

    // Универсальная обработка нераспознанных модулей: читаем все входы, чтобы не скрывать FLOATING.
    component.pins.forEach((pin) => { if (pin.direction === "input") inputValue(pin.name); });
    componentStates.set(component.id, "READY");
  }

  _topologicalOrder() {
    const indegree = new Map([...this.graph.components.keys()].map((id) => [id, 0]));
    const adjacency = new Map([...this.graph.components.keys()].map((id) => [id, []]));
    for (const wire of this.graph.wires.values()) {
      const fromPin = this.graph.getPin(wire.fromPinId);
      const toPin = this.graph.getPin(wire.toPinId);
      const from = fromPin?.componentId;
      const to = toPin?.componentId;
      if (!indegree.has(from) || !indegree.has(to)) continue;
      const source = this.graph.getComponent(from);
      const target = this.graph.getComponent(to);
      const peripheralReturn = (["rfid-reader", "spi-display", "uart-terminal", "bluetooth-hc05", "wifi-esp8266", "ultrasonic"].includes(source?.type) || LIVE_IC_TYPES.has(source?.type)) && MICROCONTROLLER_TYPES.has(target?.type);
      // Провода, чьи концы относятся к SPICE-узлам или приборам, не образуют направленных цифровых зависимостей.
      const netOnly = (c) => NET_ONLY_TYPES.has(c?.type) || PROBE_TYPES.has(c?.type) || c?.type === "keypad-4x4" || this._ctx?.domain.solved.has(c?.id);
      if (netOnly(source) || netOnly(target)) continue;
      // Возвратные MISO/TX линии интерфейсных шин — не комбинационная петля: ответ
      // обрабатывается соответствующим адаптером MCU после запуска контроллера.
      if (peripheralReturn) continue;
      adjacency.get(from).push(to);
      indegree.set(to, indegree.get(to) + 1);
    }
    const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
    const order = [];
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      const component = this.graph.getComponent(id);
      if (component) order.push(component);
      for (const nextId of adjacency.get(id) || []) {
        const nextDegree = indegree.get(nextId) - 1;
        indegree.set(nextId, nextDegree);
        if (nextDegree === 0) queue.push(nextId);
      }
    }
    const orderedIds = new Set(order.map((component) => component.id));
    const cyclicComponentIds = new Set([...this.graph.components.keys()].filter((id) => !orderedIds.has(id)));
    return { order, cyclicComponentIds };
  }

  _collectDiagnostics(pinStates, componentStates, incomingWireByPin, diagnostics, cyclicIds) {
    for (const component of this.graph.components.values()) {
      if (cyclicIds.has(component.id)) continue;
      if (MICROCONTROLLER_TYPES.has(component.type) && componentStates.get(component.id) === "NO_FIRMWARE") {
        diagnostics.push({ level: "warning", message: `${component.name}: прошивка не загружена. Откройте редактор кода и загрузите программу.` });
      } else if (LOGIC_TYPES.has(component.type)) {
        for (const pin of component.pins.filter((item) => item.direction === "input")) {
          if ((pinStates.get(pin.id) ?? FLOATING) === FLOATING) diagnostics.push({ level: "warning", message: `${component.name}: вход ${pin.name} имеет состояние FLOATING.` });
        }
      } else if (["led", "motor", "servo", "buzzer"].includes(component.type) && !this._ctx?.domain.solved.has(component.id)) {
        for (const pin of component.pins.filter((item) => item.direction === "input")) {
          if (!incomingWireByPin.has(pin.id)) diagnostics.push({ level: "warning", message: `${component.name}: контакт ${pin.name} не подключён.` });
        }
      }
    }
  }

  // ======== Контекст такта, живые ИС, SPICE-проход, приборы ========

  _beginTickContext() {
    this.simTime = (this.tickNumber - 1) * this.tickInterval / 1000;
    const links = [];
    for (const component of this.graph.components.values()) {
      if (component.type === "keypad-4x4") {
        for (const [r, c] of Keypad4x4.parse(component.properties?.pressedKeys)) {
          const a = component.getPin(r), b = component.getPin(c);
          if (a && b) links.push([a.id, b.id]);
        }
      }
    }
    const netMap = new NetMap(this.graph, links);
    const liveICs = [...this.graph.components.values()].filter((component) => LIVE_IC_TYPES.has(component.type) && component.type !== "keypad-4x4");
    const liveRoots = new Set();
    for (const component of this.graph.components.values()) {
      if (LIVE_IC_TYPES.has(component.type)) for (const pin of component.pins) liveRoots.add(netMap.find(pin.id));
    }
    const live = new LiveNets(this.graph, netMap, (pin) => this._digitalDrive(pin));
    this._ctx = { netMap, live, liveICs, liveRoots, domain: analyzeAnalogDomain(this.graph, netMap), links };
    for (const id of [...this.icModels.keys()]) if (!this.graph.components.has(id)) this.icModels.delete(id);
    for (const component of liveICs) if (!this.icModels.has(component.id)) this.icModels.set(component.id, createICModel(component.type));
    this._propagateLive(this.simTime * 1000);
  }

  _digitalDrive(pin) {
    const component = this.graph.getComponent(pin.componentId);
    if (!component) return null;
    const type = component.type;
    if (MICROCONTROLLER_TYPES.has(type)) {
      const board = getBoard(type);
      if (pin.name in board.powerOut) return { level: HIGH, strength: 2 };
      if (board.isGround(pin.name)) return { level: LOW, strength: 2 };
      const vm = this.microcontrollers.get(component.id);
      if (!vm || !board.isGpio(pin.name)) return null;
      const mode = vm.getMode(pin.name);
      if (mode === "OUTPUT") {
        const out = vm.getOutput(pin.name);
        if (out === HIGH || out === LOW) return { level: out, strength: 2 };
        if (typeof out === "number") return { level: out >= 128 ? HIGH : LOW, strength: 2 };
        return null;
      }
      return mode === "INPUT_PULLUP" ? { level: HIGH, strength: 1 } : null;
    }
    if (type === "power-5v" || type === "power-3v3") return { level: HIGH, strength: 2 };
    if (type === "ground") return { level: LOW, strength: 2 };
    if (type === "button" || type === "toggle-switch") return { level: normalizeState(component.properties?.buttonState, LOW), strength: 2 };
    if (pin.direction !== "output") return null;
    if (LIVE_IC_TYPES.has(type)) {
      const out = this.icModels.get(component.id)?.outputs?.()[pin.name];
      return out === HIGH || out === LOW ? { level: out, strength: 2 } : null;
    }
    const previous = this.lastSnapshot?.pinStates?.[pin.id];
    if (previous === HIGH || previous === LOW) return { level: previous, strength: 2 };
    if (typeof previous === "number") return { level: previous >= 512 ? HIGH : LOW, strength: 2 };
    return null;
  }

  _updateIC(component, timeMs) {
    const model = this.icModels.get(component.id);
    if (!model) return false;
    const inputs = {};
    for (const pin of component.pins) {
      if (pin.direction === "input" || component.type === "seven-segment-4digit") inputs[pin.name] = this._ctx.live.level(pin.id);
    }
    const before = JSON.stringify(model.outputs?.() ?? model.display?.(timeMs) ?? "");
    model.update(inputs, timeMs);
    const after = JSON.stringify(model.outputs?.() ?? model.display?.(timeMs) ?? "");
    return before !== after;
  }

  _propagateLive(timeMs) {
    const ics = this._ctx?.liveICs;
    if (!ics?.length) return;
    for (let pass = 0; pass < 4; pass += 1) {
      let changed = false;
      for (const component of ics) if (this._updateIC(component, timeMs)) changed = true;
      if (!changed) break;
    }
  }

  _onMcuPinChange(controller) {
    if (!this._ctx) return;
    const vm = this.microcontrollers.get(controller.id);
    if (!vm) return;
    const offsetMs = vm.elapsedMs - vm.tickStartMs;
    this._propagateLive(this.simTime * 1000 + offsetMs);
    this._recordProbes(this.simTime + offsetMs / 1000, null, null, "event");
  }

  _evaluateLiveIC(component, pinStates, componentStates, componentDetails, diagnostics) {
    if (component.type === "keypad-4x4") {
      const keys = String(component.properties?.pressedKeys || "").trim();
      componentStates.set(component.id, keys ? `KEYS ${keys}` : "KEYPAD");
      componentDetails[component.id] = { runtimeText: keys ? `НАЖАТО: ${keys}` : "КЛАВИШИ ОТПУЩЕНЫ", pressedKeys: keys };
      return;
    }
    const endMs = this.simTime * 1000 + this.tickInterval;
    this._updateIC(component, endMs);
    const model = this.icModels.get(component.id);
    if (!model) return;
    const outputs = model.outputs?.() ?? {};
    for (const pin of component.pins) if (pin.name in outputs) pinStates.set(pin.id, outputs[pin.name]);
    for (const warning of model.warnings || []) diagnostics.push({ level: "warning", message: `${component.name}: ${warning}` });
    if (component.type === "ic-74hc595") {
      componentStates.set(component.id, model.oe ? "OUTPUTS Z" : `Q=${model.value.toString(2).padStart(8, "0")}`);
      componentDetails[component.id] = { runtimeText: `Q7..Q0 = ${model.value.toString(2).padStart(8, "0")} (0x${model.value.toString(16).toUpperCase().padStart(2, "0")})`, shift: model.shift.map(Number), storage: model.storage.map(Number) };
    } else if (component.type === "shift-register-74hc165") {
      const value = model.reg.reduce((acc, bit, index) => acc | (bit ? 1 << index : 0), 0);
      componentStates.set(component.id, `REG=${value.toString(2).padStart(8, "0")}`);
      componentDetails[component.id] = { runtimeText: `REG = ${value.toString(2).padStart(8, "0")} · Q7=${model.reg[7] ? 1 : 0}`, register: model.reg.map(Number) };
    } else if (component.type === "ic-max7219") {
      const masks = model.display();
      componentStates.set(component.id, model.shutdown ? "SHUTDOWN" : "DISPLAY ACTIVE");
      componentDetails[component.id] = { sevenSegment: masks, runtimeText: model.shutdown ? "SHUTDOWN" : model.text(), lines: [model.text()], intensity: model.intensity, frames: model.frames };
    } else if (component.type === "bcd-7seg-decoder") {
      componentStates.set(component.id, model.blank ? "BLANK" : `BCD ${model.latched}`);
      componentDetails[component.id] = { runtimeText: model.blank ? "ПОГАШЕН" : `КОД ${model.latched}` };
    } else if (component.type === "seven-segment-4digit") {
      const masks = model.display(endMs);
      componentStates.set(component.id, masks.some(Boolean) ? "DISPLAY ACTIVE" : "DISPLAY READY");
      componentDetails[component.id] = { sevenSegmentDigits: masks, runtimeText: "МУЛЬТИПЛЕКС 4×7" };
    }
  }

  /** Частотный анализ (.AC) текущей схемы: источником служит первый генератор сигналов (или источник напряжения). */
  runAcAnalysis({ outputRoot, fStart = 1, fStop = 1e6, pointsPerDecade = 30 } = {}) {
    if (!this._ctx) this._beginTickContext();
    const { netMap, domain } = this._ctx;
    if (domain.solved.size === 0) throw new Error("В схеме нет аналоговых элементов.");
    const pinStates = new Map();
    const built = this.bridge.buildCircuit({ graph: this.graph, netMap, domain, getDrive: (pin, component) => this._analogDrive(pin, component, pinStates) });
    const source = [...this.graph.components.values()].find((c) => domain.solved.has(c.id) && c.type === "signal-generator")
      || [...this.graph.components.values()].find((c) => domain.solved.has(c.id) && c.type === "voltage-source");
    if (!source) throw new Error("Для AC-анализа добавьте генератор сигналов или источник напряжения.");
    const node = built.circuit.nodeNames.get(`n${outputRoot}`);
    if (node === undefined) throw new Error("Выберите аналоговый узел для измерения.");
    const sweep = acSweep(built.circuit, { sourceId: source.id, fStart, fStop, pointsPerDecade });
    return { source: source.name, freqs: sweep.map((r) => r.f), db: sweep.map((r) => r.nodes.get(node)?.db ?? -360), phase: sweep.map((r) => r.nodes.get(node)?.phase ?? 0) };
  }

  _analogDrive(pin, component, pinStates) {
    const type = component.type;
    if (type === "power-5v") return { v: 5, r: 0.01 };
    if (type === "power-3v3") return { v: 3.3, r: 0.01 };
    if (MICROCONTROLLER_TYPES.has(type)) {
      const board = getBoard(type);
      if (pin.name in board.powerOut) return { v: board.powerOut[pin.name], r: 0.2 };
      const vm = this.microcontrollers.get(component.id);
      if (!vm || !board.isGpio(pin.name)) return null;
      const mode = vm.getMode(pin.name);
      if (mode === "INPUT_PULLUP") return { v: board.vdd, r: board.pullupOhms };
      if (mode !== "OUTPUT") return null;
      const kind = vm.getOutputKind(pin.name);
      const out = vm.getOutput(pin.name);
      if (kind === "PWM" && typeof out === "number") {
        const freq = vm.getPwmFrequency(pin.name) ?? (pin.name === "D5" || pin.name === "D6" ? 980 : 490);
        return { v: out / 255 * board.vdd, r: board.rout, wave: out <= 0 || out >= 255 ? undefined : { kind: "pulse", freq, duty: out / 255, high: board.vdd, low: 0 } };
      }
      if (kind === "TONE" && typeof out === "number") return out > 0 ? { v: board.vdd / 2, r: board.rout, wave: { kind: "pulse", freq: out, duty: 0.5, high: board.vdd, low: 0 } } : { v: 0, r: board.rout };
      if (out === HIGH || out === LOW) {
        const duty = vm.getTickEdges(pin.name) > 0 ? vm.getTickDuty(pin.name) : null;
        return { v: (duty ?? (out === HIGH ? 1 : 0)) * board.vdd, r: board.rout };
      }
      return null;
    }
    if (type === "button" || type === "toggle-switch") return { v: normalizeState(component.properties?.buttonState, LOW) === HIGH ? 5 : 0, r: 1 };
    if (pin.direction !== "output") return null;
    const state = pinStates.get(pin.id);
    if (state === HIGH) return { v: 5, r: 50 };
    if (state === LOW) return { v: 0, r: 50 };
    if (typeof state === "number") return ANALOG_SENSOR_TYPES.has(type) ? { v: state / 1023 * 5, r: 1000 } : { v: state >= 512 ? 5 : 0, r: 50 };
    return null;
  }

  _runAnalogPass(pinStates, componentStates, componentDetails, diagnostics) {
    const { domain, netMap } = this._ctx;
    if (!this.analogEnabled || domain.solved.size === 0) { this.prevAnalog = null; return { active: false }; }
    const result = this.bridge.solve({
      graph: this.graph, netMap, domain, dtSeconds: this.tickInterval / 1000,
      getDrive: (pin, component) => this._analogDrive(pin, component, pinStates),
      onSample: (t, nodeV, built) => this._recordProbes(t, nodeV, built, "analog")
    });
    this.prevAnalog = result;
    for (const [pinId, volts] of result.pinVoltage) pinStates.set(pinId, volts >= 2.5 ? HIGH : LOW);

    const cur = (id, index = 0) => result.currents.get(id)?.[index] ?? 0;
    const v = (component, pinName) => result.pinVoltage.get(component.getPin(pinName)?.id) ?? 0;
    const mA = (amps) => `${(amps * 1000).toFixed(Math.abs(amps) < 0.01 ? 2 : 1)} мА`;
    for (const component of this.graph.components.values()) {
      if (!domain.solved.has(component.id)) continue;
      const id = component.id;
      let state = "READY", details = {};
      switch (component.type) {
        case "led": {
          const i = cur(id), intensity = Math.max(0, Math.min(255, Math.round(i / 0.02 * 255)));
          state = i > 3e-4 ? "ON" : "OFF";
          details = { intensity, currentA: i, runtimeText: `${mA(i)} · ${(v(component, "ANODE") - v(component, "CATHODE")).toFixed(2)} В` };
          if (i > 0.03) diagnostics.push({ level: "warning", message: `${component.name}: ток ${mA(i)} превышает безопасные 20–30 мА — добавьте токоограничивающий резистор.` });
          break;
        }
        case "rgb-led": {
          const ch = ["R", "G", "B"].map((_, index) => Math.max(0, Math.min(255, Math.round(cur(id, index) / 0.02 * 255))));
          state = ch.some((x) => x > 5) ? "RGB ON" : "OFF";
          details = { r: ch[0], g: ch[1], b: ch[2], hex: `#${ch.map((x) => x.toString(16).padStart(2, "0")).join("")}` };
          break;
        }
        case "seven-segment": {
          const segments = ["A", "B", "C", "D", "E", "F", "G"].map((_, index) => cur(id, index) > 5e-4);
          state = `SEG ${segments.filter(Boolean).length}/7`; details = { segments };
          break;
        }
        case "motor": {
          const i = cur(id, 0), speed = Math.max(0, Math.min(255, Math.round(Math.abs(i) / (5 / 15) * 255)));
          state = i > 0.02 ? "FORWARD" : i < -0.02 ? "REVERSE" : "OFF";
          details = { speed, currentA: i, runtimeText: `${mA(i)}` };
          break;
        }
        case "fan": { const i = cur(id), speed = Math.max(0, Math.min(255, Math.round(i / (5 / 35) * 255))); state = speed > 5 ? `FAN ${Math.round(speed / 255 * 100)}%` : "FAN STOP"; details = { speed, currentA: i }; break; }
        case "buzzer": { const i = cur(id); state = Math.abs(i) > 0.002 ? "TONE 1000Hz" : "SILENT"; details = { frequency: Math.abs(i) > 0.002 ? 1000 : 0 }; break; }
        case "potentiometer": { const w = v(component, "SIG"); state = `WIPER ${w.toFixed(2)}V`; details = { values: { SIG: Math.round(w / 5 * 1023) }, runtimeText: `SIG = ${w.toFixed(2)} В` }; break; }
        case "resistor": {
          const i = cur(id), drop = v(component, "A") - v(component, "B"), p = Math.abs(i * drop);
          state = "RESISTOR"; details = { currentA: i, dropV: drop, powerW: p, runtimeText: `${drop.toFixed(3)} В · ${mA(i)}` };
          if (p > 0.25) diagnostics.push({ level: "warning", message: `${component.name}: рассеиваемая мощность ${(p * 1000).toFixed(0)} мВт больше 250 мВт.` });
          break;
        }
        case "capacitor": { const drop = v(component, "A") - v(component, "B"); state = "CAPACITOR"; details = { dropV: drop, runtimeText: `U = ${drop.toFixed(3)} В · ${mA(cur(id))}` }; break; }
        case "inductor": { state = "INDUCTOR"; details = { runtimeText: `I = ${mA(cur(id))}` }; break; }
        case "diode": case "zener-diode": {
          const i = cur(id), drop = v(component, "ANODE") - v(component, "CATHODE");
          state = i > 1e-4 ? "FORWARD" : i < -1e-4 ? "BREAKDOWN" : "BLOCKED";
          details = { runtimeText: `${drop.toFixed(2)} В · ${mA(i)}` };
          break;
        }
        case "transistor-npn": case "transistor-pnp": {
          const ic = cur(id), vce = Math.abs(v(component, "C") - v(component, "E")), vbe = Math.abs(v(component, "B") - v(component, "E"));
          const mode = Math.abs(ic) < 1e-5 ? "CUTOFF" : vce < 0.35 ? "SATURATION" : "ACTIVE";
          state = mode; details = { runtimeText: `${mode} · Ic ${mA(ic)} · Vce ${vce.toFixed(2)} В · Vbe ${vbe.toFixed(2)} В` };
          break;
        }
        case "mosfet-n": case "mosfet-p": {
          const id_ = cur(id), vds = Math.abs(v(component, "D") - v(component, "S"));
          state = Math.abs(id_) < 1e-5 ? "CUTOFF" : "CONDUCTING"; details = { runtimeText: `Id ${mA(id_)} · Vds ${vds.toFixed(2)} В` };
          break;
        }
        case "voltage-source": state = "SOURCE"; details = { runtimeText: `${component.properties?.voltage ?? 9} В · ${mA(-cur(id))}` }; break;
        case "signal-generator": state = "GENERATOR"; details = { runtimeText: `${component.properties?.waveform || "sine"} · ${component.properties?.frequency ?? 50} Гц` }; break;
        case "switch-spst": { const closed = component.properties?.closed === true || component.properties?.closed === "true"; state = closed ? "CLOSED" : "OPEN"; details = { runtimeText: closed ? "ЗАМКНУТ" : "РАЗОМКНУТ" }; break; }
        case "gate-and": case "gate-or": case "gate-nand": case "gate-nor": case "gate-xor": case "gate-xnor": case "gate-not": case "buffer-gate": {
          const out = v(component, "OUT");
          state = out >= 2.5 ? "HIGH" : "LOW"; details = { analog: true, runtimeText: `OUT = ${out.toFixed(2)} В (без задержки такта)` };
          break;
        }
        case "ic-555": {
          const out = v(component, "OUT"), vcc = v(component, "VCC") - v(component, "GND");
          state = out > vcc / 2 ? "OUT HIGH" : "OUT LOW";
          details = { runtimeText: `${state} · Vcc ${vcc.toFixed(1)} В · DIS ${v(component, "DIS").toFixed(2)} В` };
          break;
        }
        case "op-amp": {
          const out = v(component, "OUT"), vd = v(component, "IN+") - v(component, "IN−");
          const hiRail = Number(component.properties?.supplyHigh ?? 5), loRail = Number(component.properties?.supplyLow ?? 0);
          state = out > hiRail - 0.15 ? "SATURATED +" : out < loRail + 0.15 ? "SATURATED −" : "LINEAR";
          details = { runtimeText: `Uвых ${out.toFixed(3)} В · Uд ${(vd * 1000).toFixed(2)} мВ` };
          break;
        }
        case "ammeter": { const i = cur(id); state = "AMMETER"; details = { reading: i, runtimeText: `${mA(i)}` }; break; }
        default: break;
      }
      componentStates.set(id, state);
      componentDetails[id] = { analog: true, ...details };
    }

    for (const [pinId, amps] of result.driveCurrents) {
      const pin = this.graph.getPin(pinId), component = pin && this.graph.getComponent(pin.componentId);
      const board = component && getBoard(component.type);
      if (board && board.isGpio(pin.name) && Math.abs(amps) > board.maxPinMa / 1000) {
        diagnostics.push({ level: "error", message: `${component.name}: пин ${pin.name} отдаёт ${mA(amps)} — предел платы ${board.maxPinMa} мА. Добавьте резистор или транзистор.` });
      }
    }
    for (const component of this.graph.components.values()) {
      const board = getBoard(component.type);
      if (!board || board.vdd > 4) continue;
      for (const pin of component.pins) {
        const volts = result.pinVoltage.get(pin.id);
        if (board.isGpio(pin.name) && volts !== undefined && volts > board.vdd + 0.5) {
          diagnostics.push({ level: "error", message: `${component.name}: на пин ${pin.name} подано ${volts.toFixed(2)} В, а плата ${board.vdd} В-логики (вход не 5 В-толерантный). Нужен делитель или преобразователь уровней.` });
        }
      }
    }
    for (const warning of result.warnings) diagnostics.push({ level: "warning", message: `SPICE: ${warning}` });
    if (result.nonConverged > 0) diagnostics.push({ level: "warning", message: `SPICE: ${result.nonConverged} шаг(ов) без сходимости — результат приблизителен.` });

    const nets = [];
    const seen = new Set();
    for (const [pinId, volts] of result.pinVoltage) {
      const root = netMap.find(pinId);
      if (seen.has(root)) continue;
      seen.add(root);
      const names = (netMap.groups.get(root) || []).slice(0, 4).map((id) => id.replace(/^[^:]*:/, "")).join(", ");
      nets.push({ id: root, voltage: Number(volts.toFixed(4)), pins: names, ground: domain.groundRoots.has(root) });
    }
    return {
      active: true, time: Number(result.time.toFixed(6)), steps: result.steps, iterations: result.iterations, nonConverged: result.nonConverged,
      pinVoltages: Object.fromEntries([...result.pinVoltage].map(([id, volts]) => [id, Number(volts.toFixed(4))])), nets
    };
  }

  /** Напряжение пина: решение SPICE для аналоговых узлов, иначе логический уровень (HIGH = 5 В). */
  _netVoltage(pin, nodeV, built) {
    const { netMap, domain, live } = this._ctx;
    const root = netMap.find(pin.id);
    if (domain.groundRoots.has(root)) return 0;
    if (nodeV && built && domain.analogRoots.has(root)) return nodeV(built.nodeOfPin(pin));
    if (!nodeV && this.prevAnalog && domain.analogRoots.has(root)) return this.prevAnalog.pinVoltage.get(pin.id) ?? 0;
    return live.level(pin.id) === HIGH ? 5 : 0;
  }

  _recordProbes(t, nodeV, built, source) {
    if (!this._ctx) return;
    for (const component of this._ctx.domain.probes) {
      if (component.type === "voltmeter") continue;
      const reference = component.getPin("GND");
      const channels = component.type === "oscilloscope" ? ["CH1", "CH2", "CH3", "CH4"] : ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"];
      if (!this.probes.has(component.id)) this.probes.set(component.id, new Map());
      const store = this.probes.get(component.id);
      for (const name of channels) {
        const pin = component.getPin(name);
        if (!pin || pin.connections.size === 0) continue;
        const analogNet = this._ctx.domain.analogRoots.has(this._ctx.netMap.find(pin.id));
        if (source === "event" && analogNet) continue;   // аналоговые узлы пишет SPICE-проход
        if (source === "analog" && !analogNet) continue; // цифровые узлы пишут события
        const volts = this._netVoltage(pin, nodeV, built) - (reference && reference.connections.size ? this._netVoltage(reference, nodeV, built) : 0);
        if (!store.has(name)) store.set(name, []);
        const samples = store.get(name);
        const last = samples[samples.length - 1];
        const minGap = this.tickInterval / 1000 / 1500;
        if (last && source === "analog" && t - last.t < minGap && Math.abs(last.v - volts) < 0.02) continue;
        if (last && source !== "analog" && Math.abs(last.v - volts) < 1e-6 && t - last.t < this.tickInterval / 1000) continue;
        samples.push({ t, v: volts });
        if (samples.length > 6000) samples.splice(0, samples.length - 5000);
      }
    }
  }

  _fillInstrumentDetails(componentStates, componentDetails) {
    if (!this._ctx) return;
    for (const component of this._ctx.domain.probes) {
      if (component.type === "voltmeter") {
        const plus = component.getPin("+"), minus = component.getPin("−");
        const volts = this._netVoltage(plus) - this._netVoltage(minus);
        componentStates.set(component.id, "VOLTMETER");
        componentDetails[component.id] = { reading: volts, runtimeText: `${volts.toFixed(3)} В` };
        continue;
      }
      const store = this.probes.get(component.id) || new Map();
      const windowS = (Number(component.properties?.timePerDivMs) || 100) * 10 / 1000;
      const waveforms = {};
      let tEnd = 0;
      for (const samples of store.values()) if (samples.length) tEnd = Math.max(tEnd, samples[samples.length - 1].t);
      for (const [name, samples] of store) {
        const sorted = [...samples].sort((a, b) => a.t - b.t).filter((sample) => sample.t >= tEnd - windowS - 0.01);
        const stride = Math.max(1, Math.ceil(sorted.length / 700));
        waveforms[name] = sorted.filter((_, index) => index % stride === 0 || index === sorted.length - 1).map((sample) => [sample.t, Number(sample.v.toFixed(4))]);
      }
      componentStates.set(component.id, component.type === "oscilloscope" ? "SCOPE" : "LOGIC");
      componentDetails[component.id] = {
        waveforms, tEnd, windowS, voltsPerDiv: Number(component.properties?.voltsPerDiv) || 1,
        runtimeText: component.type === "oscilloscope" ? `${Number(component.properties?.timePerDivMs) || 100} мс/дел · ${Number(component.properties?.voltsPerDiv) || 1} В/дел` : `${Object.keys(waveforms).length} каналов`
      };
    }
  }

  _createStoppedSnapshot() {
    const pinStates = {}, wireStates = {}, componentStates = {};
    for (const pin of this.graph.pins.values()) { pinStates[pin.id] = FLOATING; pin.state = FLOATING; }
    for (const wire of this.graph.wires.values()) { wireStates[wire.id] = FLOATING; wire.state = FLOATING; }
    for (const component of this.graph.components.values()) componentStates[component.id] = "STOPPED";
    return { tick: this.tickNumber, timestamp: new Date().toISOString(), active: false, pinStates, wireStates, componentStates, componentDetails: {}, mcuDebug: {}, busEvents: [], diagnostics: [] };
  }

  destroy() { if (this.running || this.timerId !== null) this.stop(); }
}

function createICModel(type) {
  switch (type) {
    case "ic-74hc595": return new Shift595();
    case "shift-register-74hc165": return new Shift165();
    case "ic-max7219": return new Max7219();
    case "bcd-7seg-decoder": return new Bcd7Seg();
    case "seven-segment-4digit": return new SevenSeg4Digit();
    default: return null;
  }
}

export function resolveLogicGate(type, values) {
  const inputs = Array.isArray(values) ? values.map(toDigital) : [];
  if (type === "gate-not" || type === "buffer-gate") {
    if (!inputs.length || inputs[0] === FLOATING) return FLOATING;
    return type === "gate-not" ? (inputs[0] === HIGH ? LOW : HIGH) : inputs[0];
  }
  if (!inputs.length) return FLOATING;
  let result;
  if (["gate-and", "gate-nand"].includes(type)) {
    result = inputs.includes(LOW) ? LOW : inputs.every((value) => value === HIGH) ? HIGH : FLOATING;
    return type === "gate-nand" ? invert(result) : result;
  }
  if (["gate-or", "gate-nor"].includes(type)) {
    result = inputs.includes(HIGH) ? HIGH : inputs.every((value) => value === LOW) ? LOW : FLOATING;
    return type === "gate-nor" ? invert(result) : result;
  }
  if (["gate-xor", "gate-xnor"].includes(type)) {
    if (inputs.includes(FLOATING)) return FLOATING;
    result = inputs.filter((value) => value === HIGH).length % 2 ? HIGH : LOW;
    return type === "gate-xnor" ? invert(result) : result;
  }
  return FLOATING;
}

function invert(value) { return value === HIGH ? LOW : value === LOW ? HIGH : FLOATING; }
function toDigital(value) {
  if (value === HIGH || value === LOW || value === FLOATING) return value;
  if (typeof value === "number") return value >= 512 ? HIGH : LOW;
  return FLOATING;
}
function normalizeState(value, fallback = FLOATING) { return value === HIGH || value === LOW || value === FLOATING ? value : fallback; }
function analogIntensity(value) {
  if (value === HIGH) return 255;
  if (value === LOW || value === FLOATING || value === null || value === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return number > 255 ? Math.max(0, Math.min(255, number / 1023 * 255)) : Math.max(0, Math.min(255, number));
}
function resolveLoad(anode, cathode) {
  if (anode === HIGH && cathode === LOW) return HIGH;
  if (anode === LOW || cathode === HIGH) return LOW;
  return FLOATING;
}
function resolveMotor(positive, negative) {
  if (positive === HIGH && negative === LOW) return "FORWARD";
  if (positive === LOW && negative === HIGH) return "REVERSE";
  if (positive === LOW && negative === LOW) return "OFF";
  if (positive === HIGH && negative === HIGH) return "OFF";
  return FLOATING;
}
function scale(value, min, max) { return Math.round(Math.max(0, Math.min(1023, (Number(value) - min) / (max - min) * 1023))); }
function deviceI2CAddress(component) {
  const defaults = { "lcd-1602": 0x27, "oled-128x64": 0x3C, "i2c-eeprom": 0x50, "rtc-ds3231": 0x68 };
  return Number(component.properties?.i2cAddress ?? defaults[component.type] ?? 0);
}
function sensorDigitalValue(component) {
  const p = component.properties || {};
  if (component.type === "gas-sensor") return (Number(p.gasLevel) || 0) >= (Number(p.threshold) || 0) ? HIGH : LOW;
  if (component.type === "sound-sensor") return (Number(p.soundLevel) || 0) >= (Number(p.threshold) || 0) ? HIGH : LOW;
  if (component.type === "joystick-module") return p.switchState || LOW;
  if (component.type === "pir-sensor") return p.motion ? HIGH : LOW;
  if (component.type === "ir-obstacle") return p.obstacle ? HIGH : LOW;
  if (component.type === "reed-switch") return p.closed ? HIGH : LOW;
  if (component.type === "tilt-switch") return p.tilted ? HIGH : LOW;
  if (component.type === "rotary-encoder") return p.switchState || LOW;
  return LOW;
}

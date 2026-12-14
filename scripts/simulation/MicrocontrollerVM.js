import { getBoard } from "../../data/boards.js";
import { FirmwareInterpreter } from "../compiler/Interpreter.js";
import { PythonInterpreter } from "../compiler/PythonInterpreter.js";

/** «Виртуальный интернет» для учебных запросов: стабильные ответы без реальной сети. */
export function virtualInternet(url, elapsedMs) {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  if (/time/i.test(path)) return JSON.stringify({ uptime_s: Math.floor(elapsedMs / 1000), iso: new Date(1700000000000 + elapsedMs).toISOString() });
  if (/weather/i.test(path)) return JSON.stringify({ city: "Istanbul", temp_c: Number((21 + 3 * Math.sin(elapsedMs / 20000)).toFixed(1)), humidity: 58 });
  if (/ping|echo/i.test(path)) return "pong";
  return "404 Not Found";
}

/** Кооперативная виртуальная машина MCU. Прошивка выполняется AST-интерпретатором, не eval(). */
export class MicrocontrollerVM {
  constructor({ component, source, instructionBudget = 40000, instructionCostMs = 0.008, io = {} }) {
    if (!component) throw new TypeError("MicrocontrollerVM: требуется модель микроконтроллера.");
    this.component = component;
    this.board = getBoard(component.type) || getBoard("microcontroller");
    this.source = String(source ?? "");
    this.instructionBudget = Math.max(100, instructionBudget);
    this.instructionCostMs = Math.max(0.0005, instructionCostMs); // ≈ 8 мкс на оператор (16 МГц, ~128 тактов)
    this._timerSeq = 0;
    this.interrupts = new Map(); // pin → { fn, mode, last }
    this.interruptsEnabled = true;
    this.inIsr = false;
    this.tickStats = new Map(); // pin → { highMs, totalMs, edges }
    this.tickStartMs = 0;
    this.io = io;
    this.pinModes = new Map();
    this.outputs = new Map();
    this.outputKinds = new Map();
    this.waitRemaining = 0;
    this.setupComplete = false;
    this.currentRoutine = null;
    this.currentRoutineName = null;
    this.runtimeError = null;
    this.state = "READY";
    this.lastLine = 1;
    this.elapsedMs = 0;
    this.serialBaud = 9600;
    this.serialBuffer = "";
    this.instructionCount = 0;
    this.lastBusOperation = "—";

    this.language = (component.properties?.language || this.board.language) === "python" && this.board.languages.includes("python") ? "python" : "arduino";
    this.timers = [];
    this.pwmFreq = new Map();
    const InterpreterClass = this.language === "python" ? PythonInterpreter : FirmwareInterpreter;
    this.interpreter = new InterpreterClass({
      source: this.source,
      component,
      onPinMode: (pin, mode) => this._setPinMode(pin, mode),
      onDigitalWrite: (pin, state, token) => this._writePin(pin, state, token),
      readDigital: (pin) => this._readPin(pin, this._currentReadDigital),
      io: {
        ...io,
        readAnalog: (pin) => this._currentReadAnalog?.(pin) ?? io.readAnalog?.(pin) ?? 0,
        pulseIn: (pin, state, timeout) => this._currentReadPulse?.(pin, state, timeout) ?? io.pulseIn?.(pin, state, timeout) ?? 0,
        getPinMode: (pin) => this.getMode(pin),
        attachInterrupt: (pin, fn, mode) => this.interrupts.set(pin, { fn, mode, last: this._levelOf(pin) }),
        detachInterrupt: (pin) => this.interrupts.delete(pin),
        setInterrupts: (enabled) => { this.interruptsEnabled = enabled; },
        analogWrite: (pin, value, token, freq) => { if (freq) this.pwmFreq.set(pin, freq); this._writePWM(pin, value, token); },
        setTimer: (period, fn, once = false, periodFn = null, firstDelay = null) => { const timer = { id: ++this._timerSeq, next: this.elapsedMs + (firstDelay ?? period), period: Math.max(0.01, period), periodFn, once, fn }; this.timers.push(timer); return timer.id; },
        clearTimer: (id) => { this.timers = this.timers.filter((t) => t.id !== id); },
        clearAllTimers: () => { this.timers = []; },
        servoWrite: (pin, value, token) => this._writeServo(pin, value, token),
        tone: (pin, frequency, duration, token) => this._writeTone(pin, frequency, token),
        noTone: (pin) => this._writeTone(pin, 0),
        millis: () => this.elapsedMs,
        wifiBegin: (ssid) => { this.wifi = { ssid, connectAt: this.elapsedMs + 1200 + (ssid ? 0 : 1e9), ip: `192.168.1.${40 + (this.component.id.length * 7) % 200}` }; io.wifiBegin?.(ssid); },
        wifiDisconnect: () => { this.wifi = null; },
        wifiStatus: () => (this.wifi && this.elapsedMs >= this.wifi.connectAt ? 3 : this.wifi ? 0 : 6),
        wifiIp: () => (this.wifi && this.elapsedMs >= this.wifi.connectAt ? this.wifi.ip : "0.0.0.0"),
        wifiSsid: () => this.wifi?.ssid ?? "",
        httpGet: (url) => virtualInternet(url, this.elapsedMs),
        serialBegin: (baud) => { this.serialBaud = baud; io.serialBegin?.(baud); },
        serialPrint: (value, newline) => {
          const text = `${value}${newline ? "\n" : ""}`;
          this.serialBuffer = (this.serialBuffer + text).slice(-12000);
          io.serialPrint?.(value, newline);
        },
        i2cWrite: (address, value) => { this.lastBusOperation = `I2C WRITE 0x${address.toString(16).toUpperCase()} = ${value}`; io.i2cWrite?.(address, value); },
        i2cRead: (address) => { this.lastBusOperation = `I2C READ 0x${address.toString(16).toUpperCase()}`; return io.i2cRead?.(address); },
        spiTransfer: (value) => { this.lastBusOperation = `SPI TX ${value}`; return io.spiTransfer?.(value); },
        lcdInit: (...args) => { this.lastBusOperation = `LCD INIT ${args.join(", ")}`; io.lcdInit?.(...args); },
        lcdSetCursor: (...args) => io.lcdSetCursor?.(...args),
        lcdPrint: (text) => { this.lastBusOperation = `LCD PRINT ${text}`; io.lcdPrint?.(text); },
        lcdClear: () => io.lcdClear?.(),
        oledClear: () => io.oledClear?.(),
        oledText: (...args) => io.oledText?.(...args)
      }
    });
  }

  tick(deltaMs, readDigital, readAnalog, readPulse) {
    if (this.runtimeError) return this.state;
    const delta = Math.max(0, Number(deltaMs) || 0);
    this._currentReadDigital = readDigital;
    this._currentReadAnalog = readAnalog;
    this._currentReadPulse = readPulse;
    this.tickStats.clear();
    this.tickStartMs = this.elapsedMs;

    // Виртуальное время: каждый оператор стоит instructionCostMs, delay() «съедает» остаток такта и переносится на следующий.
    let remaining = delta;
    let hardBudget = this.instructionBudget;
    try {
      while (remaining > 1e-9 && hardBudget > 0) {
        if (this.waitRemaining > 1e-9) {
          const used = Math.min(this.waitRemaining, remaining);
          this.waitRemaining -= used;
          remaining -= used;
          this._advanceTime(used);
          if (this.waitRemaining > 1e-9) { this.state = "WAITING"; return this.state; }
          continue;
        }
        this.waitRemaining = 0;
        if (!this.currentRoutine) this._beginNextRoutine();
        if ((this.interrupts.size || this.timers.length) && this.interruptsEnabled) this._pollInterrupts();
        const result = this.currentRoutine.next();
        if (result.done) {
          const completed = this.currentRoutineName;
          this.currentRoutine = null;
          this.currentRoutineName = null;
          if (completed === "setup") this.setupComplete = true;
          else { this._advanceTime(this.instructionCostMs); remaining -= this.instructionCostMs; hardBudget -= 1; }
          continue;
        }

        hardBudget -= 1;
        this.instructionCount += 1;
        const yielded = result.value;
        if (yielded?.line) this.lastLine = yielded.line;
        if (yielded?.kind === "delay") { this.waitRemaining = Math.max(0, yielded.milliseconds); continue; }
        this._advanceTime(this.instructionCostMs);
        remaining -= this.instructionCostMs;
      }
      this.state = this.waitRemaining > 1e-9 ? "WAITING" : "RUNNING";
      return this.state;
    } catch (error) {
      this.runtimeError = error instanceof Error ? error.message : String(error);
      this.state = "ERROR";
      return this.state;
    }
  }

  _levelOf(pin) { return this._readPin(pin, this._currentReadDigital) === "HIGH" ? "HIGH" : "LOW"; }

  /** Внешние прерывания: фронт на D2/D3 запускает ISR между операторами основной программы. */
  _pollInterrupts() {
    if (this.inIsr) return;
    for (const timer of [...this.timers]) {
      if (this.elapsedMs + 1e-9 < timer.next) continue;
      if (timer.once) this.timers = this.timers.filter((t) => t !== timer);
      else timer.next = Math.max(timer.next + (timer.periodFn ? timer.periodFn() : timer.period), this.elapsedMs);
      this.inIsr = true;
      try { this.interpreter.runIsr(timer.fn); this._advanceTime(this.instructionCostMs * 4); } finally { this.inIsr = false; }
    }
    for (const [pin, irq] of this.interrupts) {
      const level = this._levelOf(pin);
      if (level === irq.last) continue;
      const edge = level === "HIGH" ? "RISING" : "FALLING";
      irq.last = level;
      if (irq.mode !== "CHANGE" && irq.mode !== edge) continue;
      this.inIsr = true;
      try { this.interpreter.runIsr(irq.fn); this._advanceTime(this.instructionCostMs * 4); } finally { this.inIsr = false; }
    }
  }

  /** Продвигает виртуальные часы и копит статистику скважности выходов за такт. */
  _advanceTime(ms) {
    if (ms <= 0) return;
    this.elapsedMs += ms;
    for (const [pin, mode] of this.pinModes) {
      if (mode !== "OUTPUT") continue;
      const stat = this._stat(pin);
      stat.totalMs += ms;
      const value = this.outputs.get(pin);
      if (value === "HIGH") stat.highMs += ms;
      else if (typeof value === "number" && this.outputKinds.get(pin) === "PWM") stat.highMs += ms * value / 255;
    }
  }

  _stat(pin) {
    let stat = this.tickStats.get(pin);
    if (!stat) { stat = { highMs: 0, totalMs: 0, edges: 0 }; this.tickStats.set(pin, stat); }
    return stat;
  }

  /** Средний уровень выхода за последний такт (0..1) или null, если пин не был выходом. */
  getTickDuty(pinName) {
    const stat = this.tickStats.get(pinName);
    return stat && stat.totalMs > 0 ? stat.highMs / stat.totalMs : null;
  }
  getPwmFrequency(pinName) { return this.pwmFreq.get(pinName); }
  getTickEdges(pinName) { return this.tickStats.get(pinName)?.edges || 0; }

  _beginNextRoutine() {
    const name = this.setupComplete ? "loop" : "setup";
    this.currentRoutineName = name;
    this.currentRoutine = this.interpreter._executeFunction(name);
  }

  _setPinMode(pin, mode) {
    this.pinModes.set(pin, mode);
    if (mode === "OUTPUT" && !this.outputs.has(pin)) this.outputs.set(pin, "FLOATING");
    this.io.onPinChange?.(pin, this.getOutput(pin), mode, this.elapsedMs);
  }

  _assertOutput(pin, token, functionName) {
    if (this.pinModes.get(pin) !== "OUTPUT") {
      throw new Error(`${functionName}(): пин ${pin} не настроен как OUTPUT. Сначала вызовите pinMode(${pin}, OUTPUT) (строка ${token?.line || 1}).`);
    }
  }

  _writePin(pin, state, token) {
    this._assertOutput(pin, token, "digitalWrite");
    if (this.outputs.get(pin) !== state) this._stat(pin).edges += 1;
    this.outputs.set(pin, state);
    this.outputKinds.set(pin, "DIGITAL");
    this.io.onPinChange?.(pin, state, "OUTPUT", this.elapsedMs);
  }

  _writePWM(pin, value, token) {
    // Arduino analogWrite() переводит PWM-совместимый GPIO в режим OUTPUT автоматически.
    if (this.pinModes.get(pin) !== "OUTPUT") this._setPinMode(pin, "OUTPUT");
    this.outputs.set(pin, Math.max(0, Math.min(255, Number(value) || 0)));
    this.outputKinds.set(pin, "PWM");
    this.io.onPinChange?.(pin, this.outputs.get(pin), "OUTPUT", this.elapsedMs);
  }

  _writeServo(pin, angle, token) {
    if (this.pinModes.get(pin) !== "OUTPUT") this._setPinMode(pin, "OUTPUT");
    this.outputs.set(pin, Math.max(0, Math.min(180, Number(angle) || 0)));
    this.outputKinds.set(pin, "SERVO");
  }

  _writeTone(pin, frequency, token) {
    if (this.pinModes.get(pin) !== "OUTPUT") this._setPinMode(pin, "OUTPUT");
    this.outputs.set(pin, Math.max(0, Number(frequency) || 0));
    this.outputKinds.set(pin, "TONE");
  }

  _readPin(pin, readDigital) {
    const mode = this.pinModes.get(pin) || "INPUT";
    if (mode === "OUTPUT") return this.outputs.get(pin) ?? "FLOATING";
    const state = readDigital?.(pin) ?? "FLOATING";
    if (state === "FLOATING" && mode === "INPUT_PULLUP") return "HIGH";
    if (typeof state === "number") return state >= 512 ? "HIGH" : "LOW";
    return state;
  }

  readAnalog(pin) {
    const mode = this.pinModes.get(pin) || "INPUT";
    if (mode === "OUTPUT") {
      const value = this.outputs.get(pin);
      if (typeof value === "number") return Math.round(value / 255 * 1023);
      return value === "HIGH" ? 1023 : value === "LOW" ? 0 : 0;
    }
    const value = this._currentReadAnalog?.(pin);
    if (typeof value === "number") return Math.max(0, Math.min(1023, Math.round(value)));
    if (value === "HIGH") return 1023;
    return 0;
  }

  getMode(pinName) { return this.pinModes.get(pinName) || "INPUT"; }
  getOutput(pinName) { return this.outputs.get(pinName) ?? "FLOATING"; }
  getOutputKind(pinName) { return this.outputKinds.get(pinName) || "DIGITAL"; }
  get error() { return this.runtimeError; }

  getDebugSnapshot() {
    const gpio = {};
    for (const pin of this.component.pins) {
      if (this.board.isGpio(pin.name)) {
        gpio[pin.name] = {
          mode: this.getMode(pin.name),
          value: this.getOutput(pin.name),
          kind: this.getOutputKind(pin.name)
        };
      }
    }
    return {
      state: this.state,
      routine: this.currentRoutineName || (this.setupComplete ? "loop" : "setup"),
      line: this.lastLine,
      elapsedMs: this.elapsedMs,
      waitRemaining: this.waitRemaining,
      instructionCount: this.instructionCount,
      variables: this.interpreter.getDebugVariables(),
      gpio,
      serialBaud: this.serialBaud,
      serialBuffer: this.serialBuffer,
      lastBusOperation: this.lastBusOperation,
      error: this.runtimeError
    };
  }

  reset() {
    this.pinModes.clear();
    this.outputs.clear();
    this.outputKinds.clear();
    this.waitRemaining = 0;
    this.setupComplete = false;
    this.currentRoutine = null;
    this.currentRoutineName = null;
    this.runtimeError = null;
    this.state = "READY";
    this.lastLine = 1;
    this.elapsedMs = 0;
    this.serialBuffer = "";
    this.instructionCount = 0;
    this.lastBusOperation = "—";
    this.tickStats.clear();
    this.interrupts.clear();
    this.timers = [];
  }
}

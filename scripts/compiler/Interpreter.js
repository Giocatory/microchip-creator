import { parseFirmware } from "./Parser.js";
import { getBoard } from "../../data/boards.js";

const BUILT_INS = Object.freeze({
  HIGH: "HIGH", LOW: "LOW", FLOATING: "FLOATING",
  INPUT: "INPUT", OUTPUT: "OUTPUT", INPUT_PULLUP: "INPUT_PULLUP",
  CHANGE: "CHANGE", RISING: "RISING", FALLING: "FALLING", MSBFIRST: 1, LSBFIRST: 0, DEC: 10, HEX: 16, OCT: 8, BIN: 2, WL_CONNECTED: 3, WL_DISCONNECTED: 6, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_CONNECT_FAILED: 4, WIFI_STA: 1, WIFI_AP: 2, WIFI_OFF: 0, PI: Math.PI, LED_BUILTIN: 13,
  LED: 2, BUTTON: 3, SDA: "A4", SCL: "A5", MOSI: 11, MISO: 12, SCK: 13, SS: 10,
  ...Object.fromEntries(Array.from({ length: 14 }, (_, index) => [`D${index}`, index])),
  ...Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`A${index}`, `A${index}`]))
});
const PWM_PINS = new Set([3, 5, 6, 9, 10, 11]);
const MAX_DELAY_MS = 60000;
const MAX_CALL_DEPTH = 48;
const INT_TYPES = new Set(["int", "long", "short", "char", "byte", "word", "size_t", "uint8_t", "uint16_t", "uint32_t", "int8_t", "int16_t", "int32_t", "unsigned"]);

/** Синтаксическая компиляция. Возвращает AST, не генерируя и не исполняя JavaScript. */
export function compileFirmware(source) {
  return parseFirmware(source);
}

/** Интерпретатор безопасного подмножества языка Arduino для MicrocontrollerVM.
 *  Каждый оператор «стоит» одну инструкцию (kind: "instruction"), а delay()/delayMicroseconds() отдают виртуальное время VM. */
export class FirmwareInterpreter {
  constructor({ source, component, onDigitalWrite, onPinMode, readDigital, io = {} }) {
    this.source = String(source ?? "");
    this.program = compileFirmware(this.source);
    this.component = component;
    this.board = getBoard(component?.type) || getBoard("microcontroller");
    this.onDigitalWrite = onDigitalWrite;
    this.onPinMode = onPinMode;
    this.readDigital = readDigital;
    this.io = io;
    this.scopes = [new Map()];
    this.callDepth = 0;
    this.randomState = 123456789;
    this._initializeGlobals();
  }

  *_executeFunction(name) {
    const fn = this.program.functions.get(name);
    if (!fn) throw new Error(`Не найдена функция ${name}().`);
    yield* this._executeBlock(fn.body, true);
  }

  /** Выполняет обработчик прерывания до конца (delay() в ISR игнорируется, как на реальном AVR). */
  runIsr(name, maxSteps = 4000) {
    const generator = this._executeFunction(name);
    for (let step = 0; step < maxSteps; step += 1) if (generator.next().done) return;
    throw new Error(`Обработчик прерывания ${name}() выполняется слишком долго (зациклился?).`);
  }

  *_executeBlock(statements, createScope = false) {
    if (createScope) this.scopes.push(new Map());
    try {
      for (const statement of statements) {
        const completion = yield* this._executeStatement(statement);
        if (completion) return completion;
      }
    } finally {
      if (createScope) this.scopes.pop();
    }
    return undefined;
  }

  *_executeStatement(statement) {
    yield { kind: "instruction", line: statement.token?.line || 1 };
    switch (statement.type) {
      case "EmptyStatement":
        return undefined;
      case "BlockStatement":
        return yield* this._executeBlock(statement.body, true);
      case "VariableDeclaration":
        yield* this._declare(statement);
        return undefined;
      case "DeclarationList":
        for (const declaration of statement.declarations) yield* this._declare(declaration);
        return undefined;
      case "ExpressionStatement":
        yield* this._evaluate(statement.expression);
        return undefined;
      case "IfStatement": {
        const condition = yield* this._evaluate(statement.test);
        if (toBoolean(condition)) return yield* this._executeStatement(statement.consequent);
        if (statement.alternate) return yield* this._executeStatement(statement.alternate);
        return undefined;
      }
      case "WhileStatement": {
        while (toBoolean(yield* this._evaluate(statement.test))) {
          const completion = yield* this._executeStatement(statement.body);
          if (completion?.signal === "break") break;
          if (completion?.signal === "return") return completion;
          yield { kind: "instruction", line: statement.token?.line || 1 };
        }
        return undefined;
      }
      case "DoWhileStatement": {
        do {
          const completion = yield* this._executeStatement(statement.body);
          if (completion?.signal === "break") break;
          if (completion?.signal === "return") return completion;
          yield { kind: "instruction", line: statement.token?.line || 1 };
        } while (toBoolean(yield* this._evaluate(statement.test)));
        return undefined;
      }
      case "ForStatement": {
        this.scopes.push(new Map());
        try {
          if (statement.init) yield* this._executeStatement(statement.init);
          while (!statement.test || toBoolean(yield* this._evaluate(statement.test))) {
            const completion = yield* this._executeStatement(statement.body);
            if (completion?.signal === "break") break;
            if (completion?.signal === "return") return completion;
            if (statement.update) yield* this._evaluate(statement.update);
            yield { kind: "instruction", line: statement.token?.line || 1 };
          }
        } finally { this.scopes.pop(); }
        return undefined;
      }
      case "BreakStatement": return { signal: "break" };
      case "ContinueStatement": return { signal: "continue" };
      case "ReturnStatement": {
        const value = statement.argument ? yield* this._evaluate(statement.argument) : undefined;
        return { signal: "return", value };
      }
      default:
        this._runtimeError(statement.token, `Неподдерживаемая конструкция ${statement.type}`);
    }
    return undefined;
  }

  *_declare(statement) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(statement.name)) this._runtimeError(statement.token, `Переменная ${statement.name} уже объявлена в этой области`);
    if (statement.isArray) {
      let values = [];
      if (statement.initializer?.type === "ArrayLiteral") {
        for (const element of statement.initializer.elements) values.push(coerce(statement.dataType, yield* this._evaluate(element)));
      }
      let size = values.length;
      if (statement.arraySize) size = Math.max(0, Math.round(toNumber(yield* this._evaluate(statement.arraySize), statement.token)));
      if (size > 4096) this._runtimeError(statement.token, "Массив слишком большой (максимум 4096 элементов)");
      while (values.length < size) values.push(0);
      scope.set(statement.name, { value: values.slice(0, Math.max(size, values.length)), constant: statement.constant, type: statement.dataType, isArray: true });
      return;
    }
    const value = statement.initializer ? coerce(statement.dataType, yield* this._evaluate(statement.initializer)) : 0;
    scope.set(statement.name, { value, constant: statement.constant, type: statement.dataType });
  }

  *_evaluate(node) {
    switch (node.type) {
      case "Literal":
        return node.value;
      case "Identifier":
        if (!this._findEntry(node.name) && this.program.functions.has(node.name)) return { functionRef: node.name };
        return this._getVariable(node.name, node.token);
      case "CastExpression": {
        const value = yield* this._evaluate(node.argument);
        return coerce(node.castType, value);
      }
      case "IndexExpression": {
        const array = this._getVariable(node.name, node.token);
        const index = Math.round(toNumber(yield* this._evaluate(node.index), node.token));
        if (!Array.isArray(array)) this._runtimeError(node.token, `${node.name} не является массивом`);
        if (index < 0 || index >= array.length) this._runtimeError(node.token, `Индекс ${index} выходит за границы массива ${node.name}[${array.length}]`);
        return array[index];
      }
      case "AssignmentExpression": {
        const value = yield* this._evaluate(node.value);
        return this._setVariable(node.name, value, node.token);
      }
      case "IndexAssignment": {
        const array = this._getVariable(node.name, node.token);
        const index = Math.round(toNumber(yield* this._evaluate(node.index), node.token));
        const value = yield* this._evaluate(node.value);
        if (!Array.isArray(array)) this._runtimeError(node.token, `${node.name} не является массивом`);
        if (index < 0 || index >= array.length) this._runtimeError(node.token, `Индекс ${index} выходит за границы массива ${node.name}[${array.length}]`);
        const entry = this._findEntry(node.name);
        if (entry?.constant) this._runtimeError(node.token, `Нельзя изменить константу ${node.name}`);
        array[index] = coerce(entry?.type, value);
        return array[index];
      }
      case "UpdateExpression": {
        const old = toNumber(this._getVariable(node.name, node.token), node.token);
        const next = this._setVariable(node.name, node.operator === "++" ? old + 1 : old - 1, node.token);
        return node.prefix ? next : old;
      }
      case "UnaryExpression": {
        const value = yield* this._evaluate(node.argument);
        if (node.operator === "!") return !toBoolean(value);
        if (node.operator === "-") return -toNumber(value, node.token);
        if (node.operator === "~") return ~toInt(value, node.token);
        return toNumber(value, node.token);
      }
      case "BinaryExpression": {
        const left = yield* this._evaluate(node.left);
        if (node.operator === "&&" && !toBoolean(left)) return false;
        if (node.operator === "||" && toBoolean(left)) return true;
        const right = yield* this._evaluate(node.right);
        return evaluateBinary(node.operator, left, right, node.token);
      }
      case "ConditionalExpression":
        return toBoolean(yield* this._evaluate(node.test)) ? yield* this._evaluate(node.consequent) : yield* this._evaluate(node.alternate);
      case "CallExpression": {
        const args = [];
        for (const argument of node.arguments) args.push(yield* this._evaluate(argument));
        return yield* this._call(node.name, args, node.token);
      }
      default:
        this._runtimeError(node.token, `Невозможно вычислить выражение ${node.type}`);
    }
    return undefined;
  }

  *_callUser(fn, args, token) {
    if (args.length !== fn.params.length) this._runtimeError(token, `${fn.name}() ожидает ${fn.params.length} аргумент(а)`);
    if (this.callDepth >= MAX_CALL_DEPTH) this._runtimeError(token, `Слишком глубокая рекурсия в ${fn.name}() (максимум ${MAX_CALL_DEPTH})`);
    const frame = new Map();
    fn.params.forEach((param, index) => frame.set(param.name, { value: param.isArray ? args[index] : coerce(param.type, args[index]), constant: false, type: param.type, isArray: param.isArray }));
    const saved = this.scopes;
    this.scopes = [saved[0], frame];
    this.callDepth += 1;
    try {
      const completion = yield* this._executeBlock(fn.body, false);
      const result = completion?.signal === "return" ? completion.value : undefined;
      return fn.returnType === "void" ? undefined : coerce(fn.returnType, result ?? 0);
    } finally {
      this.callDepth -= 1;
      this.scopes = saved;
    }
  }

  *_writeLevel(pin, level, token, functionName) {
    const mode = this.io.getPinMode?.(pin);
    if (mode && mode !== "OUTPUT" && mode !== "PWM") this._runtimeError(token, `${functionName}(): пин ${pin} должен быть настроен как OUTPUT`);
    this.onDigitalWrite(pin, level, token);
    yield { kind: "instruction", line: token?.line || 1 };
  }

  /** Синтаксис объектов Arduino: Serial.println(), Wire.write(), SPI.transfer(), WiFi.begin() сводится к плоским командам. */
  *_callMember(name, args, token) {
    const formatNumber = (value, base) => (typeof value === "number" && Number.isInteger(value) && [2, 8, 10, 16].includes(Number(base))
      ? (Number(base) === 16 ? value.toString(16).toUpperCase() : value.toString(Number(base)))
      : typeof value === "number" && base !== undefined && !Number.isInteger(value) ? value.toFixed(Number(base)) : typeof value === "number" && base !== undefined && Number.isInteger(value) && base >= 0 && base < 10 && ![2, 8].includes(Number(base)) ? value.toFixed(Number(base)) : String(value));
    const requireWifi = () => { if (!this.board.wifi) this._runtimeError(token, `${this.board.title} не имеет WiFi. Используйте ESP32/ESP8266/Pico W/MKR WiFi.`); };
    switch (name) {
      case "Serial.begin": case "Serial1.begin": return yield* this._call("serialBegin", args.slice(0, 1), token);
      case "Serial.print": case "Serial.println": {
        const text = args.length ? formatNumber(args[0], args[1]) : "";
        return yield* this._call(name === "Serial.println" ? "serialPrintln" : "serialPrint", [text], token);
      }
      case "Serial.write": return yield* this._call("serialPrint", [typeof args[0] === "number" ? String.fromCharCode(args[0]) : String(args[0])], token);
      case "Serial.available": return 0;
      case "Serial.read": return -1;
      case "Serial.flush": case "Serial.end": case "Serial.setTimeout": return undefined;
      case "Wire.begin": case "Wire.setClock": return undefined;
      case "Wire.beginTransmission": this.wire = { address: toInt(args[0], token), rx: [] }; return undefined;
      case "Wire.write": if (!this.wire) this._runtimeError(token, "Wire.write(): сначала Wire.beginTransmission(адрес)"); return yield* this._call("i2cWrite", [this.wire.address, toInt(args[0], token)], token);
      case "Wire.endTransmission": return 0;
      case "Wire.requestFrom": { const address = toInt(args[0], token), count = toInt(args[1], token); this.wire = { address, rx: [] }; for (let i = 0; i < count; i++) this.wire.rx.push(yield* this._call("i2cRead", [address], token)); return count; }
      case "Wire.available": return this.wire?.rx.length ?? 0;
      case "Wire.read": return this.wire?.rx.shift() ?? -1;
      case "SPI.begin": case "SPI.end": case "SPI.beginTransaction": case "SPI.endTransaction": case "SPI.setClockDivider": case "SPI.setDataMode": case "SPI.setBitOrder": return undefined;
      case "SPI.transfer": return yield* this._call("spiTransfer", [toInt(args[0], token)], token);
      case "WiFi.mode": case "WiFi.setSleep": case "WiFi.config": requireWifi(); return undefined;
      case "WiFi.begin": { requireWifi(); this.io.wifiBegin?.(String(args[0] ?? ""), String(args[1] ?? "")); return 0; }
      case "WiFi.disconnect": requireWifi(); this.io.wifiDisconnect?.(); return true;
      case "WiFi.status": requireWifi(); return this.io.wifiStatus?.() ?? 6;
      case "WiFi.isConnected": requireWifi(); return (this.io.wifiStatus?.() ?? 6) === 3;
      case "WiFi.localIP": requireWifi(); return this.io.wifiIp?.() ?? "0.0.0.0";
      case "WiFi.SSID": requireWifi(); return this.io.wifiSsid?.() ?? "";
      case "WiFi.RSSI": requireWifi(); return this.io.wifiStatus?.() === 3 ? -52 : 0;
      case "http.get": case "HTTP.get": requireWifi(); return this.io.httpGet?.(String(args[0] ?? "")) ?? "";
      default:
        this._runtimeError(token, `Метод ${name}() не поддерживается`);
    }
    return undefined;
  }

  *_call(name, args, token) {
    if (name.includes(".")) return yield* this._callMember(name, args, token);
    const user = this.program.functions.get(name);
    if (user && name !== "setup" && name !== "loop") return yield* this._callUser(user, args, token);
    const requirePinMode = (pin, expectedMode, functionName) => {
      const mode = this.io.getPinMode?.(pin);
      if (mode && mode !== expectedMode && !(expectedMode === "OUTPUT" && mode === "PWM")) {
        this._runtimeError(token, `${functionName}(): пин ${pin} должен быть настроен как ${expectedMode}`);
      }
    };
    switch (name) {
      case "pinMode": {
        requireArgumentCount(name, args, 2, token);
        const pin = this._resolvePin(args[0], token);
        const mode = String(args[1]).toUpperCase();
        if (!["INPUT", "OUTPUT", "INPUT_PULLUP"].includes(mode)) this._runtimeError(token, `Неизвестный режим ${mode}. Используйте INPUT, OUTPUT или INPUT_PULLUP`);
        this.onPinMode(pin, mode);
        return undefined;
      }
      case "digitalWrite": {
        requireArgumentCount(name, args, 2, token);
        const pin = this._resolvePin(args[0], token);
        const state = normalizeDigitalValue(args[1], token);
        requirePinMode(pin, "OUTPUT", name);
        this.onDigitalWrite(pin, state, token);
        return undefined;
      }
      case "digitalRead": {
        requireArgumentCount(name, args, 1, token);
        const pin = this._resolvePin(args[0], token);
        return this.readDigital(pin);
      }
      case "analogRead": {
        requireArgumentCount(name, args, 1, token);
        const pin = this._resolvePin(args[0], token);
        if (!this.board.analog.has(pin)) this._runtimeError(token, `analogRead(): пин ${pin} не поддерживает АЦП на ${this.board.title}${this.board.analog.size ? `. Доступны: ${[...this.board.analog].join(", ")}` : " (на этой плате нет аналоговых входов)"}`);
        return Math.round(clampNumber(this.io.readAnalog?.(pin) ?? 0, 0, 1023) / 1023 * this.board.adcMax);
      }
      case "analogWrite": {
        requireArgumentCount(name, args, 2, token);
        const pin = this._resolvePin(args[0], token);
        const number = Math.round(toNumber(args[1], token));
        if (!this.board.pwm.has(pin)) this._runtimeError(token, `Пин ${pin} не поддерживает PWM. Доступны ${[...this.board.pwm].join(", ")}`);
        if (number < 0 || number > 255) this._runtimeError(token, "analogWrite() принимает значение от 0 до 255");
        this.io.analogWrite?.(pin, number, token);
        return undefined;
      }
      case "servoWrite": {
        requireArgumentCount(name, args, 2, token);
        const pin = this._resolvePin(args[0], token);
        const angle = Math.round(toNumber(args[1], token));
        if (angle < 0 || angle > 180) this._runtimeError(token, "servoWrite() принимает угол от 0 до 180 градусов");
        this.io.servoWrite?.(pin, angle, token);
        return undefined;
      }
      case "tone": {
        if (args.length < 2 || args.length > 3) this._runtimeError(token, "tone() принимает pin, frequency и необязательную длительность");
        const pin = this._resolvePin(args[0], token);
        const frequency = Math.round(toNumber(args[1], token));
        const duration = args.length === 3 ? Math.max(0, toNumber(args[2], token)) : 0;
        if (frequency < 1 || frequency > 20000) this._runtimeError(token, "Частота tone() должна быть от 1 до 20000 Гц");
        this.io.tone?.(pin, frequency, duration, token);
        if (duration > 0) {
          yield { kind: "delay", milliseconds: duration, line: token?.line || 1 };
          this.io.noTone?.(pin, token);
        }
        return undefined;
      }
      case "noTone": {
        requireArgumentCount(name, args, 1, token);
        this.io.noTone?.(this._resolvePin(args[0], token), token);
        return undefined;
      }
      case "pulseIn": {
        if (args.length < 2 || args.length > 3) this._runtimeError(token, "pulseIn() принимает pin, state и необязательный timeout");
        const pin = this._resolvePin(args[0], token);
        const state = normalizeDigitalValue(args[1], token);
        const timeout = args.length === 3 ? toNumber(args[2], token) : 1000000;
        return Math.max(0, Math.round(this.io.pulseIn?.(pin, state, timeout) ?? 0));
      }
      case "delay": {
        requireArgumentCount(name, args, 1, token);
        const milliseconds = toNumber(args[0], token);
        if (milliseconds < 0 || milliseconds > MAX_DELAY_MS) this._runtimeError(token, `delay() принимает значение от 0 до ${MAX_DELAY_MS} мс`);
        yield { kind: "delay", milliseconds: Math.round(milliseconds), line: token?.line || 1 };
        return undefined;
      }
      case "digitalPinToInterrupt": {
        requireArgumentCount(name, args, 1, token);
        return Math.round(toNumber(args[0], token));
      }
      case "attachInterrupt": {
        requireArgumentCount(name, args, 3, token);
        const pin = this._resolvePin(args[0], token);
        if (!this.board.interrupts.has(pin)) { const list = [...this.board.interrupts]; this._runtimeError(token, `attachInterrupt(): внешние прерывания доступны на ${list.length === 2 ? list.join(" и ") : list.join(", ")}`); }
        if (!args[1]?.functionRef) this._runtimeError(token, "attachInterrupt(): вторым аргументом укажите имя функции-обработчика");
        const mode = String(args[2]).toUpperCase();
        if (!["CHANGE", "RISING", "FALLING"].includes(mode)) this._runtimeError(token, "attachInterrupt(): режим CHANGE, RISING или FALLING");
        this.io.attachInterrupt?.(pin, args[1].functionRef, mode);
        return undefined;
      }
      case "detachInterrupt": { requireArgumentCount(name, args, 1, token); this.io.detachInterrupt?.(this._resolvePin(args[0], token)); return undefined; }
      case "noInterrupts": this.io.setInterrupts?.(false); return undefined;
      case "interrupts": this.io.setInterrupts?.(true); return undefined;
      case "delayMicroseconds": {
        requireArgumentCount(name, args, 1, token);
        const micros = toNumber(args[0], token);
        if (micros < 0 || micros > 1000000) this._runtimeError(token, "delayMicroseconds() принимает 0..1000000 мкс");
        yield { kind: "delay", milliseconds: micros / 1000, line: token?.line || 1 };
        return undefined;
      }
      case "millis": {
        requireArgumentCount(name, args, 0, token);
        return Math.floor(this.io.millis?.() ?? 0);
      }
      case "micros": {
        requireArgumentCount(name, args, 0, token);
        return Math.floor((this.io.millis?.() ?? 0) * 1000);
      }
      case "map": {
        requireArgumentCount(name, args, 5, token);
        const [value, inMin, inMax, outMin, outMax] = args.map((item) => toNumber(item, token));
        if (inMax === inMin) this._runtimeError(token, "map(): входной диапазон не может быть нулевым");
        return (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
      }
      case "constrain": {
        requireArgumentCount(name, args, 3, token);
        const [value, low, high] = args.map((item) => toNumber(item, token));
        return Math.min(Math.max(value, low), high);
      }
      case "abs": requireArgumentCount(name, args, 1, token); return Math.abs(toNumber(args[0], token));
      case "sq": requireArgumentCount(name, args, 1, token); return toNumber(args[0], token) ** 2;
      case "sqrt": requireArgumentCount(name, args, 1, token); return Math.sqrt(Math.max(0, toNumber(args[0], token)));
      case "pow": requireArgumentCount(name, args, 2, token); return toNumber(args[0], token) ** toNumber(args[1], token);
      case "min": requireArgumentCount(name, args, 2, token); return Math.min(toNumber(args[0], token), toNumber(args[1], token));
      case "max": requireArgumentCount(name, args, 2, token); return Math.max(toNumber(args[0], token), toNumber(args[1], token));
      case "randomSeed": requireArgumentCount(name, args, 1, token); this.randomState = (Math.round(toNumber(args[0], token)) >>> 0) || 1; return undefined;
      case "random": {
        if (args.length < 1 || args.length > 2) this._runtimeError(token, "random() принимает max или min и max");
        const low = args.length === 2 ? Math.round(toNumber(args[0], token)) : 0;
        const high = Math.round(toNumber(args[args.length - 1], token));
        this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
        return high > low ? low + (this.randomState >>> 8) % (high - low) : low;
      }
      case "bitRead": requireArgumentCount(name, args, 2, token); return (toInt(args[0], token) >>> toInt(args[1], token)) & 1;
      case "bitSet": requireArgumentCount(name, args, 2, token); return toInt(args[0], token) | (1 << toInt(args[1], token));
      case "bitClear": requireArgumentCount(name, args, 2, token); return toInt(args[0], token) & ~(1 << toInt(args[1], token));
      case "bitWrite": {
        requireArgumentCount(name, args, 3, token);
        const mask = 1 << toInt(args[1], token);
        return toInt(args[2], token) ? toInt(args[0], token) | mask : toInt(args[0], token) & ~mask;
      }
      case "lowByte": requireArgumentCount(name, args, 1, token); return toInt(args[0], token) & 0xFF;
      case "highByte": requireArgumentCount(name, args, 1, token); return (toInt(args[0], token) >> 8) & 0xFF;
      case "shiftOut": {
        requireArgumentCount(name, args, 4, token);
        const dataPin = this._resolvePin(args[0], token);
        const clockPin = this._resolvePin(args[1], token);
        const msbFirst = toInt(args[2], token) === 1;
        const value = toInt(args[3], token) & 0xFF;
        for (let index = 0; index < 8; index += 1) {
          const bit = msbFirst ? (value >> (7 - index)) & 1 : (value >> index) & 1;
          yield* this._writeLevel(dataPin, bit ? "HIGH" : "LOW", token, name);
          yield* this._writeLevel(clockPin, "HIGH", token, name);
          yield* this._writeLevel(clockPin, "LOW", token, name);
        }
        return undefined;
      }
      case "shiftIn": {
        requireArgumentCount(name, args, 3, token);
        const dataPin = this._resolvePin(args[0], token);
        const clockPin = this._resolvePin(args[1], token);
        const msbFirst = toInt(args[2], token) === 1;
        let value = 0;
        for (let index = 0; index < 8; index += 1) {
          yield* this._writeLevel(clockPin, "HIGH", token, name);
          const bit = this.readDigital(dataPin) === "HIGH" ? 1 : 0;
          value |= msbFirst ? bit << (7 - index) : bit << index;
          yield* this._writeLevel(clockPin, "LOW", token, name);
        }
        return value;
      }
      case "serialBegin": {
        requireArgumentCount(name, args, 1, token);
        const baud = Math.round(toNumber(args[0], token));
        if (baud < 300 || baud > 2000000) this._runtimeError(token, "serialBegin(): скорость должна быть 300..2000000 бод");
        this.io.serialBegin?.(baud);
        return undefined;
      }
      case "serialPrint":
      case "serialPrintln": {
        if (args.length > 1 || (args.length === 0 && name === "serialPrint")) this._runtimeError(token, `${name}() принимает один аргумент`);
        this.io.serialPrint?.(args.length ? String(args[0]) : "", name === "serialPrintln");
        return undefined;
      }
      case "i2cWrite": {
        requireArgumentCount(name, args, 2, token);
        this.io.i2cWrite?.(Math.round(toNumber(args[0], token)), args[1]);
        return undefined;
      }
      case "i2cRead": {
        requireArgumentCount(name, args, 1, token);
        return this.io.i2cRead?.(Math.round(toNumber(args[0], token))) ?? -1;
      }
      case "spiTransfer": {
        requireArgumentCount(name, args, 1, token);
        return this.io.spiTransfer?.(Math.round(toNumber(args[0], token))) ?? 0;
      }
      case "lcdInit": {
        requireArgumentCount(name, args, 3, token);
        this.io.lcdInit?.(...args.map((item) => Math.round(toNumber(item, token))));
        return undefined;
      }
      case "lcdSetCursor": {
        requireArgumentCount(name, args, 2, token);
        this.io.lcdSetCursor?.(...args.map((item) => Math.round(toNumber(item, token))));
        return undefined;
      }
      case "lcdPrint": {
        requireArgumentCount(name, args, 1, token);
        this.io.lcdPrint?.(String(args[0]));
        return undefined;
      }
      case "lcdClear": {
        requireArgumentCount(name, args, 0, token);
        this.io.lcdClear?.();
        return undefined;
      }
      case "oledClear": {
        requireArgumentCount(name, args, 0, token);
        this.io.oledClear?.();
        return undefined;
      }
      case "oledText": {
        requireArgumentCount(name, args, 3, token);
        this.io.oledText?.(Math.round(toNumber(args[0], token)), Math.round(toNumber(args[1], token)), String(args[2]));
        return undefined;
      }
      default:
        this._runtimeError(token, `Команда ${name}() не поддерживается. Проверьте список API в справке редактора`);
    }
    return undefined;
  }

  _initializeGlobals() {
    const builtins = new Map(Object.entries(BUILT_INS).map(([name, value]) => [name, { value, constant: true }]));
    const ledNumber = Number((this.board.led || "").replace(/\D/g, ""));
    if (Number.isFinite(ledNumber) && this.board.led) builtins.set("LED_BUILTIN", { value: ledNumber, constant: true });
    for (const [name, value] of Object.entries(this.board.constants || {})) builtins.set(name, { value, constant: true });
    this.scopes[0] = builtins;
    for (const declaration of this.program.globals) {
      const list = declaration.type === "DeclarationList" ? declaration.declarations : [declaration];
      for (const item of list) {
        if (["HIGH", "LOW", "FLOATING", "INPUT", "OUTPUT", "INPUT_PULLUP"].includes(item.name)) {
          this._runtimeError(item.token, `${item.name} — зарезервированная константа`);
        }
        if (item.isArray) {
          const values = (item.initializer?.elements || []).map((element) => coerce(item.dataType, evaluateStatic(element, builtins)));
          const size = item.arraySize ? Math.round(toNumber(evaluateStatic(item.arraySize, builtins), item.token)) : values.length;
          while (values.length < size) values.push(0);
          builtins.set(item.name, { value: values, constant: item.constant, type: item.dataType, isArray: true });
          continue;
        }
        const value = item.initializer ? coerce(item.dataType, evaluateStatic(item.initializer, builtins)) : 0;
        builtins.set(item.name, { value, constant: item.constant, type: item.dataType });
      }
    }
  }

  _findEntry(name) {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      if (this.scopes[index].has(name)) return this.scopes[index].get(name);
    }
    return null;
  }

  _getVariable(name, token) {
    const entry = this._findEntry(name);
    if (!entry) this._runtimeError(token, `Переменная ${name} не объявлена`);
    return entry.value;
  }

  _setVariable(name, value, token) {
    const entry = this._findEntry(name);
    if (!entry) this._runtimeError(token, `Переменная ${name} не объявлена`);
    if (entry.constant) this._runtimeError(token, `Нельзя изменить константу ${name}`);
    if (entry.isArray) this._runtimeError(token, `Нельзя присвоить значение всему массиву ${name}`);
    entry.value = coerce(entry.type, value);
    return entry.value;
  }

  _resolvePin(value, token) {
    const pinName = this.board.resolve(value);
    if (!pinName || !this.component?.getPin(pinName)) {
      this._runtimeError(token, `На ${this.component?.name || "контроллере"} нет пина ${String(value)}`);
    }
    if (!this.board.isGpio(pinName)) this._runtimeError(token, `${pinName} не является GPIO-пином`);
    return pinName;
  }

  getDebugVariables() {
    const values = {};
    for (const scope of this.scopes) {
      for (const [name, entry] of scope) {
        if (!Object.hasOwn(BUILT_INS, name)) values[name] = Array.isArray(entry.value) ? `[${entry.value.join(", ")}]` : entry.value;
      }
    }
    return values;
  }

  _runtimeError(token, message) {
    const line = token?.line || 1;
    throw new Error(`${message} (строка ${line}).`);
  }
}

function evaluateStatic(node, scope) {
  switch (node.type) {
    case "Literal": return node.value;
    case "Identifier": {
      if (!scope.has(node.name)) throw new Error(`Неизвестная константа ${node.name} в глобальном объявлении (строка ${node.token?.line || 1}).`);
      return scope.get(node.name).value;
    }
    case "CastExpression": return coerce(node.castType, evaluateStatic(node.argument, scope));
    case "ConditionalExpression": return toBoolean(evaluateStatic(node.test, scope)) ? evaluateStatic(node.consequent, scope) : evaluateStatic(node.alternate, scope);
    case "UnaryExpression": {
      const value = evaluateStatic(node.argument, scope);
      if (node.operator === "!") return !toBoolean(value);
      if (node.operator === "~") return ~toInt(value, node.token);
      return node.operator === "-" ? -toNumber(value, node.token) : toNumber(value, node.token);
    }
    case "BinaryExpression":
      return evaluateBinary(node.operator, evaluateStatic(node.left, scope), evaluateStatic(node.right, scope), node.token);
    default:
      throw new Error(`В глобальном объявлении допустимы только константные выражения (строка ${node.token?.line || 1}).`);
  }
}

function looseEquals(left, right) {
  const logic = (value) => (value === "HIGH" || value === true ? 1 : value === "LOW" || value === "FLOATING" || value === false ? 0 : value);
  const leftIsLogic = left === "HIGH" || left === "LOW" || left === "FLOATING" || typeof left === "boolean";
  const rightIsLogic = right === "HIGH" || right === "LOW" || right === "FLOATING" || typeof right === "boolean";
  if (leftIsLogic && rightIsLogic) return logic(left) === logic(right) && (left !== "FLOATING") === (right !== "FLOATING") || left === right;
  if (leftIsLogic && typeof right === "number") return logic(left) === right;
  if (rightIsLogic && typeof left === "number") return logic(right) === left;
  return left === right;
}

function evaluateBinary(operator, left, right, token) {
  switch (operator) {
    case "==": return looseEquals(left, right);
    case "!=": return !looseEquals(left, right);
    case "<": return toNumber(left, token) < toNumber(right, token);
    case "<=": return toNumber(left, token) <= toNumber(right, token);
    case ">": return toNumber(left, token) > toNumber(right, token);
    case ">=": return toNumber(left, token) >= toNumber(right, token);
    case "+": return typeof left === "string" && left !== "HIGH" && left !== "LOW" || typeof right === "string" && right !== "HIGH" && right !== "LOW" ? String(left) + String(right) : toNumber(logicToNumber(left), token) + toNumber(logicToNumber(right), token);
    case "-": return toNumber(logicToNumber(left), token) - toNumber(logicToNumber(right), token);
    case "*": return toNumber(logicToNumber(left), token) * toNumber(logicToNumber(right), token);
    case "/": {
      const divisor = toNumber(logicToNumber(right), token);
      if (divisor === 0) throw new Error(`Деление на ноль (строка ${token?.line || 1}).`);
      return toNumber(logicToNumber(left), token) / divisor;
    }
    case "%": {
      const divisor = toNumber(logicToNumber(right), token);
      if (divisor === 0) throw new Error(`Деление на ноль (строка ${token?.line || 1}).`);
      return toNumber(logicToNumber(left), token) % divisor;
    }
    case "&": return toInt(left, token) & toInt(right, token);
    case "|": return toInt(left, token) | toInt(right, token);
    case "^": return toInt(left, token) ^ toInt(right, token);
    case "<<": return toInt(left, token) << (toInt(right, token) & 31);
    case ">>": return toInt(left, token) >> (toInt(right, token) & 31);
    case "&&": return toBoolean(left) && toBoolean(right);
    case "||": return toBoolean(left) || toBoolean(right);
    default: throw new Error(`Неизвестный оператор ${operator} (строка ${token?.line || 1}).`);
  }
}

function logicToNumber(value) { return value === "HIGH" ? 1 : value === "LOW" || value === "FLOATING" ? 0 : value; }

function toInt(value, token) { return Math.trunc(toNumber(logicToNumber(value), token)) | 0; }

/** Приведение к объявленному типу: целые типы отбрасывают дробную часть, byte/uint8_t/uint16_t «заворачиваются» как в C. */
function coerce(type, value) {
  if (type === undefined || value === undefined || typeof value === "string" || typeof value === "boolean") {
    return typeof value === "boolean" && type && INT_TYPES.has(type.split(" ").pop()) ? Number(value) : value;
  }
  const base = String(type).split(" ").pop();
  if (!INT_TYPES.has(base)) return value;
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) return 0;
  if (base === "byte" || base === "uint8_t") return number & 0xFF;
  if (base === "word" || base === "uint16_t") return number & 0xFFFF;
  if (base === "int8_t") return (number << 24) >> 24;
  if (base === "int16_t" || base === "short") return (number << 16) >> 16;
  return number;
}

function toBoolean(value) {
  if (value === "HIGH") return true;
  if (value === "LOW" || value === "FLOATING") return false;
  return Boolean(value);
}

function toNumber(value, token) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Ожидалось числовое значение (строка ${token?.line || 1}).`);
  return number;
}

function normalizeDigitalValue(value, token) {
  if (value === "HIGH" || value === 1 || value === true) return "HIGH";
  if (value === "LOW" || value === 0 || value === false) return "LOW";
  throw new Error(`digitalWrite() принимает HIGH или LOW (строка ${token?.line || 1}).`);
}

function requireArgumentCount(name, args, expected, token) {
  if (args.length !== expected) throw new Error(`${name}() ожидает ${expected} аргумент(а) (строка ${token?.line || 1}).`);
}

function clampNumber(value, min, max) { return Math.min(max, Math.max(min, Number(value) || 0)); }

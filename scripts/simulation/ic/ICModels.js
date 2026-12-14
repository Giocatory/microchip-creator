/**
 * Событийные модели цифровых микросхем. Модель получает уровни входов (HIGH/LOW/FLOATING) при КАЖДОМ изменении
 * любого пина контроллера и сама определяет фронты — поэтому битовый обмен внутри одного такта симуляции не теряется.
 * Выходы: "HIGH" | "LOW" | "FLOATING" (Hi-Z).
 */
const H = "HIGH", L = "LOW", Z = "FLOATING";
const hi = (level, whenFloating = false) => (level === H ? true : level === L ? false : whenFloating);
const lvl = (bit) => (bit ? H : L);

/** 74HC595: 8-разрядный сдвиговый регистр со защёлкой и Z-состоянием. */
export class Shift595 {
  constructor() { this.reset(); }
  reset() {
    this.shift = Array(8).fill(false); // shift[0] = Q0 (последний вошедший бит), shift[7] = Q7
    this.storage = Array(8).fill(false);
    this.prev = { SRCLK: false, RCLK: false };
    this.warnings = [];
  }
  update(inputs) {
    this.warnings = [];
    // Неподключённые SRCLR/OE принимаются в «безопасное» состояние (как предупреждение в Proteus).
    if (inputs.SRCLR === Z) this.warnings.push("SRCLR не подключён — принят HIGH (сброс неактивен)");
    if (inputs.OE === Z) this.warnings.push("OE не подключён — принят LOW (выходы включены)");
    const srclr = hi(inputs.SRCLR, true), oe = hi(inputs.OE, false);
    const srclk = hi(inputs.SRCLK), rclk = hi(inputs.RCLK), ser = hi(inputs.SER);
    if (!srclr) this.shift.fill(false);
    const srclkRise = srclk && !this.prev.SRCLK, rclkRise = rclk && !this.prev.RCLK;
    // При одновременном фронте защёлка получает данные ДО сдвига (поведение реальной микросхемы).
    if (rclkRise) this.storage = [...this.shift];
    if (srclkRise && srclr) { this.shift = [ser, ...this.shift.slice(0, 7)]; }
    this.prev = { SRCLK: srclk, RCLK: rclk };
    this.oe = oe;
    return this;
  }
  outputs() {
    const out = {};
    for (let i = 0; i < 8; i++) out[`Q${i}`] = this.oe ? Z : lvl(this.storage[i]);
    out.Q7S = lvl(this.shift[7]);
    return out;
  }
  get value() { return this.storage.reduce((acc, bit, index) => acc | (bit ? 1 << index : 0), 0); }
}

/** 74HC165: параллельная загрузка по PL=0, сдвиг по фронту CP (при CE=0), выход Q7 = D7 после загрузки. */
export class Shift165 {
  constructor() { this.reset(); }
  reset() { this.reg = Array(8).fill(false); this.prev = { CP: false }; this.warnings = []; }
  update(inputs) {
    this.warnings = [];
    const pl = hi(inputs.PL, true), ce = hi(inputs.CE, false), cp = hi(inputs.CP), ds = hi(inputs.DS);
    if (inputs.PL === Z) this.warnings.push("PL не подключён — принят HIGH");
    if (!pl) { for (let i = 0; i < 8; i++) this.reg[i] = hi(inputs[`D${i}`]); }
    else if (cp && !this.prev.CP && !ce) { for (let i = 7; i > 0; i--) this.reg[i] = this.reg[i - 1]; this.reg[0] = ds; }
    this.prev = { CP: cp };
    return this;
  }
  outputs() { return { Q7: lvl(this.reg[7]), Q7N: lvl(!this.reg[7]) }; }
}

const CODE_B = [0x7E, 0x30, 0x6D, 0x79, 0x33, 0x5B, 0x5F, 0x70, 0x7F, 0x7B, 0x01, 0x4F, 0x37, 0x1D, 0x67, 0x00]; // 0-9, -, E, H, L, P, пробел (бит6=A … бит0=G)

/** MAX7219: SPI-подобный приёмник 16 бит (адрес + данные), защёлка по фронту LOAD, режимы decode/scan/intensity/shutdown/test. */
export class Max7219 {
  constructor() { this.reset(); }
  reset() {
    this.bits = []; this.prev = { CLK: false, LOAD: false };
    this.digits = Array(8).fill(0); this.decode = 0; this.intensity = 0; this.scanLimit = 7; this.shutdown = true; this.test = false;
    this.doutBit = false; this.frames = 0; this.last = null; this.warnings = [];
  }
  update(inputs) {
    const clk = hi(inputs.CLK), load = hi(inputs.LOAD), din = hi(inputs.DIN);
    if (clk && !this.prev.CLK) {
      this.bits.push(din ? 1 : 0);
      if (this.bits.length > 32) this.bits.shift();
      this.doutBit = this.bits.length > 16 ? this.bits[this.bits.length - 17] === 1 : false;
    }
    if (load && !this.prev.LOAD && this.bits.length >= 16) {
      const frame = this.bits.slice(-16);
      const address = parseInt(frame.slice(4, 8).join(""), 2);
      const data = parseInt(frame.slice(8).join(""), 2);
      this._write(address, data);
      this.frames += 1;
      this.bits = [];
    }
    this.prev = { CLK: clk, LOAD: load };
    return this;
  }
  _write(address, data) {
    this.last = { address, data };
    if (address >= 1 && address <= 8) this.digits[address - 1] = data;
    else if (address === 9) this.decode = data;
    else if (address === 10) this.intensity = data & 0x0F;
    else if (address === 11) this.scanLimit = data & 0x07;
    else if (address === 12) this.shutdown = (data & 1) === 0;
    else if (address === 15) this.test = (data & 1) === 1;
  }
  /** Маски сегментов (бит7=DP, бит6..0 = A..G) для каждого из 8 разрядов; digit 1 — крайний правый. */
  display() {
    if (this.test) return Array(8).fill(0xFF);
    if (this.shutdown) return Array(8).fill(0);
    return this.digits.map((raw, index) => {
      if (index > this.scanLimit) return 0;
      if ((this.decode >> index) & 1) return CODE_B[raw & 0x0F] | (raw & 0x80);
      return raw;
    });
  }
  outputs() { return { DOUT: lvl(this.doutBit) }; }
  text() {
    const glyphs = new Map([[0x7E, "0"], [0x30, "1"], [0x6D, "2"], [0x79, "3"], [0x33, "4"], [0x5B, "5"], [0x5F, "6"], [0x70, "7"], [0x7F, "8"], [0x7B, "9"], [0x01, "-"], [0x4F, "E"], [0x37, "H"], [0x0E, "L"], [0x67, "P"], [0x00, " "]]);
    return this.display().map((mask) => `${glyphs.get(mask & 0x7F) ?? "?"}${mask & 0x80 ? "." : ""}`).reverse().join("");
  }
}

const SEG = { 0: 0b1111110, 1: 0b0110000, 2: 0b1101101, 3: 0b1111001, 4: 0b0110011, 5: 0b1011011, 6: 0b0011111, 7: 0b1110000, 8: 0b1111111, 9: 0b1110011 };
/** CD4511: BCD → 7 сегментов, LE (защёлка), BI (гашение, активный LOW). Коды 10–15 гасят индикатор. */
export class Bcd7Seg {
  constructor() { this.latched = 0; this.reset(); }
  reset() { this.latched = 0; this.blank = false; }
  update(inputs) {
    const le = hi(inputs.LE, false);
    const code = (hi(inputs.A) ? 1 : 0) | (hi(inputs.B) ? 2 : 0) | (hi(inputs.C) ? 4 : 0) | (hi(inputs.D) ? 8 : 0);
    if (!le) this.latched = code;
    this.blank = !hi(inputs.BI, true);
    return this;
  }
  outputs() {
    const mask = this.blank || this.latched > 9 ? 0 : SEG[this.latched];
    const out = {};
    "abcdefg".split("").forEach((name, index) => { out[name] = lvl((mask >> (6 - index)) & 1); });
    return out;
  }
}

const KEYS = [["1", "2", "3", "A"], ["4", "5", "6", "B"], ["7", "8", "9", "C"], ["*", "0", "#", "D"]];
/** Матричная клавиатура 4×4: нажатая клавиша замыкает R(i) и C(j). Возвращает пары замкнутых контактов. */
export class Keypad4x4 {
  static get layout() { return KEYS; }
  static parse(text) {
    const wanted = new Set(String(text || "").split(/[\s,;]+/).map((item) => item.trim().toUpperCase()).filter(Boolean));
    const links = [];
    KEYS.forEach((row, r) => row.forEach((key, c) => { if (wanted.has(key)) links.push([`R${r}`, `C${c}`]); }));
    return links;
  }
}

/** Мультиплексный 4-разрядный индикатор с общим катодом: цифра светится, пока DIGn = LOW, а сегмент = HIGH.
 *  Видимость держится persistenceMs (инерция зрения), яркость ∝ скважности включения разряда. */
export class SevenSeg4Digit {
  constructor({ persistenceMs = 40 } = {}) { this.persistenceMs = persistenceMs; this.reset(); }
  reset() { this.lastMask = [0, 0, 0, 0]; this.lastLit = [-Infinity, -Infinity, -Infinity, -Infinity]; this.litMs = [0, 0, 0, 0]; this.windowStart = 0; this.lastTime = 0; this.activeDigit = -1; }
  /** timeMs — виртуальное время; вызывается при каждом изменении входов. */
  update(inputs, timeMs) {
    const dt = Math.max(0, timeMs - this.lastTime);
    if (this.activeDigit >= 0) this.litMs[this.activeDigit] += dt;
    this.lastTime = timeMs;
    let mask = 0;
    // Формат масок как у MAX7219: бит7 = DP, бит6..0 = A..G
    [["A", 6], ["B", 5], ["C", 4], ["D", 3], ["E", 2], ["F", 1], ["G", 0], ["DP", 7]].forEach(([name, bit]) => { if (hi(inputs[name])) mask |= 1 << bit; });
    this.activeDigit = -1;
    for (let d = 0; d < 4; d++) {
      if (inputs[`DIG${d + 1}`] === L) { this.activeDigit = d; this.lastMask[d] = mask; this.lastLit[d] = timeMs; }
    }
    return this;
  }
  display(nowMs) {
    return this.lastMask.map((mask, index) => (nowMs - this.lastLit[index] <= this.persistenceMs ? mask : 0));
  }
}

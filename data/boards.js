/**
 * Описание плат: Arduino-семейство, ESP32/ESP8266, Raspberry Pi Pico и Raspberry Pi.
 * Из одной спецификации получаются (1) определение компонента для каталога (пины, размеры, настройки)
 * и (2) конфигурация для виртуальной машины (напряжение логики, АЦП, ШИМ, прерывания, питание, язык).
 */
const mkPin = (name, direction, side, offset, label) => ({ name, direction, side, offset, ...(label ? { label } : {}) });
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const set = (...lists) => new Set(lists.flat());

/** Равномерно раскладывает пины по стороне карточки. */
function placeSide(items, side) {
  return items.map((item, index) => mkPin(item.name, item.direction || "inout", side, items.length === 1 ? 50 : 3 + index * (94 / (items.length - 1)), item.label));
}

const specs = [];
const add = (spec) => { specs.push(spec); return spec; };

// ---------- Arduino ----------
const avrDigital = (count) => range(0, count - 1).map((i) => `D${i}`);
const avrAnalog = (count) => range(0, count - 1).map((i) => `A${i}`);
const arduinoBase = { family: "arduino", language: "arduino", languages: ["arduino"], adcBits: 10, rout: 25, maxPinMa: 40, powerOut: { "5V": 5 }, ground: ["GND"], pullupOhms: 35000 };

add({ ...arduinoBase, type: "microcontroller", title: "Arduino Uno", icon: "UNO", subtitle: "ATmega328P · 16 MHz · 5 V", boardModel: "uno", vdd: 5,
  digital: avrDigital(14), analog: avrAnalog(6), pwm: [3, 5, 6, 9, 10, 11].map((n) => `D${n}`), interrupts: ["D2", "D3"], led: "D13", legacyLayout: true });
add({ ...arduinoBase, type: "arduino-nano", title: "Arduino Nano", icon: "NANO", subtitle: "ATmega328P · 16 MHz · Compact", boardModel: "nano", vdd: 5,
  digital: avrDigital(14), analog: avrAnalog(6), pwm: [3, 5, 6, 9, 10, 11].map((n) => `D${n}`), interrupts: ["D2", "D3"], led: "D13", legacyLayout: true });
add({ ...arduinoBase, type: "arduino-mega", title: "Arduino Mega 2560", icon: "MEGA", subtitle: "ATmega2560 · 54 цифровых · 16 аналоговых", boardModel: "mega", vdd: 5,
  digital: avrDigital(54), analog: avrAnalog(16), pwm: [...range(2, 13), 44, 45, 46].map((n) => `D${n}`), interrupts: ["D2", "D3", "D18", "D19", "D20", "D21"], led: "D13", extraPower: { "3V3": 3.3 } });
add({ ...arduinoBase, type: "arduino-leonardo", title: "Arduino Leonardo", icon: "LEO", subtitle: "ATmega32U4 · USB HID · 5 V", boardModel: "leonardo", vdd: 5,
  digital: avrDigital(14), analog: avrAnalog(6), pwm: [3, 5, 6, 9, 10, 11, 13].map((n) => `D${n}`), interrupts: ["D0", "D1", "D2", "D3", "D7"], led: "D13" });
add({ ...arduinoBase, type: "arduino-pro-micro", title: "Arduino Pro Micro", icon: "PRO µ", subtitle: "ATmega32U4 · 16 MHz · мини", boardModel: "promicro", vdd: 5,
  digital: ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D14", "D15", "D16", "D17"], analog: avrAnalog(4), pwm: ["D3", "D5", "D6", "D9", "D10"], interrupts: ["D0", "D1", "D2", "D3", "D7"], led: "D17" });
add({ ...arduinoBase, type: "arduino-nano-every", title: "Arduino Nano Every", icon: "EVERY", subtitle: "ATmega4809 · 20 MHz · 5 V", boardModel: "nano-every", vdd: 5,
  digital: avrDigital(14), analog: avrAnalog(8), pwm: ["D3", "D5", "D6", "D9", "D10"], interrupts: avrDigital(14), led: "D13" });
add({ ...arduinoBase, type: "arduino-uno-r4", title: "Arduino Uno R4", icon: "R4", subtitle: "Renesas RA4M1 · 48 MHz · 5 V", boardModel: "uno-r4", vdd: 5, adcBits: 12,
  digital: avrDigital(14), analog: avrAnalog(6), pwm: [3, 5, 6, 9, 10, 11].map((n) => `D${n}`), interrupts: ["D2", "D3"], led: "D13", extraPower: { "3V3": 3.3 } });
add({ ...arduinoBase, type: "arduino-due", title: "Arduino Due", icon: "DUE", subtitle: "SAM3X8E · 84 MHz · 3.3 V · ADC 12 бит", boardModel: "due", vdd: 3.3, adcBits: 12, rout: 30, maxPinMa: 15,
  digital: avrDigital(54), analog: avrAnalog(12), pwm: range(2, 13).map((n) => `D${n}`), interrupts: "all", led: "D13", powerOut: { "3V3": 3.3, "5V": 5 } });
add({ ...arduinoBase, type: "arduino-mkr-1010", title: "Arduino MKR WiFi 1010", icon: "MKR", subtitle: "SAMD21 · u-blox WiFi · 3.3 V", boardModel: "mkr1010", vdd: 3.3, adcBits: 12, rout: 30, maxPinMa: 7, wifi: true,
  digital: avrDigital(15), analog: avrAnalog(7), pwm: [...range(0, 8), 10].map((n) => `D${n}`), interrupts: "all", led: "D6", powerOut: { "3V3": 3.3, "5V": 5 } });

// ---------- ESP32 / ESP8266 ----------
const gp = (n) => `GPIO${n}`;
const espBase = { family: "esp", language: "arduino", languages: ["arduino", "python"], vdd: 3.3, rout: 35, maxPinMa: 40, pullupOhms: 45000, wifi: true, bluetooth: true, pwm: "all", interrupts: "all", numberPrefix: "GPIO" };
const esp32Gpio = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39];
add({ ...espBase, type: "esp32-devkit", title: "ESP32 DevKit V1", icon: "ESP32", subtitle: "Xtensa LX6 ×2 · 240 MHz · WiFi + BT", boardModel: "esp32", adcBits: 12,
  digital: esp32Gpio.map(gp), analog: [32, 33, 34, 35, 36, 39, 4, 2, 15, 13, 12, 14, 27, 25, 26, 0].map(gp), inputOnly: [34, 35, 36, 39].map(gp), led: "GPIO2",
  powerOut: { "3V3": 3.3, VIN: 5 }, ground: ["GND_1", "GND_2", "GND_3"], dac: ["GPIO25", "GPIO26"], touch: [4, 0, 2, 15, 13, 12, 14, 27, 33, 32].map(gp) });
add({ ...espBase, type: "esp32-s3", title: "ESP32-S3 DevKitC", icon: "S3", subtitle: "Xtensa LX7 ×2 · 240 MHz · WiFi + BLE 5", boardModel: "esp32s3", adcBits: 12,
  digital: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 47, 48].map(gp), analog: range(1, 20).filter((n) => ![19, 20].includes(n)).map(gp), led: "GPIO48",
  powerOut: { "3V3": 3.3, "5V": 5 }, ground: ["GND_1", "GND_2"] });
add({ ...espBase, type: "esp32-c3", title: "ESP32-C3 DevKitM", icon: "C3", subtitle: "RISC-V 160 MHz · WiFi + BLE 5", boardModel: "esp32c3", adcBits: 12,
  digital: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 18, 19, 20, 21].map(gp), analog: range(0, 4).map(gp), led: "GPIO8", powerOut: { "3V3": 3.3, "5V": 5 }, ground: ["GND_1", "GND_2"] });
add({ ...espBase, type: "esp8266-nodemcu", title: "ESP8266 NodeMCU", icon: "8266", subtitle: "Tensilica L106 · 80 MHz · WiFi", boardModel: "esp8266", adcBits: 10, bluetooth: false, maxPinMa: 12,
  digital: [16, 5, 4, 0, 2, 14, 12, 13, 15, 3, 1].map(gp), analog: ["A0"], led: "GPIO2", ledActiveLow: true, powerOut: { "3V3": 3.3, VIN: 5 }, ground: ["GND_1", "GND_2"],
  pwmExclude: ["GPIO16"], interruptExclude: ["GPIO16"],
  labels: { GPIO16: "D0", GPIO5: "D1", GPIO4: "D2", GPIO0: "D3", GPIO2: "D4", GPIO14: "D5", GPIO12: "D6", GPIO13: "D7", GPIO15: "D8", GPIO3: "RX", GPIO1: "TX" },
  constants: { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, RX: 3, TX: 1, A0: "A0" } });

// ---------- Raspberry Pi Pico ----------
const picoBase = { family: "pico", language: "python", languages: ["python", "arduino"], vdd: 3.3, adcBits: 12, rout: 40, maxPinMa: 12, pullupOhms: 50000, pwm: "all", interrupts: "all", numberPrefix: "GP",
  digital: [...range(0, 22), 26, 27, 28, 25].map((n) => `GP${n}`), analog: ["GP26", "GP27", "GP28"], led: "GP25", powerOut: { "3V3": 3.3, VBUS: 5, VSYS: 5 }, ground: ["GND_1", "GND_2", "GND_3", "GND_4"],
  labels: { GP25: "LED·GP25" }, constants: { LED_BUILTIN: 25 } };
add({ ...picoBase, type: "pi-pico", title: "Raspberry Pi Pico", icon: "PICO", subtitle: "RP2040 ×2 · 133 MHz · 3.3 V · MicroPython", boardModel: "pico" });
add({ ...picoBase, type: "pi-pico-w", title: "Raspberry Pi Pico W", icon: "PICO W", subtitle: "RP2040 · WiFi CYW43 · MicroPython", boardModel: "pico-w", wifi: true });

// ---------- Raspberry Pi (Linux, 40-пиновая гребёнка) ----------
const piGpio = range(2, 27).map((n) => `GPIO${n}`);
const piBase = { family: "pi", language: "python", languages: ["python"], vdd: 3.3, adcBits: 0, rout: 50, maxPinMa: 16, pullupOhms: 50000, pwm: "all", interrupts: "all", numberPrefix: "GPIO",
  digital: piGpio, analog: [], led: null, powerOut: { "3V3_1": 3.3, "3V3_2": 3.3, "5V_1": 5, "5V_2": 5 }, ground: ["GND_1", "GND_2", "GND_3", "GND_4", "GND_5", "GND_6", "GND_7", "GND_8"], header40: true, wifi: true, bluetooth: true };
add({ ...piBase, type: "pi-zero-2w", title: "Raspberry Pi Zero 2 W", icon: "ZERO 2W", subtitle: "BCM2710A1 ×4 · 1 GHz · Python 3", boardModel: "pi-zero-2w" });
add({ ...piBase, type: "pi-3b", title: "Raspberry Pi 3 B+", icon: "PI 3B+", subtitle: "BCM2837B0 ×4 · 1.4 GHz · Python 3", boardModel: "pi-3b" });
add({ ...piBase, type: "pi-4b", title: "Raspberry Pi 4 B", icon: "PI 4B", subtitle: "BCM2711 ×4 · 1.5 GHz · Python 3", boardModel: "pi-4b" });
add({ ...piBase, type: "pi-5", title: "Raspberry Pi 5", icon: "PI 5", subtitle: "BCM2712 ×4 · 2.4 GHz · Python 3", boardModel: "pi-5" });

/** Физическая нумерация гребёнки 40 pin (режим GPIO.BOARD) → BCM. */
export const PI_BOARD_TO_BCM = Object.freeze({ 3: 2, 5: 3, 7: 4, 8: 14, 10: 15, 11: 17, 12: 18, 13: 27, 15: 22, 16: 23, 18: 24, 19: 10, 21: 9, 22: 25, 23: 11, 24: 8, 26: 7, 27: 0, 28: 1, 29: 5, 31: 6, 32: 12, 33: 13, 35: 19, 36: 16, 37: 26, 38: 20, 40: 21 });
const PI_HEADER = [["3V3_1", "5V_1"], ["GPIO2", "5V_2"], ["GPIO3", "GND_1"], ["GPIO4", "GPIO14"], ["GND_2", "GPIO15"], ["GPIO17", "GPIO18"], ["GPIO27", "GND_3"], ["GPIO22", "GPIO23"], ["3V3_2", "GPIO24"], ["GPIO10", "GND_4"], ["GPIO9", "GPIO25"], ["GPIO11", "GPIO8"], ["GND_5", "GPIO7"], ["ID_SD", "ID_SC"], ["GPIO5", "GND_6"], ["GPIO6", "GPIO12"], ["GPIO13", "GND_7"], ["GPIO19", "GPIO16"], ["GPIO26", "GPIO20"], ["GND_8", "GPIO21"]];

// ---------- Построение конфигурации ----------
function buildConfig(spec) {
  const digital = spec.digital, gpio = new Set([...digital, ...(spec.analog || [])]);
  const analog = new Set(spec.analog || []);
  const all = (value, exclude = []) => (value === "all" ? new Set(digital.filter((name) => !exclude.includes(name) && !(spec.inputOnly || []).includes(name))) : new Set(value || []));
  const pwm = all(spec.pwm, spec.pwmExclude), interrupts = spec.interrupts === "all" ? new Set([...digital].filter((name) => !(spec.interruptExclude || []).includes(name))) : new Set(spec.interrupts || []);
  const powerOut = { ...(spec.powerOut || {}), ...(spec.extraPower || {}) };
  const aliases = {};
  for (const [name, label] of Object.entries(spec.labels || {})) aliases[label.toUpperCase()] = name;
  const constants = { ...(spec.family === "arduino" ? {} : {}), ...(spec.constants || {}) };
  const config = {
    type: spec.type, title: spec.title, family: spec.family, vdd: spec.vdd, adcBits: spec.adcBits, adcMax: spec.adcBits ? 2 ** spec.adcBits - 1 : 0,
    language: spec.language, languages: spec.languages, rout: spec.rout, maxPinMa: spec.maxPinMa, pullupOhms: spec.pullupOhms,
    gpio, analog, pwm, interrupts, powerOut, ground: new Set(spec.ground), led: spec.led, ledActiveLow: Boolean(spec.ledActiveLow), wifi: Boolean(spec.wifi), bluetooth: Boolean(spec.bluetooth),
    inputOnly: new Set(spec.inputOnly || []), constants, aliases, numberPrefix: spec.numberPrefix || "D", header40: Boolean(spec.header40), boardModel: spec.boardModel,
    isGpio: (name) => gpio.has(name),
    isGround: (name) => spec.ground.includes(name),
    numberToPin(n) {
      const name = `${spec.numberPrefix || "D"}${n}`;
      return gpio.has(name) ? name : null;
    },
    /** Число, «D5», «GPIO4», «GP25», «A0» или метка платы (D1 на NodeMCU) → внутреннее имя пина. */
    resolve(value) {
      if (typeof value === "number" && Number.isInteger(value)) return config.numberToPin(value);
      if (typeof value !== "string") return null;
      const normalized = value.trim().toUpperCase();
      if (gpio.has(normalized)) return normalized;
      if (aliases[normalized]) return aliases[normalized];
      if (/^\d+$/.test(normalized)) return config.numberToPin(Number(normalized));
      const asGpio = normalized.match(/^(?:GPIO|GP)(\d+)$/);
      if (asGpio) return config.numberToPin(Number(asGpio[1]));
      return null;
    },
    label: (name) => (spec.labels || {})[name] || name
  };
  return config;
}

export const BOARD_SPECS = Object.freeze(specs);
export const BOARDS = Object.freeze(Object.fromEntries(specs.map((spec) => [spec.type, buildConfig(spec)])));
export const getBoard = (type) => BOARDS[type] || null;
export const BOARD_TYPES = new Set(specs.map((spec) => spec.type));

/** Определение компонента каталога для платы. Uno/Nano сохраняют привычную раскладку. */
export function boardDefinition(spec) {
  const power = Object.keys({ ...(spec.powerOut || {}), ...(spec.extraPower || {}) });
  const grounds = spec.ground || [];
  let pins, width = 210, minHeight = 270;
  if (spec.legacyLayout) {
    pins = [
      ...spec.digital.map((name, index) => mkPin(name, "inout", "left", 5 + index * 6.9)),
      ...spec.analog.map((name, index) => mkPin(name, "inout", "right", 9 + index * 13.2)),
      mkPin("5V", "inout", "right", 88), mkPin("GND", "inout", "right", 96)
    ];
  } else if (spec.header40) {
    const left = PI_HEADER.map(([a]) => ({ name: a, label: a.replace(/_\d$/, "") })), right = PI_HEADER.map(([, b]) => ({ name: b, label: b.replace(/_\d$/, "") }));
    pins = [...placeSide(left, "left"), ...placeSide(right, "right")];
    width = 260; minHeight = 420;
  } else {
    const analogNames = new Set(spec.analog || []);
    const arduino = spec.family === "arduino";
    const digitalItems = spec.digital.map((name) => ({ name, label: (spec.labels || {})[name] || name }));
    const analogItems = arduino ? (spec.analog || []).map((name) => ({ name })) : [];
    const gpioItems = arduino ? digitalItems : digitalItems.concat(spec.analog.filter((name) => !spec.digital.includes(name)).map((name) => ({ name, label: name })));
    const powerItems = [...power, ...grounds].map((name) => ({ name, label: name.replace(/_\d$/, "") }));
    let left, right;
    if (arduino && gpioItems.length > 30) { const half = Math.ceil(gpioItems.length / 2); left = gpioItems.slice(0, half); right = [...gpioItems.slice(half), ...analogItems, ...powerItems]; }
    else if (arduino) { left = gpioItems; right = [...analogItems, ...powerItems]; }
    else { const half = Math.ceil(gpioItems.length / 2); left = gpioItems.slice(0, half); right = [...gpioItems.slice(half), ...powerItems]; }
    void analogNames;
    pins = [...placeSide(left, "left"), ...placeSide(right, "right")];
    const rows = Math.max(left.length, right.length);
    minHeight = Math.max(270, rows * 15 + 40);
    width = spec.family === "arduino" ? 220 : 240;
  }
  const ghz = spec.subtitle.match(/(\d+(?:\.\d+)?) GHz/), mhz = spec.subtitle.match(/(\d+(?:\.\d+)?) MHz/);
  const settings = [{ key: "clockMHz", label: "Частота CPU", min: 1, max: 3000, step: 1, unit: "MHz", default: ghz ? Number(ghz[1]) * 1000 : mhz ? Number(mhz[1]) : 16 }];
  if (spec.languages.length > 1) settings.push({ key: "language", label: "Язык программы", type: "select", options: [{ value: "arduino", label: "Arduino C++ (подмножество)" }, { value: "python", label: "Python / MicroPython" }], default: spec.language });
  return { title: spec.title, family: "mcu", group: "boards", icon: spec.icon, subtitle: spec.subtitle, boardModel: spec.boardModel, width, minHeight, pins, settings };
}

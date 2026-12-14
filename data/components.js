import { partOptions } from "./parts.js";
import { BOARD_SPECS, BOARD_TYPES, boardDefinition } from "./boards.js";
/**
 * Каталог компонентов Microchip Creator v0.5.
 * direction: input | output | inout. Аналоговые уровни хранятся как числа 0..1023,
 * PWM — 0..255, остальные цифровые сигналы: HIGH/LOW/FLOATING.
 */
const pin = (name, direction, side, offset) => ({ name, direction, side, offset });
const twoPowerPins = [pin("VCC", "input", "left", 24), pin("GND", "input", "left", 76)];
const analogSensorPins = [
  pin("VCC", "input", "left", 18), pin("GND", "input", "left", 82),
  pin("AO", "output", "right", 38), pin("DO", "output", "right", 70)
];
const displayPins = [
  pin("VCC", "input", "left", 16), pin("GND", "input", "left", 38),
  pin("SDA", "input", "left", 62), pin("SCL", "input", "left", 84)
];
const digitalPins = Array.from({ length: 14 }, (_, index) =>
  pin(`D${index}`, "inout", "left", 5 + index * 6.9)
);
const analogPins = Array.from({ length: 6 }, (_, index) =>
  pin(`A${index}`, "inout", "right", 9 + index * 13.2)
);

export const componentGroups = Object.freeze([
  { id: "boards", title: "Платы и контроллеры", icon: "▦" },
  { id: "power", title: "Питание и пассивные элементы", icon: "ϟ" },
  { id: "inputs", title: "Кнопки и датчики", icon: "◉" },
  { id: "logic", title: "Логические микросхемы", icon: "◈" },
  { id: "outputs", title: "Индикация и исполнительные устройства", icon: "▣" },
  { id: "displays", title: "Дисплеи и интерфейсы", icon: "▤" },
  { id: "modules", title: "Модули и радиосвязь", icon: "⌁" },
  { id: "analog", title: "Аналоговые элементы и источники", icon: "∿" },
  { id: "instruments", title: "Измерительные приборы", icon: "◔" },
  { id: "digitalic", title: "Цифровые ИС и интерфейсы", icon: "▥" }
]);

export const componentCatalog = Object.freeze({
  ...Object.fromEntries(BOARD_SPECS.filter((spec) => !spec.legacyLayout).map((spec) => [spec.type, boardDefinition(spec)])),
  // Платы
  microcontroller: {
    title: "Arduino Uno", family: "mcu", group: "boards", icon: "UNO", subtitle: "ATmega328P · 16 MHz · GPIO",
    boardModel: "uno", width: 210, minHeight: 270,
    pins: [...digitalPins, ...analogPins,
      pin("5V", "inout", "right", 88), pin("GND", "inout", "right", 96)],
    settings: [{ key: "clockMHz", label: "Частота CPU", min: 1, max: 32, step: 1, unit: "MHz", default: 16 }]
  },
  "arduino-nano": {
    title: "Arduino Nano", family: "mcu", group: "boards", icon: "NANO", subtitle: "ATmega328P · 16 MHz · Compact",
    boardModel: "nano", width: 210, minHeight: 270,
    pins: [...digitalPins, ...analogPins,
      pin("5V", "inout", "right", 88), pin("GND", "inout", "right", 96)],
    settings: [{ key: "clockMHz", label: "Частота CPU", min: 1, max: 32, step: 1, unit: "MHz", default: 16 }]
  },

  // Питание и пассивные элементы
  "power-5v": {
    title: "Источник 5V", family: "power", group: "power", icon: "ϟ", subtitle: "DC · 5.0V",
    pins: [pin("VCC", "output", "right", 50)]
  },
  "power-3v3": {
    title: "Источник 3.3V", family: "power", group: "power", icon: "ϟ", subtitle: "DC · 3.3V",
    pins: [pin("VCC", "output", "right", 50)]
  },
  ground: {
    title: "Земля (GND)", family: "power", group: "power", icon: "⏚", subtitle: "Общий потенциал · 0V",
    pins: [pin("GND", "output", "right", 50)]
  },
  resistor: {
    title: "Резистор", family: "passive", group: "power", icon: "▱", subtitle: "RESISTOR · Ω",
    pins: [pin("A", "inout", "left", 50), pin("B", "inout", "right", 50)],
    settings: [{ key: "resistance", label: "Сопротивление", type: "number", baseUnit: "Ω", scale: 1, min: 0.01, max: 100000000, unit: "Ω", default: 220 }]
  },
  capacitor: {
    title: "Конденсатор", family: "passive", group: "power", icon: "║", subtitle: "CAPACITOR · µF",
    pins: [pin("A", "inout", "left", 50), pin("B", "inout", "right", 50)],
    settings: [{ key: "capacitance", label: "Ёмкость", type: "number", baseUnit: "F", scale: 1e6, min: 0.000001, max: 100000, unit: "µF", default: 100 }]
  },
  diode: {
    title: "Диод", family: "passive", group: "power", icon: "▷|", subtitle: "DIODE · POLARITY",
    pins: [pin("ANODE", "input", "left", 50), pin("CATHODE", "output", "right", 50)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.diode, default: "generic" }, { key: "kind", label: "Тип (универсальный)", type: "select", options: [{ value: "silicon", label: "Кремниевый 1N4148 (≈0.7 В)" }, { value: "rectifier", label: "Выпрямительный 1N4007" }, { value: "schottky", label: "Шоттки 1N5819 (≈0.3 В)" }], default: "silicon" }]
  },
  "transistor-npn": {
    title: "NPN-транзистор", family: "passive", group: "power", icon: "NPN", subtitle: "BJT · SWITCH",
    pins: [pin("B", "input", "left", 25), pin("C", "inout", "right", 25), pin("E", "inout", "right", 75)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.npn, default: "generic" }, { key: "beta", label: "β для универсального", min: 10, max: 800, step: 10, unit: "", default: 100 }]
  },
  "mosfet-n": {
    title: "N-MOSFET", family: "passive", group: "power", icon: "MOS", subtitle: "LOGIC LEVEL · SWITCH",
    pins: [pin("G", "input", "left", 50), pin("D", "inout", "right", 25), pin("S", "inout", "right", 75)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.nmos, default: "generic" }, { key: "vth", label: "Порог Vgs(th) (универсальный)", min: 0.5, max: 5, step: 0.1, unit: "В", default: 2 }]
  },
  "relay-module": {
    title: "Релейный модуль", family: "output", group: "outputs", icon: "RLY", subtitle: "RELAY · 1 CHANNEL",
    pins: [...twoPowerPins, pin("IN", "input", "right", 50)],
    settings: [{ key: "activeLow", label: "Активный уровень", type: "select", options: [{ value: false, label: "HIGH" }, { value: true, label: "LOW" }], default: false }]
  },

  // Цифровая логика
  "gate-and": {
    title: "AND", family: "logic", group: "logic", icon: "&", subtitle: "A · B → OUT",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "gate-or": {
    title: "OR", family: "logic", group: "logic", icon: "≥1", subtitle: "A + B → OUT",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "gate-not": {
    title: "NOT", family: "logic", group: "logic", icon: "¬", subtitle: "¬A → OUT",
    pins: [pin("IN", "input", "left", 54), pin("OUT", "output", "right", 54)]
  },
  "gate-xor": {
    title: "XOR", family: "logic", group: "logic", icon: "=1", subtitle: "A ⊕ B → OUT",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "gate-nand": {
    title: "NAND", family: "logic", group: "logic", icon: "&̅", subtitle: "NOT AND",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "gate-nor": {
    title: "NOR", family: "logic", group: "logic", icon: "≥̅", subtitle: "NOT OR",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "gate-xnor": {
    title: "XNOR", family: "logic", group: "logic", icon: "=̅", subtitle: "NOT XOR",
    pins: [pin("A", "input", "left", 36), pin("B", "input", "left", 72), pin("OUT", "output", "right", 54)]
  },
  "buffer-gate": {
    title: "Буфер", family: "logic", group: "logic", icon: "▷", subtitle: "SIGNAL BUFFER",
    pins: [pin("IN", "input", "left", 54), pin("OUT", "output", "right", 54)]
  },
  "ic-74hc595": {
    title: "74HC595", family: "logic", group: "digitalic", icon: "595", subtitle: "8-BIT SHIFT REGISTER · LATCH · 3-STATE",
    pins: [pin("SER", "input", "left", 14), pin("SRCLK", "input", "left", 30), pin("RCLK", "input", "left", 46), pin("OE", "input", "left", 62), pin("SRCLR", "input", "left", 78),
      pin("Q0", "output", "right", 8), pin("Q1", "output", "right", 20), pin("Q2", "output", "right", 32), pin("Q3", "output", "right", 44), pin("Q4", "output", "right", 56), pin("Q5", "output", "right", 68), pin("Q6", "output", "right", 80), pin("Q7", "output", "right", 92), pin("Q7S", "output", "left", 92)]
  },

  // Кнопки и сенсоры
  button: {
    title: "Кнопка", family: "input", group: "inputs", icon: "▣", subtitle: "INPUT · DIGITAL",
    pins: [pin("OUT", "output", "right", 54)],
    settings: [{ key: "buttonState", label: "Состояние кнопки", type: "select", options: [{ value: "LOW", label: "LOW · отпущена" }, { value: "HIGH", label: "HIGH · нажата" }], default: "LOW" }]
  },
  "toggle-switch": {
    title: "Переключатель", family: "input", group: "inputs", icon: "⏽", subtitle: "TOGGLE · DIGITAL",
    pins: [pin("OUT", "output", "right", 54)],
    settings: [{ key: "buttonState", label: "Положение", type: "select", options: [{ value: "LOW", label: "OFF" }, { value: "HIGH", label: "ON" }], default: "LOW" }]
  },
  potentiometer: {
    title: "Потенциометр", family: "sensor", group: "inputs", icon: "◉", subtitle: "ANALOG · 0–1023",
    pins: [pin("VCC", "input", "left", 18), pin("GND", "input", "left", 82), pin("SIG", "output", "right", 50)],
    settings: [{ key: "value", label: "Положение движка", min: 0, max: 1023, step: 1, unit: "/1023", default: 512 }]
  },
  "temperature-sensor": {
    title: "Датчик температуры", family: "sensor", group: "inputs", icon: "℃", subtitle: "ANALOG · °C",
    pins: [...twoPowerPins, pin("AO", "output", "right", 52)],
    settings: [{ key: "temperature", label: "Температура", min: -40, max: 125, step: 0.5, unit: "°C", default: 24 }]
  },
  photoresistor: {
    title: "Фоторезистор", family: "sensor", group: "inputs", icon: "☼", subtitle: "LIGHT · LDR",
    pins: [...twoPowerPins, pin("AO", "output", "right", 52)],
    settings: [{ key: "lightLevel", label: "Освещённость", min: 0, max: 100, step: 1, unit: "%", default: 65 }]
  },
  "humidity-sensor": {
    title: "Датчик влажности", family: "sensor", group: "inputs", icon: "%", subtitle: "HUMIDITY · %",
    pins: [...twoPowerPins, pin("AO", "output", "right", 52)],
    settings: [{ key: "humidity", label: "Влажность", min: 0, max: 100, step: 1, unit: "%", default: 48 }]
  },
  "soil-sensor": {
    title: "Влажность почвы", family: "sensor", group: "inputs", icon: "♧", subtitle: "SOIL · ANALOG",
    pins: [...twoPowerPins, pin("AO", "output", "right", 52)],
    settings: [{ key: "moisture", label: "Влажность почвы", min: 0, max: 100, step: 1, unit: "%", default: 35 }]
  },
  "gas-sensor": {
    title: "Газовый датчик MQ", family: "sensor", group: "inputs", icon: "◌", subtitle: "GAS · MQ ANALOG",
    pins: [...twoPowerPins, pin("AO", "output", "right", 38), pin("DO", "output", "right", 72)],
    settings: [{ key: "gasLevel", label: "Уровень газа", min: 0, max: 1000, step: 1, unit: "ppm*", default: 180 }, { key: "threshold", label: "Порог DO", min: 0, max: 1000, step: 1, unit: "ppm", default: 350 }]
  },
  "sound-sensor": {
    title: "Датчик звука", family: "sensor", group: "inputs", icon: "♫", subtitle: "SOUND · ANALOG",
    pins: [...twoPowerPins, pin("AO", "output", "right", 38), pin("DO", "output", "right", 72)],
    settings: [{ key: "soundLevel", label: "Уровень звука", min: 0, max: 1023, step: 1, unit: "/1023", default: 120 }, { key: "threshold", label: "Порог DO", min: 0, max: 1023, step: 1, unit: "/1023", default: 400 }]
  },
  "pressure-sensor": {
    title: "Датчик давления", family: "sensor", group: "inputs", icon: "P", subtitle: "PRESSURE · ANALOG",
    pins: [...twoPowerPins, pin("AO", "output", "right", 52)],
    settings: [{ key: "pressure", label: "Давление", min: 300, max: 1200, step: 1, unit: "hPa", default: 1013 }]
  },
  "joystick-module": {
    title: "Джойстик", family: "sensor", group: "inputs", icon: "✣", subtitle: "X/Y · ANALOG · SW",
    pins: [pin("VCC", "input", "left", 12), pin("GND", "input", "left", 88), pin("VRX", "output", "right", 25), pin("VRY", "output", "right", 50), pin("SW", "output", "right", 75)],
    settings: [{ key: "xValue", label: "Ось X", min: 0, max: 1023, step: 1, unit: "/1023", default: 512 }, { key: "yValue", label: "Ось Y", min: 0, max: 1023, step: 1, unit: "/1023", default: 512 }, { key: "switchState", label: "Кнопка SW", type: "select", options: [{ value: "LOW", label: "Отпущена" }, { value: "HIGH", label: "Нажата" }], default: "LOW" }]
  },
  ultrasonic: {
    title: "Ультразвуковой HC-SR04", family: "sensor", group: "inputs", icon: ")))", subtitle: "DISTANCE · cm",
    pins: [pin("VCC", "input", "left", 15), pin("GND", "input", "left", 85), pin("TRIG", "input", "left", 42), pin("ECHO", "output", "right", 58)],
    settings: [{ key: "distanceCm", label: "Расстояние", min: 2, max: 400, step: 1, unit: "cm", default: 80 }]
  },
  "pir-sensor": {
    title: "PIR-датчик движения", family: "sensor", group: "inputs", icon: "◉", subtitle: "MOTION · DIGITAL",
    pins: [...twoPowerPins, pin("OUT", "output", "right", 52)],
    settings: [{ key: "motion", label: "Движение", type: "select", options: [{ value: false, label: "Нет" }, { value: true, label: "Обнаружено" }], default: false }]
  },
  "ir-obstacle": {
    title: "ИК-датчик препятствий", family: "sensor", group: "inputs", icon: "IR", subtitle: "OBSTACLE · DIGITAL",
    pins: [...twoPowerPins, pin("OUT", "output", "right", 52)],
    settings: [{ key: "obstacle", label: "Препятствие", type: "select", options: [{ value: false, label: "Нет" }, { value: true, label: "Обнаружено" }], default: false }]
  },
  "reed-switch": {
    title: "Геркон", family: "sensor", group: "inputs", icon: "↔", subtitle: "MAGNETIC · DIGITAL",
    pins: [pin("VCC", "input", "left", 28), pin("GND", "input", "left", 72), pin("OUT", "output", "right", 50)],
    settings: [{ key: "closed", label: "Контакт", type: "select", options: [{ value: false, label: "Открыт" }, { value: true, label: "Замкнут" }], default: false }]
  },
  "tilt-switch": {
    title: "Датчик наклона", family: "sensor", group: "inputs", icon: "⌁", subtitle: "TILT · DIGITAL",
    pins: [pin("VCC", "input", "left", 28), pin("GND", "input", "left", 72), pin("OUT", "output", "right", 50)],
    settings: [{ key: "tilted", label: "Наклон", type: "select", options: [{ value: false, label: "Ровно" }, { value: true, label: "Наклонён" }], default: false }]
  },
  "rotary-encoder": {
    title: "Энкодер KY-040", family: "sensor", group: "inputs", icon: "↻", subtitle: "ROTARY · CLK/DT/SW",
    pins: [pin("VCC", "input", "left", 12), pin("GND", "input", "left", 88), pin("CLK", "output", "right", 28), pin("DT", "output", "right", 50), pin("SW", "output", "right", 72)],
    settings: [{ key: "position", label: "Положение", min: -100, max: 100, step: 1, unit: "steps", default: 0 }, { key: "switchState", label: "Кнопка", type: "select", options: [{ value: "LOW", label: "Отпущена" }, { value: "HIGH", label: "Нажата" }], default: "LOW" }]
  },

  // Выходы и исполнительные устройства
  led: {
    title: "Светодиод", family: "output", group: "outputs", icon: "●", subtitle: "LED · POLARITY",
    pins: [pin("ANODE", "input", "left", 36), pin("CATHODE", "input", "left", 72)],
    settings: [{ key: "color", label: "Цвет (прямое падение)", type: "select", options: partOptions.led, default: "red" }]
  },
  "rgb-led": {
    title: "RGB-светодиод", family: "output", group: "outputs", icon: "RGB", subtitle: "PWM · R/G/B",
    pins: [pin("R", "input", "left", 20), pin("G", "input", "left", 40), pin("B", "input", "left", 60), pin("GND", "input", "left", 82)]
  },
  motor: {
    title: "DC-мотор", family: "output", group: "outputs", icon: "↻", subtitle: "MOTOR · H-BRIDGE",
    pins: [pin("+", "input", "left", 36), pin("−", "input", "left", 72)]
  },
  servo: {
    title: "Сервопривод SG90", family: "output", group: "outputs", icon: "◩", subtitle: "SERVO · 0–180°",
    pins: [pin("VCC", "input", "left", 20), pin("GND", "input", "left", 80), pin("SIG", "input", "right", 50)]
  },
  buzzer: {
    title: "Пьезоизлучатель", family: "output", group: "outputs", icon: "♫", subtitle: "BUZZER · TONE",
    pins: [pin("+", "input", "left", 40), pin("−", "input", "left", 70)]
  },
  fan: {
    title: "Вентилятор", family: "output", group: "outputs", icon: "✥", subtitle: "FAN · PWM",
    pins: [pin("+", "input", "left", 36), pin("−", "input", "left", 72)]
  },
  "seven-segment": {
    title: "7-сегментный индикатор", family: "output", group: "outputs", icon: "8", subtitle: "7-SEG · COMMON CATHODE",
    pins: [pin("A", "input", "left", 12), pin("B", "input", "left", 25), pin("C", "input", "left", 38), pin("D", "input", "left", 51), pin("E", "input", "left", 64), pin("F", "input", "left", 77), pin("G", "input", "left", 90), pin("GND", "input", "right", 50)]
  },
  "neopixel-strip": {
    title: "NeoPixel WS2812B", family: "output", group: "outputs", icon: "✦", subtitle: "ADDRESSABLE RGB · DIN",
    pins: [pin("5V", "input", "left", 25), pin("GND", "input", "left", 75), pin("DIN", "input", "right", 50)],
    settings: [{ key: "pixelCount", label: "Количество LED", min: 1, max: 60, step: 1, unit: "шт.", default: 8 }]
  },
  "dc-driver": {
    title: "Драйвер L293D", family: "output", group: "outputs", icon: "H", subtitle: "DUAL H-BRIDGE",
    pins: [pin("ENA", "input", "left", 20), pin("IN1", "input", "left", 40), pin("IN2", "input", "left", 60), pin("OUT1", "output", "right", 35), pin("OUT2", "output", "right", 65)]
  },

  // Дисплеи и шины
  "lcd-1602": {
    title: "LCD 1602 I2C", family: "display", group: "displays", icon: "LCD", subtitle: "16×2 · I2C · 0x27",
    pins: displayPins,
    settings: [{ key: "i2cAddress", label: "I2C-адрес", min: 1, max: 127, step: 1, unit: "dec", default: 39 }, { key: "backlight", label: "Подсветка", type: "select", options: [{ value: true, label: "Включена" }, { value: false, label: "Выключена" }], default: true }]
  },
  "oled-128x64": {
    title: "OLED 128×64", family: "display", group: "displays", icon: "OLED", subtitle: "SSD1306 · I2C · 0x3C",
    pins: displayPins,
    settings: [{ key: "i2cAddress", label: "I2C-адрес", min: 1, max: 127, step: 1, unit: "dec", default: 60 }]
  },
  "spi-display": {
    title: "SPI-дисплей", family: "display", group: "displays", icon: "SPI", subtitle: "SPI · MOSI/SCK/CS",
    pins: [pin("VCC", "input", "left", 12), pin("GND", "input", "left", 88), pin("SCK", "input", "right", 18), pin("MOSI", "input", "right", 38), pin("CS", "input", "right", 58), pin("DC", "input", "right", 78)]
  },
  "uart-terminal": {
    title: "UART-терминал", family: "display", group: "displays", icon: "TTY", subtitle: "UART · RX/TX · SERIAL",
    pins: [pin("RX", "input", "left", 35), pin("TX", "output", "right", 65)]
  },
  "i2c-eeprom": {
    title: "I2C EEPROM 24C32", family: "module", group: "modules", icon: "MEM", subtitle: "EEPROM · I2C · 0x50",
    pins: displayPins,
    settings: [{ key: "i2cAddress", label: "I2C-адрес", min: 1, max: 127, step: 1, unit: "dec", default: 80 }]
  },
  "rfid-reader": {
    title: "RFID RC522", family: "module", group: "modules", icon: "RFID", subtitle: "SPI · 13.56 MHz",
    pins: [pin("3V3", "input", "left", 12), pin("GND", "input", "left", 88), pin("SCK", "input", "right", 12), pin("MOSI", "input", "right", 26), pin("MISO", "output", "right", 40), pin("SDA/SS", "input", "right", 54), pin("RST", "input", "right", 68), pin("IRQ", "output", "right", 82)],
    settings: [{ key: "cardPresent", label: "Карта", type: "select", options: [{ value: false, label: "Не приложена" }, { value: true, label: "Приложена" }], default: false }, { key: "cardId", label: "UID карты", type: "text", default: "A1 B2 C3 D4" }]
  },
  "bluetooth-hc05": {
    title: "Bluetooth HC-05", family: "module", group: "modules", icon: "BT", subtitle: "UART · 9600 BAUD",
    pins: [pin("VCC", "input", "left", 20), pin("GND", "input", "left", 80), pin("TXD", "output", "right", 35), pin("RXD", "input", "right", 65)]
  },
  "wifi-esp8266": {
    title: "Wi-Fi ESP8266", family: "module", group: "modules", icon: "WiFi", subtitle: "UART · AT COMMANDS",
    pins: [pin("VCC", "input", "left", 12), pin("GND", "input", "left", 88), pin("TX", "output", "right", 30), pin("RX", "input", "right", 50), pin("EN", "input", "right", 70)]
  },
  "rtc-ds3231": {
    title: "RTC DS3231", family: "module", group: "modules", icon: "RTC", subtitle: "REAL TIME CLOCK · I2C",
    pins: displayPins,
    settings: [{ key: "i2cAddress", label: "I2C-адрес", min: 1, max: 127, step: 1, unit: "dec", default: 104 }]
  },
  "shift-register-74hc165": {
    title: "74HC165", family: "logic", group: "digitalic", icon: "165", subtitle: "8-BIT PARALLEL-IN SHIFT REGISTER",
    pins: [pin("PL", "input", "left", 8), pin("CP", "input", "left", 20), pin("CE", "input", "left", 32), pin("DS", "input", "left", 44),
      pin("D0", "input", "left", 56), pin("D1", "input", "left", 64), pin("D2", "input", "left", 72), pin("D3", "input", "left", 80), pin("D4", "input", "left", 88),
      pin("D5", "input", "left", 94), pin("D6", "input", "right", 80), pin("D7", "input", "right", 90),
      pin("Q7", "output", "right", 30), pin("Q7N", "output", "right", 50)]
  },

  // ---- Аналоговые элементы и источники (SPICE-ядро) ----
  inductor: {
    title: "Индуктивность", family: "passive", group: "analog", icon: "L", subtitle: "INDUCTOR · mH",
    pins: [pin("A", "inout", "left", 50), pin("B", "inout", "right", 50)],
    settings: [{ key: "inductance", label: "Индуктивность", type: "number", baseUnit: "H", scale: 1e3, min: 0.0001, max: 100000, unit: "mH", default: 10 }]
  },
  "zener-diode": {
    title: "Стабилитрон", family: "passive", group: "analog", icon: "Z", subtitle: "ZENER · REVERSE BREAKDOWN",
    pins: [pin("ANODE", "inout", "left", 50), pin("CATHODE", "inout", "right", 50)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.zener, default: "generic" }, { key: "zenerVoltage", label: "Напряжение (универсальный)", min: 2.4, max: 30, step: 0.1, unit: "В", default: 5.1 }]
  },
  "transistor-pnp": {
    title: "PNP-транзистор", family: "passive", group: "analog", icon: "PNP", subtitle: "BJT · EBERS-MOLL",
    pins: [pin("B", "inout", "left", 50), pin("E", "inout", "right", 25), pin("C", "inout", "right", 75)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.pnp, default: "generic" }, { key: "beta", label: "β для универсального", min: 10, max: 800, step: 10, unit: "", default: 100 }]
  },
  "mosfet-p": {
    title: "P-MOSFET", family: "passive", group: "analog", icon: "PMOS", subtitle: "LEVEL 1 · HIGH-SIDE",
    pins: [pin("G", "inout", "left", 50), pin("S", "inout", "right", 25), pin("D", "inout", "right", 75)],
    settings: [{ key: "part", label: "Деталь", type: "select", options: partOptions.pmos, default: "generic" }, { key: "vth", label: "Порог Vgs(th) (универсальный)", min: 0.5, max: 5, step: 0.1, unit: "В", default: 2 }]
  },
  "voltage-source": {
    title: "Источник напряжения", family: "power", group: "analog", icon: "V", subtitle: "DC · РЕГУЛИРУЕМЫЙ",
    pins: [pin("+", "inout", "right", 30), pin("−", "inout", "right", 70)],
    settings: [{ key: "voltage", label: "Напряжение", min: -50, max: 50, step: 0.1, unit: "В", default: 9 }]
  },
  "signal-generator": {
    title: "Генератор сигналов", family: "power", group: "analog", icon: "∿", subtitle: "SINE · SQUARE · TRIANGLE",
    pins: [pin("OUT", "inout", "right", 30), pin("GND", "inout", "right", 70)],
    settings: [
      { key: "waveform", label: "Форма", type: "select", options: [{ value: "sine", label: "Синус" }, { value: "square", label: "Меандр" }, { value: "triangle", label: "Треугольник" }, { value: "sawtooth", label: "Пила" }], default: "sine" },
      { key: "frequency", label: "Частота", type: "number", baseUnit: "Hz", scale: 1, min: 0.01, max: 100000, unit: "Hz", default: 50 },
      { key: "amplitude", label: "Амплитуда", min: 0.1, max: 24, step: 0.1, unit: "В", default: 2.5 },
      { key: "offset", label: "Смещение", min: -24, max: 24, step: 0.1, unit: "В", default: 2.5 }
    ]
  },
  "op-amp": {
    title: "Операционный усилитель", family: "passive", group: "analog", icon: "OA", subtitle: "GAIN 100k · ШИНЫ ПИТАНИЯ · КОМПАРАТОР",
    pins: [pin("IN+", "inout", "left", 30), pin("IN−", "inout", "left", 70), pin("OUT", "inout", "right", 50)],
    settings: [
      { key: "part", label: "Деталь", type: "select", options: partOptions.opamp, default: "generic" },
      { key: "supplyHigh", label: "Верхняя шина питания", min: 1, max: 30, step: 0.1, unit: "В", default: 5 },
      { key: "supplyLow", label: "Нижняя шина питания", min: -30, max: 0, step: 0.1, unit: "В", default: 0 }
    ]
  },
  "ic-555": {
    title: "Таймер 555", family: "logic", group: "analog", icon: "555", subtitle: "NE555 · ТРИГГЕР 1/3 · 2/3 Vcc · DISCHARGE",
    pins: [pin("TRIG", "inout", "left", 20), pin("THR", "inout", "left", 40), pin("RESET", "inout", "left", 60), pin("GND", "inout", "left", 80),
      pin("VCC", "inout", "right", 20), pin("OUT", "inout", "right", 40), pin("DIS", "inout", "right", 60), pin("CTRL", "inout", "right", 80)]
  },
  "switch-spst": {
    title: "Ключ SPST", family: "input", group: "analog", icon: "⎍", subtitle: "SWITCH · РЕАЛЬНЫЙ КОНТАКТ",
    pins: [pin("A", "inout", "left", 50), pin("B", "inout", "right", 50)],
    settings: [{ key: "closed", label: "Контакт", type: "select", options: [{ value: false, label: "Разомкнут" }, { value: true, label: "Замкнут" }], default: false }]
  },

  // ---- Измерительные приборы ----
  voltmeter: {
    title: "Вольтметр", family: "instrument", group: "instruments", icon: "V", subtitle: "DC · 10 МОм",
    pins: [pin("+", "inout", "left", 35), pin("−", "inout", "left", 65)]
  },
  ammeter: {
    title: "Амперметр", family: "instrument", group: "instruments", icon: "A", subtitle: "В РАЗРЫВ ЦЕПИ · 1 мОм",
    pins: [pin("A", "inout", "left", 50), pin("B", "inout", "right", 50)]
  },
  oscilloscope: {
    title: "Осциллограф", family: "instrument", group: "instruments", icon: "SCOPE", subtitle: "4 КАНАЛА · ВРЕМЯ/ДЕЛ",
    width: 260, minHeight: 190,
    pins: [pin("CH1", "inout", "left", 14), pin("CH2", "inout", "left", 34), pin("CH3", "inout", "left", 54), pin("CH4", "inout", "left", 74), pin("GND", "inout", "left", 92)],
    settings: [
      { key: "timePerDivMs", label: "Развёртка", min: 0.1, max: 2000, step: 0.1, unit: "мс/дел", default: 100 },
      { key: "voltsPerDiv", label: "Масштаб", min: 0.1, max: 20, step: 0.1, unit: "В/дел", default: 1 }
    ]
  },
  "logic-analyzer": {
    title: "Логический анализатор", family: "instrument", group: "instruments", icon: "LA", subtitle: "8 КАНАЛОВ · ФРОНТЫ",
    width: 260, minHeight: 210,
    pins: [...Array.from({ length: 8 }, (_, index) => pin(`D${index}`, "inout", "left", 8 + index * 10)), pin("GND", "inout", "left", 94)]
  },

  // ---- Цифровые ИС и интерфейсы ----
  "keypad-4x4": {
    title: "Клавиатура 4×4", family: "input", group: "digitalic", icon: "⌨", subtitle: "МАТРИЦА · ROW/COL",
    width: 220, minHeight: 200,
    pins: [...Array.from({ length: 4 }, (_, index) => pin(`R${index}`, "inout", "left", 16 + index * 22)), ...Array.from({ length: 4 }, (_, index) => pin(`C${index}`, "inout", "right", 16 + index * 22))],
    settings: [{ key: "pressedKeys", label: "Нажатые клавиши (напр. 1,5,A)", type: "text", default: "" }]
  },
  "ic-max7219": {
    title: "MAX7219 + 8×7SEG", family: "display", group: "digitalic", icon: "7219", subtitle: "SPI · 8 РАЗРЯДОВ · DECODE",
    width: 250, minHeight: 170,
    pins: [pin("DIN", "input", "left", 30), pin("CLK", "input", "left", 50), pin("LOAD", "input", "left", 70), pin("DOUT", "output", "right", 50)]
  },
  "bcd-7seg-decoder": {
    title: "Дешифратор BCD→7SEG", family: "logic", group: "digitalic", icon: "4511", subtitle: "CD4511 · LE · BI · LT",
    pins: [pin("A", "input", "left", 14), pin("B", "input", "left", 28), pin("C", "input", "left", 42), pin("D", "input", "left", 56), pin("LE", "input", "left", 70), pin("BI", "input", "left", 82),
      pin("a", "output", "right", 8), pin("b", "output", "right", 22), pin("c", "output", "right", 36), pin("d", "output", "right", 50), pin("e", "output", "right", 64), pin("f", "output", "right", 78), pin("g", "output", "right", 92)]
  },
  "seven-segment-4digit": {
    title: "4-разрядный индикатор", family: "output", group: "digitalic", icon: "8888", subtitle: "МУЛЬТИПЛЕКС · ОБЩИЙ КАТОД",
    width: 240, minHeight: 170,
    pins: [...["A", "B", "C", "D", "E", "F", "G", "DP"].map((name, index) => pin(name, "inout", "left", 8 + index * 11)),
      ...[1, 2, 3, 4].map((digit, index) => pin(`DIG${digit}`, "inout", "right", 20 + index * 20))]
  }
});

export const PIN_DIRECTIONS = Object.freeze({ input: "Вход", output: "Выход", inout: "Ввод/вывод" });
export const MICROCONTROLLER_TYPES = new Set(BOARD_TYPES);
export const LOGIC_COMPONENT_TYPES = new Set(["gate-and", "gate-or", "gate-not", "gate-xor", "gate-nand", "gate-nor", "gate-xnor", "buffer-gate"]);
export const ANALOG_SENSOR_TYPES = new Set(["potentiometer", "temperature-sensor", "photoresistor", "humidity-sensor", "soil-sensor", "gas-sensor", "sound-sensor", "pressure-sensor", "joystick-module"]);
export const DIGITAL_SENSOR_TYPES = new Set(["pir-sensor", "ir-obstacle", "reed-switch", "tilt-switch", "rotary-encoder"]);

/** Элементы, чьи пины образуют узлы аналоговой цепи (SPICE-ядро). */
export const ANALOG_ELEMENT_TYPES = new Set([
  "resistor", "capacitor", "inductor", "diode", "zener-diode", "transistor-npn", "transistor-pnp", "mosfet-n", "mosfet-p",
  "voltage-source", "signal-generator", "switch-spst", "voltmeter", "ammeter", "oscilloscope", "logic-analyzer", "keypad-4x4", "op-amp", "ic-555"
]);
/** Нагрузки с двойным поведением: цифровая модель по умолчанию, SPICE-модель при подключении к аналоговым узлам. */
export const DUAL_MODE_TYPES = new Set(["led", "rgb-led", "motor", "fan", "buzzer", "potentiometer", "seven-segment", "diode", "transistor-npn", "mosfet-n"]);
/** Элементы, у которых нет цифровой модели: всегда решаются SPICE-ядром. */
export const NET_ONLY_TYPES = new Set(["resistor", "capacitor", "inductor", "zener-diode", "transistor-pnp", "mosfet-p", "voltage-source", "signal-generator", "switch-spst", "ammeter", "op-amp", "ic-555"]);
/** Приборы, которые не «превращают» узел в аналоговый (высокоомный вход). */
export const PROBE_TYPES = new Set(["voltmeter", "oscilloscope", "logic-analyzer"]);
/** Цифровые ИС с событийной (по фронтам) моделью. */
export const LIVE_IC_TYPES = new Set(["ic-74hc595", "shift-register-74hc165", "ic-max7219", "bcd-7seg-decoder", "keypad-4x4", "seven-segment-4digit"]);

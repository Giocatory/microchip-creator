/** Готовые демонстрационные схемы смешанной симуляции. Пины: "ключ.ПИН". */
export const demos = Object.freeze([
  {
    id: "rc-scope", title: "RC-фильтр + осциллограф",
    description: "Генератор 100 Гц (меандр) → RC (1 кОм, 1 мкФ). CH1 — вход, CH2 — выход: виден заряд/разряд конденсатора (τ = 1 мс).",
    components: [
      { key: "gen", type: "signal-generator", x: -420, y: -40, props: { waveform: "square", frequency: 100, amplitude: 2.5, offset: 2.5 } },
      { key: "r", type: "resistor", x: -190, y: -60, props: { resistance: 1000 } },
      { key: "c", type: "capacitor", x: -20, y: 40, props: { capacitance: 1 } },
      { key: "gnd", type: "ground", x: -190, y: 150 },
      { key: "scope", type: "oscilloscope", x: 190, y: -90, props: { timePerDivMs: 2, voltsPerDiv: 1 } }
    ],
    wires: [["gen.OUT", "r.A"], ["r.B", "c.A"], ["c.B", "gnd.GND"], ["gen.GND", "gnd.GND"], ["gen.OUT", "scope.CH1"], ["c.A", "scope.CH2"], ["scope.GND", "gnd.GND"]]
  },
  {
    id: "opamp-amplifier", title: "Неинвертирующий усилитель на ОУ (×6)",
    description: "Синус 100 Гц, 0.1 В поверх смещения 0.5 В → ОУ с обратной связью 10 кОм / 2 кОм. Усиление 1 + 10/2 = 6: CH1 — вход, CH2 — выход. Увеличьте амплитуду — выход упрётся в шину питания.",
    components: [
      { key: "gen", type: "signal-generator", x: -430, y: -40, props: { waveform: "sine", frequency: 100, amplitude: 0.1, offset: 0.5 } },
      { key: "oa", type: "op-amp", x: -190, y: -70, props: { supplyHigh: 5, supplyLow: 0 } },
      { key: "rf", type: "resistor", x: -190, y: -200, props: { resistance: 10000 } },
      { key: "rg", type: "resistor", x: -30, y: 70, props: { resistance: 2000 } },
      { key: "gnd", type: "ground", x: -190, y: 190 },
      { key: "scope", type: "oscilloscope", x: 190, y: -100, props: { timePerDivMs: 2, voltsPerDiv: 0.5 } }
    ],
    wires: [["gen.OUT", "oa.IN+"], ["oa.OUT", "rf.B"], ["rf.A", "oa.IN−"], ["rg.A", "oa.IN−"], ["rg.B", "gnd.GND"], ["gen.GND", "gnd.GND"],
      ["gen.OUT", "scope.CH1"], ["oa.OUT", "scope.CH2"], ["scope.GND", "gnd.GND"]]
  },
  {
    id: "timer-555-blinker", title: "Мигалка на таймере 555 (≈1 Гц)",
    description: "Астабильный мультивибратор: f = 1.44 / ((R1 + 2·R2)·C) ≈ 1 Гц. Осциллограф показывает заряд конденсатора между 1/3 и 2/3 Vcc и выход, светодиод мигает. Меняйте R2 и C.",
    components: [
      { key: "vcc", type: "power-5v", x: -470, y: -190 },
      { key: "r1", type: "resistor", x: -300, y: -200, props: { resistance: 1000 } },
      { key: "r2", type: "resistor", x: -300, y: -60, props: { resistance: 68000 } },
      { key: "c", type: "capacitor", x: -300, y: 80, props: { capacitance: 10 } },
      { key: "ic", type: "ic-555", x: -90, y: -120 },
      { key: "r3", type: "resistor", x: 120, y: -120, props: { resistance: 330 } },
      { key: "led", type: "led", x: 280, y: -120 },
      { key: "gnd", type: "ground", x: -90, y: 220 },
      { key: "scope", type: "oscilloscope", x: 130, y: 20, props: { timePerDivMs: 100, voltsPerDiv: 1 } }
    ],
    wires: [["vcc.VCC", "r1.A"], ["r1.B", "ic.DIS"], ["r1.B", "r2.A"], ["r2.B", "ic.THR"], ["ic.THR", "ic.TRIG"], ["ic.THR", "c.A"], ["c.B", "gnd.GND"], ["ic.GND", "gnd.GND"],
      ["vcc.VCC", "ic.VCC"], ["vcc.VCC", "ic.RESET"], ["ic.OUT", "r3.A"], ["r3.B", "led.ANODE"], ["led.CATHODE", "gnd.GND"], ["ic.OUT", "scope.CH1"], ["c.A", "scope.CH2"], ["scope.GND", "gnd.GND"]]
  },
  {
    id: "pi-gpio-led", title: "Raspberry Pi 4 · Python · мигающий LED",
    description: "Скрипт на Python с библиотекой RPi.GPIO: GPIO17 → 330 Ом → зелёный светодиод. Логика 3.3 В, ток считает SPICE-ядро; Pi показывает превышение лимита 16 мА на пин.",
    components: [
      { key: "pi", type: "pi-4b", x: -470, y: -200, props: { language: "python", program: "import RPi.GPIO as GPIO\nimport time\n\nLED = 17\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(LED, GPIO.OUT)\n\ntry:\n    while True:\n        GPIO.output(LED, GPIO.HIGH)\n        time.sleep(0.3)\n        GPIO.output(LED, GPIO.LOW)\n        time.sleep(0.3)\nfinally:\n    GPIO.cleanup()\n", firmware: "" } },
      { key: "r", type: "resistor", x: -60, y: -110, props: { resistance: 330 } },
      { key: "led", type: "led", x: 120, y: -110, props: { color: "green" } },
      { key: "gnd", type: "ground", x: 120, y: 80 }
    ],
    wires: [["pi.GPIO17", "r.A"], ["r.B", "led.ANODE"], ["led.CATHODE", "gnd.GND"], ["pi.GND_1", "gnd.GND"]]
  },
  {
    id: "esp32-wifi-weather", title: "ESP32 · WiFi · виртуальный HTTP-запрос",
    description: "Обычный Arduino-скетч для ESP32: WiFi.begin(), ожидание подключения, IP-адрес и http.get() к «виртуальному интернету» (погода, время, ping). Результат — в мониторе Serial.",
    components: [
      { key: "esp", type: "esp32-devkit", x: -430, y: -230, props: { language: "arduino", program: "#include <WiFi.h>\n\nconst char* ssid = \"lab-net\";\nconst char* password = \"secret\";\n\nvoid setup() {\n  Serial.begin(115200);\n  pinMode(2, OUTPUT);\n  WiFi.begin(ssid, password);\n  while (WiFi.status() != WL_CONNECTED) {\n    digitalWrite(2, !digitalRead(2));\n    delay(250);\n  }\n  digitalWrite(2, HIGH);\n  Serial.print(\"IP: \");\n  Serial.println(WiFi.localIP());\n  Serial.println(http.get(\"http://api.local/weather\"));\n}\n\nvoid loop() {\n  delay(1000);\n}\n", firmware: "" } },
      { key: "tty", type: "uart-terminal", x: 10, y: -120 }
    ],
    wires: [["esp.GPIO1", "tty.RX"]]
  },
  {
    id: "pico-pwm-breathe", title: "Raspberry Pi Pico · MicroPython · «дыхание» ШИМ",
    description: "machine.PWM(Pin(15)) плавно меняет скважность; RC-фильтр превращает ШИМ в напряжение, осциллограф показывает пульсации и среднее значение. Логика 3.3 В.",
    components: [
      { key: "pico", type: "pi-pico", x: -470, y: -170, props: { language: "python", program: "from machine import Pin, PWM\nimport time\n\npwm = PWM(Pin(15))\npwm.freq(1000)\nduty = 0\nstep = 2048\n\nwhile True:\n    pwm.duty_u16(duty)\n    duty += step\n    if duty >= 65535 or duty <= 0:\n        step = -step\n        duty = max(0, min(65535, duty))\n    time.sleep_ms(60)\n", firmware: "" } },
      { key: "r", type: "resistor", x: -90, y: -60, props: { resistance: 4700 } },
      { key: "c", type: "capacitor", x: 70, y: 40, props: { capacitance: 4.7 } },
      { key: "gnd", type: "ground", x: -90, y: 150 },
      { key: "scope", type: "oscilloscope", x: 230, y: -90, props: { timePerDivMs: 20, voltsPerDiv: 0.5 } }
    ],
    wires: [["pico.GP15", "r.A"], ["r.B", "c.A"], ["c.B", "gnd.GND"], ["pico.GND_1", "gnd.GND"], ["pico.GP15", "scope.CH1"], ["c.A", "scope.CH2"], ["scope.GND", "gnd.GND"]]
  },
  {
    id: "led-resistor", title: "Arduino → резистор → LED",
    description: "Закон Ома в действии: ток светодиода считается SPICE-ядром (≈12 мА). Поменяйте резистор и смотрите ток и предупреждения о перегрузке.",
    components: [
      { key: "mcu", type: "microcontroller", x: -330, y: -110, props: { program: "void setup() {\n  pinMode(9, OUTPUT);\n  digitalWrite(9, HIGH);\n}\n\nvoid loop() {\n}\n", firmware: "" } },
      { key: "r", type: "resistor", x: -40, y: -60, props: { resistance: 220 } },
      { key: "led", type: "led", x: 140, y: -60 },
      { key: "gnd", type: "ground", x: 140, y: 110 },
      { key: "vm", type: "voltmeter", x: 40, y: 110 }
    ],
    wires: [["mcu.D9", "r.A"], ["r.B", "led.ANODE"], ["led.CATHODE", "gnd.GND"], ["mcu.GND", "gnd.GND"], ["vm.+", "r.B"], ["vm.−", "gnd.GND"]]
  },
  {
    id: "pwm-rc", title: "ШИМ → RC-фильтр → ЦАП",
    description: "analogWrite() даёт настоящий ШИМ 490 Гц; RC-фильтр превращает его в постоянное напряжение. Осциллограф показывает пульсации.",
    components: [
      { key: "mcu", type: "microcontroller", x: -380, y: -110, props: { program: "int duty = 0;\n\nvoid setup() {\n}\n\nvoid loop() {\n  analogWrite(3, duty);\n  duty = duty + 5;\n  if (duty > 255) {\n    duty = 0;\n  }\n  delay(200);\n}\n", firmware: "" } },
      { key: "r", type: "resistor", x: -90, y: -60, props: { resistance: 4700 } },
      { key: "c", type: "capacitor", x: 70, y: 40, props: { capacitance: 4.7 } },
      { key: "gnd", type: "ground", x: -90, y: 150 },
      { key: "scope", type: "oscilloscope", x: 230, y: -90, props: { timePerDivMs: 10, voltsPerDiv: 1 } }
    ],
    wires: [["mcu.D3", "r.A"], ["r.B", "c.A"], ["c.B", "gnd.GND"], ["mcu.GND", "gnd.GND"], ["mcu.D3", "scope.CH1"], ["c.A", "scope.CH2"], ["scope.GND", "gnd.GND"]]
  },
  {
    id: "knight-rider", title: "74HC595 · бегущий огонь",
    description: "Три провода (данные, такт, защёлка) управляют восемью светодиодами. shiftOut() выдаёт точные фронты, микросхема защёлкивает байт по RCLK.",
    components: [
      { key: "mcu", type: "microcontroller", x: -470, y: -150, props: { program: "const int DATA = 2;\nconst int CLOCK = 3;\nconst int LATCH = 4;\nint position = 0;\nint direction = 1;\n\nvoid show(int value) {\n  digitalWrite(LATCH, LOW);\n  shiftOut(DATA, CLOCK, MSBFIRST, value);\n  digitalWrite(LATCH, HIGH);\n}\n\nvoid setup() {\n  pinMode(DATA, OUTPUT);\n  pinMode(CLOCK, OUTPUT);\n  pinMode(LATCH, OUTPUT);\n}\n\nvoid loop() {\n  show(1 << position);\n  position = position + direction;\n  if (position == 7 || position == 0) {\n    direction = -direction;\n  }\n  delay(120);\n}\n", firmware: "" } },
      { key: "sr", type: "ic-74hc595", x: -150, y: -110 },
      ...Array.from({ length: 8 }, (_, i) => ({ key: `led${i}`, type: "led", x: 120 + (i % 4) * 110, y: -150 + Math.floor(i / 4) * 150 })),
      { key: "gnd", type: "ground", x: 330, y: 190 }
    ],
    wires: [["mcu.D2", "sr.SER"], ["mcu.D3", "sr.SRCLK"], ["mcu.D4", "sr.RCLK"], ["mcu.GND", "gnd.GND"],
      ...Array.from({ length: 8 }, (_, i) => [`sr.Q${i}`, `led${i}.ANODE`]), ...Array.from({ length: 8 }, (_, i) => ["gnd.GND", `led${i}.CATHODE`])]
  },
  {
    id: "keypad-scan", title: "Клавиатура 4×4 + Serial",
    description: "Прошивка сканирует матрицу (столбцы LOW по очереди, строки с подтяжкой). Кликайте клавиши на компоненте — нажатая выводится в UART-терминал.",
    components: [
      { key: "mcu", type: "microcontroller", x: -470, y: -150, props: { program: "int last = -1;\n\nvoid setup() {\n  serialBegin(9600);\n  for (int p = 2; p <= 5; p++) {\n    pinMode(p, INPUT_PULLUP);\n  }\n  for (int p = 6; p <= 9; p++) {\n    pinMode(p, OUTPUT);\n    digitalWrite(p, HIGH);\n  }\n}\n\nvoid loop() {\n  int found = -1;\n  for (int c = 0; c < 4; c++) {\n    digitalWrite(6 + c, LOW);\n    for (int r = 0; r < 4; r++) {\n      if (digitalRead(2 + r) == LOW) {\n        found = r * 4 + c;\n      }\n    }\n    digitalWrite(6 + c, HIGH);\n  }\n  if (found != last) {\n    last = found;\n    if (found >= 0) {\n      serialPrint(\"key #\");\n      serialPrintln(found);\n    }\n  }\n  delay(10);\n}\n", firmware: "" } },
      { key: "kp", type: "keypad-4x4", x: -90, y: -110, props: { pressedKeys: "5" } },
      { key: "tty", type: "uart-terminal", x: 230, y: -60 },
      { key: "gnd", type: "ground", x: -300, y: 190 }
    ],
    wires: [...Array.from({ length: 4 }, (_, i) => [`kp.R${i}`, `mcu.D${2 + i}`]), ...Array.from({ length: 4 }, (_, i) => [`kp.C${i}`, `mcu.D${6 + i}`]), ["mcu.D1", "tty.RX"], ["mcu.GND", "gnd.GND"]]
  },
  {
    id: "max7219-counter", title: "MAX7219 · счётчик на 8 разрядов",
    description: "SPI-подобный протокол: 16 бит на кадр, защёлка по LOAD. Режим BCD-декодирования выводит число; пины DIN/CLK/LOAD — D2/D3/D4.",
    components: [
      { key: "mcu", type: "microcontroller", x: -430, y: -150, props: { program: "const int DIN = 2;\nconst int CLK = 3;\nconst int LOAD = 4;\nlong counter = 0;\n\nvoid send(int address, int value) {\n  digitalWrite(LOAD, LOW);\n  shiftOut(DIN, CLK, MSBFIRST, address);\n  shiftOut(DIN, CLK, MSBFIRST, value);\n  digitalWrite(LOAD, HIGH);\n}\n\nvoid setup() {\n  pinMode(DIN, OUTPUT);\n  pinMode(CLK, OUTPUT);\n  pinMode(LOAD, OUTPUT);\n  send(12, 1);\n  send(9, 255);\n  send(10, 8);\n  send(11, 7);\n}\n\nvoid loop() {\n  long n = counter;\n  for (int d = 1; d <= 8; d++) {\n    send(d, n % 10);\n    n = n / 10;\n  }\n  counter = counter + 7;\n  delay(100);\n}\n", firmware: "" } },
      { key: "mx", type: "ic-max7219", x: -90, y: -90 },
      { key: "gnd", type: "ground", x: -270, y: 190 }
    ],
    wires: [["mcu.D2", "mx.DIN"], ["mcu.D3", "mx.CLK"], ["mcu.D4", "mx.LOAD"], ["mcu.GND", "gnd.GND"]]
  }
]);

/** Строит демо-схему через переданные функции создания компонентов и проводов. */
export function buildDemo(spec, { addComponent, addWire }) {
  const byKey = new Map();
  for (const item of spec.components) {
    const properties = { ...(item.props || {}) };
    if (properties.program && !properties.firmware) properties.firmware = properties.program; // демо сразу «прошито»
    byKey.set(item.key, addComponent(item.type, item.x, item.y, { properties }));
  }
  for (const [from, to] of spec.wires) {
    const resolve = (ref) => {
      const dot = ref.indexOf(".");
      const component = byKey.get(ref.slice(0, dot));
      const pin = component?.getPin(ref.slice(dot + 1));
      if (!pin) throw new Error(`Демо ${spec.id}: не найден пин ${ref}`);
      return pin;
    };
    addWire(resolve(from).id, resolve(to).id);
  }
  return byKey;
}

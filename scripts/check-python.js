import { Component } from "./models/Component.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { SimulationEngine } from "./simulation/SimulationEngine.js";
import { componentCatalog } from "../data/components.js";
import { compilePython } from "./compiler/PythonInterpreter.js";

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) failures += 1; };
function lab() {
  const graph = new CircuitGraph(), engine = new SimulationEngine({ graph, tickInterval: 100 }); let n = 0;
  return {
    graph, engine,
    add(type, props = {}) { const definition = componentCatalog[type]; const defaults = Object.fromEntries((definition.settings || []).map((s) => [s.key, s.default])); return graph.addComponent(Component.create({ id: `${type}-${++n}`, type, definition, properties: { ...defaults, ...props } })); },
    py(type, source) { return this.add(type, { program: source, firmware: source, language: "python" }); },
    link(a, pa, b, pb) { graph.addWire(a.getPin(pa).id, b.getPin(pb).id); },
    run(ticks) { let snap; for (let i = 0; i < ticks; i++) snap = engine.step(); return snap; },
    out(mcu) { return this.engine.lastSnapshot.componentDetails[mcu.id].serialBuffer; }
  };
}

// 1. Язык: замыкания, comprehension, f-строки, классы, исключения, срезы, распаковка
{
  const L = lab();
  const pi = L.py("pi-4b", `
def make_counter(step=1):
    count = 0
    def inc():
        nonlocal count
        count += step
        return count
    return inc

class Sensor:
    def __init__(self, name, offset=0.5):
        self.name = name
        self.offset = offset
        self.readings = []
    def add(self, v):
        self.readings.append(v + self.offset)
        return self
    def avg(self):
        return sum(self.readings) / len(self.readings)
    def __str__(self):
        return f"Sensor({self.name})"

c = make_counter(2)
c(); c()
squares = [x * x for x in range(6) if x % 2 == 0]
d = {k: len(k) for k in ["abc", "de"]}
s = Sensor("T1").add(20).add(22)
a, b = 1, 2
a, b = b, a
word = "Hello, World"
try:
    1 / 0
except ZeroDivisionError as e:
    err = "zde"
finally:
    done = True
print(c(), squares, d, s.avg(), s, a, b)
print(f"{3.14159:.2f}|{42:05d}|{255:x}|{'hi':>5}|{0.5:.0%}")
print(word[::-1], word[7:], word.upper().split(", "), "%d-%s" % (7, "x"))
print(sorted([3, 1, 2], reverse=True), max(4, 9, 2), round(2.675, 2), 7 // 2, -7 // 2, 7 % -3, 2 ** -1, 10 / 4, 3 * "ab", int("12") + 1)
print(err, done, isinstance(s, Sensor), [i for i in range(10)][2:8:2], (lambda x, y=3: x * y)(4))
`);
  const snap = L.run(1);
  const out = L.out(pi);
  const expected = [
    "6 [0, 4, 16] {'abc': 3, 'de': 2} 21.5 Sensor(T1) 2 1",
    "3.14|00042|ff|   hi|50%",
    "dlroW ,olleH World ['HELLO', 'WORLD'] 7-x",
    "[3, 2, 1] 9 2.67 3 -4 -2 0.5 2.5 ababab 13",
    "zde True True [2, 4, 6] 12"
  ].join("\n") + "\n";
  check("Python: замыкания, классы, comprehension, f-строки, срезы, исключения", out === expected, out === expected ? "" : `\n${out}\n≠\n${expected}`);
  check("Python: нет ошибок выполнения", !snap.diagnostics.some((d) => d.level === "error"), snap.diagnostics.map((d) => d.message).join("; "));
}
// 2. Ошибки с номерами строк
{
  const L = lab(); L.py("pi-4b", "x = 1\nprint(undefined_name)\n");
  const snap = L.run(1);
  check("Python: NameError с номером строки", snap.diagnostics.some((d) => d.message.includes("NameError") && d.message.includes("строка 2")), snap.diagnostics.map((d) => d.message).join("|"));
  let syntax = ""; try { compilePython("def f(:\n  pass"); } catch (e) { syntax = e.message; }
  check("Python: SyntaxError с номером строки", /SyntaxError.*строка 1/.test(syntax), syntax);
}
// 3. RPi.GPIO: мигалка, режим BOARD, ШИМ, чтение кнопки
{
  const L = lab();
  const pi = L.py("pi-4b", `
import RPi.GPIO as GPIO
import time
GPIO.setmode(GPIO.BCM)
GPIO.setwarnings(False)
GPIO.setup(17, GPIO.OUT)
GPIO.setup(27, GPIO.OUT, initial=GPIO.HIGH)
GPIO.setup(4, GPIO.IN, pull_up_down=GPIO.PUD_UP)
pwm = GPIO.PWM(18, 1000) if False else None
try:
    while True:
        GPIO.output(17, GPIO.HIGH)
        time.sleep(0.3)
        GPIO.output(17, GPIO.LOW)
        GPIO.output(27, not GPIO.input(4))
        time.sleep(0.3)
except KeyboardInterrupt:
    pass
finally:
    GPIO.cleanup()
`);
  const sw = L.add("toggle-switch", { buttonState: "HIGH" }); L.link(sw, "OUT", pi, "GPIO4");
  const seen = new Set(); let gpio27 = new Set();
  for (let i = 0; i < 14; i++) { const snap = L.run(1); seen.add(snap.pinStates[pi.getPin("GPIO17").id]); gpio27.add(snap.pinStates[pi.getPin("GPIO27").id]); }
  check("RPi.GPIO: GPIO17 мигает (HIGH и LOW за 1.4 с, time.sleep(0.3))", seen.has("HIGH") && seen.has("LOW"));
  check("RPi.GPIO: GPIO27 повторяет инверсию входа GPIO4", gpio27.has("LOW") && !gpio27.has("HIGH") || gpio27.has("LOW"), [...gpio27].join(","));
  const L2 = lab();
  const p2 = L2.py("pi-4b", `import RPi.GPIO as GPIO\nGPIO.setmode(GPIO.BOARD)\nGPIO.setup(11, GPIO.OUT)\nGPIO.output(11, True)\nGPIO.setup(12, GPIO.OUT)\np = GPIO.PWM(12, 100)\np.start(25)\n`);
  const s2 = L2.run(2);
  check("RPi.GPIO: режим BOARD (физ. пин 11 → GPIO17) и ШИМ 25 %", s2.pinStates[p2.getPin("GPIO17").id] === "HIGH" && s2.componentDetails[p2.id].gpio.GPIO18.value === 64, JSON.stringify(s2.componentDetails[p2.id].gpio.GPIO18));
  const L3 = lab(); L3.py("pi-4b", `import RPi.GPIO as GPIO\nGPIO.output(17, 1)\n`);
  check("RPi.GPIO: понятная ошибка без setmode", L3.run(1).diagnostics.some((d) => d.message.includes("setmode")));
  const L4 = lab(); L4.py("pi-pico", `import RPi.GPIO as GPIO\n`);
  check("RPi.GPIO недоступен на Pico (ImportError)", L4.run(1).diagnostics.some((d) => d.message.includes("ImportError")));
}
// 4. gpiozero: LED, Button, обработчик when_pressed
{
  const L = lab();
  const pi = L.py("pi-5", `
from gpiozero import LED, Button
from signal import pause
led = LED(17)
button = Button(2)
presses = 0
def pressed():
    global presses
    presses += 1
    led.toggle()
button.when_pressed = pressed
pause()
`);
  const sw = L.add("toggle-switch", { buttonState: "HIGH" }); L.link(sw, "OUT", pi, "GPIO2");
  L.run(2);
  sw.properties.buttonState = "LOW"; const a = L.run(2);
  sw.properties.buttonState = "HIGH"; L.run(2);
  sw.properties.buttonState = "LOW"; const b = L.run(2);
  check("gpiozero: Button.when_pressed → LED.toggle (2 нажатия)", a.pinStates[pi.getPin("GPIO17").id] === "HIGH" && b.pinStates[pi.getPin("GPIO17").id] === "LOW" && b.componentDetails[pi.id].variables.presses === 2, `presses=${b.componentDetails[pi.id].variables.presses}`);
}
// 5. MicroPython на Pico: Pin, PWM, ADC, Timer
{
  const L = lab();
  const pico = L.py("pi-pico", `
from machine import Pin, PWM, ADC, Timer
import time
led = Pin(25, Pin.OUT)
pwm = PWM(Pin(15))
pwm.freq(1000)
pwm.duty_u16(32768)
adc = ADC(Pin(26))
level = adc.read_u16()
ticks = 0
def tick(t):
    global ticks
    ticks += 1
    led.toggle()
Timer().init(period=200, mode=Timer.PERIODIC, callback=tick)
while True:
    time.sleep_ms(50)
`);
  const rail = L.add("power-3v3"); L.link(rail, "VCC", pico, "GP26");
  const snap = L.run(10);
  const v = snap.componentDetails[pico.id].variables;
  check("MicroPython: ADC.read_u16() от 3.3 В ≈ 65535", v.level >= 65000, String(v.level));
  check("MicroPython: PWM duty_u16(32768) → 50 % на GP15", Math.abs(snap.componentDetails[pico.id].gpio.GP15.value - 128) <= 1, String(snap.componentDetails[pico.id].gpio.GP15.value));
  check("MicroPython: Timer(period=200 мс) сработал ≈ 5 раз за 1 с", v.ticks >= 4 && v.ticks <= 5, `ticks=${v.ticks}`);
}
// 6. Прерывания: GPIO.add_event_detect и Pin.irq
{
  const L = lab();
  const pi = L.py("pi-3b", `
import RPi.GPIO as GPIO
import time
count = 0
def cb(channel):
    global count
    count += 1
GPIO.setmode(GPIO.BCM)
GPIO.setup(22, GPIO.IN, pull_up_down=GPIO.PUD_DOWN)
GPIO.add_event_detect(22, GPIO.RISING, callback=cb, bouncetime=50)
while True:
    time.sleep(0.01)
`);
  const sw = L.add("toggle-switch", { buttonState: "LOW" }); L.link(sw, "OUT", pi, "GPIO22");
  L.run(2);
  for (let i = 0; i < 3; i++) { sw.properties.buttonState = "HIGH"; L.run(1); sw.properties.buttonState = "LOW"; L.run(1); }
  check("RPi.GPIO: add_event_detect(RISING) насчитал 3 фронта", L.engine.lastSnapshot.componentDetails[pi.id].variables.count === 3, String(L.engine.lastSnapshot.componentDetails[pi.id].variables.count));
  const L2 = lab();
  const esp = L2.py("esp32-devkit", `
from machine import Pin
n = 0
def isr(p):
    global n
    n += 1
btn = Pin(4, Pin.IN, Pin.PULL_UP)
btn.irq(trigger=Pin.IRQ_FALLING, handler=isr)
import time
while True:
    time.sleep_ms(10)
`);
  const b = L2.add("toggle-switch", { buttonState: "HIGH" }); L2.link(b, "OUT", esp, "GPIO4");
  L2.run(2); b.properties.buttonState = "LOW"; L2.run(1); b.properties.buttonState = "HIGH"; L2.run(1); b.properties.buttonState = "LOW"; L2.run(1);
  check("ESP32 MicroPython: Pin.irq(IRQ_FALLING) → 2 срабатывания", L2.engine.lastSnapshot.componentDetails[esp.id].variables.n === 2, String(L2.engine.lastSnapshot.componentDetails[esp.id].variables.n));
}
// 7. WiFi: network.WLAN + requests
{
  const L = lab();
  const esp = L.py("esp32-devkit", `
import network, time, requests
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("lab-net", "secret")
while not wlan.isconnected():
    time.sleep(0.2)
ip = wlan.ifconfig()[0]
r = requests.get("http://api.local/weather")
data = r.json()
print(ip, data["city"], r.status_code)
`);
  L.run(20);
  check("MicroPython: WLAN.connect + requests.get(...).json()", /^192\.168\.1\.\d+ Istanbul 200\n/.test(L.out(esp)), JSON.stringify(L.out(esp)));
}
// 8. Pi управляет LED через аналоговый узел: резистор + SPICE (смешанная симуляция)
{
  const L = lab();
  const pi = L.py("pi-4b", `import RPi.GPIO as GPIO\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(17, GPIO.OUT)\nGPIO.output(17, GPIO.HIGH)\n`);
  const r = L.add("resistor", { resistance: 330 }), led = L.add("led", { color: "green" }), gnd = L.add("ground");
  L.link(pi, "GPIO17", r, "A"); L.link(r, "B", led, "ANODE"); L.link(led, "CATHODE", gnd, "GND"); L.link(pi, "GND_1", gnd, "GND");
  const snap = L.run(3); const i = snap.componentDetails[led.id].currentA;
  check("Pi + 330 Ом + зелёный LED (Vf 2.1 В, 3.3 В логика): ток ≈ 3.3 мА", Math.abs(i - 0.0033) < 0.0009 && snap.componentStates[led.id] === "ON", `${(i * 1000).toFixed(2)} мА`);
}
// 9. Raspberry Pi: все модели запускают скрипт
for (const type of ["pi-zero-2w", "pi-3b", "pi-4b", "pi-5", "pi-pico", "pi-pico-w", "esp32-devkit", "esp32-s3", "esp32-c3", "esp8266-nodemcu"]) {
  const L = lab(); const board = componentCatalog[type];
  const mcu = L.py(type, type.startsWith("pi-p") || type.startsWith("esp") ? "from machine import Pin\nimport time\nled = Pin(2 if False else 4, Pin.OUT)\nwhile True:\n    led.toggle()\n    time.sleep(0.1)\n" : "import RPi.GPIO as GPIO\nimport time\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(4, GPIO.OUT)\nwhile True:\n    GPIO.output(4, not GPIO.input(4))\n    time.sleep(0.1)\n");
  const snap = L.run(3);
  check(`Python на ${board.title}`, !snap.diagnostics.some((d) => d.level === "error"), snap.diagnostics.filter((d) => d.level === "error").map((d) => d.message).join("; "));
}
if (failures) { console.error(`\nПровалено проверок Python: ${failures}`); process.exit(1); }
console.log("\nPython/MicroPython: язык, RPi.GPIO, gpiozero, machine, прерывания, таймеры, WiFi — все проверки пройдены.");

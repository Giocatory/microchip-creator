import { PI_BOARD_TO_BCM } from "../../data/boards.js";
import { PyFloat, PyTuple, PyDict, PyModule, PyNative, PyError, PyExit, PyFunction, isNum, num, truthy, str, toIterable, mk } from "./PythonRuntime.js";

const pyToJs = (x) => (x instanceof PyFloat ? x.v : x instanceof Map ? Object.fromEntries([...x].map(([k, v]) => [k, pyToJs(v)])) : Array.isArray(x) ? x.map(pyToJs) : x);
const jsToPy = (x) => (typeof x === "number" && !Number.isInteger(x) ? new PyFloat(x) : Array.isArray(x) ? x.map(jsToPy) : x && typeof x === "object" ? new PyDict(Object.entries(x).map(([k, v]) => [k, jsToPy(v)])) : x);

/** Создаёт Python-модуль по имени. Возвращает null, если модуля нет на этой плате. */
export function createModule(name, interp) {
  const { board, io } = interp;
  const token = () => ({ line: interp.currentLine });
  const level = (pin) => (interp.readDigital(pin) === "HIGH" ? 1 : 0);
  const write = (pin, value) => interp.onDigitalWrite(pin, (isNum(value) ? num(value) !== 0 : truthy(value)) ? "HIGH" : "LOW", token());
  const delay = function* (ms) { yield { kind: "delay", milliseconds: Math.max(0, ms), line: interp.currentLine }; };
  const wifiState = { on: false };
  const needWifi = () => { if (!board.wifi) throw new PyError("OSError", `${board.title} не имеет WiFi`); };
  const pinFrom = (value) => {
    const pin = value instanceof PyNative && value.pinName ? value.pinName : board.resolve(typeof value === "string" ? (value.toUpperCase() === "LED" ? board.led : value) : value);
    if (!pin) throw new PyError("ValueError", `недопустимый пин ${str(value)} для ${board.title}`);
    return pin;
  };
  const edgeMode = (mask) => (mask === 12 ? "CHANGE" : mask === 8 ? "RISING" : "FALLING");
  const handlerOf = (callback, makeArgs) => () => interp._callGen(callback, makeArgs());

  switch (name) {
    case "time": case "utime": return new PyModule(name, {
      sleep: function* ([s]) { yield* delay(num(s) * 1000); return null; },
      sleep_ms: function* ([ms]) { yield* delay(num(ms)); return null; },
      sleep_us: function* ([us]) { yield* delay(num(us) / 1000); return null; },
      ticks_ms: () => Math.floor(io.millis?.() ?? 0), ticks_us: () => Math.floor((io.millis?.() ?? 0) * 1000), ticks_diff: ([a, b]) => num(a) - num(b), ticks_add: ([a, b]) => num(a) + num(b),
      time: () => new PyFloat(1700000000 + (io.millis?.() ?? 0) / 1000), monotonic: () => new PyFloat((io.millis?.() ?? 0) / 1000), perf_counter: () => new PyFloat((io.millis?.() ?? 0) / 1000)
    });
    case "random": return new PyModule(name, {
      random: () => new PyFloat(interp.random()), uniform: ([a, b]) => new PyFloat(num(a) + (num(b) - num(a)) * interp.random()),
      randint: ([a, b]) => num(a) + Math.floor(interp.random() * (num(b) - num(a) + 1)), randrange: ([a, b]) => (b === undefined ? Math.floor(interp.random() * num(a)) : num(a) + Math.floor(interp.random() * (num(b) - num(a)))),
      choice: ([xs]) => { const items = [...toIterable(xs)]; if (!items.length) throw new PyError("IndexError", "выбор из пустой последовательности"); return items[Math.floor(interp.random() * items.length)]; },
      seed: ([s]) => { interp.rng = (Math.trunc(num(s ?? 1)) >>> 0) || 1; return null; }, shuffle: ([xs]) => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(interp.random() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; } return null; }
    });
    case "math": {
      const f1 = (fn) => ([x]) => new PyFloat(fn(num(x)));
      return new PyModule(name, { pi: new PyFloat(Math.PI), e: new PyFloat(Math.E), sin: f1(Math.sin), cos: f1(Math.cos), tan: f1(Math.tan), atan: f1(Math.atan), sqrt: ([x]) => { if (num(x) < 0) throw new PyError("ValueError", "math domain error"); return new PyFloat(Math.sqrt(num(x))); },
        exp: f1(Math.exp), log: ([x, b]) => new PyFloat(b === undefined ? Math.log(num(x)) : Math.log(num(x)) / Math.log(num(b))), log10: f1(Math.log10), fabs: f1(Math.abs), floor: ([x]) => Math.floor(num(x)), ceil: ([x]) => Math.ceil(num(x)),
        pow: ([a, b]) => new PyFloat(num(a) ** num(b)), atan2: ([a, b]) => new PyFloat(Math.atan2(num(a), num(b))), hypot: ([a, b]) => new PyFloat(Math.hypot(num(a), num(b))), degrees: f1((x) => x * 180 / Math.PI), radians: f1((x) => x * Math.PI / 180), isnan: ([x]) => Number.isNaN(num(x)) });
    }
    case "sys": return new PyModule(name, { exit: () => { throw new PyExit(); }, argv: [], platform: board.family === "pi" ? "linux" : board.family === "pico" ? "rp2" : "esp32", version: "3.11.0 (Microchip Creator)" });
    case "gc": return new PyModule(name, { collect: () => 0, mem_free: () => 186000 });
    case "micropython": return new PyModule(name, { const: ([x]) => x });
    case "json": case "ujson": return new PyModule(name, { dumps: ([x]) => JSON.stringify(pyToJs(x)), loads: ([text]) => { try { return jsToPy(JSON.parse(text)); } catch { throw new PyError("ValueError", "некорректный JSON"); } } });
    case "signal": return new PyModule(name, { pause: function* () { for (;;) yield* delay(100); } });

    case "RPi": return new PyModule(name, {});
    case "RPi.GPIO": {
      if (board.family !== "pi") return null;
      let mode = null; const configured = new Set();
      const resolve = (channel) => {
        if (mode === null) throw new PyError("RuntimeError", "Please set pin numbering mode using GPIO.setmode(GPIO.BOARD) or GPIO.setmode(GPIO.BCM)");
        const bcm = mode === 10 ? PI_BOARD_TO_BCM[num(channel)] : num(channel);
        const pin = bcm === undefined ? null : board.resolve(bcm);
        if (!pin) throw new PyError("ValueError", `The channel sent is invalid on a Raspberry Pi: ${str(channel)}`);
        return pin;
      };
      const channels = (c) => (Array.isArray(c) ? c : [c]);
      const need = (pin) => { if (!configured.has(pin)) throw new PyError("RuntimeError", "You must setup() the GPIO channel first"); };
      const GPIO = {
        BCM: 11, BOARD: 10, IN: 1, OUT: 0, HIGH: 1, LOW: 0, PUD_UP: 22, PUD_DOWN: 21, PUD_OFF: 20, RISING: 31, FALLING: 32, BOTH: 33,
        setmode: ([m]) => { mode = num(m); return null; }, getmode: () => mode, setwarnings: () => null,
        setup: ([channel, direction], kwargs) => {
          for (const c of channels(channel)) {
            const pin = resolve(c);
            if (num(direction) === 0) { interp.onPinMode(pin, "OUTPUT"); if (kwargs.initial !== undefined) write(pin, kwargs.initial); }
            else interp.onPinMode(pin, num(kwargs.pull_up_down ?? 20) === 22 ? "INPUT_PULLUP" : "INPUT");
            configured.add(pin);
          }
          return null;
        },
        output: ([channel, value]) => { const list = channels(channel); list.forEach((c, i) => { const pin = resolve(c); need(pin); write(pin, Array.isArray(value) ? value[i] : value); }); return null; },
        input: ([channel]) => { const pin = resolve(channel); need(pin); return level(pin); },
        cleanup: ([channel]) => { for (const pin of channel === undefined ? [...configured] : channels(channel).map(resolve)) { interp.onPinMode(pin, "INPUT"); configured.delete(pin); io.detachInterrupt?.(pin); } return null; },
        PWM: ([channel, frequency]) => {
          const pin = resolve(channel); need(pin); let freq = num(frequency), duty = 0, running = false;
          const apply = () => io.analogWrite?.(pin, Math.round(Math.min(100, Math.max(0, duty)) / 100 * 255), token(), freq);
          return new PyNative("PWM", { methods: {
            start: ([dc]) => { duty = num(dc); running = true; apply(); return null; },
            ChangeDutyCycle: ([dc]) => { duty = num(dc); if (running) apply(); return null; },
            ChangeFrequency: ([f]) => { freq = num(f); if (running) apply(); return null; },
            stop: () => { running = false; interp.onPinMode(pin, "OUTPUT"); write(pin, 0); return null; }
          } });
        },
        add_event_detect: ([channel, edge], kwargs) => {
          const pin = resolve(channel); need(pin);
          const callback = kwargs.callback;
          if (callback) io.attachInterrupt?.(pin, handlerOf(callback, () => [[channel]].flat().slice(0, 1)), num(edge) === 31 ? "RISING" : num(edge) === 32 ? "FALLING" : "CHANGE");
          return null;
        },
        remove_event_detect: ([channel]) => { io.detachInterrupt?.(resolve(channel)); return null; },
        wait_for_edge: function* ([channel, edge], kwargs) {
          const pin = resolve(channel); need(pin); let last = level(pin); const limit = kwargs.timeout !== undefined ? num(kwargs.timeout) : Infinity; const start = io.millis?.() ?? 0;
          for (;;) {
            yield* delay(5); const now = level(pin);
            if (now !== last && (num(edge) === 33 || (num(edge) === 31 && now === 1) || (num(edge) === 32 && now === 0))) return channel;
            last = now; if ((io.millis?.() ?? 0) - start > limit) return null;
          }
        },
        RPI_INFO: new PyDict([["TYPE", board.title], ["PROCESSOR", board.title]])
      };
      return new PyModule(name, GPIO);
    }

    case "gpiozero": {
      if (board.family !== "pi") return null;
      const pinOf = (value) => { const pin = board.resolve(num(value)); if (!pin) throw new PyError("ValueError", `недопустимый пин GPIO${str(value)}`); return pin; };
      const makeOutput = (typeName, pwm) => ([pinNumber]) => {
        const pin = pinOf(pinNumber); interp.onPinMode(pin, "OUTPUT"); let value = 0, timerId = null;
        const apply = () => { if (pwm && value > 0 && value < 1) io.analogWrite?.(pin, Math.round(value * 255), token(), 100); else write(pin, value >= 0.5 ? 1 : 0); };
        const stopBlink = () => { if (timerId !== null) { io.clearTimer?.(timerId); timerId = null; } };
        const set = (v) => { stopBlink(); value = v; apply(); };
        return new PyNative(typeName, {
          methods: {
            on: () => { set(1); return null; }, off: () => { set(0); return null; }, toggle: () => { set(value ? 0 : 1); return null; }, close: () => { stopBlink(); write(pin, 0); return null; },
            blink: (args, kwargs) => { const on = num(kwargs.on_time ?? args[0] ?? 1) * 1000, off = num(kwargs.off_time ?? args[1] ?? 1) * 1000; stopBlink(); value = 1; apply(); let state = 1;
              timerId = io.setTimer?.(0, () => { state = state ? 0 : 1; value = state; apply(); }, false, () => (state ? on : off), on) ?? null; return null; },
            beep: (args, kwargs) => { const on = num(kwargs.on_time ?? 1) * 1000, off = num(kwargs.off_time ?? 1) * 1000; stopBlink(); value = 1; apply(); let state = 1; timerId = io.setTimer?.(0, () => { state = state ? 0 : 1; value = state; apply(); }, false, () => (state ? on : off), on) ?? null; return null; }
          },
          props: { is_lit: () => value > 0, value: () => (pwm ? new PyFloat(value) : Math.round(value)), is_active: () => value > 0 },
          setters: { value: (v) => set(num(v)) }, str: () => `<gpiozero.${typeName} object on GPIO${pinNumber}>`
        });
      };
      const Button = ([pinNumber], kwargs) => {
        const pin = pinOf(pinNumber); const pullUp = kwargs.pull_up === undefined ? true : truthy(kwargs.pull_up);
        interp.onPinMode(pin, pullUp ? "INPUT_PULLUP" : "INPUT");
        const pressed = () => (pullUp ? level(pin) === 0 : level(pin) === 1);
        let pressHandler = null, releaseHandler = null;
        const rebind = () => {
          io.detachInterrupt?.(pin);
          if (!pressHandler && !releaseHandler) return;
          io.attachInterrupt?.(pin, () => (function* () { const h = pressed() ? pressHandler : releaseHandler; if (h) yield* interp.call(h, []); })(), "CHANGE");
        };
        return new PyNative("Button", {
          props: { is_pressed: () => pressed(), value: () => (pressed() ? 1 : 0) },
          setters: { when_pressed: (f) => { pressHandler = f; rebind(); }, when_released: (f) => { releaseHandler = f; rebind(); } },
          methods: { wait_for_press: function* () { while (!pressed()) yield* delay(10); return null; }, wait_for_release: function* () { while (pressed()) yield* delay(10); return null; } },
          str: () => `<gpiozero.Button object on GPIO${pinNumber}>`
        });
      };
      return new PyModule(name, { LED: makeOutput("LED", false), Buzzer: makeOutput("Buzzer", false), OutputDevice: makeOutput("OutputDevice", false), DigitalOutputDevice: makeOutput("DigitalOutputDevice", false), PWMLED: makeOutput("PWMLED", true), PWMOutputDevice: makeOutput("PWMOutputDevice", true), Button });
    }

    case "machine": {
      if (board.family === "pi") return null;
      const PinFn = ([id, mode, pull], kwargs) => {
        const pin = pinFrom(id);
        const m = kwargs.mode ?? mode, p = kwargs.pull ?? pull;
        const init = (modeValue, pullValue) => {
          if (modeValue === 1) interp.onPinMode(pin, "OUTPUT");
          else if (modeValue === 0) interp.onPinMode(pin, pullValue === 2 ? "INPUT_PULLUP" : "INPUT");
        };
        if (m !== undefined && m !== null && m !== -1) init(num(m), p === undefined || p === null ? undefined : num(p));
        if (kwargs.value !== undefined) write(pin, kwargs.value);
        let state = 0;
        const object = new PyNative("Pin", {
          pinName: pin,
          methods: {
            value: ([v]) => { if (v === undefined) return interp.readDigital(pin) === "HIGH" || (io.getPinMode?.(pin) === "OUTPUT" && state) ? 1 : 0; state = num(v) ? 1 : 0; write(pin, state); return null; },
            on: () => { state = 1; write(pin, 1); return null; }, off: () => { state = 0; write(pin, 0); return null; }, toggle: () => { state = state ? 0 : 1; write(pin, state); return null; },
            init: ([nm, pl], kw) => { init(num(kw.mode ?? nm), kw.pull ?? pl); return null; },
            irq: ([handler], kw) => { const callback = kw.handler ?? handler; const trigger = num(kw.trigger ?? 12); if (callback) io.attachInterrupt?.(pin, handlerOf(callback, () => [object]), edgeMode(trigger)); else io.detachInterrupt?.(pin); return null; }
          },
          str: () => `Pin(${pin.replace(/\D/g, "")})`
        });
        return object;
      };
      PinFn.attrs = { IN: 0, OUT: 1, OPEN_DRAIN: 2, PULL_UP: 2, PULL_DOWN: 1, IRQ_RISING: 8, IRQ_FALLING: 4 };
      const PWM = ([pinObject], kwargs) => {
        const pin = pinFrom(pinObject);
        if (!board.pwm.has(pin)) throw new PyError("ValueError", `${pin} не поддерживает PWM`);
        let freq = num(kwargs.freq ?? 1000), duty = num(kwargs.duty_u16 ?? 0);
        const apply = () => io.analogWrite?.(pin, Math.round(duty / 65535 * 255), token(), freq);
        if (kwargs.duty_u16 !== undefined || kwargs.freq !== undefined) apply();
        return new PyNative("PWM", { methods: {
          freq: ([f]) => { if (f === undefined) return freq; freq = num(f); apply(); return null; },
          duty_u16: ([d]) => { if (d === undefined) return duty; duty = Math.min(65535, Math.max(0, num(d))); apply(); return null; },
          duty: ([d]) => { if (d === undefined) return Math.round(duty / 65535 * 1023); duty = num(d) / 1023 * 65535; apply(); return null; },
          deinit: () => { io.analogWrite?.(pin, 0, token(), freq); return null; }
        } });
      };
      const ADC = ([source]) => {
        let pin = source instanceof PyNative ? source.pinName : typeof source === "number" && source >= 0 && source <= 4 && board.family === "pico" ? `GP${26 + source}` : pinFrom(source);
        if (!board.analog.has(pin)) throw new PyError("ValueError", `${pin} не поддерживает АЦП`);
        const raw = () => Math.min(1023, Math.max(0, io.readAnalog?.(pin) ?? 0));
        return new PyNative("ADC", { methods: { read_u16: () => Math.round(raw() / 1023 * 65535), read: () => Math.round(raw() / 1023 * board.adcMax), read_uv: () => Math.round(raw() / 1023 * board.vdd * 1e6) }, props: {}, setters: {} });
      };
      const Timer = () => new PyNative("Timer", { methods: {
        init: (args, kw) => {
          const period = kw.period !== undefined ? num(kw.period) : kw.freq !== undefined ? 1000 / num(kw.freq) : 1000;
          const once = num(kw.mode ?? 1) === 0;
          if (kw.callback) { const timer = io.setTimer?.(period, handlerOf(kw.callback, () => [null]), once); void timer; }
          return null;
        }, deinit: () => { io.clearAllTimers?.(); return null; }
      } });
      Timer.attrs = { ONE_SHOT: 0, PERIODIC: 1 };
      return new PyModule(name, { Pin: PinFn, PWM, ADC, Timer, freq: () => Math.round((interp.component?.properties?.clockMHz ?? 125) * 1e6), reset: () => { throw new PyExit(); }, idle: () => null,
        unique_id: () => "e660583883a1a832", lightsleep: function* ([ms]) { yield* delay(num(ms ?? 0)); return null; }, deepsleep: function* ([ms]) { yield* delay(num(ms ?? 0)); return null; } });
    }

    case "network": {
      if (!board.wifi) return null;
      const WLAN = ([iface]) => new PyNative("WLAN", { methods: {
        active: ([on]) => { if (on === undefined) return wifiState.on; wifiState.on = truthy(on); return null; },
        connect: ([ssid, password]) => { io.wifiBegin?.(String(ssid ?? ""), String(password ?? "")); return null; },
        isconnected: () => (io.wifiStatus?.() ?? 6) === 3, disconnect: () => { io.wifiDisconnect?.(); return null; }, status: () => ((io.wifiStatus?.() ?? 6) === 3 ? 3 : 1),
        ifconfig: () => PyTuple.from([io.wifiIp?.() ?? "0.0.0.0", "255.255.255.0", "192.168.1.1", "8.8.8.8"]),
        scan: () => [PyTuple.from(["lab-net", -52, 6, 3]), PyTuple.from(["guest", -71, 11, 3])]
      } });
      return new PyModule(name, { WLAN, STA_IF: 0, AP_IF: 1 });
    }
    case "urequests": case "requests": {
      if (!board.wifi && board.family !== "pi") return null;
      const response = (body) => new PyNative("Response", { props: { text: () => body, status_code: () => (body.startsWith("404") ? 404 : 200), content: () => body }, methods: { json: () => { try { return jsToPy(JSON.parse(body)); } catch { throw new PyError("ValueError", "ответ не JSON"); } }, close: () => null }, str: () => `<Response [${body.startsWith("404") ? 404 : 200}]>` });
      return new PyModule(name, { get: ([url]) => response(io.httpGet?.(String(url)) ?? "") });
    }
    default: return null;
  }
}
void PyFunction; void mk;

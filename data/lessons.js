import { NetMap } from "../scripts/simulation/NetMap.js";

/** Практические задания проверяются по фактическому графу схемы и исходнику прошивки. */
export const lessons = Object.freeze([
  {
    id: "blink-pwm-led",
    title: "Мигающий светодиод",
    level: "Начальный",
    duration: "10–15 мин",
    description: "Подключите LED к Arduino через цифровой выход D9 и напишите программу, которая периодически включает и выключает его.",
    goals: ["Добавить Arduino Uno или Nano", "Подключить D9 к ANODE светодиода", "Подключить CATHODE светодиода к GND", "Настроить D9 как OUTPUT", "Использовать digitalWrite() и delay() в loop()"],
    hint: "Проверьте полярность светодиода: ток в этой учебной модели идёт от ANODE к CATHODE. Для мигания используйте два уровня и две задержки.",
    check({ graph, source }) {
      const board = firstBoard(graph);
      const led = firstOf(graph, "led");
      const ground = firstOf(graph, "ground");
      return [
        result("Найдена плата Arduino", Boolean(board)),
        result("Найден светодиод", Boolean(led)),
        result("D9 соединён с ANODE LED", Boolean(board && led && connected(graph, board, "D9", led, "ANODE"))),
        result("CATHODE LED соединён с GND", Boolean(led && ground && connected(graph, ground, "GND", led, "CATHODE"))),
        result("D9 настроен как OUTPUT", /pinMode\s*\(\s*9\s*,\s*OUTPUT\s*\)/i.test(source)),
        result("Прошивка переключает HIGH и LOW с delay()", /digitalWrite\s*\(\s*9\s*,\s*HIGH\s*\)/i.test(source) && /digitalWrite\s*\(\s*9\s*,\s*LOW\s*\)/i.test(source) && /delay\s*\(/i.test(source))
      ];
    }
  },
  {
    id: "potentiometer-pwm",
    title: "Регулятор яркости",
    level: "Начальный+",
    duration: "15–20 мин",
    description: "Считайте аналоговое значение потенциометра с A0 и преобразуйте его в PWM-сигнал на D3, чтобы регулировать яркость LED.",
    goals: ["Добавить потенциометр и светодиод", "SIG потенциометра подключить к A0", "D3 платы подключить к ANODE LED", "Использовать analogRead(A0)", "Передать результат через analogWrite()"],
    hint: "analogRead() возвращает 0–1023, а analogWrite() принимает 0–255. Функция map() поможет преобразовать диапазон.",
    check({ graph, source }) {
      const board = firstBoard(graph), pot = firstOf(graph, "potentiometer"), led = firstOf(graph, "led");
      return [
        result("Добавлена плата Arduino", Boolean(board)),
        result("Добавлен потенциометр", Boolean(pot)),
        result("Добавлен LED", Boolean(led)),
        result("SIG потенциометра соединён с A0", Boolean(board && pot && connected(graph, pot, "SIG", board, "A0"))),
        result("D3 соединён с ANODE LED", Boolean(board && led && connected(graph, board, "D3", led, "ANODE"))),
        result("Код читает analogRead(A0)", /analogRead\s*\(\s*A0\s*\)/i.test(source)),
        result("Код управляет PWM через analogWrite(3, ...)", /analogWrite\s*\(\s*3\s*,/i.test(source))
      ];
    }
  },
  {
    id: "ultrasonic-distance",
    title: "Ультразвуковой дальномер",
    level: "Средний",
    duration: "20 мин",
    description: "Подключите HC-SR04 к плате, измеряйте длительность импульса ECHO и выводите расстояние в Serial Monitor.",
    goals: ["Добавить HC-SR04 и UART-терминал", "TRIG подключить к D3, ECHO к D2", "Настроить TRIG как OUTPUT и ECHO как INPUT", "Прочитать импульс с pulseIn()", "Передать вычисленное расстояние через serialPrintln()"],
    hint: "Для HC-SR04 длительность эха в микросекундах примерно равна расстоянию в сантиметрах, умноженному на 58. Делите длительность на 58.",
    check({ graph, source }) {
      const board = firstBoard(graph), sensor = firstOf(graph, "ultrasonic"), terminal = firstOf(graph, "uart-terminal");
      return [
        result("Добавлена Arduino", Boolean(board)),
        result("Добавлен HC-SR04", Boolean(sensor)),
        result("TRIG → D3", Boolean(board && sensor && connected(graph, board, "D3", sensor, "TRIG"))),
        result("ECHO → D2", Boolean(board && sensor && connected(graph, sensor, "ECHO", board, "D2"))),
        result("Прошивка вызывает pulseIn()", /pulseIn\s*\(/i.test(source)),
        result("Прошивка выводит результат в Serial", /serialPrint(ln)?\s*\(/i.test(source)),
        result("Добавлен UART-терминал", Boolean(terminal))
      ];
    }
  },
  {
    id: "lcd-i2c-message",
    title: "Сообщение на LCD 1602",
    level: "Средний",
    duration: "20–25 мин",
    description: "Подключите LCD 16×2 по I²C и выведите на экран текст. Измените адрес устройства в свойствах компонента, если требуется.",
    goals: ["Добавить LCD 1602 I2C", "A4 платы соединить с SDA дисплея", "A5 платы соединить с SCL дисплея", "Выполнить lcdInit(0x27, 16, 2)", "Вывести текст через lcdPrint()"],
    hint: "В каталоге адрес LCD по умолчанию равен 0x27 (десятичное 39). Для I²C используются линии SDA и SCL.",
    check({ graph, source }) {
      const board = firstBoard(graph), lcd = firstOf(graph, "lcd-1602");
      return [
        result("Добавлена Arduino", Boolean(board)),
        result("Добавлен LCD 1602", Boolean(lcd)),
        result("A4 → SDA дисплея", Boolean(board && lcd && connected(graph, board, "A4", lcd, "SDA"))),
        result("A5 → SCL дисплея", Boolean(board && lcd && connected(graph, board, "A5", lcd, "SCL"))),
        result("Вызвана lcdInit()", /lcdInit\s*\(/i.test(source)),
        result("Вызвана lcdPrint() с текстом", /lcdPrint\s*\(\s*["']/i.test(source))
      ];
    }
  },
  {
    id: "servo-control",
    title: "Управление сервоприводом",
    level: "Средний+",
    duration: "15–20 мин",
    description: "Подключите SG90 к D9 и напишите программу, которая меняет угол поворота сервопривода.",
    goals: ["Добавить сервопривод SG90", "Сигнальный контакт SIG соединить с D9", "Добавить GND и источник питания", "Настроить GPIO и использовать servoWrite()", "Менять угол в диапазоне 0–180°"],
    hint: "В этом симуляторе servoWrite(pin, angle) — упрощённая модель интерфейса Servo. Она принимает угол от 0 до 180 градусов.",
    check({ graph, source }) {
      const board = firstBoard(graph), servo = firstOf(graph, "servo");
      return [
        result("Добавлена Arduino", Boolean(board)),
        result("Добавлен сервопривод", Boolean(servo)),
        result("D9 соединён с SIG сервопривода", Boolean(board && servo && connected(graph, board, "D9", servo, "SIG"))),
        result("Прошивка вызывает servoWrite(9, ...)", /servoWrite\s*\(\s*9\s*,/i.test(source)),
        result("В программе есть несколько углов поворота", (source.match(/servoWrite\s*\(\s*9\s*,/gi) || []).length >= 2)
      ];
    }
  },
  {
    id: "spi-rfid",
    title: "RFID-считыватель по SPI",
    level: "Продвинутый",
    duration: "25–30 мин",
    description: "Подключите RC522 к SPI-пинам, выполните передачу байта и отправьте считанные данные в Serial Monitor.",
    goals: ["Добавить RFID RC522 и UART-терминал", "D13 → SCK, D11 → MOSI, D12 → MISO", "D10 → SDA/SS модуля", "Настроить скорость Serial", "Использовать spiTransfer() и serialPrintln()"],
    hint: "У Uno/Nano аппаратный SPI: D10 — SS, D11 — MOSI, D12 — MISO, D13 — SCK. В этой версии SPI-модель учебная и не реализует полный протокол MIFARE.",
    check({ graph, source }) {
      const board = firstBoard(graph), rfid = firstOf(graph, "rfid-reader"), terminal = firstOf(graph, "uart-terminal");
      return [
        result("Добавлена Arduino", Boolean(board)),
        result("Добавлен RFID RC522", Boolean(rfid)),
        result("D13 → SCK", Boolean(board && rfid && connected(graph, board, "D13", rfid, "SCK"))),
        result("D11 → MOSI", Boolean(board && rfid && connected(graph, board, "D11", rfid, "MOSI"))),
        result("D12 ← MISO", Boolean(board && rfid && connected(graph, rfid, "MISO", board, "D12"))),
        result("D10 → SDA/SS", Boolean(board && rfid && connected(graph, board, "D10", rfid, "SDA/SS"))),
        result("Код вызывает spiTransfer() и Serial", /spiTransfer\s*\(/i.test(source) && /serialPrint(ln)?\s*\(/i.test(source)),
        result("Добавлен Serial Monitor", Boolean(terminal))
      ];
    }
  },
  {
    id: "ohm-led-resistor",
    title: "Закон Ома: LED с резистором",
    level: "Начальный",
    duration: "10 мин",
    description: "Соберите цепь D9 → резистор → LED → GND. SPICE-ядро посчитает настоящий ток; подберите резистор так, чтобы ток был 10–15 мА.",
    goals: ["Добавить Arduino, резистор и светодиод", "D9 → резистор → ANODE светодиода", "CATHODE светодиода → GND", "Настроить D9 как OUTPUT и включить HIGH"],
    hint: "Ток считается как (5 В − Vf) / (R + 25 Ом). Для красного LED с Vf ≈ 2 В и R = 220 Ом получится около 12 мА. Смотрите ток в карточке LED и вкладке SPICE.",
    check({ graph, source }) {
      const board = firstBoard(graph), resistor = firstOf(graph, "resistor"), led = firstOf(graph, "led"), ground = firstOf(graph, "ground");
      const nets = new NetMap(graph);
      const near = (a, b) => Boolean(a && b && nets.find(a.id) === nets.find(b.id));
      const d9 = board?.getPin("D9");
      const resistorOnD9 = resistor && (near(d9, resistor.getPin("A")) || near(d9, resistor.getPin("B")));
      const otherSide = resistor && (near(d9, resistor.getPin("A")) ? resistor.getPin("B") : resistor.getPin("A"));
      return [
        result("Найдены Arduino, резистор и светодиод", Boolean(board && resistor && led)),
        result("D9 соединён с резистором", Boolean(resistorOnD9)),
        result("Резистор соединён с ANODE светодиода", Boolean(led && near(otherSide, led.getPin("ANODE")))),
        result("CATHODE светодиода соединён с GND", Boolean(led && ground && near(led.getPin("CATHODE"), ground.getPin("GND")))),
        result("D9 настроен как OUTPUT и получает HIGH", /pinMode\s*\(\s*9\s*,\s*OUTPUT\s*\)/i.test(source) && /digitalWrite\s*\(\s*9\s*,\s*HIGH\s*\)/i.test(source))
      ];
    }
  },
  {
    id: "shift-register-595",
    title: "74HC595: 8 светодиодов тремя проводами",
    level: "Средний",
    duration: "20 мин",
    description: "Подключите сдвиговый регистр к трём пинам Arduino и выведите байт на восемь светодиодов через shiftOut().",
    goals: ["Добавить 74HC595 и минимум 4 светодиода", "Три пина Arduino → SER, SRCLK, RCLK", "Выходы Q0–Q7 → светодиоды", "Использовать shiftOut() и защёлку RCLK"],
    hint: "Порядок: RCLK = LOW → shiftOut(данные, такт, MSBFIRST, байт) → RCLK = HIGH. Первый отправленный бит окажется на Q7.",
    check({ graph, source }) {
      const board = firstBoard(graph), chip = firstOf(graph, "ic-74hc595");
      const nets = new NetMap(graph);
      const wiredFromBoard = (pinName) => Boolean(board && chip && board.pins.some((pin) => /^D\d+$/.test(pin.name) && nets.find(pin.id) === nets.find(chip.getPin(pinName).id)));
      const ledsOnOutputs = chip ? [...graph.components.values()].filter((item) => item.type === "led" && chip.pins.some((pin) => /^Q[0-7]$/.test(pin.name) && nets.find(pin.id) === nets.find(item.getPin("ANODE").id))).length : 0;
      return [
        result("Добавлены Arduino и 74HC595", Boolean(board && chip)),
        result("Пин Arduino → SER", wiredFromBoard("SER")),
        result("Пин Arduino → SRCLK", wiredFromBoard("SRCLK")),
        result("Пин Arduino → RCLK", wiredFromBoard("RCLK")),
        result("Минимум 4 светодиода на выходах Q", ledsOnOutputs >= 4),
        result("Прошивка использует shiftOut()", /shiftOut\s*\(/i.test(source))
      ];
    }
  },
  {
    id: "keypad-scan",
    title: "Сканирование матричной клавиатуры",
    level: "Продвинутый",
    duration: "25 мин",
    description: "Подключите клавиатуру 4×4 к Arduino и найдите нажатую клавишу: столбцы по очереди в LOW, строки читаются с подтяжкой.",
    goals: ["Добавить клавиатуру 4×4", "Строки R0–R3 → входы Arduino (INPUT_PULLUP)", "Столбцы C0–C3 → выходы Arduino", "Использовать циклы for и digitalRead()"],
    hint: "Нажатая клавиша замыкает строку со столбцом. Подайте LOW на один столбец и проверьте, какая строка стала LOW.",
    check({ graph, source }) {
      const board = firstBoard(graph), keypad = firstOf(graph, "keypad-4x4");
      const nets = new NetMap(graph);
      const toBoard = (name) => Boolean(board && keypad && board.pins.some((pin) => /^D\d+$/.test(pin.name) && nets.find(pin.id) === nets.find(keypad.getPin(name).id)));
      return [
        result("Добавлены Arduino и клавиатура", Boolean(board && keypad)),
        result("Все четыре строки R0–R3 подключены", [0, 1, 2, 3].every((i) => toBoard(`R${i}`))),
        result("Все четыре столбца C0–C3 подключены", [0, 1, 2, 3].every((i) => toBoard(`C${i}`))),
        result("Строки настроены как INPUT_PULLUP", /INPUT_PULLUP/.test(source)),
        result("Есть цикл for и digitalRead()", /for\s*\(/.test(source) && /digitalRead\s*\(/.test(source))
      ];
    }
  }
]);

function firstBoard(graph) { return [...graph.components.values()].find((item) => item.type === "microcontroller" || item.type === "arduino-nano") || null; }
function firstOf(graph, type) { return [...graph.components.values()].find((item) => item.type === type) || null; }
function connected(graph, firstComponent, firstPin, secondComponent, secondPin) {
  if (!firstComponent || !secondComponent) return false;
  const a = firstComponent.getPin(firstPin), b = secondComponent.getPin(secondPin);
  if (!a || !b) return false;
  return [...graph.wires.values()].some((wire) =>
    (wire.fromPinId === a.id && wire.toPinId === b.id) || (wire.fromPinId === b.id && wire.toPinId === a.id)
  );
}
function result(label, passed) { return { label, passed: Boolean(passed) }; }

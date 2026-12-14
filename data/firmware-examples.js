/** Стартовые программы для учебной Arduino-подобной среды. */
export const DEFAULT_FIRMWARE = `const int LED_PIN = 2;

void setup() {
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_PIN, HIGH);
  delay(500);
  digitalWrite(LED_PIN, LOW);
  delay(500);
}
`;

export const BUTTON_LED_FIRMWARE = `const int LED_PIN = 2;
const int BUTTON_PIN = 3;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT);
}

void loop() {
  if (digitalRead(BUTTON_PIN) == HIGH) {
    digitalWrite(LED_PIN, HIGH);
  } else {
    digitalWrite(LED_PIN, LOW);
  }
}
`;

export const PYTHON_PI_BLINK = `import RPi.GPIO as GPIO
import time

LED = 17            # BCM-номер пина (физический пин 11)

GPIO.setmode(GPIO.BCM)
GPIO.setup(LED, GPIO.OUT)

try:
    while True:
        GPIO.output(LED, GPIO.HIGH)
        time.sleep(0.5)
        GPIO.output(LED, GPIO.LOW)
        time.sleep(0.5)
finally:
    GPIO.cleanup()
`;

export const PYTHON_MICROPYTHON_BLINK = `from machine import Pin
import time

led = Pin(2, Pin.OUT)      # на Pico встроенный светодиод — Pin(25)

while True:
    led.toggle()
    time.sleep_ms(500)
`;

export const PYTHON_PICO_BLINK = PYTHON_MICROPYTHON_BLINK.replace("Pin(2, Pin.OUT)      # на Pico встроенный светодиод — Pin(25)", "Pin(25, Pin.OUT)     # встроенный светодиод Pico");

/** Программа по умолчанию для платы и языка. */
export function defaultProgram(type, language, family) {
  if (language === "python") return family === "pi" ? PYTHON_PI_BLINK : type.startsWith("pi-pico") ? PYTHON_PICO_BLINK : PYTHON_MICROPYTHON_BLINK;
  return DEFAULT_FIRMWARE;
}
export const ALL_DEFAULT_PROGRAMS = () => new Set([DEFAULT_FIRMWARE, PYTHON_PI_BLINK, PYTHON_MICROPYTHON_BLINK, PYTHON_PICO_BLINK]);

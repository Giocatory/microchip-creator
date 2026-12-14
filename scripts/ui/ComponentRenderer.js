import { drawScope, drawLogicAnalyzer, drawSevenSegments } from "./Instruments.js";

const CANVAS_TYPES = { oscilloscope: [236, 120], "logic-analyzer": [236, 120], "ic-max7219": [226, 54], "seven-segment-4digit": [216, 54] };
const KEYPAD_LAYOUT = [["1", "2", "3", "A"], ["4", "5", "6", "B"], ["7", "8", "9", "C"], ["*", "0", "#", "D"]];

/** Создаёт HTML-представление Component и отвечает за перемещение карточек. */
export class ComponentRenderer {
  constructor({ layer, workspace, events, onSelect, getComponent }) {
    this.layer = layer;
    this.workspace = workspace;
    this.events = events;
    this.onSelect = onSelect;
    this.getComponent = getComponent;
    this.elements = new Map();
    this.dragState = null;
    this.lastSnapshot = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    this.layer.addEventListener("pointerdown", this._onPointerDown);
    this.layer.addEventListener("pointermove", this._onPointerMove);
    this.layer.addEventListener("pointerup", this._onPointerUp);
    this.layer.addEventListener("pointercancel", this._onPointerUp);
    this.layer.addEventListener("dblclick", (event) => { const handle = event.target.closest?.(".component__resize"); if (handle) this._resetSize(handle.closest(".component")); });
    this.resizeState = null;
  }

  render(component, definition) {
    const element = document.createElement("article");
    element.className = `component component--${definition.family}`;
    element.dataset.componentId = component.id;
    element.dataset.componentType = component.type;
    element.style.left = `${component.position.x}px`;
    element.style.top = `${component.position.y}px`;
    this._applySize(element, component, definition);
    element.setAttribute("aria-label", `${component.name}, компонент схемы`);

    const header = document.createElement("header");
    header.className = "component__header";
    const icon = document.createElement("span");
    icon.className = "component__icon";
    icon.textContent = definition.icon;
    const title = document.createElement("strong");
    title.className = "component__title";
    title.textContent = component.name;
    header.append(icon, title);

    const body = document.createElement("div");
    body.className = "component__body";
    const subtitle = document.createElement("span");
    subtitle.className = "component__subtitle";
    subtitle.textContent = definition.subtitle;
    const runtime = document.createElement("span");
    runtime.className = "component__runtime";
    runtime.textContent = "НЕ ЗАПУЩЕНО";
    body.append(subtitle, runtime);
    if (["lcd-1602", "oled-128x64", "spi-display"].includes(component.type)) {
      const screen = document.createElement("pre");
      screen.className = "component__display";
      screen.textContent = component.type === "lcd-1602" ? "                \n                " : component.type === "oled-128x64" ? "OLED 128×64" : "SPI DISPLAY";
      body.append(screen);
    }

    if (CANVAS_TYPES[component.type]) {
      const canvas = document.createElement("canvas");
      canvas.className = "component__canvas";
      canvas.style.width = "calc(100% - 20px)";
      canvas.style.height = `${CANVAS_TYPES[component.type][1]}px`;
      canvas.width = CANVAS_TYPES[component.type][0]; canvas.height = CANVAS_TYPES[component.type][1];
      body.append(canvas);
    }
    if (component.type === "keypad-4x4") body.append(this._createKeypad(component));

    const resizeHandle = document.createElement("span");
    resizeHandle.className = "component__resize";
    resizeHandle.title = "Потяните, чтобы изменить размер (двойной щелчок — по умолчанию)";
    element.append(resizeHandle);

    const pinElements = new Map();
    component.pins.forEach((pin) => {
      const pinButton = document.createElement("button");
      pinButton.type = "button";
      pinButton.className = `pin pin--${pin.side} pin--${pin.direction}`;
      pinButton.dataset.pinId = pin.id;
      pinButton.dataset.pinName = pin.name;
      pinButton.dataset.direction = pin.direction;
      pinButton.title = `${pin.name} · ${directionLabel(pin.direction)}`;
      pinButton.setAttribute("aria-label", `${pin.name}, ${directionLabel(pin.direction)}`);
      pinButton.style.top = `${pin.offset}%`;
      element.append(pinButton);
      pinElements.set(pin.id, pinButton);
    });

    element.append(header, body);
    this.layer.append(element);
    this.elements.set(component.id, { element, pinElements, runtime });
    if (component.type === "keypad-4x4") this._syncKeypad(element, component);
    if (this.lastSnapshot) this._applyComponentSnapshot(component.id, component, this.lastSnapshot);
    return element;
  }

  _createKeypad(component) {
    const grid = document.createElement("div");
    grid.className = "keypad-grid";
    KEYPAD_LAYOUT.flat().forEach((key) => {
      const button = document.createElement("button");
      button.type = "button"; button.className = "keypad-key"; button.textContent = key; button.dataset.key = key;
      button.addEventListener("pointerdown", (event) => event.stopPropagation());
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const pressed = new Set(String(component.properties.pressedKeys || "").split(/[\s,;]+/).map((k) => k.trim().toUpperCase()).filter(Boolean));
        if (pressed.has(key)) pressed.delete(key); else pressed.add(key);
        component.properties.pressedKeys = [...pressed].join(",");
        this._syncKeypad(grid.closest(".component"), component);
        this.events.emit("project:changed", { reason: "keypad" });
      });
      grid.append(button);
    });
    return grid;
  }

  _syncKeypad(element, component) {
    if (!element) return;
    const pressed = new Set(String(component.properties.pressedKeys || "").split(/[\s,;]+/).map((k) => k.trim().toUpperCase()).filter(Boolean));
    element.querySelectorAll(".keypad-key").forEach((button) => button.classList.toggle("is-pressed", pressed.has(button.dataset.key)));
  }

  getElement(componentId) {
    return this.elements.get(componentId)?.element || null;
  }

  getPinElement(pinId) {
    for (const entry of this.elements.values()) {
      const pinElement = entry.pinElements.get(pinId);
      if (pinElement) return pinElement;
    }
    return null;
  }

  refresh(component, definition) {
    const entry = this.elements.get(component.id);
    if (!entry) return;
    entry.element.querySelector(".component__title").textContent = component.name;
    entry.element.setAttribute("aria-label", `${component.name}, компонент схемы`);
    entry.element.className = `component component--${definition.family}${entry.element.classList.contains("is-selected") ? " is-selected" : ""}`;
    entry.element.style.left = `${component.position.x}px`;
    entry.element.style.top = `${component.position.y}px`;
    this._applySize(entry.element, component, definition);
    if (this.lastSnapshot) this._applyComponentSnapshot(component.id, component, this.lastSnapshot);
  }


  /** Применяет результаты вычислений к HTML-карточкам и их пинам. */
  applySimulationSnapshot(snapshot) {
    this.lastSnapshot = snapshot || null;
    for (const [componentId] of this.elements) {
      const component = this.getComponent?.(componentId);
      if (component && snapshot) this._applyComponentSnapshot(componentId, component, snapshot);
    }
  }

  _applyComponentSnapshot(componentId, component, snapshot) {
    const entry = this.elements.get(componentId);
    if (!entry) return;
    const state = snapshot.componentStates?.[componentId] || (snapshot.active ? "FLOATING" : "STOPPED");
    entry.element.dataset.signalState = state;
    entry.element.classList.toggle("is-active", state === "ON" || state === "FORWARD" || state === "REVERSE" || state === "RUNNING" || state === "WAITING");
    entry.element.classList.toggle("is-high", state === "HIGH");
    entry.element.classList.toggle("is-low", state === "LOW" || state === "OFF");
    entry.element.classList.toggle("is-floating", state === "FLOATING");
    entry.element.classList.toggle("is-error", state === "ERROR");
    entry.element.classList.toggle("is-waiting", state === "WAITING");

    const labels = {
      HIGH: "HIGH · 1",
      LOW: "LOW · 0",
      FLOATING: "FLOATING · Z",
      ON: component.type === "led" ? "LED · ВКЛЮЧЁН" : "МОТОР · ВПЕРЁД",
      OFF: component.type === "led" ? "LED · ВЫКЛЮЧЕН" : "МОТОР · СТОП",
      FORWARD: "МОТОР · ВПЕРЁД",
      REVERSE: "МОТОР · РЕВЕРС",
      READY: "MCU · ГОТОВ",
      RUNNING: "MCU · LOOP()",
      WAITING: "MCU · DELAY()",
      ERROR: "MCU · ОШИБКА",
      NO_FIRMWARE: "MCU · НЕТ ПРОШИВКИ",
      STOPPED: "ОСТАНОВЛЕНО"
    };
    const details = snapshot.componentDetails?.[componentId] || {};
    if (component.type === "temperature-sensor") entry.runtime.textContent = `TEMP · ${component.properties.temperature ?? 24} °C`;
    else if (component.type === "photoresistor") entry.runtime.textContent = `LIGHT · ${component.properties.lightLevel ?? 0}%`;
    else if (component.type === "humidity-sensor") entry.runtime.textContent = `RH · ${component.properties.humidity ?? 0}%`;
    else if (component.type === "soil-sensor") entry.runtime.textContent = `SOIL · ${component.properties.moisture ?? 0}%`;
    else if (component.type === "potentiometer") entry.runtime.textContent = `ADC · ${component.properties.value ?? 0}/1023`;
    else if (component.type === "servo" && details.angle !== undefined) entry.runtime.textContent = `ANGLE · ${details.angle}°`;
    else if (component.type === "rgb-led" && details.hex) entry.runtime.textContent = details.hex.toUpperCase();
    else entry.runtime.textContent = labels[state] || String(state);
    if (details.runtimeText) entry.runtime.textContent = details.runtimeText;

    const canvas = entry.element.querySelector(".component__canvas");
    if (canvas) {
      if (component.type === "oscilloscope") drawScope(canvas, details);
      else if (component.type === "logic-analyzer") drawLogicAnalyzer(canvas, details);
      else if (component.type === "ic-max7219") drawSevenSegments(canvas, [...(details.sevenSegment || Array(8).fill(0))].reverse());
      else if (component.type === "seven-segment-4digit") drawSevenSegments(canvas, details.sevenSegmentDigits || [0, 0, 0, 0]);
    }
    if (component.type === "keypad-4x4") this._syncKeypad(entry.element, component);

    const display = entry.element.querySelector(".component__display");
    if (display && details.lines) display.textContent = details.lines.join("\n");
    if (component.type === "rgb-led" && details.hex) entry.element.style.setProperty("--rgb-led-color", details.hex);

    for (const pin of component.pins) {
      const pinElement = entry.pinElements.get(pin.id);
      if (!pinElement) continue;
      const pinState = snapshot.pinStates?.[pin.id] || "FLOATING";
      pinElement.dataset.signalState = pinState;
      pinElement.title = `${pin.name} · ${directionLabel(pin.direction)} · ${pinState}`;
    }
  }

  setSelected(componentId) {
    this.elements.forEach(({ element }, id) => {
      element.classList.toggle("is-selected", id === componentId);
    });
  }

  remove(componentId) {
    const entry = this.elements.get(componentId);
    if (!entry) return;
    entry.element.remove();
    this.elements.delete(componentId);
  }

  clear() {
    this.elements.forEach(({ element }) => element.remove());
    this.elements.clear();
  }

  _applySize(element, component, definition) {
    if (component.size) {
      element.style.width = `${component.size.width}px`;
      element.style.height = `${component.size.height}px`;
      element.style.minHeight = "";
      element.classList.add("is-resized");
    } else {
      element.style.height = "";
      element.classList.remove("is-resized");
      if (definition.width) element.style.width = `${definition.width}px`;
      if (definition.minHeight) element.style.minHeight = `${definition.minHeight}px`;
    }
  }

  renderAll(components, catalog) {
    this._catalog = catalog;
    this.clear();
    for (const component of components) {
      const definition = catalog[component.type];
      if (definition) this.render(component, definition);
    }
  }

  _startResize(event, element) {
    const component = this.getComponent?.(element.dataset.componentId);
    if (!component) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    this.resizeState = { pointerId: event.pointerId, element, component, startClientX: event.clientX, startClientY: event.clientY, startW: rect.width / this.workspace.zoom, startH: rect.height / this.workspace.zoom };
    try { element.setPointerCapture(event.pointerId); } catch { /* захват мог быть отклонён */ }
    element.classList.add("is-resizing");
  }

  _onResizeMove(event) {
    const state = this.resizeState;
    if (!state || state.pointerId !== event.pointerId) return;
    const width = Math.max(90, snap(state.startW + (event.clientX - state.startClientX) / this.workspace.zoom, 10));
    const height = Math.max(60, snap(state.startH + (event.clientY - state.startClientY) / this.workspace.zoom, 10));
    state.component.size = { width, height };
    state.element.style.width = `${width}px`;
    state.element.style.height = `${height}px`;
    state.element.style.minHeight = "";
    state.element.classList.add("is-resized");
    this.events.emit("component:moved", { component: state.component, x: state.component.position.x, y: state.component.position.y });
  }

  _onResizeEnd(event) {
    const state = this.resizeState;
    if (!state || state.pointerId !== event.pointerId) return;
    state.element.classList.remove("is-resizing");
    try { if (state.element.hasPointerCapture(event.pointerId)) state.element.releasePointerCapture(event.pointerId); } catch { /* уже снят */ }
    this.resizeState = null;
    this.events.emit("project:changed", { reason: "component-resized" });
  }

  _resetSize(element) {
    const component = this.getComponent?.(element.dataset.componentId);
    if (!component?.size) return;
    component.size = null;
    this.refresh(component, this._catalog?.[component.type]);
    this.events.emit("component:moved", { component, x: component.position.x, y: component.position.y });
    this.events.emit("project:changed", { reason: "component-resized" });
  }

  _onPointerDown(event) {
    if (event.target.closest?.(".component__resize")) { this._startResize(event, event.target.closest(".component")); return; }
    const pin = event.target.closest?.(".pin");
    if (pin) return;
    const element = event.target.closest?.(".component");
    if (!element || event.button !== 0) return;

    const componentId = element.dataset.componentId;
    const component = this.getComponent?.(componentId);
    if (!component) return;

    event.preventDefault();
    this.onSelect?.(componentId);
    this.dragState = {
      pointerId: event.pointerId,
      element,
      component,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: component.position.x,
      startY: component.position.y,
      moved: false
    };

    try { element.setPointerCapture(event.pointerId); } catch { /* Браузер мог отменить захват. */ }
  }

  _onPointerMove(event) {
    if (this.resizeState) { this._onResizeMove(event); return; }
    const drag = this.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = (event.clientX - drag.startClientX) / this.workspace.zoom;
    const dy = (event.clientY - drag.startClientY) / this.workspace.zoom;
    if (!drag.moved && Math.hypot(dx, dy) < 1.5) return;
    drag.moved = true;

    const x = snap(drag.startX + dx, 6);
    const y = snap(drag.startY + dy, 6);
    drag.component.moveTo(x, y);
    drag.element.style.left = `${x}px`;
    drag.element.style.top = `${y}px`;
    drag.element.classList.add("is-moving");
    this.events.emit("component:moved", { component: drag.component, x, y });
  }

  _onPointerUp(event) {
    if (this.resizeState) { this._onResizeEnd(event); return; }
    const drag = this.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.element.classList.remove("is-moving");
    try {
      if (drag.element.hasPointerCapture(event.pointerId)) drag.element.releasePointerCapture(event.pointerId);
    } catch { /* Захват уже снят. */ }
    if (drag.moved) this.events.emit("project:changed", { reason: "component-moved" });
    this.dragState = null;
  }

  destroy() {
    this.layer.removeEventListener("pointerdown", this._onPointerDown);
    this.layer.removeEventListener("pointermove", this._onPointerMove);
    this.layer.removeEventListener("pointerup", this._onPointerUp);
    this.layer.removeEventListener("pointercancel", this._onPointerUp);
    this.clear();
  }
}

function directionLabel(direction) {
  return ({ input: "вход", output: "выход", inout: "ввод/вывод" })[direction] || direction;
}

function snap(value, step) {
  return Math.round(value / step) * step;
}

import { Workspace } from "./core/Workspace.js";
import { EventEmitter } from "./core/EventEmitter.js";
import { CircuitGraph } from "./core/CircuitGraph.js";
import { ProjectStore } from "./core/ProjectStore.js";
import { SimulationEngine, LogicState } from "./simulation/SimulationEngine.js";
import { Component } from "./models/Component.js";
import { Pin } from "./models/Pin.js";
import { ComponentRenderer } from "./ui/ComponentRenderer.js";
import { WireRenderer } from "./ui/WireRenderer.js";
import { DragAndDrop } from "./ui/DragAndDrop.js";
import { componentCatalog, componentGroups, PIN_DIRECTIONS, MICROCONTROLLER_TYPES } from "../data/components.js";
import { DEFAULT_FIRMWARE, BUTTON_LED_FIRMWARE, defaultProgram, ALL_DEFAULT_PROGRAMS } from "../data/firmware-examples.js";
import { getBoard } from "../data/boards.js";
import { compilePython } from "./compiler/PythonInterpreter.js";
import { PanelResizer } from "./ui/PanelResizer.js";
import { partPresets, boardPresets, PRESET_CATEGORIES } from "../data/part-presets.js";
import { formatEngineering, parseEngineering } from "./core/Engineering.js";
import { compileFirmware } from "./compiler/Interpreter.js";
import { exportSpice } from "./simulation/spice/SpiceNetlist.js";
import { lessons } from "../data/lessons.js";
import { demos, buildDemo } from "../data/demos.js";

// Индекс каталога деталей объявляется выше первого вызова renderComponentLibrary() (иначе TDZ-ошибка обрывает инициализацию и ломает drag&drop)
const allPresets = [...partPresets, ...boardPresets(componentCatalog, MICROCONTROLLER_TYPES)];
const presetIndex = new Map(allPresets.map((preset) => [preset.id, preset]));

const $ = (selector) => document.querySelector(selector);
const componentLayer = $("#componentLayer");
const viewport = $("#workspaceViewport");
const events = new EventEmitter();
const graph = new CircuitGraph();
const store = new ProjectStore();
const simulation = new SimulationEngine({ eventEmitter: events, graph, tickInterval: 100 });

const workspace = new Workspace({
  viewport,
  world: $("#workspaceWorld"),
  zoomOutput: $("#zoomValue"),
  minZoom: 0.25,
  maxZoom: 2.5,
  gridSize: 24
});

renderComponentLibrary();

let selectedComponentId = null;
let selectedWireId = null;
let activeMicrocontrollerId = null;
let isDirty = false;
let autoSaveTimer = null;
let toastTimer = null;
let selectedLessonId = lessons[0]?.id || null;
const completedLessonIds = new Set(readCompletedLessons());

const componentRenderer = new ComponentRenderer({
  layer: componentLayer,
  workspace,
  events,
  getComponent: (id) => graph.getComponent(id),
  onSelect: (id) => selectComponent(id)
});

const wireRenderer = new WireRenderer({
  svg: $("#wiresLayer"),
  viewport,
  workspace,
  graph,
  componentRenderer,
  onConnect: ({ firstPinId, secondPinId }) => {
    const wire = graph.addWire(firstPinId, secondPinId);
    wireRenderer.renderAll();
    events.emit("wire:added", wire);
    events.emit("project:changed", { reason: "wire-added" });
    updateCounts();
    showToast("Соединение создано");
  },
  onSelect: (id) => selectWire(id),
  onChange: () => events.emit("project:changed", { reason: "wire-bend" }),
  onError: (message) => showToast(message, "error")
});

const dragAndDrop = new DragAndDrop({
  source: $("#componentLibrary"),
  target: viewport,
  workspace,
  allowedTypes: Object.keys(componentCatalog),
  onDrop: ({ type, position, presetId }) => {
    const preset = presetId ? presetIndex.get(presetId) : null;
    const component = addComponent(type, snap(position.x), snap(position.y), preset ? { properties: preset.props, name: preset.title } : {});
    selectComponent(component.id);
    events.emit("project:changed", { reason: "component-added" });
  }
});

function addComponent(type, x, y, options = {}) {
  const definition = componentCatalog[type];
  if (!definition) throw new Error(`Неизвестный компонент: ${type}`);
  const id = options.id || createId("cmp");
  const settingDefaults = Object.fromEntries((definition.settings || []).map((setting) => [setting.key, setting.default]));
  const defaultProperties = {
    ...settingDefaults,
    ...(type === "button" || type === "toggle-switch" ? { buttonState: LogicState.LOW } : {}),
    ...(MICROCONTROLLER_TYPES.has(type) ? (() => {
      const board = getBoard(type);
      const language = settingDefaults.language || board.language;
      return { language, program: defaultProgram(type, language, board.family), firmware: "", boardModel: definition.boardModel || (type === "arduino-nano" ? "nano" : "uno") };
    })() : {})
  };
  const component = Component.create({
    id,
    type,
    name: options.name || definition.title,
    x,
    y,
    definition,
    properties: { ...defaultProperties, ...(options.properties || {}) }
  });
  graph.addComponent(component);
  componentRenderer.render(component, definition);
  updateCounts();
  events.emit("component:added", component);
  return component;
}

function selectComponent(componentId) {
  const component = graph.getComponent(componentId);
  if (!component) return;

  selectedComponentId = componentId;
  selectedWireId = null;
  componentRenderer.setSelected(componentId);
  wireRenderer.setSelected(null);

  $("#selectionEmpty").hidden = true;
  $("#wireProperties").hidden = true;
  $("#propertiesForm").hidden = false;
  $("#selectedIcon").textContent = componentCatalog[component.type]?.icon || "◇";
  $("#selectedName").textContent = component.name;
  $("#selectedType").textContent = component.type;
  $("#componentName").value = component.name;
  $("#componentId").value = component.id;
  $("#componentPosition").textContent = `X: ${Math.round(component.position.x)} · Y: ${Math.round(component.position.y)}`;

  const pinsList = $("#selectedPinsList");
  pinsList.replaceChildren();
  component.pins.forEach((pin) => {
    const item = document.createElement("div");
    item.className = "pin-info-row";
    const name = document.createElement("strong");
    name.textContent = pin.name;
    const direction = document.createElement("span");
    direction.textContent = PIN_DIRECTIONS[pin.direction];
    const count = document.createElement("small");
    count.textContent = `${pin.connections.size} связ.`;
    item.append(name, direction, count);
    pinsList.append(item);
  });
  refreshButtonSignalControl(component);
  renderComponentSettings(component, componentCatalog[component.type]);
  if (MICROCONTROLLER_TYPES.has(component.type)) {
    setActiveMicrocontroller(component, { focusEditor: true });
  } else if ($("#codeTab").classList.contains("is-active")) {
    $("#propertiesTab").click();
  }
  setStatus(`Выбран компонент: ${component.name}`);
}

function selectWire(wireId) {
  const wire = graph.wires.get(wireId);
  if (!wire) return;
  selectedWireId = wireId;
  selectedComponentId = null;
  if ($("#codeTab").classList.contains("is-active")) $("#propertiesTab").click();
  componentRenderer.setSelected(null);
  wireRenderer.setSelected(wireId);
  $("#propertiesForm").hidden = true;
  $("#selectionEmpty").hidden = true;
  $("#wireProperties").hidden = false;

  const from = graph.getPin(wire.fromPinId);
  const to = graph.getPin(wire.toPinId);
  const fromComponent = graph.getComponent(from.componentId);
  const toComponent = graph.getComponent(to.componentId);
  $("#wireDescription").textContent = `${fromComponent.name}.${from.name} → ${toComponent.name}.${to.name}`;
  $("#wireStyle").value = wire.style;
  $("#wireBendInfo").textContent = wire.points.length ? `Изгибов: ${wire.points.length}` : "Потяните провод, чтобы согнуть";
  setStatus("Выбрано электрическое соединение");
}

function clearSelection() {
  selectedComponentId = null;
  selectedWireId = null;
  componentRenderer.setSelected(null);
  wireRenderer.setSelected(null);
  $("#propertiesForm").hidden = true;
  $("#wireProperties").hidden = true;
  $("#selectionEmpty").hidden = false;
  $("#buttonSignalControl").hidden = true;
  $("#componentDynamicProperties").replaceChildren();
  setStatus("Готов к работе");
}

function removeSelection() {
  if (selectedComponentId) {
    const componentId = selectedComponentId;
    const removedComponent = graph.getComponent(componentId);
    graph.removeComponent(componentId);
    componentRenderer.remove(componentId);
    if (removedComponent && MICROCONTROLLER_TYPES.has(removedComponent.type) && activeMicrocontrollerId === componentId) {
      const nextController = [...graph.components.values()].find((item) => MICROCONTROLLER_TYPES.has(item.type)) || null;
      setActiveMicrocontroller(nextController);
    }
    selectedComponentId = null;
    wireRenderer.renderAll();
    clearSelection();
    updateCounts();
    events.emit("component:removed", { id: componentId });
    events.emit("project:changed", { reason: "component-removed" });
    return;
  }

  if (selectedWireId) {
    const wireId = selectedWireId;
    graph.removeWire(wireId);
    wireRenderer.remove(wireId);
    selectedWireId = null;
    clearSelection();
    updateCounts();
    events.emit("wire:removed", { id: wireId });
    events.emit("project:changed", { reason: "wire-removed" });
  }
}

function updateCounts() {
  const componentCount = graph.components.size;
  const wireCount = graph.wires.size;
  $("#componentStatus").textContent = `Компонентов: ${componentCount} · Соединений: ${wireCount}`;
  $("#libraryCount").textContent = String(Object.keys(componentCatalog).length);
  $("#emptyState").hidden = componentCount > 0;
  if (selectedComponentId) selectComponent(selectedComponentId);
}

function renderComponentSettings(component, definition) {
  const container = $("#componentDynamicProperties");
  container.replaceChildren();
  const settings = (definition?.settings || []).filter((setting) => !(component.type === "button" && setting.key === "buttonState"));
  if (!settings.length) return;
  const heading = document.createElement("p");
  heading.className = "field-label component-settings-heading";
  heading.textContent = "Параметры модели";
  container.append(heading);

  settings.forEach((setting) => {
    const wrapper = document.createElement("div");
    wrapper.className = "dynamic-setting";
    const label = document.createElement("label");
    label.className = "field-label";
    label.textContent = setting.label;
    let control;
    const value = component.properties[setting.key] ?? setting.default;

    if (setting.type === "select") {
      control = document.createElement("select");
      control.className = "text-field dynamic-select";
      (setting.options || []).forEach((option) => {
        const item = document.createElement("option");
        item.value = JSON.stringify(option.value);
        item.textContent = option.label;
        control.append(item);
      });
      control.value = JSON.stringify(value);
      control.addEventListener("change", () => {
        component.properties[setting.key] = JSON.parse(control.value);
        if (setting.key === "language" && MICROCONTROLLER_TYPES.has(component.type)) { component.properties.firmware = ""; setActiveMicrocontroller(component); }
        refreshSelectedComponentRuntime(component);
      });
    } else if (setting.type === "number") {
      control = document.createElement("input");
      control.type = "text";
      control.className = "text-field number-setting";
      control.inputMode = "decimal";
      control.title = "Можно вводить так: 4.7k, 4k7, 100n, 10µF, 2.2meg, 1M";
      const show = () => { control.value = formatEngineering(Number(component.properties[setting.key] ?? setting.default) / (setting.scale || 1), setting.baseUnit || ""); };
      show();
      control.addEventListener("change", () => {
        const parsed = parseEngineering(control.value, { scale: setting.scale || 1 });
        if (!Number.isFinite(parsed) || parsed < (setting.min ?? 0) || parsed > (setting.max ?? Infinity)) { showToast(`Некорректное значение. Допустимо ${formatEngineering((setting.min ?? 0) / (setting.scale || 1), setting.baseUnit)} … ${formatEngineering((setting.max ?? 0) / (setting.scale || 1), setting.baseUnit)}`); show(); return; }
        component.properties[setting.key] = Number(parsed.toPrecision(9));
        show();
        refreshSelectedComponentRuntime(component);
      });
    } else if (setting.type === "text") {
      control = document.createElement("input");
      control.type = "text";
      control.className = "text-field";
      control.value = String(value ?? "");
      control.addEventListener("change", () => {
        component.properties[setting.key] = control.value;
        refreshSelectedComponentRuntime(component);
      });
    } else {
      const row = document.createElement("div");
      row.className = "range-setting";
      control = document.createElement("input");
      control.type = "range";
      control.min = String(setting.min ?? 0);
      control.max = String(setting.max ?? 1023);
      control.step = String(setting.step ?? 1);
      control.value = String(value);
      const output = document.createElement("output");
      output.className = "range-setting__value";
      const renderValue = () => { output.textContent = `${control.value} ${setting.unit || ""}`.trim(); };
      renderValue();
      control.addEventListener("input", () => {
        component.properties[setting.key] = Number(control.value);
        renderValue();
        refreshSelectedComponentRuntime(component, { silent: true });
      });
      control.addEventListener("change", () => refreshSelectedComponentRuntime(component));
      row.append(control, output);
      wrapper.append(label, row);
      container.append(wrapper);
      return;
    }
    wrapper.append(label, control);
    container.append(wrapper);
  });
}

function refreshSelectedComponentRuntime(component, { silent = false } = {}) {
  events.emit("project:changed", { reason: "component-property-changed" });
  if (simulation.running) simulation.tick();
  else if (simulation.lastSnapshot?.active) simulation.step();
  if (!silent) showToast(`Параметры «${component.name}» обновлены`);
}

function createLibraryItem({ type, title, subtitleText, icon, family, presetId }) {
  const item = document.createElement("button");
  item.type = "button";
  item.draggable = true;
  item.className = "library-item";
  item.dataset.componentType = type;
  item.dataset.componentLabel = title;
  if (presetId) item.dataset.presetId = presetId;
  const iconElement = document.createElement("span");
  iconElement.className = `library-item__icon library-item__icon--${family}`;
  iconElement.textContent = icon;
  const text = document.createElement("span");
  text.className = "library-item__text";
  const strong = document.createElement("strong");
  strong.textContent = title;
  const small = document.createElement("small");
  small.textContent = subtitleText;
  text.append(strong, small);
  const drag = document.createElement("span");
  drag.className = "library-item__drag";
  drag.textContent = "⠿";
  drag.setAttribute("aria-hidden", "true");
  item.append(iconElement, text, drag);
  return item;
}

const presetItem = (preset) => createLibraryItem({ type: preset.type, title: preset.title, subtitleText: preset.subtitle, icon: componentCatalog[preset.type].icon, family: componentCatalog[preset.type].family, presetId: preset.id });
const PRESET_CHUNK = 60;

function renderPresetList(container, list) {
  let shown = 0;
  const more = document.createElement("button");
  more.type = "button";
  more.className = "catalog-more";
  const renderMore = () => {
    const next = list.slice(shown, shown + PRESET_CHUNK);
    container.insertBefore(next.reduce((fragment, preset) => { fragment.append(presetItem(preset)); return fragment; }, document.createDocumentFragment()), more);
    shown += next.length;
    more.hidden = shown >= list.length;
    more.textContent = `Показать ещё (${list.length - shown})`;
  };
  more.addEventListener("click", renderMore);
  container.append(more);
  renderMore();
}

function renderPresetCatalog(root) {
  const section = document.createElement("section");
  section.className = "library-group library-group--catalog";
  section.id = "presetCatalog";
  const heading = document.createElement("h2");
  heading.className = "library-group__title";
  heading.innerHTML = `<span>▦</span> Каталог деталей · ${allPresets.length}`;
  section.append(heading);
  for (const category of PRESET_CATEGORIES) {
    const list = allPresets.filter((preset) => preset.category === category.id);
    if (!list.length) continue;
    const details = document.createElement("details");
    details.className = "catalog-category";
    const summary = document.createElement("summary");
    summary.innerHTML = `<span class="catalog-category__icon">${escapeHTML(category.icon)}</span><span>${escapeHTML(category.title)}</span><b>${list.length}</b>`;
    const items = document.createElement("div");
    items.className = "catalog-items";
    details.append(summary, items);
    details.addEventListener("toggle", () => { if (details.open && !items.childElementCount) renderPresetList(items, list); });
    section.append(details);
  }
  root.append(section);
  const results = document.createElement("section");
  results.className = "library-group library-group--results";
  results.id = "presetResults";
  results.hidden = true;
  root.append(results);
}

function renderComponentLibrary() {
  const root = $("#componentLibrary");
  root.replaceChildren();
  for (const group of componentGroups) {
    const entries = Object.entries(componentCatalog).filter(([, definition]) => definition.group === group.id);
    if (!entries.length) continue;
    const section = document.createElement("section");
    section.className = "library-group";
    const heading = document.createElement("h2");
    heading.className = "library-group__title";
    heading.innerHTML = `<span>${escapeHTML(group.icon)}</span> ${escapeHTML(group.title)}`;
    section.append(heading);
    for (const [type, definition] of entries) section.append(createLibraryItem({ type, title: definition.title, subtitleText: definition.subtitle, icon: definition.icon, family: definition.family }));
    root.append(section);
  }
  renderPresetCatalog(root);
  $("#libraryCount").textContent = String(Object.keys(componentCatalog).length + allPresets.length);
}

function updateSelectedName(value) {
  const component = graph.getComponent(selectedComponentId);
  if (!component) return;
  try {
    component.rename(value);
    componentRenderer.refresh(component, componentCatalog[component.type]);
    $("#selectedName").textContent = component.name;
    $("#componentName").value = component.name;
    events.emit("component:renamed", component);
    events.emit("project:changed", { reason: "component-renamed" });
  } catch (error) {
    showToast(error.message, "error");
  }
}

function updateWireEndpoints() {
  wireRenderer.renderAll();
  if (selectedWireId) wireRenderer.setSelected(selectedWireId);
}

function saveProject({ silent = false } = {}) {
  try {
    const saved = store.save(graph, workspace.getTransform(), $("#projectNameText").textContent.trim() || "Мой проект");
    isDirty = false;
    $("#projectSaveState").textContent = `Сохранено ${formatTime(saved.savedAt)}`;
    if (!silent) showToast("Проект сохранён в LocalStorage");
    return saved;
  } catch (error) {
    showToast(`Не удалось сохранить: ${error.message}`, "error");
    return null;
  }
}

function loadProject({ silent = false } = {}) {
  try {
    const payload = store.load();
    if (!payload) {
      if (!silent) showToast("Сохранённый проект не найден", "error");
      return false;
    }

    simulation.stop();
    graph.clear();
    payload.graph.components.forEach((data) => {
      const component = Component.fromJSON(data);
      const definition = componentCatalog[component.type];
      // Миграция старых проектов: добавляем новые пины компонента, сохраняя
      // существующие Pin ID и все восстановленные соединения.
      const existingPinNames = new Set(component.pins.map((pin) => pin.name));
      for (const pinDefinition of definition?.pins || []) {
        if (existingPinNames.has(pinDefinition.name)) continue;
        component.pins.push(new Pin({
          ...pinDefinition,
          id: `${component.id}:${pinDefinition.name}`,
          componentId: component.id
        }));
      }
      for (const setting of definition?.settings || []) {
        if (component.properties[setting.key] === undefined) component.properties[setting.key] = setting.default;
      }
      if (MICROCONTROLLER_TYPES.has(component.type)) {
        if (typeof component.properties.program !== "string") component.properties.program = DEFAULT_FIRMWARE;
        if (typeof component.properties.firmware !== "string") component.properties.firmware = "";
      }
      graph.addComponent(component);
    });
    payload.graph.wires.forEach((data) => {
      graph.addWire(data.fromPinId, data.toPinId, { id: data.id, points: data.points, style: data.style });
    });
    // Переводим восстановленные модели в нейтральное состояние до нового запуска.
    simulation.stop();

    componentRenderer.renderAll(graph.components.values(), componentCatalog);
    wireRenderer.renderAll();
    clearSelection();
    const savedController = [...graph.components.values()].find((item) => MICROCONTROLLER_TYPES.has(item.type)) || null;
    setActiveMicrocontroller(savedController);
    if (payload.view && Number.isFinite(payload.view.zoom)) {
      workspace.setTransform(payload.view);
    }
    $("#projectNameText").textContent = payload.name || "Мой проект";
    isDirty = false;
    $("#projectSaveState").textContent = `Загружено ${formatTime(payload.savedAt)}`;
    updateCounts();
    if (!silent) showToast("Проект загружен");
    return true;
  } catch (error) {
    showToast(`Не удалось загрузить проект: ${error.message}`, "error");
    return false;
  }
}

function markDirty() {
  isDirty = true;
  $("#projectSaveState").textContent = "Есть несохранённые изменения";
  window.clearTimeout(autoSaveTimer);
  autoSaveTimer = window.setTimeout(() => saveProject({ silent: true }), 650);
}

function createExampleCircuit() {
  if (graph.components.size && !window.confirm("Заменить текущую схему демонстрационным примером?")) return;
  if (simulation.running) simulation.stop();
  graph.clear();
  componentRenderer.clear();
  wireRenderer.cancelPending();
  selectedComponentId = null;
  selectedWireId = null;
  setActiveMicrocontroller(null);

  const button = addComponent("button", -360, -58);
  const power = addComponent("power-5v", -360, 104);
  const ground = addComponent("ground", 245, 142);
  const andGate = addComponent("gate-and", -70, -24);
  const led = addComponent("led", 245, -24);

  graph.addWire(button.getPin("OUT").id, andGate.getPin("A").id);
  graph.addWire(power.getPin("VCC").id, andGate.getPin("B").id);
  graph.addWire(andGate.getPin("OUT").id, led.getPin("ANODE").id);
  graph.addWire(ground.getPin("GND").id, led.getPin("CATHODE").id);

  componentRenderer.renderAll(graph.components.values(), componentCatalog);
  wireRenderer.renderAll();
  updateCounts();
  selectComponent(button.id);
  workspace.resetView();
  events.emit("project:changed", { reason: "example-created" });
  showToast("Пример готов. Выберите кнопку справа и переключите её в HIGH, затем запустите симуляцию.");
}

function createMcuExampleCircuit() {
  if (graph.components.size && !window.confirm("Заменить текущую схему примером микроконтроллера?")) return;
  if (simulation.running) simulation.stop();
  graph.clear();
  componentRenderer.clear();
  wireRenderer.cancelPending();
  selectedComponentId = null;
  selectedWireId = null;

  const button = addComponent("button", -390, -42);
  const controller = addComponent("microcontroller", -90, -74, {
    properties: { program: BUTTON_LED_FIRMWARE, firmware: "" }
  });
  const led = addComponent("led", 260, -42);
  const ground = addComponent("ground", 260, 116);

  graph.addWire(button.getPin("OUT").id, controller.getPin("D3").id);
  graph.addWire(controller.getPin("D2").id, led.getPin("ANODE").id);
  graph.addWire(ground.getPin("GND").id, led.getPin("CATHODE").id);
  graph.addWire(ground.getPin("GND").id, controller.getPin("GND").id);

  componentRenderer.renderAll(graph.components.values(), componentCatalog);
  wireRenderer.renderAll();
  updateCounts();
  selectComponent(controller.id);
  workspace.resetView();
  events.emit("project:changed", { reason: "mcu-example-created" });
  setFirmwareStatus("Пример прошивки готов. Нажмите «Загрузить в MCU», затем «Запустить» и переключайте кнопку.", "warning");
  showToast("Пример MCU создан: кнопка на D3 управляет светодиодом на D2.");
}

function loadDemo(id) {
  const demo = demos.find((item) => item.id === id);
  if (!demo) return;
  if (graph.components.size && !window.confirm(`Заменить текущую схему демо «${demo.title}»?`)) return;
  if (simulation.running) simulation.stop();
  graph.clear();
  componentRenderer.clear();
  wireRenderer.cancelPending();
  selectedComponentId = null;
  selectedWireId = null;
  setActiveMicrocontroller(null);
  const built = buildDemo(demo, { addComponent: (type, x, y, options) => addComponent(type, x, y, options), addWire: (a, b) => graph.addWire(a, b) });
  componentRenderer.renderAll(graph.components.values(), componentCatalog);
  wireRenderer.renderAll();
  updateCounts();
  const controller = [...built.values()].find((component) => MICROCONTROLLER_TYPES.has(component.type));
  selectComponent((controller || [...built.values()][0]).id);
  workspace.resetView();
  events.emit("project:changed", { reason: "demo-created" });
  showToast(`${demo.title}: ${demo.description}`);
}

function setActiveMicrocontroller(component, { focusEditor = false } = {}) {
  const controller = component && MICROCONTROLLER_TYPES.has(component.type) ? component : null;
  activeMicrocontrollerId = controller?.id || null;
  const editor = $("#codeEditor");
  const hasController = Boolean(controller);
  editor.disabled = !hasController;
  $("#validateFirmware").disabled = !hasController;
  $("#uploadFirmware").disabled = !hasController;

  if (!controller) {
    $("#firmwareTarget").textContent = "Контроллер не выбран — добавьте MCU на поле";
    editor.value = DEFAULT_FIRMWARE;
    updateCodeHighlight();
    setFirmwareStatus("Добавьте микроконтроллер и выберите его, чтобы редактировать прошивку.");
    return;
  }

  if (typeof controller.properties.program !== "string") controller.properties.program = DEFAULT_FIRMWARE;
  if (typeof controller.properties.firmware !== "string") controller.properties.firmware = "";
  const board = getBoard(controller.type);
  const language = languageOf(controller);
  if (ALL_DEFAULT_PROGRAMS().has(controller.properties.program) && controller.properties.program !== defaultProgram(controller.type, language, board.family)) {
    controller.properties.program = defaultProgram(controller.type, language, board.family); // сменили язык — подставляем пример для него
  }
  $("#firmwareTarget").textContent = `ЦЕЛЬ ПРОШИВКИ · ${board.title.toUpperCase()} · ${language === "python" ? "PYTHON" : "ARDUINO C++"} · ${controller.name}`;
  editor.value = controller.properties.program || DEFAULT_FIRMWARE;
  updateCodeHighlight();
  if (controller.properties.firmware && controller.properties.firmware === editor.value) {
    setFirmwareStatus("Прошивка загружена. Контроллер готов к запуску.", "success");
  } else if (controller.properties.firmware) {
    setFirmwareStatus("Код изменён после прошивки. Нажмите «Загрузить в MCU», чтобы применить изменения.", "warning");
  } else {
    setFirmwareStatus("Код ещё не загружен в контроллер. Сначала проверьте его и нажмите «Загрузить в MCU».", "warning");
  }
  if (focusEditor) $("#codeTab").click();
}

function languageOf(controller) {
  const board = getBoard(controller.type);
  const language = controller.properties.language || board?.language || "arduino";
  return board?.languages.includes(language) ? language : board?.language || "arduino";
}

function compileFor(controller, source) {
  return controller && languageOf(controller) === "python" ? compilePython(source) : compileFirmware(source);
}

function getActiveMicrocontroller() {
  const component = graph.getComponent(activeMicrocontrollerId);
  return component && MICROCONTROLLER_TYPES.has(component.type) ? component : null;
}

function setFirmwareStatus(message, type = "") {
  const status = $("#firmwareStatus");
  status.textContent = message;
  status.className = `firmware-status${type ? ` firmware-status--${type}` : ""}`;
}

function validateActiveFirmware({ toast = true } = {}) {
  const controller = getActiveMicrocontroller();
  if (!controller) {
    setFirmwareStatus("Сначала выберите микроконтроллер на рабочем поле.", "warning");
    return false;
  }
  try {
    compileFor(controller, $("#codeEditor").value);
    setFirmwareStatus(languageOf(controller) === "python" ? "Синтаксис Python корректен. Ошибок разбора нет." : "Синтаксис корректен. Обнаружены setup() и loop(). Ошибок разбора нет.", "success");
    if (toast) showToast("Проверка прошивки пройдена");
    return true;
  } catch (error) {
    setFirmwareStatus(error.message, "error");
    if (toast) showToast(`Ошибка прошивки: ${error.message}`, "error");
    return false;
  }
}

function uploadActiveFirmware() {
  const controller = getActiveMicrocontroller();
  if (!controller || !validateActiveFirmware({ toast: false })) return;
  if (simulation.running || simulation.lastSnapshot?.active) {
    simulation.stop();
    updateSimulationControls();
  }
  const source = $("#codeEditor").value;
  controller.properties.program = source;
  controller.properties.firmware = source;
  controller.properties.firmwareUploadedAt = new Date().toISOString();
  setFirmwareStatus(`Прошивка загружена в ${controller.name}. Можно запускать симуляцию.`, "success");
  events.emit("project:changed", { reason: "firmware-uploaded" });
  showToast("Прошивка загружена в микроконтроллер");
}

const PYTHON_TOKENS = /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|[fFrRbB]?"(?:\\.|[^"\\\n])*"|[fFrRbB]?'(?:\\.|[^'\\\n])*'|\b(?:def|class|if|elif|else|for|while|in|not|and|or|is|return|import|from|as|try|except|finally|raise|with|pass|break|continue|global|nonlocal|lambda|del|assert)\b|\b(?:True|False|None)\b|\b(?:print|range|len|int|float|str|bool|list|dict|tuple|set|abs|min|max|sum|round|sorted|enumerate|zip|isinstance|input|map|filter|any|all)\b|\b(?:GPIO|Pin|PWM|ADC|Timer|LED|Button|PWMLED|Buzzer|time|machine|network|requests|random|math|sleep|sleep_ms|sleep_us|setmode|setup|output|input|cleanup|add_event_detect|value|toggle|on|off|irq|duty_u16|freq|read_u16|BCM|BOARD|IN|OUT|HIGH|LOW|PUD_UP|PUD_DOWN|RISING|FALLING|BOTH)\b|\b\d+(?:\.\d+)?\b)/g;

function updateCodeHighlight() {
  const source = $("#codeEditor").value;
  const code = $("#codeHighlight code");
  const active = getActiveMicrocontroller();
  if (active && languageOf(active) === "python") {
    let html = "", last = 0;
    for (const match of source.matchAll(PYTHON_TOKENS)) {
      const token = match[0];
      html += escapeHTML(source.slice(last, match.index));
      const cls = token.startsWith("#") ? "comment" : /^[fFrRbB]?["']/.test(token) ? "constant" : /^(def|class|if|elif|else|for|while|in|not|and|or|is|return|import|from|as|try|except|finally|raise|with|pass|break|continue|global|nonlocal|lambda|del|assert)$/.test(token) ? "keyword" : /^\d/.test(token) ? "number" : /^(True|False|None)$/.test(token) ? "constant" : "function";
      html += `<span class="code-token--${cls}">${escapeHTML(token)}</span>`;
      last = match.index + token.length;
    }
    code.innerHTML = `${html}${escapeHTML(source.slice(last))}\n`;
    syncCodeHighlightScroll();
    return;
  }
  const tokenPattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|\b(?:setup|loop|if|else|for|while|do|break|continue|return|const|volatile|static|int|long|float|bool|boolean|byte|word|unsigned|String|string|let|var|void)\b|\b(?:pinMode|digitalWrite|digitalRead|analogRead|analogWrite|delay|millis|map|constrain|servoWrite|tone|noTone|pulseIn|serialBegin|serialPrint|serialPrintln|i2cWrite|i2cRead|spiTransfer|lcdInit|lcdSetCursor|lcdPrint|lcdClear|oledClear|oledText|shiftOut|shiftIn|bitRead|bitWrite|bitSet|bitClear|lowByte|highByte|micros|delayMicroseconds|abs|min|max|pow|sqrt|sq|random|randomSeed|attachInterrupt|detachInterrupt|digitalPinToInterrupt|noInterrupts|interrupts)\b|\b(?:HIGH|LOW|FLOATING|INPUT|OUTPUT|INPUT_PULLUP|MSBFIRST|LSBFIRST|RISING|FALLING|CHANGE|LED|BUTTON|SDA|SCL|MOSI|MISO|SCK|SS|D\d+|A[0-5])\b|\b\d+(?:\.\d+)?\b)/g;
  let result = "";
  let lastIndex = 0;
  for (const match of source.matchAll(tokenPattern)) {
    const token = match[0];
    result += escapeHTML(source.slice(lastIndex, match.index));
    let className = "code-token--number";
    if (token.startsWith("//") || token.startsWith("/*")) className = "code-token--comment";
    else if (/^(pinMode|digitalWrite|digitalRead|analogRead|analogWrite|delay|millis|map|constrain|servoWrite|tone|noTone|pulseIn|serialBegin|serialPrint|serialPrintln|i2cWrite|i2cRead|spiTransfer|lcdInit|lcdSetCursor|lcdPrint|lcdClear|oledClear|oledText|shiftOut|shiftIn|bitRead|bitWrite|bitSet|bitClear|lowByte|highByte|micros|delayMicroseconds|abs|min|max|pow|sqrt|sq|random|randomSeed|attachInterrupt|detachInterrupt|digitalPinToInterrupt|noInterrupts|interrupts)$/.test(token)) className = "code-token--function";
    else if (/^(HIGH|LOW|FLOATING|INPUT|OUTPUT|INPUT_PULLUP|LED|BUTTON|SDA|SCL|MOSI|MISO|SCK|SS|D\d+|A[0-5])$/.test(token)) className = "code-token--constant";
    else if (/^(setup|loop|if|else|const|int|long|float|bool|boolean|String|string|let|var|void)$/.test(token)) className = "code-token--keyword";
    result += `<span class="${className}">${escapeHTML(token)}</span>`;
    lastIndex = match.index + token.length;
  }
  result += escapeHTML(source.slice(lastIndex));
  code.innerHTML = `${result}\n`;
  syncCodeHighlightScroll();
}

function syncCodeHighlightScroll() {
  const editor = $("#codeEditor");
  const highlight = $("#codeHighlight");
  highlight.scrollTop = editor.scrollTop;
  highlight.scrollLeft = editor.scrollLeft;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

function refreshButtonSignalControl(component) {
  const control = $("#buttonSignalControl");
  const isButton = component?.type === "button";
  control.hidden = !isButton;
  if (!isButton) return;
  const state = component.properties?.buttonState === LogicState.HIGH ? LogicState.HIGH : LogicState.LOW;
  const value = $("#buttonSignalValue");
  value.textContent = `${state} · ${state === LogicState.HIGH ? "1" : "0"}`;
  value.dataset.state = state;
  $("#toggleButtonSignal").textContent = state === LogicState.HIGH ? "Установить LOW" : "Установить HIGH";
}

function toggleSelectedButtonSignal() {
  const component = graph.getComponent(selectedComponentId);
  if (!component || component.type !== "button") return;
  component.properties.buttonState = component.properties.buttonState === LogicState.HIGH
    ? LogicState.LOW
    : LogicState.HIGH;
  refreshButtonSignalControl(component);
  events.emit("project:changed", { reason: "button-signal-changed" });
  // Применяем новое значение сразу, не дожидаясь следующего интервала таймера.
  if (simulation.running) simulation.tick();
  else if (simulation.lastSnapshot?.active) simulation.step();
}

function updateSimulationControls() {
  $("#runSimulation").disabled = simulation.running;
  $("#stopSimulation").disabled = !simulation.running;
  $("#stepSimulation").disabled = simulation.running;
}

function renderSimulationSnapshot(snapshot) {
  componentRenderer.applySimulationSnapshot(snapshot);
  wireRenderer.applySimulationSnapshot(snapshot);
  $("#simulationTick").textContent = String(snapshot.tick);
  const badge = $("#simulationMode");
  badge.textContent = !snapshot.active ? "ОСТАНОВЛЕНА" : snapshot.running ? "ВЫПОЛНЯЕТСЯ" : "ПОШАГОВО";
  badge.classList.toggle("is-running", Boolean(snapshot.running));

  if (!snapshot.active) {
    $("#simulationSummary").textContent = "Симуляция остановлена. Сигналы переведены в FLOATING.";
  } else {
    const high = Object.values(snapshot.pinStates).filter((state) => state === LogicState.HIGH).length;
    const low = Object.values(snapshot.pinStates).filter((state) => state === LogicState.LOW).length;
    const floating = Object.values(snapshot.pinStates).filter((state) => state === LogicState.FLOATING).length;
    $("#simulationSummary").textContent = `Такт ${snapshot.tick}: HIGH ${high} · LOW ${low} · FLOATING ${floating}`;
  }

  const diagnostics = $("#simulationDiagnostics");
  diagnostics.replaceChildren();
  if (!snapshot.diagnostics.length) {
    const empty = document.createElement("span");
    empty.className = "diagnostic-empty";
    empty.textContent = snapshot.active ? "Ошибок и предупреждений нет." : "Диагностика появится после запуска.";
    diagnostics.append(empty);
  } else {
    snapshot.diagnostics.slice(0, 8).forEach((item) => {
      const line = document.createElement("span");
      line.className = `diagnostic-item diagnostic-item--${item.level}`;
      line.textContent = item.message;
      diagnostics.append(line);
    });
    if (snapshot.diagnostics.length > 8) {
      const extra = document.createElement("span");
      extra.className = "diagnostic-empty";
      extra.textContent = `И ещё ${snapshot.diagnostics.length - 8} предупреждений…`;
      diagnostics.append(extra);
    }
  }
  renderDeveloperTools(snapshot);
  renderSpicePanel(snapshot);
}

function syncAcNets(allNets) {
  const select = $("#acNet");
  const nets = allNets.filter((net) => !net.ground); // узел земли для AC-анализа не нужен
  if (!select || select.options.length - 1 === nets.length) return;
  const keep = select.value;
  select.length = 1;
  nets.forEach((net) => select.append(new Option(`${net.pins}`, net.id)));
  if ([...select.options].some((option) => option.value === keep)) select.value = keep;
}

function drawBode(result) {
  const canvas = $("#bodeCanvas");
  canvas.hidden = false;
  const ctx = canvas.getContext("2d"), { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#070d14"; ctx.fillRect(0, 0, width, height);
  const left = 38, top = 8, plotW = width - left - 8, plotH = height - top - 22;
  const fMin = Math.log10(result.freqs[0]), fMax = Math.log10(result.freqs.at(-1));
  const dbMax = Math.max(10, Math.ceil(Math.max(...result.db) / 10) * 10), dbMin = Math.min(dbMax - 40, Math.floor(Math.min(...result.db) / 10) * 10);
  const x = (f) => left + (Math.log10(f) - fMin) / (fMax - fMin) * plotW;
  const yDb = (db) => top + (dbMax - Math.min(dbMax, Math.max(dbMin, db))) / (dbMax - dbMin) * plotH;
  const yPh = (ph) => top + (180 - ph) / 360 * plotH;
  ctx.strokeStyle = "rgba(255,255,255,0.1)"; ctx.fillStyle = "#8fa3b8"; ctx.font = "9px monospace"; ctx.lineWidth = 1;
  for (let d = Math.ceil(fMin); d <= Math.floor(fMax); d++) { const px = x(10 ** d); ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, top + plotH); ctx.stroke(); ctx.fillText(10 ** d >= 1000 ? `${10 ** d / 1000}k` : String(10 ** d), px - 8, height - 8); }
  for (let db = dbMin; db <= dbMax; db += 10) { const py = yDb(db); ctx.beginPath(); ctx.moveTo(left, py); ctx.lineTo(left + plotW, py); ctx.stroke(); ctx.fillText(`${db}`, 6, py + 3); }
  ctx.strokeStyle = "#ffd54a"; ctx.lineWidth = 1.8; ctx.beginPath();
  result.freqs.forEach((f, i) => (i ? ctx.lineTo(x(f), yDb(result.db[i])) : ctx.moveTo(x(f), yDb(result.db[i])))); ctx.stroke();
  ctx.strokeStyle = "#4fd8ff"; ctx.setLineDash([4, 3]); ctx.beginPath();
  result.freqs.forEach((f, i) => (i ? ctx.lineTo(x(f), yPh(result.phase[i])) : ctx.moveTo(x(f), yPh(result.phase[i])))); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = "#ffd54a"; ctx.fillText("дБ", left + 4, top + 10); ctx.fillStyle = "#4fd8ff"; ctx.fillText("фаза −180…180°", left + 24, top + 10);
  const idx = result.db.findIndex((db) => db <= result.db[0] - 3.01);
  if (idx > 0) { ctx.fillStyle = "#fff"; ctx.fillText(`f(−3 дБ) ≈ ${result.freqs[idx] >= 1000 ? `${(result.freqs[idx] / 1000).toFixed(2)} кГц` : `${result.freqs[idx].toFixed(1)} Гц`}`, left + plotW - 110, top + 22); }
}

function renderSpicePanel(snapshot) {
  const root = $("#spiceNets");
  if (!root) return;
  const analog = snapshot.analog;
  if (!snapshot.active || !analog?.active) {
    root.textContent = "Аналоговых узлов нет. Добавьте резисторы, конденсаторы, диоды или транзисторы и запустите симуляцию.";
    return;
  }
  syncAcNets(analog.nets);
  const rows = analog.nets.map((net) => `${String(net.voltage.toFixed(3)).padStart(8)} В   ${net.pins}`);
  root.textContent = [
    `t = ${(analog.time * 1000).toFixed(1)} мс   шагов: ${analog.steps}   итераций Ньютона: ${analog.iterations}${analog.nonConverged ? `   ⚠ без сходимости: ${analog.nonConverged}` : ""}`,
    "", "НАПРЯЖЕНИЯ УЗЛОВ", ...rows
  ].join("\n");
}

function renderDeveloperTools(snapshot) {
  const debugRoot = $("#mcuDebugger");
  const debug = snapshot.mcuDebug?.[activeMicrocontrollerId] || Object.values(snapshot.mcuDebug || {})[0] || null;
  if (!debug) {
    debugRoot.textContent = "Контроллер не выбран или прошивка не запущена.\nВыберите Arduino Uno/Nano, загрузите прошивку и выполните такт.";
    $("#serialBaud").textContent = "— baud";
    if (!$("#serialOutput").textContent.trim()) $("#serialOutput").textContent = "Serial Monitor готов к приёму данных.";
  } else {
    const gpioLines = Object.entries(debug.gpio || {}).map(([name, info]) =>
      `${name.padEnd(3)}  ${(info.mode || "INPUT").padEnd(7)}  ${String(info.value).padEnd(9)}  ${info.kind || "DIGITAL"}`
    );
    const variableLines = Object.entries(debug.variables || {}).map(([name, value]) => `${name} = ${JSON.stringify(value)}`);
    debugRoot.textContent = [
      `CPU STATE   ${debug.state}`, `ROUTINE     ${debug.routine}()`, `SOURCE LINE ${debug.line}`,
      `UPTIME      ${debug.elapsedMs} ms`, `WAIT        ${debug.waitRemaining} ms`,
      `INSTRUCTIONS ${debug.instructionCount}`, "", "GPIO REGISTERS",
      "PIN  MODE     VALUE      TYPE", ...(gpioLines.length ? gpioLines : ["(пины ещё не инициализированы)"]),
      "", "VARIABLES", ...(variableLines.length ? variableLines : ["(пока нет пользовательских переменных)"]),
      "", `BUS         ${debug.lastBusOperation}`, debug.error ? `ERROR       ${debug.error}` : ""
    ].filter(Boolean).join("\n");
    $("#serialBaud").textContent = `${debug.serialBaud} baud`;
    $("#serialOutput").textContent = debug.serialBuffer || "Нет данных. Используйте serialPrint() / serialPrintln().";
    const serial = $("#serialOutput");
    serial.scrollTop = serial.scrollHeight;
  }

  const preview = $("#peripheralPreview");
  preview.replaceChildren();
  const displays = [...graph.components.values()].filter((component) =>
    ["lcd-1602", "oled-128x64", "spi-display", "uart-terminal", "i2c-eeprom", "rtc-ds3231", "rfid-reader"].includes(component.type)
  );
  if (!displays.length) {
    preview.textContent = "Добавьте LCD, OLED, SPI-модуль, RFID или UART-терминал.";
  } else {
    displays.forEach((component) => {
      const card = document.createElement("div");
      card.className = "peripheral-card";
      const title = document.createElement("strong");
      title.textContent = `${component.name} · ${component.type}`;
      const body = document.createElement("pre");
      body.textContent = component.properties.displayText || component.properties.serialText ||
        (component.type === "rfid-reader" ? (component.properties.cardPresent ? `UID: ${component.properties.cardId || "—"}` : "Ожидание RFID-карты") :
          component.type === "i2c-eeprom" ? `Память: ${component.properties.memoryValue ?? "пусто"}` :
            component.type === "rtc-ds3231" ? "RTC: 12:00:00" : "Ожидание данных по шине");
      card.append(title, body);
      preview.append(card);
    });
  }
}

function readCompletedLessons() {
  try {
    const value = JSON.parse(localStorage.getItem("microchip:completed-lessons:v1") || "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch { return []; }
}

function saveCompletedLessons() {
  try { localStorage.setItem("microchip:completed-lessons:v1", JSON.stringify([...completedLessonIds])); }
  catch { /* Браузер может запретить LocalStorage в приватном режиме. */ }
}

function openLessonModal() {
  $("#lessonModal").classList.add("is-open");
  $("#lessonModal").setAttribute("aria-hidden", "false");
  renderLessonList();
  const task = lessons.find((item) => item.id === selectedLessonId) || lessons[0];
  if (task) selectLesson(task.id);
}

function closeLessonModal() {
  $("#lessonModal").classList.remove("is-open");
  $("#lessonModal").setAttribute("aria-hidden", "true");
}

function renderLessonList() {
  const root = $("#lessonList");
  root.replaceChildren();
  lessons.forEach((lesson, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `lesson-list-item${lesson.id === selectedLessonId ? " is-active" : ""}`;
    const number = document.createElement("span");
    number.className = "lesson-list-item__number";
    number.textContent = String(index + 1).padStart(2, "0");
    const text = document.createElement("span");
    text.className = "lesson-list-item__text";
    const title = document.createElement("strong");
    title.textContent = lesson.title;
    const meta = document.createElement("small");
    meta.textContent = `${lesson.level} · ${lesson.duration}`;
    text.append(title, meta);
    const status = document.createElement("span");
    status.className = `lesson-list-item__status${completedLessonIds.has(lesson.id) ? " is-complete" : ""}`;
    status.textContent = completedLessonIds.has(lesson.id) ? "✓" : "○";
    button.append(number, text, status);
    button.addEventListener("click", () => selectLesson(lesson.id));
    root.append(button);
  });
  $("#lessonProgress").textContent = `Выполнено: ${completedLessonIds.size} / ${lessons.length}`;
}

function selectLesson(id) {
  const lesson = lessons.find((item) => item.id === id);
  if (!lesson) return;
  selectedLessonId = id;
  renderLessonList();
  const root = $("#lessonDetails");
  root.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = lesson.title;
  const meta = document.createElement("div");
  meta.className = "lesson-meta";
  meta.textContent = `${lesson.level} · ${lesson.duration}`;
  const description = document.createElement("p");
  description.textContent = lesson.description;
  const heading = document.createElement("h4");
  heading.textContent = "Что необходимо сделать";
  const goals = document.createElement("ol");
  goals.className = "lesson-goals";
  lesson.goals.forEach((goal) => { const item = document.createElement("li"); item.textContent = goal; goals.append(item); });
  const hint = document.createElement("div");
  hint.className = "lesson-hint";
  const hintTitle = document.createElement("strong");
  hintTitle.textContent = "Подсказка";
  const hintBody = document.createElement("p");
  hintBody.textContent = lesson.hint;
  hint.append(hintTitle, hintBody);
  root.append(title, meta, description, heading, goals, hint);
  $("#checkLesson").disabled = false;
}

function checkSelectedLesson() {
  const lesson = lessons.find((item) => item.id === selectedLessonId);
  if (!lesson) return;
  const controller = getActiveMicrocontroller() || [...graph.components.values()].find((item) => MICROCONTROLLER_TYPES.has(item.type));
  const source = controller?.properties?.program || $("#codeEditor").value || "";
  let criteria = lesson.check({ graph, source });
  try { compileFor(controller, source); criteria = [...criteria, { label: "Синтаксис прошивки корректен", passed: true }]; }
  catch { criteria = [...criteria, { label: "Синтаксис прошивки корректен", passed: false }]; }
  const passed = criteria.filter((item) => item.passed).length;
  const isComplete = criteria.every((item) => item.passed);
  if (isComplete) {
    completedLessonIds.add(lesson.id);
    saveCompletedLessons();
    showToast(`Задание «${lesson.title}» выполнено!`);
  } else {
    showToast(`Проверка: выполнено ${passed} из ${criteria.length} критериев`, "warning");
  }
  const root = $("#lessonDetails");
  const previous = root.querySelector(".lesson-check-results");
  previous?.remove();
  const results = document.createElement("div");
  results.className = "lesson-check-results";
  const heading = document.createElement("h4");
  heading.textContent = `Результат проверки: ${passed}/${criteria.length}`;
  results.append(heading);
  criteria.forEach((criterion) => {
    const row = document.createElement("div");
    row.className = `lesson-check-row ${criterion.passed ? "is-passed" : "is-failed"}`;
    const icon = document.createElement("span");
    icon.textContent = criterion.passed ? "✓" : "×";
    const text = document.createElement("span");
    text.textContent = criterion.label;
    row.append(icon, text);
    results.append(row);
  });
  if (isComplete) {
    const done = document.createElement("p");
    done.className = "lesson-complete-message";
    done.textContent = "Отлично! Все критерии выполнены. Задание отмечено как завершённое.";
    results.append(done);
  }
  root.append(results);
  renderLessonList();
}

function setStatus(message) {
  $("#appStatusMessage").textContent = message;
}

function showToast(message, type = "success") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.className = `toast toast--${type} is-visible`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function formatTime(iso) {
  try {
    return new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return "";
  }
}

function snap(value, size = 12) {
  return Math.round(value / size) * size;
}

function createId(prefix) {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`}`;
}

// События моделей и рендереров.
events.on("component:moved", ({ component }) => {
  updateWireEndpoints();
  if (component.id === selectedComponentId) {
    $("#componentPosition").textContent = `X: ${Math.round(component.position.x)} · Y: ${Math.round(component.position.y)}`;
  }
});
events.on("project:changed", markDirty);
events.on("simulation:tick", renderSimulationSnapshot);
events.on("simulation:stopped", renderSimulationSnapshot);
events.on("simulation:started", updateSimulationControls);
events.on("simulation:error", ({ message }) => showToast(`Ошибка симуляции: ${message}`, "error"));

// Правая панель: имя компонента и удаление выбранного элемента.
$("#componentName").addEventListener("input", (event) => updateSelectedName(event.target.value));
$("#deleteSelected").addEventListener("click", removeSelection);
$("#deleteSelectedWire").addEventListener("click", removeSelection);
$("#toggleButtonSignal").addEventListener("click", toggleSelectedButtonSignal);
$("#codeEditor").addEventListener("input", () => {
  updateCodeHighlight();
  const controller = getActiveMicrocontroller();
  if (!controller) return;
  controller.properties.program = $("#codeEditor").value;
  const uploaded = controller.properties.firmware || "";
  if (uploaded === controller.properties.program) {
    setFirmwareStatus("Текущий код совпадает с прошивкой в контроллере.", "success");
  } else {
    setFirmwareStatus("Есть изменения, которые ещё не загружены в MCU.", "warning");
  }
  events.emit("project:changed", { reason: "firmware-edited" });
});
$("#codeEditor").addEventListener("scroll", () => syncCodeHighlightScroll());
$("#validateFirmware").addEventListener("click", () => validateActiveFirmware());
$("#uploadFirmware").addEventListener("click", uploadActiveFirmware);

$("#openLessonModal").addEventListener("click", openLessonModal);
$("#checkLesson").addEventListener("click", checkSelectedLesson);
document.querySelectorAll("[data-close-lesson]").forEach((button) => button.addEventListener("click", closeLessonModal));
const panelResizer = new PanelResizer();
panelResizer.attach($("#resizeLibrary"), { variable: "--sidebar-width", axis: "x", sign: 1 });
panelResizer.attach($("#resizeInspector"), { variable: "--inspector-width", axis: "x", sign: -1 });
panelResizer.attach($("#resizeMonitor"), { variable: "--monitor-height", axis: "y", sign: -1 });
demos.forEach((demo) => $("#demoSelect").append(new Option(demo.title, demo.id)));
$("#demoSelect").addEventListener("change", (event) => { loadDemo(event.target.value); event.target.value = ""; });
$("#wireStyle").addEventListener("change", (event) => {
  const wire = graph.wires.get(selectedWireId);
  if (!wire) return;
  wire.style = event.target.value;
  wireRenderer.updateWire(wire.id); wireRenderer.setSelected(wire.id);
  events.emit("project:changed", { reason: "wire-style" });
});
$("#straightenWire").addEventListener("click", () => {
  const wire = graph.wires.get(selectedWireId);
  if (!wire) return;
  wire.points = [];
  wireRenderer.updateWire(wire.id); wireRenderer.setSelected(wire.id);
  $("#wireBendInfo").textContent = "Потяните провод, чтобы согнуть";
  events.emit("project:changed", { reason: "wire-straighten" });
});
$("#exportSpice").addEventListener("click", () => {
  const text = exportSpice(graph, { title: $("#projectNameText")?.textContent || "Microchip Creator" });
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "circuit.cir" });
  document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  showToast("Нетлист circuit.cir сохранён");
});
$("#runAc").addEventListener("click", () => {
  try {
    const root = $("#acNet").value;
    if (!root) { showToast("Запустите симуляцию и выберите узел для измерения"); return; }
    drawBode(simulation.runAcAnalysis({ outputRoot: root, fStart: 1, fStop: 1e6 }));
  } catch (error) { showToast(error.message); }
});
$("#analogToggle").addEventListener("change", (event) => { simulation.analogEnabled = event.target.checked; });
$("#clearSerial").addEventListener("click", () => {
  const vm = simulation.microcontrollers.get(activeMicrocontrollerId);
  if (vm) vm.serialBuffer = "";
  $("#serialOutput").textContent = "Serial Monitor очищен.";
});
document.querySelectorAll("[data-dev-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    const name = tab.dataset.devTab;
    document.querySelectorAll("[data-dev-tab]").forEach((item) => item.classList.toggle("is-active", item === tab));
    document.querySelectorAll("[data-dev-panel]").forEach((panel) => { panel.hidden = panel.dataset.devPanel !== name; });
  });
});


// Вкладки инспектора.
document.querySelectorAll(".inspector-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const selectedTab = tab.dataset.tab;
    document.querySelectorAll(".inspector-tab").forEach((item) => {
      const active = item === tab;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.panel !== selectedTab;
    });
  });
});

// Навигация рабочего поля.
$("#zoomIn").addEventListener("click", () => workspace.zoomIn());
$("#zoomOut").addEventListener("click", () => workspace.zoomOut());
$("#resetView").addEventListener("click", () => workspace.resetView());
viewport.addEventListener("pointermove", (event) => {
  const point = workspace.screenToWorld(event.clientX, event.clientY);
  $("#canvasCoordinates").textContent = `X: ${Math.round(point.x)}   Y: ${Math.round(point.y)}`;
});
viewport.addEventListener("click", (event) => {
  if (event.target.closest?.(".component, .pin, .wire-group, button")) return;
  clearSelection();
  wireRenderer.cancelPending();
});

// Проектные команды.
$("#saveProject").addEventListener("click", () => saveProject());
$("#loadProject").addEventListener("click", () => loadProject());
$("#clearWorkspace").addEventListener("click", () => {
  if (graph.components.size && !window.confirm("Удалить все компоненты и соединения текущей схемы?")) return;
  simulation.stop();
  graph.clear();
  componentRenderer.clear();
  wireRenderer.cancelPending();
  wireRenderer.renderAll();
  clearSelection();
  setActiveMicrocontroller(null);
  updateCounts();
  events.emit("project:changed", { reason: "workspace-cleared" });
});
$("#addExampleCircuit").addEventListener("click", createExampleCircuit);
$("#addMcuExampleCircuit").addEventListener("click", createMcuExampleCircuit);
$("#runSimulation").addEventListener("click", () => {
  try {
    simulation.start();
    updateSimulationControls();
    setStatus("Симуляция выполняется");
  } catch (error) {
    showToast(error.message, "error");
  }
});
$("#stopSimulation").addEventListener("click", () => {
  simulation.stop();
  updateSimulationControls();
  setStatus("Симуляция остановлена");
});
$("#stepSimulation").addEventListener("click", () => {
  try {
    simulation.step();
    updateSimulationControls();
    setStatus(`Выполнен такт ${simulation.tickNumber}`);
  } catch (error) {
    showToast(error.message, "error");
  }
});

// Поиск компонентов в библиотеке.
$("#componentSearch").addEventListener("input", (event) => {
  const query = event.target.value.trim().toLocaleLowerCase("ru");
  const words = query.split(/\s+/).filter(Boolean);
  document.querySelectorAll("#componentLibrary > .library-group:not(.library-group--catalog):not(.library-group--results) .library-item").forEach((item) => {
    item.hidden = !item.textContent.toLocaleLowerCase("ru").includes(query);
  });
  document.querySelectorAll("#componentLibrary > .library-group:not(.library-group--catalog):not(.library-group--results)").forEach((group) => {
    group.hidden = ![...group.querySelectorAll(".library-item")].some((item) => !item.hidden);
  });
  // по каталогу деталей ищем среди всех позиций (в т.ч. нераскрытых категорий)
  const results = $("#presetResults");
  $("#presetCatalog").hidden = Boolean(query);
  results.hidden = !query;
  results.replaceChildren();
  if (!query) return;
  const matches = allPresets.filter((preset) => words.every((word) => preset.search.includes(word)));
  const heading = document.createElement("h2");
  heading.className = "library-group__title";
  heading.innerHTML = `<span>🔍</span> Каталог деталей: найдено ${matches.length}`;
  results.append(heading);
  if (!matches.length) { const empty = document.createElement("p"); empty.className = "catalog-empty"; empty.textContent = "Ничего не найдено. Попробуйте «4k7», «2N2222», «LM358», «ESP32», «74HC00»."; results.append(empty); return; }
  renderPresetList(results, matches);
});

// Горячие клавиши: Ctrl/Cmd+S — сохранение, Delete — удаление, Esc — отмена провода.
document.addEventListener("keydown", (event) => {
  const isTyping = event.target.closest?.("input, textarea, select, [contenteditable='true']");
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveProject();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#componentSearch").focus();
    return;
  }
  if (event.key === "Escape") {
    if ($("#lessonModal").classList.contains("is-open")) closeLessonModal();
    wireRenderer.cancelPending();
    return;
  }
  if (!isTyping && (event.key === "Delete" || event.key === "Backspace")) {
    event.preventDefault();
    removeSelection();
  }
});

// Автозагрузка последнего локально сохранённого состояния.
if (store.exists()) loadProject({ silent: true });
else setActiveMicrocontroller(null);
updateCounts();
updateSimulationControls();
renderSimulationSnapshot({
  tick: 0,
  active: false,
  pinStates: Object.fromEntries([...graph.pins.keys()].map((id) => [id, LogicState.FLOATING])),
  wireStates: Object.fromEntries([...graph.wires.keys()].map((id) => [id, LogicState.FLOATING])),
  componentStates: Object.fromEntries([...graph.components.keys()].map((id) => [id, "STOPPED"])),
  diagnostics: []
});

// Ссылки для отладки и последующего расширения без добавления глобальных зависимостей.
window.microchipApp = {
  workspace,
  graph,
  events,
  componentRenderer,
  wireRenderer,
  simulation,
  saveProject,
  loadProject,
  createExampleCircuit,
  createMcuExampleCircuit,
  validateActiveFirmware,
  uploadActiveFirmware,
  openLessonModal,
  checkSelectedLesson
};

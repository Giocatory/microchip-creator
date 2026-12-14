const SVG_NS = "http://www.w3.org/2000/svg";

/** Взаимодействие с пинами и SVG-отрисовка электрических соединений. */
export class WireRenderer {
  constructor({ svg, viewport, workspace, graph, componentRenderer, onConnect, onSelect, onError, onChange }) {
    this.svg = svg;
    this.viewport = viewport;
    this.workspace = workspace;
    this.graph = graph;
    this.componentRenderer = componentRenderer;
    this.onConnect = onConnect;
    this.onSelect = onSelect;
    this.onError = onError;
    this.onChange = onChange;
    this.drag = null;
    this.activePinId = null;
    this.pointerPosition = null;
    this.pointerStart = null;
    this.previewPath = null;
    this.lastSnapshot = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onClick = this._onClick.bind(this);

    this.viewport.addEventListener("pointerdown", this._onPointerDown);
    this.viewport.addEventListener("pointermove", this._onPointerMove);
    this.viewport.addEventListener("pointerup", this._onPointerUp);
    this.viewport.addEventListener("pointercancel", this._onPointerUp);
    this.svg.addEventListener("click", this._onClick);
    this._onWirePointerDown = this._onWirePointerDown.bind(this);
    this._onWireDoubleClick = this._onWireDoubleClick.bind(this);
    this._onDragMove = this._onDragMove.bind(this);
    this._onDragEnd = this._onDragEnd.bind(this);
    this.svg.addEventListener("pointerdown", this._onWirePointerDown);
    this.svg.addEventListener("dblclick", this._onWireDoubleClick);
    this.svg.addEventListener("contextmenu", (event) => {
      const handle = event.target.closest?.(".wire-handle");
      if (!handle) return;
      event.preventDefault();
      this._removePoint(handle.closest(".wire-group").dataset.wireId, Number(handle.dataset.index));
    });
  }

  renderAll() {
    const previewPosition = this.pointerPosition;
    this.svg.querySelectorAll(".wire-group, .wire-preview").forEach((node) => node.remove());
    this.graph.wires.forEach((wire) => this._renderWire(wire));
    if (this.activePinId) {
      this._createPreview();
      if (previewPosition) this._updatePreview(previewPosition.clientX, previewPosition.clientY);
    }
    if (this.lastSnapshot) this.applySimulationSnapshot(this.lastSnapshot);
  }

  updateWire(wireId) {
    const wire = this.graph.wires.get(wireId);
    if (!wire) return;
    this.svg.querySelector(`[data-wire-id="${CSS.escape(wireId)}"]`)?.remove();
    this._renderWire(wire);
  }


  /** Подсвечивает провода в соответствии со значениями сигналов последнего такта. */
  applySimulationSnapshot(snapshot) {
    this.lastSnapshot = snapshot || null;
    this.svg.querySelectorAll(".wire-group").forEach((group) => {
      const state = snapshot?.wireStates?.[group.dataset.wireId] || "FLOATING";
      group.dataset.signalState = state;
      group.querySelector(".wire-path")?.setAttribute("data-signal-state", state);
    });
  }

  setSelected(wireId) {
    this.svg.querySelectorAll(".wire-group").forEach((group) => {
      group.classList.toggle("is-selected", group.dataset.wireId === wireId);
    });
  }

  remove(wireId) {
    this.svg.querySelector(`[data-wire-id="${CSS.escape(wireId)}"]`)?.remove();
  }

  _renderWire(wire) {
    const from = this._pinPoint(wire.fromPinId);
    const to = this._pinPoint(wire.toPinId);
    if (!from || !to) return;

    const group = document.createElementNS(SVG_NS, "g");
    group.classList.add("wire-group");
    group.dataset.wireId = wire.id;
    const visible = document.createElementNS(SVG_NS, "path");
    visible.classList.add("wire-path");
    const d = buildPath(from, to, wire.points, wire.style);
    visible.setAttribute("d", d);
    const hit = document.createElementNS(SVG_NS, "path");
    hit.classList.add("wire-hit");
    hit.setAttribute("d", d);
    group.append(hit, visible);
    wire.points.forEach((point, index) => {
      const handle = document.createElementNS(SVG_NS, "circle");
      handle.classList.add("wire-handle");
      handle.dataset.index = String(index);
      handle.setAttribute("cx", point.x); handle.setAttribute("cy", point.y); handle.setAttribute("r", 5.5);
      group.append(handle);
    });
    this.svg.append(group);
  }

  // ---- изгибы провода ----
  _worldPoint(event) { return this.workspace.screenToWorld(event.clientX, event.clientY); }

  _onWirePointerDown(event) {
    if (event.button !== 0 || this.activePinId) return;
    const handle = event.target.closest?.(".wire-handle");
    const hit = event.target.closest?.(".wire-hit");
    if (!handle && !hit) return;
    const group = event.target.closest(".wire-group");
    const wire = this.graph.wires.get(group.dataset.wireId);
    if (!wire) return;
    event.preventDefault();
    event.stopPropagation(); // не панорамируем рабочее поле
    this.drag = { wireId: wire.id, index: handle ? Number(handle.dataset.index) : null, startX: event.clientX, startY: event.clientY, moved: false };
    window.addEventListener("pointermove", this._onDragMove);
    window.addEventListener("pointerup", this._onDragEnd, { once: true });
  }

  _onDragMove(event) {
    const drag = this.drag;
    if (!drag) return;
    const wire = this.graph.wires.get(drag.wireId);
    if (!wire) return;
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
      drag.moved = true;
      if (drag.index === null) { // перетащили тело провода — создаём новую точку изгиба
        const from = this._pinPoint(wire.fromPinId), to = this._pinPoint(wire.toPinId);
        const start = this.workspace.screenToWorld(drag.startX, drag.startY);
        drag.index = insertionIndex(from, to, wire.points, start);
        wire.points.splice(drag.index, 0, { x: start.x, y: start.y });
      }
    }
    const world = this._worldPoint(event);
    wire.points[drag.index] = { x: snap(world.x, !event.altKey), y: snap(world.y, !event.altKey) };
    this.updateWire(wire.id);
    this.setSelected(wire.id);
  }

  _onDragEnd() {
    window.removeEventListener("pointermove", this._onDragMove);
    const drag = this.drag;
    this.drag = null;
    if (drag?.moved) { this.onSelect?.(drag.wireId); this.onChange?.(drag.wireId); }
  }

  _onWireDoubleClick(event) {
    const handle = event.target.closest?.(".wire-handle");
    const hit = event.target.closest?.(".wire-hit");
    if (!handle && !hit) return;
    const wireId = event.target.closest(".wire-group").dataset.wireId;
    if (handle) { this._removePoint(wireId, Number(handle.dataset.index)); return; }
    const wire = this.graph.wires.get(wireId);
    const from = this._pinPoint(wire.fromPinId), to = this._pinPoint(wire.toPinId);
    const world = this._worldPoint(event);
    wire.points.splice(insertionIndex(from, to, wire.points, world), 0, { x: snap(world.x, !event.altKey), y: snap(world.y, !event.altKey) });
    this.updateWire(wireId); this.setSelected(wireId); this.onSelect?.(wireId); this.onChange?.(wireId);
  }

  _removePoint(wireId, index) {
    const wire = this.graph.wires.get(wireId);
    if (!wire || !wire.points[index]) return;
    wire.points.splice(index, 1);
    this.updateWire(wireId); this.setSelected(wireId); this.onSelect?.(wireId); this.onChange?.(wireId);
  }

  _onPointerDown(event) {
    const pinElement = event.target.closest?.(".pin");
    if (!pinElement || event.button !== 0) return;
    const pinId = pinElement.dataset.pinId;
    if (!this.activePinId) {
      this.activePinId = pinId;
      this.pointerStart = { x: event.clientX, y: event.clientY };
      pinElement.classList.add("is-wire-origin");
      this._createPreview();
      this._updatePreview(event.clientX, event.clientY);
    }
    event.preventDefault();
  }

  _onPointerMove(event) {
    if (!this.activePinId) return;
    this._updatePreview(event.clientX, event.clientY);
  }

  _onPointerUp(event) {
    if (!this.activePinId) return;
    const targetPin = event.target.closest?.(".pin");

    if (targetPin) {
      const targetPinId = targetPin.dataset.pinId;
      if (targetPinId === this.activePinId) return; // Первый щелчок зафиксировал начало провода.

      const fromPinId = this.activePinId;
      try {
        this.onConnect?.({ firstPinId: fromPinId, secondPinId: targetPinId });
        this.cancelPending();
      } catch (error) {
        this.onError?.(error.message || "Не удалось создать соединение.");
        this.cancelPending();
      }
      return;
    }

    // Перетаскивание провода в пустоту отменяется, короткий клик сохраняет выбранный исходный пин.
    if (this.pointerStart && Math.hypot(
      event.clientX - this.pointerStart.x,
      event.clientY - this.pointerStart.y
    ) > 28) this.cancelPending();
  }

  _onClick(event) {
    const group = event.target.closest?.(".wire-group");
    if (!group) return;
    event.stopPropagation();
    this.onSelect?.(group.dataset.wireId);
  }

  _pinPoint(pinId) {
    const pinElement = this.componentRenderer.getPinElement(pinId);
    if (!pinElement) return null;
    const rect = pinElement.getBoundingClientRect();
    return this.workspace.screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  _createPreview() {
    this.previewPath?.remove();
    this.previewPath = document.createElementNS(SVG_NS, "path");
    this.previewPath.classList.add("wire-preview");
    this.svg.append(this.previewPath);
  }

  _updatePreview(clientX, clientY) {
    const from = this._pinPoint(this.activePinId);
    if (!from) return;
    const to = this.workspace.screenToWorld(clientX, clientY);
    this.pointerPosition = { clientX, clientY };
    this.previewPath?.setAttribute("d", buildPath(from, to, [], "smooth"));
  }

  cancelPending() {
    if (this.activePinId) {
      this.componentRenderer.getPinElement(this.activePinId)?.classList.remove("is-wire-origin");
    }
    this.activePinId = null;
    this.pointerPosition = null;
    this.pointerStart = null;
    this.previewPath?.remove();
    this.previewPath = null;
  }

  destroy() {
    this.cancelPending();
    this.viewport.removeEventListener("pointerdown", this._onPointerDown);
    this.viewport.removeEventListener("pointermove", this._onPointerMove);
    this.viewport.removeEventListener("pointerup", this._onPointerUp);
    this.viewport.removeEventListener("pointercancel", this._onPointerUp);
    this.svg.removeEventListener("click", this._onClick);
  }
}

const GRID = 10;
const snap = (value, enabled) => (enabled ? Math.round(value / GRID) * GRID : value);

/** Расстояние от точки до отрезка и параметр проекции. */
function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Лучшая позиция вставки новой точки изгиба: индекс в массиве points. */
export function insertionIndex(from, to, points, p) {
  const chain = [from, ...points, to];
  let best = 0, bestDistance = Infinity;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const d = segmentDistance(p, chain[i], chain[i + 1]);
    if (d < bestDistance) { bestDistance = d; best = i; }
  }
  return best;
}

export function buildPath(from, to, points = [], style = "smooth") {
  if (style === "orthogonal") {
    const chain = [from, ...points, to];
    let d = `M ${from.x} ${from.y}`;
    if (!points.length) {
      const midX = (from.x + to.x) / 2;
      return `${d} L ${midX} ${from.y} L ${midX} ${to.y} L ${to.x} ${to.y}`;
    }
    for (let i = 1; i < chain.length; i += 1) d += ` L ${chain[i].x} ${chain[i - 1].y} L ${chain[i].x} ${chain[i].y}`;
    return d;
  }
  if (style === "straight") return `M ${from.x} ${from.y}${points.map((p) => ` L ${p.x} ${p.y}`).join("")} L ${to.x} ${to.y}`;
  if (!points.length) {
    const distance = Math.max(38, Math.abs(to.x - from.x) * 0.46);
    return `M ${from.x} ${from.y} C ${from.x + distance} ${from.y}, ${to.x - distance} ${to.y}, ${to.x} ${to.y}`;
  }
  // плавная кривая Катмулла–Рома через все точки
  const chain = [from, ...points, to];
  let d = `M ${from.x} ${from.y}`;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const p0 = chain[Math.max(0, i - 1)], p1 = chain[i], p2 = chain[i + 1], p3 = chain[Math.min(chain.length - 1, i + 2)];
    d += ` C ${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6}, ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6}, ${p2.x} ${p2.y}`;
  }
  return d;
}

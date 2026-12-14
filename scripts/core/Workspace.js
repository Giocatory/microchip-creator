/**
 * Управляет камерой рабочей области: панорамированием, масштабом
 * и преобразованием экранных координат в координаты схемы.
 *
 * Координаты схемы не ограничены размерами viewport. Сам world-слой
 * занимает область viewport, но его дочерние элементы могут иметь
 * любые положительные и отрицательные координаты.
 */
export class Workspace {
  constructor({ viewport, world, zoomOutput = null, minZoom = 0.25, maxZoom = 2.5, gridSize = 24 } = {}) {
    if (!viewport || !world) {
      throw new Error("Workspace: передайте элементы viewport и world.");
    }

    this.viewport = viewport;
    this.world = world;
    this.zoomOutput = zoomOutput;
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.gridSize = gridSize;

    this.zoom = 1;
    // Начальная точка схемы (0, 0) располагается в центре экрана.
    this.panX = viewport.clientWidth / 2;
    this.panY = viewport.clientHeight / 2;
    this.activePointerId = null;
    this.lastPointer = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onContextMenu = this._onContextMenu.bind(this);

    this.viewport.addEventListener("pointerdown", this._onPointerDown);
    this.viewport.addEventListener("pointermove", this._onPointerMove);
    this.viewport.addEventListener("pointerup", this._onPointerUp);
    this.viewport.addEventListener("pointercancel", this._onPointerUp);
    this.viewport.addEventListener("wheel", this._onWheel, { passive: false });
    this.viewport.addEventListener("contextmenu", this._onContextMenu);

    this._applyTransform();
  }

  /** Масштабирует поле относительно указанной экранной точки. */
  zoomAt(clientX, clientY, nextZoom) {
    const zoom = this._clamp(nextZoom, this.minZoom, this.maxZoom);
    if (zoom === this.zoom) return;

    const rect = this.viewport.getBoundingClientRect();
    const screenX = clientX - rect.left;
    const screenY = clientY - rect.top;

    // Сначала находим точку схемы под курсором, затем сохраняем её на месте.
    const worldX = (screenX - this.panX) / this.zoom;
    const worldY = (screenY - this.panY) / this.zoom;

    this.zoom = zoom;
    this.panX = screenX - worldX * this.zoom;
    this.panY = screenY - worldY * this.zoom;
    this._applyTransform();
  }

  setZoom(nextZoom) {
    const rect = this.viewport.getBoundingClientRect();
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, nextZoom);
  }

  zoomIn() { this.setZoom(this.zoom * 1.15); }
  zoomOut() { this.setZoom(this.zoom / 1.15); }

  /** Возвращает вид к исходному масштабу и центру. */
  resetView() {
    this.zoom = 1;
    this.panX = this.viewport.clientWidth / 2;
    this.panY = this.viewport.clientHeight / 2;
    this._applyTransform();
  }

  /** Экранные координаты мыши -> координаты схемы. */
  screenToWorld(clientX, clientY) {
    const rect = this.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom
    };
  }

  /** Координаты схемы -> экранные координаты браузера. */
  worldToScreen(x, y) {
    const rect = this.viewport.getBoundingClientRect();
    return {
      x: rect.left + this.panX + x * this.zoom,
      y: rect.top + this.panY + y * this.zoom
    };
  }

  getTransform() {
    return { x: this.panX, y: this.panY, zoom: this.zoom };
  }

  setTransform({ x = this.panX, y = this.panY, zoom = this.zoom } = {}) {
    this.panX = Number.isFinite(Number(x)) ? Number(x) : this.panX;
    this.panY = Number.isFinite(Number(y)) ? Number(y) : this.panY;
    this.zoom = this._clamp(Number(zoom) || 1, this.minZoom, this.maxZoom);
    this._applyTransform();
  }

  _onPointerDown(event) {
    // ЛКМ двигает поле только при захвате пустого фона.
    // ПКМ может начинать панорамирование поверх любой области canvas.
    const target = event.target;
    const isRightButton = event.button === 2;
    const isInteractive = target.closest?.(".component, .pin, .wire-group, button, input, textarea, select, a");
    const isLeftButtonOnBackground = event.button === 0 && !isInteractive;

    if (!isRightButton && !isLeftButtonOnBackground) return;

    event.preventDefault();
    this.activePointerId = event.pointerId;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.viewport.classList.add("is-panning");

    try {
      this.viewport.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture может быть недоступен в некоторых встроенных браузерах.
    }
  }

  _onPointerMove(event) {
    if (this.activePointerId !== event.pointerId || !this.lastPointer) return;

    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    this.panX += dx;
    this.panY += dy;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this._applyTransform();
  }

  _onPointerUp(event) {
    if (this.activePointerId !== event.pointerId) return;
    this.activePointerId = null;
    this.lastPointer = null;
    this.viewport.classList.remove("is-panning");

    try {
      if (this.viewport.hasPointerCapture(event.pointerId)) {
        this.viewport.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Игнорируем ситуацию, когда захват уже был снят браузером.
    }
  }

  _onWheel(event) {
    event.preventDefault();
    // Экспоненциальный коэффициент даёт плавный зум на разных типах мышей.
    const factor = Math.exp(-event.deltaY * 0.0015);
    this.zoomAt(event.clientX, event.clientY, this.zoom * factor);
  }

  _onContextMenu(event) {
    // Не показываем системное меню при использовании ПКМ для pan.
    event.preventDefault();
  }

  _applyTransform() {
    this.world.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;

    // Сетка остаётся привязанной к координатам схемы и масштабируется вместе с ней.
    const scaledGrid = this.gridSize * this.zoom;
    this.viewport.style.backgroundSize = `${scaledGrid}px ${scaledGrid}px`;
    this.viewport.style.backgroundPosition = `${this.panX}px ${this.panY}px`;

    if (this.zoomOutput) {
      this.zoomOutput.value = `${Math.round(this.zoom * 100)}%`;
      this.zoomOutput.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  _clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  destroy() {
    this.viewport.removeEventListener("pointerdown", this._onPointerDown);
    this.viewport.removeEventListener("pointermove", this._onPointerMove);
    this.viewport.removeEventListener("pointerup", this._onPointerUp);
    this.viewport.removeEventListener("pointercancel", this._onPointerUp);
    this.viewport.removeEventListener("wheel", this._onWheel);
    this.viewport.removeEventListener("contextmenu", this._onContextMenu);
  }
}

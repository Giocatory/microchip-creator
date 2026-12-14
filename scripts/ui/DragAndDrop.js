const COMPONENT_MIME = "application/x-microchip-component";

/**
 * Переносит компонент из библиотеки на рабочее поле с помощью HTML5 Drag & Drop.
 * Модуль не создаёт модель схемы самостоятельно: он передаёт данные в onDrop.
 */
export class DragAndDrop {
  constructor({ source, target, workspace, onDrop, allowedTypes = null } = {}) {
    if (!source || !target || !workspace || typeof onDrop !== "function") {
      throw new Error("DragAndDrop: нужны source, target, workspace и callback onDrop.");
    }

    this.source = source;
    this.target = target;
    this.workspace = workspace;
    this.onDrop = onDrop;
    this.allowedTypes = allowedTypes ? new Set(allowedTypes) : null;
    this.draggedItem = null;

    this._onDragStart = this._onDragStart.bind(this);
    this._onDragEnd = this._onDragEnd.bind(this);
    this._onDragOver = this._onDragOver.bind(this);
    this._onDrop = this._onDrop.bind(this);

    // Делегирование позволяет добавлять новые карточки в библиотеку динамически.
    this.source.addEventListener("dragstart", this._onDragStart);
    this.source.addEventListener("dragend", this._onDragEnd);
    this.target.addEventListener("dragover", this._onDragOver);
    this.target.addEventListener("drop", this._onDrop);
  }

  _onDragStart(event) {
    const item = event.target.closest?.("[data-component-type]");
    if (!item || !this.source.contains(item)) return;

    const type = item.dataset.componentType;
    if (!type || (this.allowedTypes && !this.allowedTypes.has(type))) {
      event.preventDefault();
      return;
    }

    const payload = {
      type,
      label: item.dataset.componentLabel || item.textContent.trim(),
      boardModel: item.dataset.boardModel || undefined,
      presetId: item.dataset.presetId || undefined,
      source: "component-library"
    };

    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(COMPONENT_MIME, JSON.stringify(payload));
    // text/plain оставлен как запасной вариант для браузеров с ограниченной поддержкой MIME.
    event.dataTransfer.setData("text/plain", type);

    this.draggedItem = item;
    item.classList.add("is-dragging");
  }

  _onDragEnd() {
    this.draggedItem?.classList.remove("is-dragging");
    this.draggedItem = null;
  }

  _onDragOver(event) {
    // Без preventDefault браузер не разрешит выполнить drop.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  _onDrop(event) {
    event.preventDefault();

    const payload = this._readPayload(event.dataTransfer);
    if (!payload?.type) return;
    if (this.allowedTypes && !this.allowedTypes.has(payload.type)) return;

    const position = this.workspace.screenToWorld(event.clientX, event.clientY);
    this.onDrop({
      type: payload.type,
      label: payload.label || payload.type,
      boardModel: payload.boardModel,
      presetId: payload.presetId,
      position,
      client: { x: event.clientX, y: event.clientY },
      originalEvent: event
    });
  }

  _readPayload(dataTransfer) {
    if (!dataTransfer) return null;

    const serialized = dataTransfer.getData(COMPONENT_MIME);
    if (serialized) {
      try {
        const payload = JSON.parse(serialized);
        return typeof payload === "object" && payload !== null ? payload : null;
      } catch {
        return null;
      }
    }

    const fallbackType = dataTransfer.getData("text/plain");
    return fallbackType ? { type: fallbackType, label: fallbackType } : null;
  }

  destroy() {
    this.source.removeEventListener("dragstart", this._onDragStart);
    this.source.removeEventListener("dragend", this._onDragEnd);
    this.target.removeEventListener("dragover", this._onDragOver);
    this.target.removeEventListener("drop", this._onDrop);
  }
}

const STORAGE_KEY = "microchip-creator-project-v2";

export class ProjectStore {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
  }

  save(graph, view = null, projectName = "Мой проект") {
    const payload = {
      version: 2,
      name: projectName,
      savedAt: new Date().toISOString(),
      graph: graph.toJSON(),
      view
    };
    this.storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return payload;
  }

  load() {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (!raw) return null;

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error("Сохранённый проект повреждён: не удалось прочитать JSON.");
    }
    if (payload?.version !== 2 || !payload.graph || !Array.isArray(payload.graph.components) || !Array.isArray(payload.graph.wires)) {
      throw new Error("Формат сохранённого проекта не поддерживается.");
    }
    return payload;
  }

  exists() {
    return Boolean(this.storage.getItem(STORAGE_KEY));
  }

  clear() {
    this.storage.removeItem(STORAGE_KEY);
  }
}

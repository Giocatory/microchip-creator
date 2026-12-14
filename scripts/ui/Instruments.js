/** Отрисовка виртуальных приборов на canvas: осциллограф, логический анализатор, семисегментные индикаторы. */
const SCOPE_COLORS = ["#ffd54a", "#4fd8ff", "#ff6bd6", "#7dff8a"];

function prepare(canvas) {
  const ratio = globalThis.devicePixelRatio || 1;
  const width = canvas.clientWidth || canvas.width, height = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

export function drawScope(canvas, details) {
  const { ctx, width, height } = prepare(canvas);
  ctx.fillStyle = "#07120c"; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(90, 220, 140, 0.18)"; ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) { const x = Math.round(i * width / 10) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
  for (let i = 0; i <= 8; i++) { const y = Math.round(i * height / 8) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
  const base = height * 0.75, divH = height / 8, vpd = details?.voltsPerDiv || 1;
  ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.beginPath(); ctx.moveTo(0, base); ctx.lineTo(width, base); ctx.stroke();
  const waves = details?.waveforms || {};
  const tEnd = details?.tEnd || 0, window = details?.windowS || 1;
  Object.keys(waves).sort().forEach((name, index) => {
    const points = waves[name];
    if (!points?.length) return;
    ctx.strokeStyle = SCOPE_COLORS[index % 4]; ctx.lineWidth = 1.6; ctx.beginPath();
    points.forEach(([t, v], i) => {
      const x = (t - (tEnd - window)) / window * width;
      const y = Math.max(0, Math.min(height, base - v / vpd * divH));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = SCOPE_COLORS[index % 4]; ctx.font = "10px monospace"; ctx.fillText(name, 4 + index * 34, 11);
  });
}

export function drawLogicAnalyzer(canvas, details) {
  const { ctx, width, height } = prepare(canvas);
  ctx.fillStyle = "#0a0e18"; ctx.fillRect(0, 0, width, height);
  const waves = details?.waveforms || {};
  const names = Array.from({ length: 8 }, (_, i) => `D${i}`);
  const rowH = height / 8, tEnd = details?.tEnd || 0, window = details?.windowS || 1;
  ctx.font = "9px monospace";
  names.forEach((name, row) => {
    const y0 = row * rowH + rowH * 0.18, y1 = row * rowH + rowH * 0.82;
    ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fillText(name, 2, y1 - 1);
    ctx.strokeStyle = "rgba(255,255,255,0.07)"; ctx.beginPath(); ctx.moveTo(0, (row + 1) * rowH); ctx.lineTo(width, (row + 1) * rowH); ctx.stroke();
    const points = (waves[name] || []).slice().sort((a, b) => a[0] - b[0]);
    if (!points.length) return;
    ctx.strokeStyle = SCOPE_COLORS[row % 4]; ctx.lineWidth = 1.4; ctx.beginPath();
    let level = null;
    points.forEach(([t, v]) => {
      const x = 18 + Math.max(0, (t - (tEnd - window)) / window) * (width - 18);
      const high = v > 2.5, y = high ? y0 : y1;
      if (level === null) ctx.moveTo(18, y);
      else if (high !== level) { ctx.lineTo(x, level ? y0 : y1); ctx.lineTo(x, y); }
      level = high;
    });
    ctx.lineTo(width, level ? y0 : y1); ctx.stroke();
  });
}

const SEGMENTS = [
  [6, 0.15, 0.04, 0.7, 0.08], [5, 0.8, 0.12, 0.08, 0.34], [4, 0.8, 0.54, 0.08, 0.34],
  [3, 0.15, 0.88, 0.7, 0.08], [2, 0.12, 0.54, 0.08, 0.34], [1, 0.12, 0.12, 0.08, 0.34], [0, 0.15, 0.46, 0.7, 0.08]
];

/** masks: массив масок слева направо (бит7 = DP, бит6..0 = A..G). */
export function drawSevenSegments(canvas, masks) {
  const { ctx, width, height } = prepare(canvas);
  ctx.fillStyle = "#120808"; ctx.fillRect(0, 0, width, height);
  const count = masks.length, cell = width / count, pad = 6;
  masks.forEach((mask, index) => {
    const x0 = index * cell + pad, w = cell - pad * 2, h = height - pad * 2, y0 = pad;
    for (const [bit, rx, ry, rw, rh] of SEGMENTS) {
      const on = (mask >> bit) & 1;
      ctx.fillStyle = on ? "#ff3b3b" : "rgba(255,59,59,0.09)";
      if (on) { ctx.shadowColor = "#ff3b3b"; ctx.shadowBlur = 6; } else ctx.shadowBlur = 0;
      ctx.fillRect(x0 + rx * w, y0 + ry * h, rw * w, rh * h);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = (mask >> 7) & 1 ? "#ff3b3b" : "rgba(255,59,59,0.09)";
    ctx.beginPath(); ctx.arc(x0 + w * 0.97, y0 + h * 0.96, Math.max(1.5, w * 0.05), 0, Math.PI * 2); ctx.fill();
  });
}

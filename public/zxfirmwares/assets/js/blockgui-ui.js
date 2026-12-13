/**
 * blockgui-ui.js — Web Surface Runtime, BlockSpectrumBar Comet, PixelAvatar,
 * Motion Helpers, and Drop-In Appearance Customization Modal for BlockGUI.
 */

import {
  CHROME_FONTS,
  DEFAULT_PALETTE_ID,
  PALETTES,
  SURFACE_STYLES,
  Spectrum,
  contrast,
  defaultAppearanceRaw,
  generatePixelAvatar,
  resolveAppearance,
  toHex,
  withAlphaHex,
} from './blockgui-core.js';

const STORAGE_KEY = 'zx.blockgui.appearance.v1';

let rawSettings = loadRawSettings();
let currentAppearance = resolveAppearance(rawSettings);
const listeners = new Set();

function loadRawSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      return { ...defaultAppearanceRaw(), ...saved };
    }
  } catch {
    // Ignore invalid storage
  }
  return defaultAppearanceRaw();
}

function saveRawSettings(nextRaw) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextRaw));
  } catch {
    // Storage optional
  }
}

export function getAppearance() {
  return currentAppearance;
}

export function getRawAppearance() {
  return { ...rawSettings };
}

export function canAnimate() {
  if (!currentAppearance.motion) return false;
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  return true;
}

export function applyAppearanceToDom(app = currentAppearance) {
  const root = document.documentElement;
  const p = app.palette;

  root.style.colorScheme = p.light ? 'light' : 'dark';
  root.dataset.palette = app.paletteId;
  root.dataset.surface = app.surface.id;
  root.dataset.font = app.chromeFont.id;
  root.dataset.motion = app.motion ? 'on' : 'off';

  const set = (k, v) => root.style.setProperty(k, v);
  set('--bg-bg', toHex(p.bg));
  set('--bg-panel', toHex(p.panel));
  set('--bg-panel-fill', toHex(app.panelFill));
  set('--bg-line', toHex(p.line));
  set('--bg-line-soft', withAlphaHex(p.line, 0.55));
  set('--bg-accent', toHex(p.accent));
  set('--bg-accent-soft', withAlphaHex(p.accent, 0.14));
  set('--bg-text', toHex(p.text));
  set('--bg-muted', toHex(p.muted));
  set('--bg-warning', toHex(p.warning));
  set('--bg-warning-soft', withAlphaHex(p.warning, 0.15));
  set('--bg-error', toHex(p.error));
  set('--bg-error-soft', withAlphaHex(p.error, 0.15));
  set('--bg-selected', toHex(p.selected));
  set('--bg-selected-badge', toHex(p.selectedBadge));
  set('--bg-item-text', toHex(p.itemText));

  // Readable foreground when sitting directly on --bg-accent fill (primary buttons)
  const onAccent = contrast(0xff0b0b0b, p.accent) >= contrast(0xffffffff, p.accent) ? '#0b0b0b' : '#ffffff';
  set('--bg-on-accent', onAccent);

  // Surface geometry
  set('--bg-radius', `${app.surface.radiusPx}px`);
  set('--bg-dialog-radius', `${app.surface.radiusPx ? 8 : 0}px`);

  // Bounded UI density scale (65%..115% -> base font size 10px..17px)
  const basePx = (14 * (app.percent / 100)).toFixed(2);
  set('--bg-base-px', `${basePx}px`);

  // Adapted 10-hue ROYGBIV semantic tokens (all WCAG AA >= 4.5:1 against active bg & panel)
  const specNames = [
    ['red', Spectrum.RED],
    ['orange', Spectrum.ORANGE],
    ['yellow', Spectrum.YELLOW],
    ['chartreuse', Spectrum.CHARTREUSE],
    ['green', Spectrum.GREEN],
    ['cyan', Spectrum.CYAN],
    ['blue', Spectrum.BLUE],
    ['indigo', Spectrum.INDIGO],
    ['violet', Spectrum.VIOLET],
    ['magenta', Spectrum.MAGENTA],
  ];
  for (const [name, raw] of specNames) {
    const adapted = Spectrum.adapt(raw, app);
    set(`--spec-${name}`, toHex(adapted));
    set(`--spec-${name}-soft`, withAlphaHex(adapted, 0.15));
  }
}

export function setAppearance(nextRaw, { persist = true } = {}) {
  rawSettings = { ...defaultAppearanceRaw(), ...nextRaw };
  currentAppearance = resolveAppearance(rawSettings);
  if (persist) saveRawSettings(rawSettings);
  applyAppearanceToDom(currentAppearance);
  for (const fn of listeners) fn(currentAppearance);
  return currentAppearance;
}

export function onAppearanceChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- BlockSpectrumBar (2px hairline + 420ms Block Comet) ----------

export function createSpectrumBar(canvas) {
  let animId = null;
  let startAt = 0;
  let phase = 1;
  const DURATION = 420;
  const TRAIL = 5;

  function draw() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth));
    const h = Math.max(2, Math.floor(canvas.clientHeight || 2));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const app = currentAppearance;
    const neutral = app.basePalette.id === DEFAULT_PALETTE_ID;
    const stops = Spectrum.BAR_STOPS.map((c) => toHex(Spectrum.adapt(c, app)));

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    for (let i = 0; i < stops.length; i++) {
      grad.addColorStop(i / stops.length, stops[i]);
    }
    grad.addColorStop(1, stops[0]);

    // Base hairline: neutral on Block Default, full spectrum on colored themes
    ctx.fillStyle = neutral ? toHex(app.palette.line) : grad;
    ctx.fillRect(0, 0, w, h);

    if (phase > 0 && phase < 1) {
      const headWidth = 22;
      const gap = 3;
      const block = 10;
      const span = headWidth + TRAIL * (block + gap);
      const head = Math.round((w + span) * phase);

      // Trailing decaying spectrum blocks
      for (let k = TRAIL; k >= 1; k--) {
        const right = head - headWidth - (k - 1) * (block + gap) - gap;
        const left = right - block;
        if (right <= 0 || left >= w) continue;
        ctx.globalAlpha = (TRAIL + 1 - k) / (TRAIL + 1);
        ctx.fillStyle = grad;
        ctx.fillRect(left, 0, block, h);
      }

      // Comet head
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.fillRect(head - headWidth, 0, headWidth, h);
      ctx.fillStyle = toHex(app.palette.text);
      ctx.globalAlpha = 0.85;
      ctx.fillRect(head - Math.floor(headWidth / 2), 0, Math.floor(headWidth / 2), h);
      ctx.globalAlpha = 1;
      ctx.fillRect(head - 4, 0, 4, h);
    }
    ctx.restore();
  }

  function step(ts) {
    const elapsed = ts - startAt;
    phase = Math.min(1, elapsed / DURATION);
    draw();
    if (phase < 1) {
      animId = requestAnimationFrame(step);
    } else {
      animId = null;
    }
  }

  function pulse() {
    if (!canAnimate()) {
      phase = 1;
      draw();
      return;
    }
    if (animId !== null) return; // Coalesce active pulse
    phase = 0;
    startAt = performance.now();
    animId = requestAnimationFrame(step);
  }

  window.addEventListener('resize', draw);
  onAppearanceChange(() => draw());
  draw();

  return { pulse, draw };
}

// ---------- Deterministic 12x12 PixelAvatar Canvas ----------

export function createAvatarCanvas(id, seed = '', sizePx = 36) {
  const persona = generatePixelAvatar(id, seed);
  const canvas = document.createElement('canvas');
  canvas.width = 12;
  canvas.height = 12;
  canvas.className = 'block-avatar';
  canvas.style.width = `${sizePx}px`;
  canvas.style.height = `${sizePx}px`;
  canvas.title = `${persona.callsign} (${persona.archetype})`;
  canvas.setAttribute('aria-label', persona.callsign);

  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(12, 12);
  for (let i = 0; i < 144; i++) {
    const c = persona.pixels[i];
    if (!c) continue;
    img.data[i * 4] = (c >>> 16) & 255;
    img.data[i * 4 + 1] = (c >>> 8) & 255;
    img.data[i * 4 + 2] = c & 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, persona };
}

// ---------- Raster Materialize Entry Helper ----------

export function triggerMaterialize(el) {
  if (!el || !canAnimate()) return;
  el.classList.remove('block-enter');
  void el.offsetWidth;
  el.classList.add('block-enter');
}

// ---------- Drop-In BlockGUI Appearance Modal ----------

export function openAppearanceModal({ modalEl, onApplied = () => {} }) {
  const snapshotBefore = getRawAppearance();
  let draft = { ...snapshotBefore };

  modalEl.replaceChildren();
  const wrap = document.createElement('div');

  const head = document.createElement('div');
  head.className = 'modal-head';
  head.innerHTML = `<h2 class="display-sm">APPEARANCE</h2>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost btn-sm';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close Appearance');
  closeBtn.onclick = () => {
    setAppearance(snapshotBefore, { persist: false });
    modalEl.close();
  };
  head.append(closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body form-stack';

  // Live preview strip
  const previewCard = document.createElement('div');
  previewCard.className = 'card block-ticks block-rail-left';
  previewCard.style.padding = '12px 14px';
  const { canvas: avatarEl, persona } = createAvatarCanvas('zx-vave-fm1', 'workbench', 36);
  const contrastPill = document.createElement('span');
  contrastPill.className = 'badge badge-green';
  const previewMeta = document.createElement('div');
  previewMeta.style.display = 'flex';
  previewMeta.style.alignItems = 'center';
  previewMeta.style.justifyContent = 'space-between';
  previewMeta.style.gap = '10px';
  previewMeta.style.flexWrap = 'wrap';
  const leftPreview = document.createElement('div');
  leftPreview.style.display = 'flex';
  leftPreview.style.alignItems = 'center';
  leftPreview.style.gap = '10px';
  const previewText = document.createElement('div');
  previewText.innerHTML = `<div style="font-weight:700;font-size:0.9rem">${persona.callsign}</div><div class="text-sm text-muted" id="app-preview-summary">Block Default · Square · Pixel · 100%</div>`;
  leftPreview.append(avatarEl, previewText);
  previewMeta.append(leftPreview, contrastPill);
  previewCard.append(previewMeta);
  body.append(previewCard);

  // 12 Curated Palettes Grid
  const palSection = document.createElement('div');
  palSection.className = 'field';
  palSection.innerHTML = `<span class="field-label">PALETTE (12 CURATED WCAG AA PRESETS)</span>`;
  const palGrid = document.createElement('div');
  palGrid.className = 'palette-grid';

  function updateLivePreview() {
    const resolved = setAppearance(draft, { persist: false });
    const ratio = contrast(resolved.palette.text, resolved.palette.bg);
    contrastPill.textContent = `WCAG AA ${ratio.toFixed(1)}:1`;
    const sum = body.querySelector('#app-preview-summary');
    if (sum) {
      sum.textContent = `${resolved.basePalette.name} · ${resolved.surface.id.toUpperCase()} · ${resolved.chromeFont.id.toUpperCase()} · ${resolved.percent}%`;
    }
    palGrid.querySelectorAll('.palette-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.id === draft.paletteId);
    });
    surfRow.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('btn-primary', b.dataset.val === draft.surface);
    });
    fontRow.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('btn-primary', b.dataset.val === draft.chromeFont);
    });
    motionRow.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('btn-primary', (b.dataset.val === 'on') === draft.motion);
    });
    toneVal.textContent = `${draft.tone > 0 ? '+' : ''}${draft.tone}`;
    hueVal.textContent = `${draft.hue > 0 ? '+' : ''}${draft.hue}°`;
    scaleVal.textContent = `${draft.percent}%`;
    toneInput.value = String(draft.tone);
    hueInput.value = String(draft.hue);
    scaleInput.value = String(draft.percent);
  }

  for (const pal of PALETTES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-chip';
    btn.dataset.id = pal.id;
    btn.innerHTML = `
      <span class="palette-dots">
        <span style="background:${toHex(pal.bg)};border:1px solid ${toHex(pal.line)}"></span>
        <span style="background:${toHex(pal.accent)}"></span>
        <span style="background:${toHex(pal.text)}"></span>
      </span>
      <span class="palette-name">${pal.name.split(' · ')[0]}</span>
    `;
    btn.onclick = () => {
      draft.paletteId = pal.id;
      updateLivePreview();
    };
    palGrid.append(btn);
  }
  palSection.append(palGrid);
  body.append(palSection);

  // OKLab Tone & Tint/Hue Sliders
  const sliderGrid = document.createElement('div');
  sliderGrid.className = 'form-row';

  const toneVal = document.createElement('span');
  const toneInput = document.createElement('input');
  toneInput.type = 'range';
  toneInput.min = '-100';
  toneInput.max = '100';
  toneInput.step = '5';
  toneInput.oninput = () => { draft.tone = Number(toneInput.value); updateLivePreview(); };
  const toneField = document.createElement('label');
  toneField.className = 'field';
  const toneHead = document.createElement('span');
  toneHead.className = 'flex-between field-label';
  toneHead.append('TONE (SOFT ↔ DARK)', toneVal);
  toneField.append(toneHead, toneInput);

  const hueVal = document.createElement('span');
  const hueInput = document.createElement('input');
  hueInput.type = 'range';
  hueInput.min = '-180';
  hueInput.max = '180';
  hueInput.step = '5';
  hueInput.oninput = () => { draft.hue = Number(hueInput.value); updateLivePreview(); };
  const hueField = document.createElement('label');
  hueField.className = 'field';
  const hueHead = document.createElement('span');
  hueHead.className = 'flex-between field-label';
  hueHead.append('TINT / HUE SHIFT', hueVal);
  hueField.append(hueHead, hueInput);

  sliderGrid.append(toneField, hueField);
  body.append(sliderGrid);

  // Surface Style
  const surfField = document.createElement('div');
  surfField.className = 'field';
  surfField.innerHTML = `<span class="field-label">SURFACE GEOMETRY</span>`;
  const surfRow = document.createElement('div');
  surfRow.className = 'btn-row';
  for (const s of Object.values(SURFACE_STYLES)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.dataset.val = s.id;
    b.textContent = s.label;
    b.onclick = () => { draft.surface = s.id; updateLivePreview(); };
    surfRow.append(b);
  }
  surfField.append(surfRow);
  body.append(surfField);

  // Typography + Motion row
  const optRow = document.createElement('div');
  optRow.className = 'form-row';

  const fontField = document.createElement('div');
  fontField.className = 'field';
  fontField.innerHTML = `<span class="field-label">CHROME FONT</span>`;
  const fontRow = document.createElement('div');
  fontRow.className = 'btn-row';
  for (const f of Object.values(CHROME_FONTS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.dataset.val = f.id;
    b.textContent = f.id === 'pixel' ? 'Pixel (Silkscreen)' : 'Typewriter (Mono)';
    b.onclick = () => { draft.chromeFont = f.id; updateLivePreview(); };
    fontRow.append(b);
  }
  fontField.append(fontRow);

  const motionField = document.createElement('div');
  motionField.className = 'field';
  motionField.innerHTML = `<span class="field-label">8-BIT MOTION</span>`;
  const motionRow = document.createElement('div');
  motionRow.className = 'btn-row';
  for (const [val, lbl] of [['on', 'On (140–420ms)'], ['off', 'Reduced']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.dataset.val = val;
    b.textContent = lbl;
    b.onclick = () => { draft.motion = val === 'on'; updateLivePreview(); };
    motionRow.append(b);
  }
  motionField.append(motionRow);

  optRow.append(fontField, motionField);
  body.append(optRow);

  // Scale Slider (65-115%)
  const scaleVal = document.createElement('span');
  const scaleInput = document.createElement('input');
  scaleInput.type = 'range';
  scaleInput.min = '65';
  scaleInput.max = '115';
  scaleInput.step = '5';
  scaleInput.oninput = () => { draft.percent = Number(scaleInput.value); updateLivePreview(); };
  const scaleField = document.createElement('label');
  scaleField.className = 'field';
  const scaleHead = document.createElement('span');
  scaleHead.className = 'flex-between field-label';
  scaleHead.append('UI DENSITY SCALE (65%–115%)', scaleVal);
  scaleField.append(scaleHead, scaleInput);
  body.append(scaleField);

  // Footer
  const foot = document.createElement('div');
  foot.className = 'modal-foot';
  foot.style.justifyContent = 'space-between';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn-sm';
  resetBtn.textContent = 'Reset to Block Default';
  resetBtn.onclick = () => {
    draft = defaultAppearanceRaw();
    updateLivePreview();
  };

  const rightFoot = document.createElement('div');
  rightFoot.className = 'btn-row';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = () => {
    setAppearance(snapshotBefore, { persist: false });
    modalEl.close();
  };
  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'btn btn-primary';
  applyBtn.textContent = 'Apply';
  applyBtn.onclick = () => {
    const saved = setAppearance(draft, { persist: true });
    modalEl.close();
    onApplied(saved);
  };
  rightFoot.append(cancelBtn, applyBtn);
  foot.append(resetBtn, rightFoot);

  wrap.append(head, body, foot);
  modalEl.append(wrap);
  modalEl.oncancel = () => setAppearance(snapshotBefore, { persist: false });
  updateLivePreview();
  modalEl.showModal();
}

// Initialize immediately on module load
applyAppearanceToDom(currentAppearance);

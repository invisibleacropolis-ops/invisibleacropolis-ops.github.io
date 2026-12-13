/**
 * blockgui-core.js — Faithful Web ES Module port of dev.typhon.blockgui.core
 * from https://github.com/invisibleacropolis-ops/BlockGUI (0.3.0-dev.4).
 *
 * Includes:
 *   - Appearance: 12 curated WCAG AA palettes, SurfaceStyle, ChromeFont, scale (65-115%)
 *   - ThemeTone: OKLab perceptual tone (-100..+100), hue rotation (-180..+180),
 *     Block Default neutral tinting, and binary-search WCAG AA (>= 4.5:1) contrast repair
 *   - Spectrum: 10-hue ROYGBIV semantic accents, 7-stop bar, 64-bit FNV-1a pick,
 *     OKLab palette-aware contrast adaptation, and HSL color naming
 *   - PixelAvatar: deterministic 12x12 mirrored 8-bit sprites (BOT, BLOB, GHOST, CAT, PILOT)
 *     and matching "<Color> <Noun>" callsigns
 */

// ---------- Color & OKLab Math (ThemeTone) ----------

export function toHex(argb) {
  return '#' + ((argb >>> 0) & 0x00ffffff).toString(16).padStart(6, '0');
}

export function hexToInt(hex) {
  const s = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(s)) return 0xff000000;
  return (0xff000000 | parseInt(s, 16)) >>> 0;
}

export function withAlphaHex(argb, alpha01) {
  const r = (argb >>> 16) & 255;
  const g = (argb >>> 8) & 255;
  const b = argb & 255;
  const a = Math.max(0, Math.min(1, alpha01));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function mixRgb(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  const ar = (a >>> 16) & 255, ag = (a >>> 8) & 255, ab = a & 255;
  const br = (b >>> 16) & 255, bg = (b >>> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return (0xff000000 | ((r & 255) << 16) | ((g & 255) << 8) | (bl & 255)) >>> 0;
}

function linear(ch) {
  const v = ch / 255.0;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function luminance(c) {
  return 0.2126 * linear((c >>> 16) & 255)
    + 0.7152 * linear((c >>> 8) & 255)
    + 0.0722 * linear(c & 255);
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function minContrast(fg, bgs) {
  let m = Infinity;
  for (const bg of bgs) m = Math.min(m, contrast(fg, bg));
  return m;
}

function rgbToLab(c) {
  const r = linear((c >>> 16) & 255);
  const g = linear((c >>> 8) & 255);
  const b = linear(c & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labChannels(L, a, b) {
  let l = L + 0.3963377774 * a + 0.2158037573 * b;
  let m = L - 0.1055613458 * a - 0.0638541728 * b;
  let s = L - 0.0894841775 * a - 1.291485548 * b;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function inGamut(c) {
  return c[0] >= -0.000001 && c[0] <= 1.000001
    && c[1] >= -0.000001 && c[1] <= 1.000001
    && c[2] >= -0.000001 && c[2] <= 1.000001;
}

function srgbChannel(v) {
  const clamped = Math.max(0, Math.min(1, v));
  return Math.round(255 * (clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055));
}

function labToRgb(lab) {
  const L = Math.max(0, Math.min(1, lab[0]));
  let c = labChannels(L, lab[1], lab[2]);
  if (!inGamut(c)) {
    let low = 0, high = 1;
    for (let i = 0; i < 18; i++) {
      const m = (low + high) / 2;
      if (inGamut(labChannels(L, lab[1] * m, lab[2] * m))) low = m;
      else high = m;
    }
    c = labChannels(L, lab[1] * low, lab[2] * low);
  }
  return (0xff000000 | (srgbChannel(c[0]) << 16) | (srgbChannel(c[1]) << 8) | srgbChannel(c[2])) >>> 0;
}

function clampSurface(color, dark) {
  const y = luminance(color);
  if (dark ? y <= 0.175 : y >= 0.185) return color;
  const val = rgbToLab(color);
  let a = 0, b = 1;
  for (let i = 0; i < 24; i++) {
    const m = (a + b) / 2;
    const cand = labToRgb([m, val[1], val[2]]);
    if (luminance(cand) < (dark ? 0.174 : 0.186)) a = m;
    else b = m;
  }
  return labToRgb([dark ? a : b, val[1], val[2]]);
}

export function ensureReadable(color, backgrounds, darkSurface) {
  const fg = (0xff000000 | (color & 0x00ffffff)) >>> 0;
  if (minContrast(fg, backgrounds) >= 4.5) return fg;
  const from = rgbToLab(fg);
  let low = 0, high = 1, best = fg;
  const targetL = darkSurface ? 1 : 0;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    const c = labToRgb([from[0] + t * (targetL - from[0]), from[1], from[2]]);
    if (minContrast(c, backgrounds) >= 4.51) {
      best = c;
      high = t;
    } else {
      low = t;
    }
  }
  return best;
}

export function rotateHue(argb, degrees) {
  const angle = Math.max(-180, Math.min(180, Math.round(degrees)));
  if (angle === 0) return (0xff000000 | (argb & 0x00ffffff)) >>> 0;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const v = rgbToLab(argb);
  return labToRgb([v[0], v[1] * cos - v[2] * sin, v[1] * sin + v[2] * cos]);
}

function paletteToArray(p) {
  return [p.bg, p.panel, p.line, p.accent, p.text, p.muted, p.warning, p.error, p.selected, p.selectedBadge, p.itemText];
}

function finishPalette(base, out) {
  const dark = luminance(out[0]) <= 0.179;
  for (const idx of [1, 8, 9]) out[idx] = clampSurface(out[idx], dark);
  const surfaces = [out[0], out[1], out[8]];
  out[4] = ensureReadable(out[4], surfaces, dark);
  out[5] = ensureReadable(out[5], surfaces, dark);
  out[10] = ensureReadable(out[10], surfaces, dark);
  out[3] = ensureReadable(out[3], [out[0], out[1], out[9]], dark);
  out[6] = ensureReadable(out[6], [out[0], out[1], out[9]], dark);
  out[7] = ensureReadable(out[7], [out[0], out[1]], dark);
  return {
    id: base.id,
    name: base.name,
    light: !dark,
    bg: out[0],
    panel: out[1],
    line: out[2],
    accent: out[3],
    text: out[4],
    muted: out[5],
    warning: out[6],
    error: out[7],
    selected: out[8],
    selectedBadge: out[9],
    itemText: out[10],
  };
}

export const ThemeTone = Object.freeze({
  MIN: -100,
  MAX: 100,
  MIN_HUE: -180,
  MAX_HUE: 180,
  clamp: (v) => Math.max(-100, Math.min(100, Math.round(Number(v) || 0))),
  clampHue: (v) => Math.max(-180, Math.min(180, Math.round(Number(v) || 0))),

  apply(p, amount) {
    const tone = ThemeTone.clamp(amount);
    if (tone === 0) return p;
    const weight = Math.abs(tone) / 100;
    const soft = tone < 0;
    const light = soft && p.light;
    const source = paletteToArray(p);
    const lightness = soft
      ? (light
          ? [0.96, 0.925, 0.73, 0.46, 0.34, 0.44, 0.44, 0.45, 0.875, 0.93, 0.37]
          : [0.29, 0.325, 0.48, 0.82, 0.87, 0.77, 0.84, 0.81, 0.36, 0.31, 0.85])
      : [0.035, 0.085, 0.65, 0.95, 0.985, 0.83, 0.95, 0.91, 0.16, 0.09, 0.96];
    const accent = rgbToLab(p.accent);
    const out = new Array(source.length);
    for (let i = 0; i < source.length; i++) {
      const orig = rgbToLab(source[i]);
      const chroma = soft ? 0.65 : 1.55;
      const mix = (i === 0 || i === 1 || i === 8 || i === 9) ? 0.23 : 0.07;
      const ep = [
        lightness[i],
        ((1 - mix) * orig[1] + mix * accent[1]) * chroma,
        ((1 - mix) * orig[2] + mix * accent[2]) * chroma,
      ];
      out[i] = labToRgb([
        orig[0] + weight * (ep[0] - orig[0]),
        orig[1] + weight * (ep[1] - orig[1]),
        orig[2] + weight * (ep[2] - orig[2]),
      ]);
    }
    return finishPalette(p, out);
  },

  hue(p, degrees) {
    const angle = ThemeTone.clampHue(degrees);
    if (angle === 0) return p;
    const out = paletteToArray(p);
    if (p.id === DEFAULT_PALETTE_ID) {
      const rad = ((angle + 220) * Math.PI) / 180;
      const strength = Math.min(1, Math.abs(angle) / 32);
      const chroma = [0.027, 0.032, 0.068, 0.075, 0.017, 0.035, 0, 0, 0.04, 0.05, 0.021];
      for (let i = 0; i < out.length; i++) {
        if (chroma[i] === 0) continue;
        const c = strength * chroma[i];
        out[i] = labToRgb([rgbToLab(out[i])[0], c * Math.cos(rad), c * Math.sin(rad)]);
      }
    } else {
      const rad = (angle * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      for (let i = 0; i < out.length; i++) {
        const v = rgbToLab(out[i]);
        out[i] = labToRgb([v[0], v[1] * cos - v[2] * sin, v[1] * sin + v[2] * cos]);
      }
    }
    return finishPalette(p, out);
  },
});

// ---------- 12 Curated BlockGUI Palettes ----------

export const DEFAULT_PALETTE_ID = 'block';

export const SURFACE_STYLES = Object.freeze({
  square: Object.freeze({ id: 'square', label: 'Square · hairline', radiusPx: 0, flush: false }),
  flush: Object.freeze({ id: 'flush', label: 'Flush · border-only', radiusPx: 0, flush: true }),
  rounded: Object.freeze({ id: 'rounded', label: 'Rounded · classic', radiusPx: 6, flush: false }),
});

export const CHROME_FONTS = Object.freeze({
  pixel: Object.freeze({ id: 'pixel', label: 'Pixel · Silkscreen / Press Start 2P' }),
  mono: Object.freeze({ id: 'mono', label: 'Typewriter · monospace' }),
});

export const PALETTES = Object.freeze([
  Object.freeze({ id: 'block', name: 'Block Default', light: false, bg: 0xff0b0b0b, panel: 0xff151515, line: 0xff555555, accent: 0xffeeeeee, text: 0xfff1f1f1, muted: 0xffa9a9a9, warning: 0xfff4d773, error: 0xffff7b86, selected: 0xff242424, selectedBadge: 0xff303030, itemText: 0xffdbdbdb }),
  Object.freeze({ id: 'field', name: 'FIELD Green · classic', light: false, bg: 0xff090f0d, panel: 0xff111d18, line: 0xff294438, accent: 0xffc2ff61, text: 0xffeffff3, muted: 0xff9cb5a5, warning: 0xffffc15a, error: 0xffff8075, selected: 0xff20391e, selectedBadge: 0xff365527, itemText: 0xffdcece0 }),
  Object.freeze({ id: 'invisible', name: 'Invisible Slate · cyan', light: false, bg: 0xff05080a, panel: 0xff0a1014, line: 0xff425f72, accent: 0xff38b6c4, text: 0xffcfdae1, muted: 0xff8ea3b0, warning: 0xffffd23f, error: 0xffff757d, selected: 0xff10222c, selectedBadge: 0xff16303d, itemText: 0xffdce6ec }),
  Object.freeze({ id: 'agentspace', name: 'AgentSpace · spectrum', light: false, bg: 0xff05080a, panel: 0xff080d10, line: 0xff425f72, accent: 0xff2ee6a6, text: 0xffcfdae1, muted: 0xff8fa3b0, warning: 0xffffd23f, error: 0xffff6b79, selected: 0xff0f2622, selectedBadge: 0xff163530, itemText: 0xffe2ecf2 }),
  Object.freeze({ id: 'phosphor', name: 'Phosphor Green · classic', light: false, bg: 0xff050805, panel: 0xff0b120b, line: 0xff234528, accent: 0xff65ff80, text: 0xffc7ffcc, muted: 0xff83b38a, warning: 0xffffd166, error: 0xffff7a80, selected: 0xff122b18, selectedBadge: 0xff1b4225, itemText: 0xffb5f6bd }),
  Object.freeze({ id: 'amber', name: 'Amber CRT · classic', light: false, bg: 0xff100b02, panel: 0xff1b1305, line: 0xff5a4218, accent: 0xffffb000, text: 0xffffe6ae, muted: 0xffc2a269, warning: 0xffffd97a, error: 0xffff8171, selected: 0xff3d2b08, selectedBadge: 0xff59400c, itemText: 0xfff2d594 }),
  Object.freeze({ id: 'dos', name: 'DOS Blue · classic', light: false, bg: 0xff000080, panel: 0xff000060, line: 0xff5555aa, accent: 0xffffff55, text: 0xffffffff, muted: 0xffb5c4ff, warning: 0xffffff55, error: 0xffff9999, selected: 0xff1515a0, selectedBadge: 0xff2222bb, itemText: 0xffe0eaff }),
  Object.freeze({ id: 'solarized-dark', name: 'Solarized Dark · modern', light: false, bg: 0xff002b36, panel: 0xff073642, line: 0xff2c5962, accent: 0xff5bd6c6, text: 0xffdae6df, muted: 0xff9ab4b6, warning: 0xffe7bf62, error: 0xffff8580, selected: 0xff16424b, selectedBadge: 0xff245563, itemText: 0xffc7dbd9 }),
  Object.freeze({ id: 'dracula', name: 'Dracula · modern', light: false, bg: 0xff282a36, panel: 0xff21222c, line: 0xff51566c, accent: 0xffbd93f9, text: 0xfff8f8f2, muted: 0xffa8acc5, warning: 0xfff1fa8c, error: 0xffff7979, selected: 0xff44475a, selectedBadge: 0xff383b4c, itemText: 0xffe5e4f0 }),
  Object.freeze({ id: 'nord', name: 'Nord · modern', light: false, bg: 0xff2e3440, panel: 0xff242933, line: 0xff4c566a, accent: 0xff88c0d0, text: 0xffeceff4, muted: 0xffb8c2d6, warning: 0xffebcb8b, error: 0xfff199a4, selected: 0xff3b4252, selectedBadge: 0xff303644, itemText: 0xffd8dee9 }),
  Object.freeze({ id: 'catppuccin', name: 'Catppuccin Mocha · modern', light: false, bg: 0xff1e1e2e, panel: 0xff181825, line: 0xff45475a, accent: 0xffcba6f7, text: 0xffcdd6f4, muted: 0xffb0b7d1, warning: 0xfff9e2af, error: 0xfff38ba8, selected: 0xff313244, selectedBadge: 0xff404254, itemText: 0xffbac2de }),
  Object.freeze({ id: 'solarized-light', name: 'Solarized Light · modern', light: true, bg: 0xfffdf6e3, panel: 0xffeee8d5, line: 0xffb9ad91, accent: 0xff006f83, text: 0xff203f47, muted: 0xff4b666b, warning: 0xff795500, error: 0xffb12e2b, selected: 0xffd4e0d6, selectedBadge: 0xffe0e8db, itemText: 0xff31535b }),
]);

export function findPalette(id) {
  return PALETTES.find((p) => p.id === id) || PALETTES[0];
}

export function snapPercent(value) {
  const clamped = Math.max(65, Math.min(115, Number(value) || 100));
  return 65 + Math.round((clamped - 65) / 5) * 5;
}

export function resolveAppearance(raw = {}) {
  const basePalette = findPalette(raw.paletteId || DEFAULT_PALETTE_ID);
  const tone = ThemeTone.clamp(raw.tone ?? 0);
  const hue = ThemeTone.clampHue(raw.hue ?? 0);
  const palette = ThemeTone.hue(ThemeTone.apply(basePalette, tone), hue);
  const percent = snapPercent(raw.percent ?? 100);
  const isBlock = basePalette.id === DEFAULT_PALETTE_ID;
  const surface = SURFACE_STYLES[raw.surface] || (isBlock ? SURFACE_STYLES.square : SURFACE_STYLES.rounded);
  const chromeFont = CHROME_FONTS[raw.chromeFont] || CHROME_FONTS.pixel;
  const motion = raw.motion !== false;
  return {
    basePalette,
    palette,
    paletteId: basePalette.id,
    tone,
    hue,
    percent,
    surface,
    chromeFont,
    motion,
    panelFill: surface.flush ? palette.bg : palette.panel,
  };
}

export function defaultAppearanceRaw() {
  return {
    paletteId: DEFAULT_PALETTE_ID,
    tone: 0,
    hue: 0,
    percent: 100,
    surface: 'square',
    chromeFont: 'pixel',
    motion: true,
  };
}

// ---------- Spectrum (10-hue ROYGBIV + FNV-1a 64-bit) ----------

const MASK64 = (1n << 64n) - 1n;

export function fnv1a64(str) {
  let h = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(String(str || ''));
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & MASK64;
  }
  return h;
}

export const Spectrum = Object.freeze({
  RED: 0xffff4d5e,
  ORANGE: 0xffff8a3d,
  YELLOW: 0xffffd23f,
  CHARTREUSE: 0xff8ce05a,
  GREEN: 0xff2ee6a6,
  CYAN: 0xff2ed3e6,
  BLUE: 0xff4d9bff,
  INDIGO: 0xff7a6bff,
  VIOLET: 0xffb46bff,
  MAGENTA: 0xffff5fc8,
  ALL: Object.freeze([
    0xffff4d5e, 0xffff8a3d, 0xffffd23f, 0xff8ce05a, 0xff2ee6a6,
    0xff2ed3e6, 0xff4d9bff, 0xff7a6bff, 0xffb46bff, 0xffff5fc8,
  ]),
  BAR_STOPS: Object.freeze([
    0xffff4d5e, 0xffff8a3d, 0xffffd23f, 0xff2ee6a6, 0xff4d9bff, 0xff7a6bff, 0xffb46bff,
  ]),

  pick(seed) {
    const idx = Number(fnv1a64(seed) % BigInt(Spectrum.ALL.length));
    return Spectrum.ALL[idx];
  },

  adapt(color, appearance) {
    const s = appearance || resolveAppearance();
    const rotate = s.hue !== 0 && s.basePalette.id !== DEFAULT_PALETTE_ID;
    const base = rotate ? rotateHue(color, s.hue) : ((0xff000000 | (color & 0x00ffffff)) >>> 0);
    return ensureReadable(base, [s.palette.bg, s.palette.panel], !s.palette.light);
  },

  colorName(argb) {
    const r = ((argb >>> 16) & 255) / 255;
    const g = ((argb >>> 8) & 255) / 255;
    const b = (argb & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d < 1e-6) return l > 0.7 ? 'Silver' : l < 0.25 ? 'Onyx' : 'Slate';
    const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (sat < 0.18) return l > 0.7 ? 'Silver' : l < 0.25 ? 'Onyx' : 'Slate';
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 12 || h >= 345) return 'Crimson';
    if (h < 30) return 'Ember';
    if (h < 48) return 'Amber';
    if (h < 66) return 'Gold';
    if (h < 100) return 'Lime';
    if (h < 150) return 'Jade';
    if (h < 175) return 'Mint';
    if (h < 200) return 'Cyan';
    if (h < 228) return 'Cobalt';
    if (h < 255) return 'Indigo';
    if (h < 285) return 'Violet';
    if (h < 320) return 'Orchid';
    return 'Magenta';
  },
});

// ---------- Deterministic 12x12 PixelAvatar ----------

const ARCHETYPES = [
  {
    id: 'bot',
    half: ['......', '......', '......', '.ooooo', '.ohbbb', '.obbbb', 'aobbbb', 'aobbbb', '.obbbb', '.obbbb', '.ossss', '.ooooo'],
    nouns: ['Unit', 'Servo', 'Mech', 'Droid', 'Relay', 'Circuit'],
  },
  {
    id: 'blob',
    half: ['......', '......', '......', '...ooo', '..obbb', '.obhbb', '.obbbb', 'obbbbb', 'obbbbb', 'obbbbb', 'ossbbb', '.ooooo'],
    nouns: ['Gel', 'Puff', 'Mote', 'Drop', 'Jelly', 'Bloop'],
  },
  {
    id: 'ghost',
    half: ['......', '......', '...ooo', '..obbb', '.obhbb', '.obbbb', '.obbbb', '.obbbb', '.obbbb', '.obbbb', '.osbsb', '.o.o.o'],
    nouns: ['Wisp', 'Shade', 'Specter', 'Echo', 'Phantom', 'Haze'],
  },
  {
    id: 'cat',
    half: ['......', '.o....', '.oo...', '.obooo', '.obbbb', '.ohbbb', '.obbbb', 'mobbbb', '.obbbb', '.obbbb', '..osss', '...ooo'],
    nouns: ['Lynx', 'Kit', 'Ocelot', 'Mog', 'Whisker', 'Tabby'],
  },
  {
    id: 'pilot',
    half: ['......', '......', '...ooo', '..obbb', '.obhbb', '.obbbb', '.ovvvv', '.ovvvv', '.obbbb', '.osbbb', '..osss', '...ooo'],
    nouns: ['Pilot', 'Ranger', 'Vanguard', 'Cadet', 'Scout', 'Ace'],
  },
];

function avatarHash(s) {
  let h = fnv1a64(s);
  h ^= h >> 33n;
  h = (h * 0xff51afd7ed558ccdn) & MASK64;
  h ^= h >> 33n;
  return h;
}

function makeDice(seed) {
  let state = seed & MASK64;
  return {
    pick(n) {
      state = (state * 6364136223846793005n + 1442695040888963407n) & MASK64;
      return Number((state >> 33n) % BigInt(n));
    },
  };
}

export function generatePixelAvatar(id, seed = '', accentColor = null) {
  const key = `${id || ''}|${seed || ''}`;
  const accent = (0xff000000 | ((accentColor ?? Spectrum.pick(key)) & 0x00ffffff)) >>> 0;
  const archetype = ARCHETYPES[Number(avatarHash(key) % BigInt(ARCHETYPES.length))];
  const nameDice = makeDice(avatarHash('name|' + key));
  const callsign = `${Spectrum.colorName(accent)} ${archetype.nouns[nameDice.pick(archetype.nouns.length)]}`;

  const dice = makeDice(avatarHash('face|' + key));
  const half = archetype.half.map((row) => row.split(''));

  const setIfBody = (x, y, c) => {
    if (half[y][x] === 'b' || half[y][x] === 's' || half[y][x] === 'h') half[y][x] = c;
  };
  const setIfEmpty = (x, y, c) => {
    if (half[y][x] === '.') half[y][x] = c;
  };

  if (archetype.id === 'pilot') {
    half[6][2] = 'w';
  } else {
    const eye = dice.pick(5);
    if (eye === 0) half[7][3] = 'e';
    else if (eye === 1) { half[6][3] = 'e'; half[7][3] = 'e'; }
    else if (eye === 2) { half[6][2] = 'e'; half[6][3] = 'w'; half[7][2] = 'e'; half[7][3] = 'e'; }
    else if (eye === 3) { half[7][2] = 'e'; half[7][3] = 'e'; }
    else { half[6][2] = 's'; half[6][3] = 's'; half[7][2] = 'e'; half[7][3] = 'e'; }
  }

  const mouth = dice.pick(4);
  if (mouth === 1) { setIfBody(4, 9, 'm'); setIfBody(5, 9, 'm'); }
  else if (mouth === 2) { setIfBody(3, 8, 'm'); setIfBody(4, 9, 'm'); setIfBody(5, 9, 'm'); }
  else if (mouth === 3) { setIfBody(4, 9, 'm'); setIfBody(5, 9, 'm'); setIfBody(4, 10, 'w'); }

  if (dice.pick(3) === 0 && half[8][2] === 'b') half[8][2] = 'c';

  let acc = 0;
  if (archetype.id === 'bot') acc = dice.pick(4);
  else if (archetype.id === 'blob') acc = dice.pick(5);
  else if (archetype.id === 'ghost') acc = dice.pick(2) === 0 ? 5 : 0;
  else if (archetype.id === 'pilot') acc = dice.pick(2) === 0 ? 1 : 0;

  if (acc === 1) { setIfEmpty(5, 0, 'a'); setIfEmpty(5, 1, 'o'); setIfEmpty(5, 2, 'o'); }
  else if (acc === 2) { for (const [x, y] of [[1, 1], [1, 2], [2, 2], [3, 1], [3, 2], [4, 2], [5, 1], [5, 2]]) setIfEmpty(x, y, 'a'); }
  else if (acc === 3) { for (const [x, y] of [[1, 1], [1, 2], [2, 2]]) setIfEmpty(x, y, 'a'); }
  else if (acc === 4) { for (const [x, y] of [[4, 1], [5, 2], [3, 2]]) setIfEmpty(x, y, 'a'); }
  else if (acc === 5) { for (let x = 3; x < 6; x++) setIfEmpty(x, 0, 'a'); }

  const spec = Spectrum.ALL;
  const foundIdx = spec.findIndex((c) => (c & 0x00ffffff) === (accent & 0x00ffffff));
  const baseIdx = foundIdx >= 0 ? foundIdx : dice.pick(spec.length);
  const secondary = spec[(baseIdx + 3 + dice.pick(4)) % spec.length];

  const ink = 0xff05080a;
  const lum = (0.2126 * ((accent >>> 16) & 255) + 0.7152 * ((accent >>> 8) & 255) + 0.0722 * (accent & 255)) / 255;
  const eyeColor = lum > 0.42 ? ink : 0xfff4f7f9;
  const shade = mixRgb(accent, 0xff000000, 0.35);
  const highlight = mixRgb(accent, 0xffffffff, 0.45);
  const outline = mixRgb(accent, ink, 0.78);
  const visor = mixRgb(secondary, ink, 0.35);
  const cheek = mixRgb(0xffff5fc8, accent, 0.35);

  const colorMap = { b: accent, s: shade, h: highlight, o: outline, m: outline, e: eyeColor, w: 0xffffffff, a: secondary, v: visor, c: cheek };
  const pixels = new Uint32Array(144);
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      const ch = x < 6 ? half[y][x] : half[y][11 - x];
      pixels[y * 12 + x] = colorMap[ch] || 0;
    }
  }
  return { archetype: archetype.id, callsign, accentColor: accent, pixels };
}

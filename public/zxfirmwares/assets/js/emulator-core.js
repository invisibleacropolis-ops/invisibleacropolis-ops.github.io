/**
 * emulator-core.js — Clean PI32v2 / JieLi AC791N WASM Runtime Bridge.
 * Defaults to MVAVE FM-1 with SMK-37 Pro sibling board support.
 */

export const XIP_BASE = 0x02000000;
export const MAX_IMAGE = 1024 * 1024;

export const PROFILES = Object.freeze({
  fm1: Object.freeze({
    id: 'fm1',
    label: 'MVAVE FM-1',
    board: 'FM-1',
    boardId: 0,
    keyStart: 14,
    keyCount: 27,
    buttonStart: 0,
    buttonCount: 14,
    pads: 0,
    encoders: 7,
    maxAnalog: 15,
  }),
  'smk37-pro': Object.freeze({
    id: 'smk37-pro',
    label: 'M-VAVE SMK-37 Pro',
    board: 'SMK-37',
    boardId: 1,
    keyStart: 0,
    keyCount: 37,
    buttonStart: 37,
    buttonCount: 18,
    pads: 16,
    encoders: 8,
    maxAnalog: 22,
  }),
});

export function profileFor(id = 'fm1') {
  if (!Object.hasOwn(PROFILES, id)) throw new Error(`Unknown board profile: ${id}`);
  return PROFILES[id];
}

export function validateBootConfig(bytes, entry = XIP_BASE, mhz = 120, profile = 'fm1') {
  profileFor(profile);
  if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes.length > MAX_IMAGE) {
    throw new Error('Raw XIP image must be between 2 bytes and 1 MiB.');
  }
  if (!Number.isInteger(entry) || entry % 2 !== 0 || entry < XIP_BASE || entry >= XIP_BASE + bytes.length) {
    throw new Error('Entry address must be an even address inside the raw XIP image.');
  }
  if (![24, 60, 120, 240].includes(mhz)) {
    throw new Error('Virtual clock must be 24, 60, 120, or 240 MHz.');
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 4));
  if (head.startsWith('FWSC') || head.startsWith('PK\u0003\u0004') || head.startsWith('\u007fELF')) {
    throw new Error('Expected a raw XIP .bin image, not an .fwsc update container, ZIP archive, or ELF file.');
  }
  return { entry, mhz, profile };
}

export async function createEmulator(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    env: { fm1_jit_compile: () => 0 },
  });
  const e = instance.exports;
  let loaded = false;
  let config = null;

  const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');

  return {
    boot(bytes, entry = XIP_BASE, mhz = 120, profile = 'fm1') {
      const next = validateBootConfig(bytes, entry, mhz, profile);
      const target = profileFor(profile);
      const ptr = e.fm1_alloc(bytes.length);
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      e.fm1_jit(0, 0);
      e.fm1_ahead(0);
      e.fm1_boot(ptr, bytes.length, entry, mhz);
      if (e.zxf_select_board(target.boardId) !== 0 || e.fm1_board() !== target.boardId) {
        throw new Error('Runtime board profile selection failed.');
      }
      config = next;
      loaded = true;
      return this.snapshot();
    },

    profileTest(profile) {
      return e.zxf_profile_selftest(profileFor(profile).boardId) === 0;
    },

    step() {
      if (!loaded) throw new Error('Load a firmware image first.');
      e.zxf_step();
      return this.snapshot();
    },

    run() {
      if (!loaded) throw new Error('Load a firmware image first.');
      const audioFrames = e.fm1_render(256, 20000);
      e.zxf_trim_console();
      return audioFrames;
    },

    input(kind, index, value) {
      if (!loaded) throw new Error('Load a firmware image first.');
      if (!Number.isInteger(index) || !Number.isInteger(value)) throw new Error('Invalid input payload.');
      const target = profileFor(config.profile);
      if (kind === 'key' && index >= 0 && index < target.keyCount + target.buttonCount && (value === 0 || value === 1)) {
        e.fm1_key(index, value);
      } else if (kind === 'analog' && index >= 0 && index <= target.maxAnalog && value >= 0 && value <= 1023) {
        e.fm1_analog(index, value);
      } else if (kind === 'encoder' && index >= 0 && index < target.encoders && (value === -1 || value === 1)) {
        e.fm1_enc(index, value);
      } else if (kind === 'velocity' && config.profile === 'smk37-pro' && index === 0 && value >= 1000 && value <= 100000) {
        e.fm1_velocity(value);
      } else {
        throw new Error(`Input out of bounds for ${target.label}.`);
      }
    },

    snapshot() {
      if (!loaded) throw new Error('Load a firmware image first.');
      const target = profileFor(config.profile);
      const ram = Array.from({ length: 64 }, (_, i) => e.zxf_ram(0x100 + i));
      return {
        profile: config.profile,
        profileLabel: target.label,
        board: e.fm1_board() === 1 ? 'SMK-37' : 'FM-1',
        pc: hex(e.zxf_reg(16)),
        sp: hex(e.zxf_reg(17)),
        registers: Array.from({ length: 16 }, (_, i) => hex(e.zxf_reg(i))),
        instructions: String(e.zxf_insns()),
        virtualMs: e.fm1_ms(),
        halted: !!e.fm1_halted(),
        core1Fault: !!e.fm1_cpu1_fault(),
        unknownAccesses: e.zxf_unknown_count(),
        console: new TextDecoder().decode(new Uint8Array(e.memory.buffer, e.zxf_console(), e.zxf_console_len())),
        ram,
        lcdRevision: e.fm1_lcd_revision(),
        config,
      };
    },

    lcd() {
      return new Uint16Array(e.memory.buffer, e.fm1_lcd(), 240 * 240).slice();
    },
  };
}

export async function runSelfTests(wasmBytes, bringupFixture) {
  const results = [];
  for (const profileId of Object.keys(PROFILES)) {
    const target = profileFor(profileId);
    const m = await createEmulator(wasmBytes);
    const check = (name, ok) => {
      results.push({ name: `${target.label} · ${name}`, passed: !!ok });
      if (!ok) throw new Error(`Self-test failed: ${target.label} · ${name}`);
    };

    check('Boots runtime with board profile', m.boot(bringupFixture, XIP_BASE, 120, profileId).board === target.board);
    for (let i = 0; i < 40; i++) m.step();
    let s = m.snapshot();
    check('Executes PI32 fixture and writes DBG_MSG ("ZXOS")', s.console === 'ZXOS');
    check('Writes SRAM counter at 0x01c00100', s.ram.slice(0, 4).some((v) => v !== 0));
    const before = BigInt(s.instructions);
    m.run();
    s = m.snapshot();
    check('Dual-core scheduler advances CPU0', BigInt(s.instructions) > before && !s.halted);
    check('Clean reset zeroes instruction counter', m.boot(bringupFixture, XIP_BASE, 120, profileId).instructions === '0');
    check('Board-specific key & analog routing', m.profileTest(profileId));
  }
  return results;
}

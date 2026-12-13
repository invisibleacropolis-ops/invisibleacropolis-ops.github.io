/**
 * emulator-worker.js — Isolated Web Worker for fm1-web.wasm execution.
 */
import { createEmulator, runSelfTests } from './emulator-core.js';

let machine = null;
let running = false;
let timer = null;
let lastPost = 0;
let lcdRevision = -1;
let audioFrames = 0;

const wasmPromise = fetch(new URL('../generated/fm1-web.wasm', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`Emulator WASM unavailable (HTTP ${r.status})`);
  return r.arrayBuffer();
});

const fetchFixture = (name) =>
  fetch(new URL(`../generated/${name}`, import.meta.url))
    .then((r) => {
      if (!r.ok) throw new Error(`Fixture ${name} unavailable (HTTP ${r.status})`);
      return r.arrayBuffer();
    })
    .then((buf) => new Uint8Array(buf));

function postSnapshot() {
  const state = machine.snapshot();
  state.running = running;
  state.audioFrames = audioFrames;
  const msg = { type: 'state', state };
  if (state.lcdRevision !== lcdRevision) {
    lcdRevision = state.lcdRevision;
    msg.lcd = machine.lcd();
  }
  postMessage(msg);
}

function pauseLoop() {
  running = false;
  clearTimeout(timer);
  timer = null;
}

function tick() {
  if (!running) return;
  try {
    const deadline = performance.now() + 6;
    for (let i = 0; i < 16; i++) {
      audioFrames += machine.run();
      const s = machine.snapshot();
      if (s.halted || s.core1Fault) {
        pauseLoop();
        break;
      }
      if (performance.now() >= deadline) break;
    }
    if (!running || performance.now() - lastPost > 120) {
      lastPost = performance.now();
      postSnapshot();
    }
    if (running) timer = setTimeout(tick, 0);
  } catch (err) {
    pauseLoop();
    postMessage({ type: 'error', message: err.message });
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      pauseLoop();
      machine = await createEmulator(await wasmPromise);
      const bytes = data.bytes ? new Uint8Array(data.bytes) : await fetchFixture(data.fixture || 'os-bringup.bin');
      machine.boot(bytes, data.entry, data.mhz, data.profile);
      lcdRevision = -1;
      audioFrames = 0;
      postSnapshot();
    } else if (data.type === 'run') {
      if (!machine) throw new Error('Load a firmware image first.');
      if (!running) {
        running = true;
        tick();
      }
    } else if (data.type === 'pause') {
      pauseLoop();
      if (machine) postSnapshot();
    } else if (data.type === 'step') {
      pauseLoop();
      if (!machine) throw new Error('Load a firmware image first.');
      machine.step();
      postSnapshot();
    } else if (data.type === 'input') {
      if (!machine) throw new Error('Load a firmware image first.');
      machine.input(data.kind, data.index, data.value);
      postMessage({ type: 'input', kind: data.kind, index: data.index, value: data.value });
      if (!running) postSnapshot();
    } else if (data.type === 'tests') {
      const results = await runSelfTests(await wasmPromise, await fetchFixture('os-bringup.bin'));
      postMessage({ type: 'tests', results });
    }
  } catch (err) {
    pauseLoop();
    postMessage({ type: 'error', message: err.message });
  }
};

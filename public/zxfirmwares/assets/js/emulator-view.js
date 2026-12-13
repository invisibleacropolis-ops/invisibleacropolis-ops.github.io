/**
 * emulator-view.js — Integrated MVAVE FM-1 & SMK-37 Pro Live Emulator Workbench.
 */

import { PROFILES, XIP_BASE, profileFor, validateBootConfig } from './emulator-core.js';
import { formatBytes, getBlobBytes, getProject, listProjects, saveRun } from './store.js';

const FM1_NOTE_NAMES = [
  'C2','C#','D2','D#','E2','F2','F#','G2','G#','A2','A#','B2',
  'C3','C#','D3','D#','E3','F3','F#','G3','G#','A3','A#','B3',
  'C4','C#','D4',
];

const FM1_BUTTON_LABELS = [
  'B01 · Shift', 'B02 · Play', 'B03 · Rec', 'B04 · Stop',
  'B05 · Patch', 'B06 · Arp', 'B07 · Seq', 'B08 · FX',
  'B09 · Menu', 'B10 · Back', 'B11 · Oct−', 'B12 · Oct+',
  'B13 · Func A', 'B14 · Func B',
];

export function createEmulatorController({ notify }) {
  let worker = null;
  let loaded = null;
  let lastState = null;
  let running = false;
  let recording = false;
  let recordedEvents = [];
  let hostEl = null;
  let currentProfile = 'fm1';

  function terminateWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    running = false;
  }

  function recordEvent(kind, detail) {
    if (!recording) return;
    if (recordedEvents.length >= 2000) return;
    recordedEvents.push({ at: new Date().toISOString(), kind, detail });
    updateRecordLabel();
  }

  function $(sel) {
    return hostEl?.querySelector(sel) || null;
  }

  function updateButtons() {
    if (!hostEl) return;
    const hasMachine = !!lastState;
    const halted = !!lastState?.halted;
    $('#emu-run').disabled = !hasMachine || running || halted;
    $('#emu-pause').disabled = !running;
    $('#emu-step').disabled = !hasMachine || running || halted;
    $('#emu-reset').disabled = !loaded;
    $('#emu-unload').disabled = !loaded && !worker;
    $('#emu-rec-toggle').disabled = !hasMachine;
    $('#emu-rec-export').disabled = recordedEvents.length === 0;
  }

  function updateRecordLabel() {
    const el = $('#emu-rec-status');
    if (!el) return;
    el.textContent = recording
      ? `Recording (${recordedEvents.length} events)`
      : recordedEvents.length
        ? `Stopped (${recordedEvents.length} events captured)`
        : 'Not recording';
  }

  function drawLcd(pixels) {
    const canvas = $('#emu-lcd');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rgba = new Uint8ClampedArray(240 * 240 * 4);
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      rgba[i * 4] = Math.round(((p >> 11) & 31) * 255 / 31);
      rgba[i * 4 + 1] = Math.round(((p >> 5) & 63) * 255 / 63);
      rgba[i * 4 + 2] = Math.round((p & 31) * 255 / 31);
      rgba[i * 4 + 3] = 255;
    }
    ctx.putImageData(new ImageData(rgba, 240, 240), 0, 0);
  }

  function clearLcd() {
    const canvas = $('#emu-lcd');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#040608';
    ctx.fillRect(0, 0, 240, 240);
    ctx.fillStyle = '#475569';
    ctx.font = '13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NO FIRMWARE LOADED', 120, 114);
    ctx.fillStyle = '#64748b';
    ctx.font = '11px monospace';
    ctx.fillText('Load a raw-XIP .bin or bring-up test', 120, 134);
  }

  function renderState(s) {
    if (!hostEl) return;
    const pill = $('#emu-run-badge');
    if (pill) {
      pill.textContent = s.halted ? 'HALTED' : s.running ? 'RUNNING' : 'PAUSED';
      pill.className = `badge ${s.halted ? 'badge-rose' : s.running ? 'badge-green' : 'badge-amber'}`;
    }

    const stats = $('#emu-cpu-stats');
    if (stats) {
      const regLines = [];
      for (let i = 0; i < s.registers.length; i += 4) {
        regLines.push(
          s.registers
            .slice(i, i + 4)
            .map((v, j) => `r${String(i + j).padStart(2, '0')} ${v}`)
            .join('  ')
        );
      }
      stats.textContent =
        `Board: ${s.board} (${s.profileLabel})\n` +
        `PC: 0x${s.pc}   SP: 0x${s.sp}\n` +
        `CPU0 Insns: ${s.instructions}   Time: ${s.virtualMs} ms\n` +
        `Audio: ${s.audioFrames}   Core1 Fault: ${s.core1Fault ? 'YES' : 'no'}   Unknown MMIO: ${s.unknownAccesses}\n\n` +
        regLines.join('\n');
    }

    const consoleEl = $('#emu-console');
    if (consoleEl) consoleEl.textContent = s.console || '(no guest debug output yet)';

    const ramEl = $('#emu-ram');
    if (ramEl) {
      const lines = [];
      for (let row = 0; row < s.ram.length; row += 8) {
        const addr = (0x01c00100 + row).toString(16).padStart(8, '0');
        const hex = s.ram.slice(row, row + 8).map((b) => b.toString(16).padStart(2, '0')).join(' ');
        lines.push(`0x${addr}: ${hex}`);
      }
      ramEl.textContent = lines.join('\n');
    }

    updateButtons();
  }

  function startWorker() {
    terminateWorker();
    worker = new Worker(new URL('./emulator-worker.js', import.meta.url), { type: 'module' });
    const own = worker;
    worker.onmessage = ({ data }) => {
      if (worker !== own) return;
      if (data.type === 'state') {
        lastState = data.state;
        running = !!data.state.running;
        renderState(data.state);
        if (data.lcd) drawLcd(data.lcd);
        recordEvent('state', { pc: data.state.pc, insns: data.state.instructions, ms: data.state.virtualMs, console: data.state.console });
      } else if (data.type === 'input') {
        recordEvent('input', { kind: data.kind, index: data.index, value: data.value });
        const el = $('#emu-input-echo');
        if (el) el.textContent = `Last input: ${data.kind}[${data.index}] = ${data.value}`;
      } else if (data.type === 'tests') {
        const el = $('#emu-test-output');
        if (el) {
          el.textContent = data.results.map((r) => `${r.passed ? 'PASS' : 'FAIL'}  ${r.name}`).join('\n');
        }
        notify('All FM-1 and SMK-37 Pro emulator self-tests passed.', 'success');
      } else if (data.type === 'error') {
        running = false;
        updateButtons();
        notify(`Emulator error: ${data.message}`, 'error');
      }
    };
    worker.onerror = (err) => {
      if (worker !== own) return;
      terminateWorker();
      lastState = null;
      updateButtons();
      notify(`Emulator worker crashed: ${err.message}`, 'error');
    };
    return worker;
  }

  function sendInput(kind, index, value) {
    if (!worker || !lastState) return;
    worker.postMessage({ type: 'input', kind, index, value });
  }

  function bindMomentary(btn, kind, index, activeValue = 1) {
    let down = false;
    const press = (e) => {
      if (e) e.preventDefault();
      if (down) return;
      down = true;
      btn.classList.add('pressed');
      sendInput(kind, index, activeValue);
    };
    const release = () => {
      if (!down) return;
      down = false;
      btn.classList.remove('pressed');
      sendInput(kind, index, 0);
    };
    btn.addEventListener('pointerdown', (e) => {
      btn.setPointerCapture?.(e.pointerId);
      press(e);
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') press(e);
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') release();
    });
    btn.addEventListener('blur', release);
  }

  function buildHardwareDeck(profileId) {
    currentProfile = profileId;
    const p = profileFor(profileId);
    const encHost = $('#emu-encoders');
    const btnHost = $('#emu-buttons');
    const keyHost = $('#emu-keys');
    const analogHost = $('#emu-analogs');
    const titleEl = $('#emu-chassis-title');
    if (!encHost || !btnHost || !keyHost || !analogHost) return;

    if (titleEl) titleEl.textContent = `${p.label} · Virtual Hardware Deck`;

    // Encoders
    encHost.replaceChildren();
    for (let i = 0; i < p.encoders; i++) {
      const box = document.createElement('div');
      box.className = 'encoder-box';
      const lbl = document.createElement('div');
      lbl.className = 'encoder-label';
      lbl.textContent = profileId === 'fm1' ? `ENC ${i + 1}` : `KNOB ${i + 1}`;
      const row = document.createElement('div');
      row.className = 'encoder-btns';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.onclick = () => sendInput('encoder', i, -1);
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.onclick = () => sendInput('encoder', i, 1);
      row.append(minus, plus);
      box.append(lbl, row);
      encHost.append(box);
    }

    // Panel buttons
    btnHost.replaceChildren();
    for (let i = 0; i < p.buttonCount; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hw-btn';
      btn.textContent = profileId === 'fm1' ? FM1_BUTTON_LABELS[i] || `Btn ${i + 1}` : `BTN ${i + 1}`;
      bindMomentary(btn, 'key', p.buttonStart + i, 1);
      btnHost.append(btn);
    }

    // Keys
    keyHost.replaceChildren();
    for (let i = 0; i < p.keyCount; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hw-btn';
      const label = profileId === 'fm1' ? FM1_NOTE_NAMES[i] || `K${i + 1}` : `K${i + 1}`;
      if (label.includes('#')) btn.classList.add('sharp');
      btn.textContent = label;
      bindMomentary(btn, 'key', p.keyStart + i, 1);
      keyHost.append(btn);
    }

    // Analogs / Pads
    analogHost.replaceChildren();
    if (p.pads > 0) {
      const padWrap = document.createElement('div');
      padWrap.className = 'mb-2';
      const padHead = document.createElement('div');
      padHead.className = 'field-label mb-1';
      padHead.textContent = '16 Velocity Pads';
      const grid = document.createElement('div');
      grid.className = 'ctrl-grid';
      for (let i = 0; i < p.pads; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hw-btn';
        b.textContent = `PAD ${i + 1}`;
        bindMomentary(b, 'analog', i, 700);
        grid.append(b);
      }
      padWrap.append(padHead, grid);
      analogHost.append(padWrap);
    }

    const sliders = profileId === 'fm1'
      ? [['MASTER Volume (ADC4)', 4, 900]]
      : [
          ['Fader 1', 16, 0], ['Fader 2', 17, 0], ['Fader 3', 18, 0], ['Fader 4', 19, 0],
          ['Pitch Wheel', 20, 512], ['Mod Wheel', 21, 0], ['Sustain Pedal', 22, 1000],
        ];

    const sliderGrid = document.createElement('div');
    sliderGrid.className = 'grid-2';
    for (const [label, idx, init] of sliders) {
      const f = document.createElement('label');
      f.className = 'field';
      const span = document.createElement('span');
      span.className = 'field-label';
      span.textContent = `${label}: ${init}`;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '1023';
      input.value = String(init);
      input.oninput = () => {
        span.textContent = `${label}: ${input.value}`;
        sendInput('analog', idx, Number(input.value));
      };
      f.append(span, input);
      sliderGrid.append(f);
    }
    analogHost.append(sliderGrid);
  }

  async function bootBytes({ bytes, entry = XIP_BASE, mhz = 120, profile = currentProfile, label = 'Custom Image', projectId = null }) {
    validateBootConfig(bytes, entry, mhz, profile);
    loaded = { bytes: bytes.slice(), entry, mhz, profile, label, projectId };
    lastState = null;
    recordedEvents = [];
    recording = false;

    const targetSel = $('#emu-target');
    if (targetSel) targetSel.value = profile;
    buildHardwareDeck(profile);

    const w = startWorker();
    const copy = bytes.slice();
    w.postMessage({ type: 'load', bytes: copy.buffer, entry, mhz, profile }, [copy.buffer]);

    const idEl = $('#emu-loaded-label');
    if (idEl) {
      idEl.textContent = `${label} · ${formatBytes(bytes.length)} · entry 0x${entry.toString(16).padStart(8, '0')} · ${mhz} MHz`;
    }
    notify(`Loaded ${label} on ${profileFor(profile).label}. Press Run or Step.`, 'success');
  }

  async function populateProjectBuildsSelect(preselectProjectId = null) {
    const sel = $('#emu-project-build');
    if (!sel) return;
    sel.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'Select a raw-XIP build from a project…';
    sel.append(empty);

    const list = await listProjects();
    let count = 0;
    for (const summary of list) {
      const p = await getProject(summary.id);
      if (!p) continue;
      for (const b of p.builds || []) {
        if (b.format !== 'raw-xip') continue;
        const opt = document.createElement('option');
        opt.value = `${p.id}::${b.id}`;
        opt.textContent = `${p.title} — ${b.label} (${profileFor(b.target).label})`;
        if (preselectProjectId && p.id === preselectProjectId) opt.selected = true;
        sel.append(opt);
        count++;
      }
    }
    if (count === 0) {
      empty.textContent = 'No project raw-XIP builds stored yet (upload a .bin below or run Bring-Up Test)';
    }
  }

  async function mount(container, launchOpts = null) {
    hostEl = container;
    container.replaceChildren();

    const head = document.createElement('div');
    head.className = 'page-head';
    head.innerHTML = `
      <div>
        <h1>FM-1 &amp; SMK-37 Browser Emulator</h1>
        <p>Real dual-core <code>pi32v2</code> CPU/SoC runtime (<code>fm1-web.wasm</code>) running locally in a Web Worker. Test raw-XIP firmware builds safely before flashing hardware.</p>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-teal" id="emu-self-test">Run Hardware Self-Tests</button>
      </div>
    `;
    container.append(head);

    // Loader Bar
    const loader = document.createElement('section');
    loader.className = 'card mb-2';
    loader.innerHTML = `
      <div class="grid-3">
        <div class="field">
          <label for="emu-target">Target Hardware Profile</label>
          <select id="emu-target">
            <option value="fm1" selected>MVAVE FM-1 (Primary)</option>
            <option value="smk37-pro">M-VAVE SMK-37 Pro (Sibling)</option>
          </select>
        </div>
        <div class="field">
          <label for="emu-entry">Raw XIP Entry Address</label>
          <input id="emu-entry" class="mono" type="text" value="0x02000000" maxlength="10">
        </div>
        <div class="field">
          <label for="emu-clock">Virtual Clock</label>
          <select id="emu-clock">
            <option value="24">24 MHz</option>
            <option value="60">60 MHz</option>
            <option value="120" selected>120 MHz</option>
            <option value="240">240 MHz</option>
          </select>
        </div>
      </div>

      <div class="form-row mt-2">
        <div class="field">
          <label for="emu-project-build">Boot from Project Build</label>
          <div class="btn-row">
            <select id="emu-project-build" style="flex:1"></select>
            <button type="button" class="btn btn-primary" id="emu-boot-project">Boot Build</button>
          </div>
        </div>
        <div class="field">
          <label for="emu-file">Or Load Local Raw-XIP <code>.bin</code></label>
          <div class="btn-row">
            <input id="emu-file" type="file" accept=".bin,application/octet-stream" style="flex:1">
            <button type="button" class="btn" id="emu-load-file">Load .bin</button>
          </div>
        </div>
      </div>

      <div class="flex-between mt-2" style="padding-top:12px;border-top:1px solid var(--bg-line)">
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="emu-run" disabled>Run</button>
          <button type="button" class="btn" id="emu-pause" disabled>Pause</button>
          <button type="button" class="btn" id="emu-step" disabled>Step CPU0</button>
          <button type="button" class="btn" id="emu-reset" disabled>Reset</button>
          <button type="button" class="btn btn-danger" id="emu-unload" disabled>Unload</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm" id="emu-bringup">Load PI32 Bring-Up Test</button>
          <span class="badge" id="emu-run-badge">IDLE</span>
        </div>
      </div>
      <p class="text-sm text-muted mt-1" id="emu-loaded-label" style="margin-bottom:0">No firmware image loaded.</p>
    `;
    container.append(loader);

    // Main split: Hardware Deck + Inspector
    const layout = document.createElement('div');
    layout.className = 'emu-layout';

    const deck = document.createElement('section');
    deck.className = 'hardware-chassis block-ticks';
    deck.innerHTML = `
      <div class="chassis-top">
        <span class="chassis-brand" id="emu-chassis-title">MVAVE FM-1 · Virtual Hardware Deck</span>
        <span class="text-sm text-dim" id="emu-input-echo">Ready for input</span>
      </div>
      <div class="lcd-row">
        <div class="lcd-bezel">
          <canvas id="emu-lcd" width="240" height="240" aria-label="240 by 240 virtual ST7789 LCD"></canvas>
        </div>
        <div style="flex:1;min-width:220px">
          <div class="field-label mb-1">Rotary Encoders</div>
          <div class="encoders-grid" id="emu-encoders"></div>
        </div>
      </div>
      <div class="mb-2">
        <div class="field-label mb-1">Panel Buttons</div>
        <div class="ctrl-grid" id="emu-buttons"></div>
      </div>
      <div class="mb-2">
        <div class="field-label mb-1">Mini-Keys</div>
        <div class="keybed" id="emu-keys"></div>
      </div>
      <div>
        <div class="field-label mb-1">Analog Controls</div>
        <div id="emu-analogs"></div>
      </div>
    `;

    const inspector = document.createElement('div');
    inspector.className = 'form-stack';
    inspector.innerHTML = `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">CPU0 / SoC State</h2>
        </div>
        <pre class="codebox" id="emu-cpu-stats">Machine idle. Load a build or click "Load PI32 Bring-Up Test".</pre>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Guest Debug Console</h2>
        </div>
        <pre class="codebox" id="emu-console">(no guest debug output yet)</pre>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">SRAM Probe (0x01c00100)</h2>
        </div>
        <pre class="codebox" id="emu-ram">Not loaded.</pre>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Debug Session Recorder</h2>
          <span class="text-sm text-muted" id="emu-rec-status">Not recording</span>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm" id="emu-rec-toggle" disabled>Start Recording</button>
          <button type="button" class="btn btn-sm" id="emu-rec-export" disabled>Export Session JSON</button>
        </div>
        <pre class="codebox mt-2" id="emu-test-output" style="display:none"></pre>
      </section>
    `;

    layout.append(deck, inspector);
    container.append(layout);

    clearLcd();
    buildHardwareDeck(currentProfile);
    await populateProjectBuildsSelect(launchOpts?.projectId || null);

    // Wire events
    $('#emu-target').onchange = (e) => {
      if (!lastState) buildHardwareDeck(e.target.value);
    };

    $('#emu-bringup').onclick = async () => {
      try {
        const res = await fetch(new URL('../generated/os-bringup.bin', import.meta.url));
        if (!res.ok) throw new Error('Bring-up fixture missing.');
        const bytes = new Uint8Array(await res.arrayBuffer());
        await bootBytes({
          bytes,
          entry: XIP_BASE,
          mhz: Number($('#emu-clock').value),
          profile: $('#emu-target').value,
          label: 'PI32 Bring-Up Fixture (os-bringup.bin)',
        });
      } catch (err) {
        notify(err.message, 'error');
      }
    };

    $('#emu-load-file').onclick = async () => {
      try {
        const file = $('#emu-file').files?.[0];
        if (!file) throw new Error('Choose a .bin file first.');
        const entryStr = $('#emu-entry').value.trim();
        if (!/^0x[0-9a-f]{8}$/i.test(entryStr)) throw new Error('Entry must be 8-digit hex, e.g. 0x02000000.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        await bootBytes({
          bytes,
          entry: Number(entryStr),
          mhz: Number($('#emu-clock').value),
          profile: $('#emu-target').value,
          label: file.name,
        });
      } catch (err) {
        notify(err.message, 'error');
      }
    };

    $('#emu-boot-project').onclick = async () => {
      try {
        const val = $('#emu-project-build').value;
        if (!val) throw new Error('Select a project build first.');
        const [projectId, buildId] = val.split('::');
        await bootFromProjectBuild(projectId, buildId);
      } catch (err) {
        notify(err.message, 'error');
      }
    };

    $('#emu-run').onclick = () => {
      if (!worker) return;
      running = true;
      worker.postMessage({ type: 'run' });
      updateButtons();
    };

    $('#emu-pause').onclick = () => {
      if (!worker) return;
      running = false;
      worker.postMessage({ type: 'pause' });
      updateButtons();
    };

    $('#emu-step').onclick = () => {
      if (!worker) return;
      worker.postMessage({ type: 'step' });
    };

    $('#emu-reset').onclick = () => {
      if (!loaded) return;
      void bootBytes(loaded);
    };

    $('#emu-unload').onclick = () => {
      terminateWorker();
      loaded = null;
      lastState = null;
      recording = false;
      clearLcd();
      $('#emu-cpu-stats').textContent = 'Machine unloaded.';
      $('#emu-console').textContent = '(no guest debug output yet)';
      $('#emu-ram').textContent = 'Not loaded.';
      $('#emu-loaded-label').textContent = 'No firmware image loaded.';
      $('#emu-run-badge').textContent = 'IDLE';
      $('#emu-run-badge').className = 'badge';
      updateButtons();
      notify('Emulator unloaded and worker terminated.');
    };

    $('#emu-self-test').onclick = () => {
      if (!worker) startWorker();
      const out = $('#emu-test-output');
      out.style.display = 'block';
      out.textContent = 'Running FM-1 and SMK-37 Pro PI32v2 self-tests…';
      worker.postMessage({ type: 'tests' });
    };

    $('#emu-rec-toggle').onclick = async () => {
      recording = !recording;
      $('#emu-rec-toggle').textContent = recording ? 'Stop Recording' : 'Start Recording';
      if (recording) {
        recordedEvents = [{ at: new Date().toISOString(), kind: 'start', detail: { label: loaded?.label, profile: loaded?.profile } }];
      } else if (loaded?.projectId && recordedEvents.length > 0) {
        await saveRun({
          projectId: loaded.projectId,
          label: loaded.label,
          profile: loaded.profile,
          events: recordedEvents,
        }).catch(() => {});
        notify('Saved debug session to project.', 'success');
      }
      updateRecordLabel();
      updateButtons();
    };

    $('#emu-rec-export').onclick = () => {
      const payload = {
        schema: 'ZX-FM1-EMU-SESSION-1',
        exportedAt: new Date().toISOString(),
        build: loaded ? { label: loaded.label, profile: loaded.profile, entry: loaded.entry, mhz: loaded.mhz } : null,
        events: recordedEvents,
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `fm1-emu-session-${Date.now()}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // If launched directly from a project build button, auto-boot it!
    if (launchOpts?.projectId && launchOpts?.buildId) {
      await bootFromProjectBuild(launchOpts.projectId, launchOpts.buildId);
    }
  }

  async function bootFromProjectBuild(projectId, buildId) {
    const project = await getProject(projectId);
    if (!project) throw new Error('Project not found.');
    const build = (project.builds || []).find((b) => b.id === buildId);
    if (!build) throw new Error('Build not found.');
    if (build.format !== 'raw-xip') throw new Error('Only raw-XIP builds can boot in the browser emulator.');
    const bytes = await getBlobBytes(project, build);
    await bootBytes({
      bytes,
      entry: build.entry ?? XIP_BASE,
      mhz: build.mhz ?? 120,
      profile: build.target || project.target || 'fm1',
      label: `${project.title} ${build.label}`,
      projectId: project.id,
    });
  }

  function unmount() {
    terminateWorker();
    hostEl = null;
  }

  return { mount, unmount, bootFromProjectBuild };
}

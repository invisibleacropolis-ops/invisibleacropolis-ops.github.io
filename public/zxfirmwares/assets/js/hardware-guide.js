/**
 * hardware-guide.js — Verified MVAVE FM-1 & JieLi AC791N Hardware Reference.
 */

const FLASH_REGIONS = [
  {
    id: 'boot',
    label: 'Boot / XIP App',
    range: '0x00000 – 0xBFFFF',
    size: '768 KiB',
    pct: 75,
    color: '#38bdf8',
    risk: 'Protected Boot Head',
    desc: 'MaskROM (WL82 UBOOT1.00) loads the second-stage bootloader and main XIP custom OS payload from lower SPI NOR flash. Code executes in place through the hardware instruction cache mapped at virtual address 0x02000000.',
  },
  {
    id: 'vm',
    label: 'VM / BLE',
    range: '0xC0000 – 0xC0FFF',
    size: '4 KiB',
    pct: 4,
    color: '#f59e0b',
    risk: 'Caution',
    desc: 'JieLi SDK Virtual Machine key-value area and Bluetooth pairing metadata. Back up before modifying adjacent sectors.',
  },
  {
    id: 'btif',
    label: 'BTIF / TRIM',
    range: '0xC1000 – 0xC1FFF',
    size: '4 KiB',
    pct: 5,
    color: '#fb7185',
    risk: 'CRITICAL — NEVER ERASE',
    desc: 'Factory-calibrated constants unique to each physical unit (ADC/voltage trims, radio/BT MAC calibration, control curves). Cannot be regenerated if erased. Always enforce a hard-coded flash-driver deny-list here.',
  },
  {
    id: 'jlfs',
    label: 'User / Presets',
    range: '0xC2000 – 0xEFFFF',
    size: '184 KiB',
    pct: 12,
    color: '#2dd4bf',
    risk: 'Board-Specific Offsets',
    desc: 'Stock presets, patches, and user data (note: FM-1 and SMK-37 Pro use different save offsets — never assume FM-1 save addresses are safe on SMK-37 Pro or vice versa).',
  },
  {
    id: 'safe',
    label: 'Upper Staging',
    range: '0xF0000 – 0xFFFFF',
    size: '64 KiB',
    pct: 4,
    color: '#34d399',
    risk: 'Verify on Target',
    desc: 'Upper flash tail often used by recovery utilities to mirror calibration sectors before major firmware transitions. Always verify against a full 1 MiB raw flash dump of your exact unit first.',
  },
];

export function renderHardwareGuide(container) {
  container.replaceChildren();

  const head = document.createElement('div');
  head.className = 'page-head';
  head.innerHTML = `
    <div>
      <h1>MVAVE FM-1 Hardware Guide</h1>
      <p>Verified architecture, flash safety rules, and toolchain reference for custom bare-metal &amp; RTOS firmware on the JieLi AC791N / <code>pi32v2</code> platform.</p>
    </div>
    <span class="badge badge-amber">Primary Target: MVAVE FM-1</span>
  `;
  container.append(head);

  // Core specs grid
  const specs = document.createElement('div');
  specs.className = 'grid-3';
  const specCards = [
    ['SoC & CPU', 'JieLi AC791N (WL82)', 'Dual-core 32-bit pi32v2 RISC (Blackfin-inspired ISA) with hardware FPU and DSP saturating MACs. Typically clocked at 240 MHz (rated up to 320 MHz).'],
    ['Memory & Flash', '1 MiB Single-Bank SPI NOR', 'Execute-in-place (XIP) at 0x02000000 over SFC + fast internal SRAM for DMA/DSP hot loops + integrated SiP SDRAM (2–8 MB variant dependent).'],
    ['Audio & Display', 'CS4344 DAC · 240×240 LCD', 'Cirrus Logic CS4344 24-bit Delta-Sigma DAC over I2S DMA (48 kHz stereo) + 1.54" ST7789-class SPI color TFT display (RGB565).'],
  ];
  for (const [eyebrow, title, text] of specCards) {
    const c = document.createElement('section');
    c.className = 'card';
    c.innerHTML = `<span class="badge badge-teal">${eyebrow}</span><h3 class="mt-1 mb-1">${title}</h3><p class="card-muted" style="margin:0">${text}</p>`;
    specs.append(c);
  }
  container.append(specs);

  // Interactive 1 MiB Flash Map
  const flashCard = document.createElement('section');
  flashCard.className = 'card mt-3';
  flashCard.innerHTML = `
    <div class="card-header">
      <h2 class="card-title">1 MiB SPI NOR Flash Map &amp; Safety Boundaries</h2>
      <span class="badge badge-rose">Single-Bank · No Hardware A/B Fallback</span>
    </div>
    <p class="card-muted" style="margin:0">Click any flash region below to inspect its role and safety requirements before writing a flash driver or flashing hardware.</p>
  `;

  const bar = document.createElement('div');
  bar.className = 'flash-bar';
  const legend = document.createElement('div');
  legend.className = 'flash-legend';
  const detail = document.createElement('div');
  detail.className = 'feed-item';

  function selectRegion(region) {
    bar.querySelectorAll('.flash-seg').forEach((b) => b.classList.toggle('active', b.dataset.id === region.id));
    legend.querySelectorAll('.flash-pill').forEach((b) => b.classList.toggle('active', b.dataset.id === region.id));
    detail.innerHTML = `
      <div class="feed-item-head">
        <span class="feed-item-title">${region.label} <code class="mono" style="margin-left:8px;color:var(--spec-cyan)">${region.range}</code></span>
        <span class="badge ${region.id === 'btif' ? 'badge-rose' : 'badge-amber'}">${region.size} · ${region.risk}</span>
      </div>
      <p class="feed-item-body">${region.desc}</p>
    `;
  }

  for (const r of FLASH_REGIONS) {
    const seg = document.createElement('button');
    seg.type = 'button';
    seg.className = 'flash-seg';
    seg.dataset.id = r.id;
    seg.style.flex = `${r.pct} 0 0`;
    seg.style.background = r.color;
    seg.textContent = r.pct >= 12 ? r.label : '';
    seg.setAttribute('aria-label', `${r.label} (${r.range})`);
    seg.title = `${r.label} (${r.range})`;
    seg.onclick = () => selectRegion(r);
    bar.append(seg);

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'flash-pill';
    pill.dataset.id = r.id;
    pill.innerHTML = `<span class="flash-swatch" style="background:${r.color}"></span><span>${r.label}</span><code class="mono text-dim" style="font-size:0.74rem">${r.range.split(' ')[0]}</code>`;
    pill.onclick = () => selectRegion(r);
    legend.append(pill);
  }
  flashCard.append(bar, legend, detail);
  selectRegion(FLASH_REGIONS[2]);
  container.append(flashCard);

  // FM-1 vs SMK-37 Pro comparison + Safety rules
  const row = document.createElement('div');
  row.className = 'grid-2 mt-3';

  const matrix = document.createElement('section');
  matrix.className = 'card';
  matrix.innerHTML = `
    <h2 class="card-title mb-2">FM-1 vs SMK-37 Pro Compatibility</h2>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Dimension</th><th>MVAVE FM-1</th><th>SMK-37 Pro</th></tr></thead>
        <tbody>
          <tr><td>Core Silicon</td><td>JieLi AC791N (pi32v2)</td><td>JieLi AC791N (pi32v2)</td></tr>
          <tr><td>Control Surface</td><td>27 keys, 14 buttons, 7 encoders, MASTER pot</td><td>37 keys, 18 buttons, 16 pads, 8 encoders, 4 faders, wheels</td></tr>
          <tr><td>Binary Compatibility</td><td colspan="2"><span class="badge badge-rose">NOT cross-flashable without HAL port</span></td></tr>
          <tr><td>Emulator Profile</td><td><code>fm1</code> (boardId 0)</td><td><code>smk37-pro</code> (boardId 1)</td></tr>
        </tbody>
      </table>
    </div>
  `;

  const rules = document.createElement('section');
  rules.className = 'card';
  rules.innerHTML = `
    <h2 class="card-title mb-2">Golden Rules for Custom OS Development</h2>
    <div class="feed-list">
      <div class="feed-item">
        <div class="feed-item-title">1. Iterate in the Browser Emulator &amp; SRAM First</div>
        <p class="feed-item-body">Boot raw-XIP builds in the built-in <code>fm1-web.wasm</code> emulator or RAM-load via <code>jl-uboot-tool</code> before touching SPI NOR flash.</p>
      </div>
      <div class="feed-item">
        <div class="feed-item-title">2. Always Dump Full 1 MiB Flash First</div>
        <p class="feed-item-body">Take a byte-exact 1,048,576-byte backup starting at <code>0x00000</code> from each physical unit so factory <code>BTIF</code>/<code>USRTRIM</code> calibration can never be lost.</p>
      </div>
      <div class="feed-item">
        <div class="feed-item-title">3. Hard-Code Flash Deny-Lists</div>
        <p class="feed-item-body">Block erase/write calls to bootloader lower sectors and <code>0xC0000–0xC1FFF</code> inside your OS storage driver, and verify target model headers in every <code>.fwsc</code> package.</p>
      </div>
    </div>
  `;

  row.append(matrix, rules);
  container.append(row);

  // Toolchain quick reference
  const tools = document.createElement('section');
  tools.className = 'card mt-3';
  tools.innerHTML = `
    <h2 class="card-title mb-2">Open-Source Toolchain &amp; Ecosystem</h2>
    <div class="grid-3">
      <div class="feed-item">
        <div class="feed-item-title">Compilers (C / C++ / Rust)</div>
        <p class="feed-item-body"><code>pi32v2-llvm</code> (Clang/LLVM backend) and <code>pi32v2-rust</code> (<code>no_std</code>) target the dual-core <code>pi32v2</code> ISA without vendor Windows lock-in.</p>
      </div>
      <div class="feed-item">
        <div class="feed-item-title">Emulation &amp; RAM Loading</div>
        <p class="feed-item-body"><code>fm1-emu</code> (embedded right here in the Emulator tab) and <code>jl-uboot-tool</code> enable zero-wear execution directly from SRAM.</p>
      </div>
      <div class="feed-item">
        <div class="feed-item-title">Bootloaders &amp; Recovery</div>
        <p class="feed-item-body"><code>m-bootloader</code> + <code>M-Flasher</code> add pre-boot integrity verification; USB recovery key tools unbrick units without opening the case.</p>
      </div>
    </div>
  `;
  container.append(tools);
}

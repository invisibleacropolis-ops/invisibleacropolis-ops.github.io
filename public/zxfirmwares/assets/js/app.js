/**
 * app.js — ZX-Vave FM-1 Firmware Workbench Application Shell & Views.
 */

import { Spectrum, toHex } from './blockgui-core.js';
import * as blockgui from './blockgui-ui.js';
import * as cloud from './cloud-sync.js';
import { createEmulatorController } from './emulator-view.js';
import { renderHardwareGuide } from './hardware-guide.js';
import { renderMarkdown } from './markdown.js';
import * as store from './store.js';

const appRoot = document.getElementById('app');
const toastEl = document.getElementById('toast');
const modalEl = document.getElementById('modal');
const spectrumBar = blockgui.createSpectrumBar(document.getElementById('spectrum-bar'));

document.getElementById('btn-appearance')?.addEventListener('click', () => {
  blockgui.openAppearanceModal({
    modalEl,
    onApplied: (saved) => {
      spectrumBar.pulse();
      notify(`Appearance applied: ${saved.basePalette.name} (${saved.surface.id}, ${saved.chromeFont.id}, ${saved.percent}%).`, 'success');
    },
  });
});

let toastTimer = null;
let activeView = null;

function notify(message, tone = 'info') {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.className = `toast-bar visible ${tone === 'error' ? 'error' : tone === 'success' ? 'success' : ''}`;
  if (tone === 'success') spectrumBar.pulse();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 4200);
}

const emulator = createEmulatorController({ notify });

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function downloadBlob(name, bytes, mime = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadJson(name, obj) {
  downloadBlob(name, JSON.stringify(obj, null, 2) + '\n', 'application/json');
}

function openModal({ title, body, submitLabel = 'Save', onSubmit }) {
  modalEl.replaceChildren();

  const head = el(
    'div',
    { class: 'modal-head' },
    el('h2', { text: title }),
    el('button', { type: 'button', class: 'btn btn-ghost btn-sm', text: '✕', 'aria-label': 'Close', onclick: () => modalEl.close() })
  );

  const submitBtn = el('button', { type: 'submit', class: 'btn btn-primary', text: submitLabel });
  const foot = el(
    'div',
    { class: 'modal-foot' },
    el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => modalEl.close() }),
    submitBtn
  );

  const outerForm = el('form');
  outerForm.append(head, el('div', { class: 'modal-body' }, body), foot);
  outerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitBtn.disabled = true;
    try {
      await onSubmit(outerForm);
      modalEl.close();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  modalEl.append(outerForm);
  modalEl.showModal();
  const firstInput = modalEl.querySelector('input, textarea, select');
  firstInput?.focus();
}

function statusBadgeClass(status) {
  if (status === 'release' || status === 'done') return 'badge-green';
  if (status === 'active' || status === 'in_progress') return 'badge-amber';
  if (status === 'testing') return 'badge-teal';
  if (status === 'blocked') return 'badge-rose';
  return '';
}

function originLabel(origin) {
  if (origin === 'workspace') return ['Agent Workspace', 'badge-teal'];
  if (origin === 'cloud') return ['Cloud Synced', 'badge-sky'];
  return ['Local Browser', ''];
}

// ---------- Routing ----------

function parseHash() {
  const raw = (location.hash || '#/projects').replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart || '');
  return { section: segments[0] || 'projects', segments, params };
}

function setActiveNav(section) {
  document.querySelectorAll('.nav-link').forEach((a) => {
    const isMatch = a.dataset.section === section;
    a.classList.toggle('active', isMatch);
    if (isMatch) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

// ---------- Modals ----------

function showNewProjectModal() {
  const body = el(
    'div',
    { class: 'form-stack' },
    el(
      'div',
      { class: 'field' },
      el('label', { for: 'np-title', text: 'Project Name' }),
      el('input', { id: 'np-title', name: 'title', type: 'text', required: true, maxlength: 80, placeholder: 'e.g. FM1-PulseOS' })
    ),
    el(
      'div',
      { class: 'form-row' },
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'np-target', text: 'Target Hardware' }),
        el(
          'select',
          { id: 'np-target', name: 'target' },
          el('option', { value: 'fm1', text: 'MVAVE FM-1 (Primary)' }),
          el('option', { value: 'smk37-pro', text: 'M-VAVE SMK-37 Pro (Sibling)' })
        )
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'np-status', text: 'Initial Stage' }),
        el(
          'select',
          { id: 'np-status', name: 'status' },
          ...store.STATUS_OPTIONS.map(([v, label]) => el('option', { value: v, text: label, selected: v === 'active' }))
        )
      )
    ),
    el(
      'div',
      { class: 'field' },
      el('label', { for: 'np-summary', text: 'Short Summary' }),
      el('textarea', { id: 'np-summary', name: 'summary', rows: 3, maxlength: 600, placeholder: 'What does this custom OS firmware aim to do?' })
    ),
    el(
      'div',
      { class: 'field' },
      el('label', { for: 'np-repo', text: 'Repository URL (optional)' }),
      el('input', { id: 'np-repo', name: 'repoUrl', type: 'url', placeholder: 'https://github.com/...' })
    )
  );

  openModal({
    title: 'New Firmware Project',
    body,
    submitLabel: 'Create Project',
    onSubmit: async (form) => {
      const fd = new FormData(form);
      const created = await store.createProject({
        title: fd.get('title'),
        target: fd.get('target'),
        status: fd.get('status'),
        summary: fd.get('summary'),
        repoUrl: fd.get('repoUrl'),
      });
      notify(`Created "${created.title}".`, 'success');
      location.hash = `#/projects/${created.id}/overview`;
    },
  });
}

async function triggerBundleImport(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const project = await store.importBundle(parsed);
    notify(`Imported "${project.title}" into the workbench.`, 'success');
    location.hash = `#/projects/${project.id}/overview`;
    await renderRoute();
  } catch (err) {
    notify(`Import failed: ${err.message}`, 'error');
  }
}

// ---------- View 1: Projects Index ----------

async function renderProjectsIndex() {
  const projects = await store.listProjects();
  appRoot.replaceChildren();

  const fileInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'hidden',
    onchange: (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) void triggerBundleImport(f);
    },
  });
  appRoot.append(fileInput);

  const head = el(
    'div',
    { class: 'page-head' },
    el(
      'div',
      {},
      el('h1', { text: 'Firmware Projects' }),
      el('p', { text: 'Agent-first storage and human-friendly proceedings view for custom MVAVE FM-1 OS firmware.' })
    ),
    el(
      'div',
      { class: 'btn-row' },
      el('button', { type: 'button', class: 'btn', text: 'Import Bundle (.json)', onclick: () => fileInput.click() }),
      el('button', { type: 'button', class: 'btn btn-primary', text: '+ New Project', onclick: showNewProjectModal })
    )
  );
  appRoot.append(head);

  if (projects.length === 0) {
    const empty = el(
      'section',
      { class: 'empty-hero block-ticks' },
      el('div', { class: 'empty-icon', text: '⟐' }),
      el('h2', { text: 'Clean Slate — No Projects Loaded' }),
      el('p', {
        text: 'All legacy projects have been cleared. Start a fresh MVAVE FM-1 custom OS project here, import an Agent project bundle, or publish directly from your AI agent using the workspace CLI.',
      }),
      el(
        'div',
        { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn-primary', text: '+ Create First Project', onclick: showNewProjectModal }),
        el('button', { type: 'button', class: 'btn', text: 'Import Agent Bundle', onclick: () => fileInput.click() }),
        el('a', { class: 'btn btn-teal', href: '#/emulator', text: 'Open FM-1 Emulator →' })
      )
    );
    appRoot.append(empty);

    const quick = el(
      'details',
      { class: 'block-collapsible', open: true, style: 'max-width:820px;margin:0 auto' },
      el('summary', { text: 'Agent-First Quick Start (CLI & Static Feed)' }),
      el(
        'div',
        { class: 'collapsible-body form-stack' },
        el('p', {
          class: 'card-muted',
          style: 'margin:0',
          text: 'Agents can write directly into site/workspace/ using scripts/zx-agent.mjs. Reloading this page immediately displays every milestone, spec, build, and progress log.',
        }),
        el('pre', {
          class: 'codebox',
          text:
            'node scripts/zx-agent.mjs init-project --title "FM1-OS" --target fm1 --summary "Bare-metal synth OS"\n' +
            'node scripts/zx-agent.mjs add-doc --project fm1-os --title "Architecture" --file docs/arch.md\n' +
            'node scripts/zx-agent.mjs add-build --project fm1-os --label v0.1.0 --format raw-xip --file build/fm1.bin',
        }),
        el('div', {}, el('a', { class: 'text-sm', href: '#/agent', text: 'Full Agent & Cloud Sync Docs →' }))
      )
    );
    appRoot.append(quick);
    return;
  }

  const grid = el('div', { class: 'grid-3' });
  const appTheme = blockgui.getAppearance();
  for (const p of projects) {
    const [oText, oCls] = originLabel(p.origin);
    const totalMs = p.counts?.milestones || 0;
    const doneMs = p.counts?.milestonesDone || 0;
    const pct = totalMs ? Math.round((doneMs / totalMs) * 100) : 0;
    const railHex = toHex(Spectrum.adapt(Spectrum.pick(p.id), appTheme));
    const { canvas: avatarEl } = blockgui.createAvatarCanvas(p.id, p.title, 34);

    const card = el(
      'article',
      { class: 'project-card', style: `--rail-color:${railHex}` },
      el(
        'div',
        { class: 'flex-between' },
        el('span', { class: `badge ${p.target === 'fm1' ? 'badge-amber' : 'badge-sky'}`, text: store.TARGET_LABELS[p.target] || p.target }),
        el('span', { class: `badge ${statusBadgeClass(p.status)}`, text: p.status })
      ),
      el('div', { class: 'btn-row' }, avatarEl, el('h3', { text: p.title })),
      el('p', { class: 'summary', text: p.summary || 'No summary yet.' }),
      totalMs > 0
        ? el(
            'div',
            {},
            el('div', { class: 'flex-between text-sm text-muted mb-1' }, el('span', { text: 'Milestones' }), el('span', { text: `${doneMs}/${totalMs} (${pct}%)` })),
            el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', style: `width:${pct}%;--meter-color:${railHex}` }))
          )
        : null,
      el(
        'div',
        { class: 'project-card-meta' },
        el('span', { text: `${p.counts?.docs || 0} docs` }),
        el('span', { text: `${p.counts?.builds || 0} builds` }),
        el('span', { text: `Updated ${store.formatRelativeTime(p.updatedAt)}` })
      ),
      el(
        'div',
        { class: 'flex-between mt-1' },
        el('span', { class: `badge ${oCls}`, text: oText }),
        el('a', { class: 'btn btn-sm btn-primary', href: `#/projects/${encodeURIComponent(p.id)}/overview`, text: 'Open →' })
      )
    );
    grid.append(card);
  }
  appRoot.append(grid);
}

// ---------- View 2: Single Project Workspace (5 clean tabs) ----------

async function renderProjectDetail(projectId, tab = 'overview') {
  const project = await store.getProject(projectId);
  appRoot.replaceChildren();

  if (!project) {
    appRoot.append(
      el(
        'section',
        { class: 'empty-hero' },
        el('h2', { text: 'Project Not Found' }),
        el('p', { text: `No project with ID "${projectId}" exists in the workspace or browser storage.` }),
        el('a', { class: 'btn btn-primary', href: '#/projects', text: '← Back to Projects' })
      )
    );
    return;
  }

  const [oText, oCls] = originLabel(project.origin);
  const head = el(
    'div',
    { class: 'page-head' },
    el(
      'div',
      {},
      el('div', { class: 'mb-1' }, el('a', { class: 'text-sm', href: '#/projects', text: '← All Projects' })),
      el(
        'div',
        { class: 'btn-row' },
        el('h1', { text: project.title }),
        el('span', { class: `badge ${project.target === 'fm1' ? 'badge-amber' : 'badge-sky'}`, text: store.TARGET_LABELS[project.target] }),
        el('span', { class: `badge ${statusBadgeClass(project.status)}`, text: project.status }),
        el('span', { class: `badge ${oCls}`, text: oText })
      ),
      el('p', { text: project.summary || 'Custom firmware project workspace.' })
    ),
    el(
      'div',
      { class: 'btn-row' },
      el('button', {
        type: 'button',
        class: 'btn',
        text: 'Export Bundle (.json)',
        onclick: async () => {
          const bundle = await store.exportBundle(project.id);
          downloadJson(`${project.id}-bundle.json`, bundle);
          notify('Exported complete project bundle.', 'success');
        },
      }),
      el('a', { class: 'btn btn-teal', href: `#/emulator?project=${encodeURIComponent(project.id)}`, text: 'Open Emulator →' })
    )
  );
  appRoot.append(head);

  const tabs = [
    ['overview', 'Overview & Feed', project.activity.length],
    ['docs', 'Docs & Specs', project.docs.length],
    ['builds', 'Firmware Builds', project.builds.length],
    ['files', 'Files & Assets', project.files.length],
    ['settings', 'Settings & Sync', null],
  ];
  const activeTab = tabs.some(([k]) => k === tab) ? tab : 'overview';

  const nav = el(
    'nav',
    { class: 'subtabs', 'aria-label': 'Project sections' },
    ...tabs.map(([key, label, count]) =>
      el(
        'button',
        {
          type: 'button',
          class: `subtab ${activeTab === key ? 'active' : ''}`,
          onclick: () => {
            location.hash = `#/projects/${encodeURIComponent(project.id)}/${key}`;
          },
        },
        label,
        count !== null ? el('span', { class: 'subtab-count', text: String(count) }) : null
      )
    )
  );
  appRoot.append(nav);

  const panel = el('div');
  appRoot.append(panel);

  if (activeTab === 'overview') renderOverviewTab(panel, project);
  else if (activeTab === 'docs') await renderDocsTab(panel, project);
  else if (activeTab === 'builds') renderBuildsTab(panel, project);
  else if (activeTab === 'files') renderFilesTab(panel, project);
  else if (activeTab === 'settings') renderSettingsTab(panel, project);
}

function renderOverviewTab(panel, project) {
  const layout = el('div', { class: 'split-main' });

  // Left column: Activity Feed + Quick Log Form
  const feedCard = el('section', { class: 'card' });
  const addLogBtn = el('button', {
    type: 'button',
    class: 'btn btn-sm btn-primary',
    text: '+ Log Update',
    onclick: () => {
      const body = el(
        'div',
        { class: 'form-stack' },
        el(
          'div',
          { class: 'form-row' },
          el(
            'div',
            { class: 'field' },
            el('label', { for: 'log-kind', text: 'Type' }),
            el(
              'select',
              { id: 'log-kind', name: 'kind' },
              el('option', { value: 'update', text: 'Progress Update' }),
              el('option', { value: 'decision', text: 'Design Decision' }),
              el('option', { value: 'issue', text: 'Issue / Blocker' }),
              el('option', { value: 'note', text: 'Note' })
            )
          ),
          el(
            'div',
            { class: 'field' },
            el('label', { for: 'log-author', text: 'Author' }),
            el('input', { id: 'log-author', name: 'author', type: 'text', value: 'Owner' })
          )
        ),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'log-title', text: 'Headline' }),
          el('input', { id: 'log-title', name: 'title', type: 'text', required: true, placeholder: 'e.g. Verified ST7789 SPI init sequence' })
        ),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'log-body', text: 'Details (optional)' }),
          el('textarea', { id: 'log-body', name: 'body', rows: 4, placeholder: 'Key observations, measurements, or next steps…' })
        )
      );
      openModal({
        title: 'Add Activity Entry',
        body,
        submitLabel: 'Post Entry',
        onSubmit: async (form) => {
          const fd = new FormData(form);
          await store.addActivity(project.id, {
            kind: fd.get('kind'),
            author: fd.get('author'),
            title: fd.get('title'),
            body: fd.get('body'),
          });
          notify('Activity entry posted.', 'success');
          await renderProjectDetail(project.id, 'overview');
        },
      });
    },
  });

  feedCard.append(
    el('div', { class: 'card-header' }, el('h2', { class: 'card-title', text: 'Proceedings & Activity Log' }), addLogBtn)
  );

  const feedList = el('div', { class: 'feed-list' });
  if (!project.activity.length) {
    feedList.append(el('p', { class: 'text-muted text-sm', text: 'No activity logged yet.' }));
  } else {
    for (const item of project.activity) {
      const { canvas: authorSprite } = blockgui.createAvatarCanvas(item.author || 'Agent', project.id, 24);
      feedList.append(
        el(
          'article',
          { class: 'feed-item' },
          el(
            'div',
            { class: 'feed-item-head' },
            el(
              'div',
              { class: 'btn-row' },
              authorSprite,
              el('span', { class: `badge ${item.kind === 'build' ? 'badge-teal' : item.kind === 'issue' ? 'badge-rose' : item.kind === 'decision' ? 'badge-amber' : ''}`, text: item.kind }),
              el('span', { class: 'feed-item-title', text: item.title })
            ),
            el('span', { class: 'feed-item-time', text: `${item.author || 'Agent'} · ${store.formatRelativeTime(item.at)}` })
          ),
          item.body ? el('p', { class: 'feed-item-body', text: item.body }) : null
        )
      );
    }
  }
  feedCard.append(feedList);

  // Right column: Milestones + Notebook
  const rightCol = el('div', { class: 'form-stack' });

  const msCard = el('section', { class: 'card' });
  const msInput = el('input', { type: 'text', placeholder: 'Add milestone…', style: 'flex:1' });
  const msForm = el(
    'form',
    {
      class: 'btn-row mt-2',
      onsubmit: async (e) => {
        e.preventDefault();
        if (!msInput.value.trim()) return;
        await store.addMilestone(project.id, msInput.value.trim());
        await renderProjectDetail(project.id, 'overview');
      },
    },
    el('div', { class: 'field', style: 'flex:1' }, msInput),
    el('button', { type: 'submit', class: 'btn btn-sm', text: 'Add' })
  );

  msCard.append(el('div', { class: 'card-header' }, el('h2', { class: 'card-title', text: 'Milestones' })));
  if (!project.milestones.length) {
    msCard.append(el('p', { class: 'text-muted text-sm', text: 'No milestones defined yet.' }));
  } else {
    for (const m of project.milestones) {
      msCard.append(
        el(
          'div',
          { class: 'milestone-row' },
          el(
            'div',
            { class: 'milestone-left' },
            el('button', {
              type: 'button',
              class: `badge ${statusBadgeClass(m.status)}`,
              title: 'Click to advance milestone status',
              text: m.status.replace('_', ' '),
              onclick: async () => {
                await store.cycleMilestone(project.id, m.id);
                await renderProjectDetail(project.id, 'overview');
              },
            }),
            el('span', { class: `milestone-title ${m.status === 'done' ? 'done' : ''}`, text: m.title })
          ),
          el('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            text: '✕',
            'aria-label': `Delete milestone ${m.title}`,
            onclick: async () => {
              await store.deleteMilestone(project.id, m.id);
              await renderProjectDetail(project.id, 'overview');
            },
          })
        )
      );
    }
  }
  msCard.append(msForm);

  // Quick Notebook
  const nbCard = el('section', { class: 'card' });
  const nbStatus = el('span', { class: 'text-sm text-dim', text: 'Auto-saved locally' });
  const nbArea = el('textarea', {
    rows: 7,
    placeholder: 'Scratchpad notes, register addresses, build flags, or open questions…',
  });
  nbArea.value = project.notebook || '';
  let nbTimer = null;
  nbArea.addEventListener('input', () => {
    nbStatus.textContent = 'Saving…';
    clearTimeout(nbTimer);
    nbTimer = setTimeout(async () => {
      try {
        await store.updateProjectMeta(project.id, { notebook: nbArea.value });
        nbStatus.textContent = 'Saved';
      } catch (err) {
        nbStatus.textContent = err.message;
      }
    }, 450);
  });
  nbCard.append(
    el('div', { class: 'card-header' }, el('h2', { class: 'card-title', text: 'Quick Notebook' }), nbStatus),
    el('div', { class: 'field' }, nbArea)
  );

  rightCol.append(msCard, nbCard);
  layout.append(feedCard, rightCol);
  panel.append(layout);
}

async function renderDocsTab(panel, project) {
  let selectedDocId = project.docs[0]?.id || null;

  const openDocEditor = (existing = null) => {
    const contentArea = el('textarea', {
      id: 'doc-content',
      name: 'content',
      rows: 12,
      class: 'mono',
      placeholder: '# Heading\n\nWrite Markdown specifications, architecture notes, or manuals…',
    });
    if (existing?.loadedContent !== undefined) contentArea.value = existing.loadedContent;

    const mdFileInput = el('input', {
      type: 'file',
      accept: '.md,.markdown,.txt,text/markdown,text/plain',
      onchange: async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        contentArea.value = await f.text();
        const titleInput = modalEl.querySelector('#doc-title');
        if (titleInput && !titleInput.value.trim()) {
          titleInput.value = f.name.replace(/\.(md|markdown|txt)$/i, '');
        }
      },
    });

    const body = el(
      'div',
      { class: 'form-stack' },
      el(
        'div',
        { class: 'form-row' },
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'doc-title', text: 'Document Title' }),
          el('input', { id: 'doc-title', name: 'title', type: 'text', required: true, value: existing?.title || '' })
        ),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'doc-cat', text: 'Category' }),
          el(
            'select',
            { id: 'doc-cat', name: 'category' },
            ...['spec', 'architecture', 'manual', 'research', 'decision', 'notes'].map((c) =>
              el('option', { value: c, text: c[0].toUpperCase() + c.slice(1), selected: (existing?.category || 'spec') === c })
            )
          )
        )
      ),
      el('div', { class: 'field' }, el('label', { text: 'Load from .md file (optional)' }), mdFileInput),
      el('div', { class: 'field' }, el('label', { for: 'doc-content', text: 'Markdown Content' }), contentArea)
    );

    openModal({
      title: existing ? `Edit "${existing.title}"` : 'New Markdown Document',
      body,
      submitLabel: 'Save Document',
      onSubmit: async (form) => {
        const fd = new FormData(form);
        await store.saveDoc(project.id, {
          id: existing?.id,
          title: fd.get('title'),
          category: fd.get('category'),
          content: fd.get('content'),
        });
        notify('Document saved.', 'success');
        await renderProjectDetail(project.id, 'docs');
      },
    });
  };

  if (!project.docs.length) {
    panel.append(
      el(
        'section',
        { class: 'empty-hero' },
        el('h2', { text: 'No Docs or Specs Yet' }),
        el('p', { text: 'Store architecture documents, memory maps, manuals, and agent research notes as clean rendered Markdown.' }),
        el('button', { type: 'button', class: 'btn btn-primary', text: '+ Add First Document', onclick: () => openDocEditor(null) })
      )
    );
    return;
  }

  const split = el('div', { class: 'split-sidebar' });
  const sidebar = el('aside', { class: 'card' });
  const readerCard = el('section', { class: 'card' });

  async function showDoc(doc) {
    selectedDocId = doc.id;
    sidebar.querySelectorAll('.doc-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.id === doc.id));
    readerCard.replaceChildren(el('p', { class: 'text-muted', text: 'Loading document…' }));
    try {
      const text = await store.readDocContent(project, doc);
      readerCard.replaceChildren(
        el(
          'div',
          { class: 'card-header' },
          el(
            'div',
            {},
            el('h2', { class: 'card-title', text: doc.title }),
            el('div', { class: 'text-sm text-muted mt-1', text: `${doc.category} · ${store.formatBytes(doc.bytes || text.length)} · Updated ${store.formatRelativeTime(doc.updatedAt)}` })
          ),
          el(
            'div',
            { class: 'btn-row' },
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Download .md', onclick: () => downloadBlob(`${store.slugify(doc.title) || 'doc'}.md`, text, 'text/markdown') }),
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onclick: () => openDocEditor({ ...doc, loadedContent: text }) }),
            el('button', {
              type: 'button',
              class: 'btn btn-sm btn-danger',
              text: 'Delete',
              onclick: async () => {
                if (!confirm(`Delete document "${doc.title}"?`)) return;
                await store.deleteDoc(project.id, doc.id);
                await renderProjectDetail(project.id, 'docs');
              },
            })
          )
        ),
        renderMarkdown(text)
      );
    } catch (err) {
      readerCard.replaceChildren(el('p', { class: 'text-muted', text: `Failed to read document: ${err.message}` }));
    }
  }

  sidebar.append(
    el(
      'div',
      { class: 'card-header' },
      el('h3', { class: 'card-title', text: 'Documents' }),
      el('button', { type: 'button', class: 'btn btn-sm btn-primary', text: '+ Add', onclick: () => openDocEditor(null) })
    )
  );
  const listEl = el('div', { class: 'doc-list' });
  for (const d of project.docs) {
    listEl.append(
      el(
        'button',
        {
          type: 'button',
          class: `doc-item ${d.id === selectedDocId ? 'active' : ''}`,
          'data-id': d.id,
          onclick: () => void showDoc(d),
        },
        el('span', { class: 'doc-item-title', text: d.title }),
        el('span', { class: 'doc-item-meta', text: `${d.category} · ${store.formatRelativeTime(d.updatedAt)}` })
      )
    );
  }
  sidebar.append(listEl);

  split.append(sidebar, readerCard);
  panel.append(split);
  await showDoc(project.docs[0]);
}

function renderBuildsTab(panel, project) {
  const openUploadBuild = () => {
    const fileField = el('input', { id: 'bld-file', name: 'file', type: 'file', required: true });
    const entryInput = el('input', { id: 'bld-entry', name: 'entry', type: 'text', class: 'mono', value: '0x02000000' });
    const formatSel = el(
      'select',
      { id: 'bld-format', name: 'format' },
      el('option', { value: 'raw-xip', text: 'Raw XIP (.bin) — Boots in Emulator' }),
      el('option', { value: 'fwsc', text: 'FWSC (.fwsc) — Hardware Package' }),
      el('option', { value: 'elf', text: 'ELF (.elf) — Debug Symbols' }),
      el('option', { value: 'source', text: 'Source Archive (.zip)' }),
      el('option', { value: 'other', text: 'Other Artifact' })
    );

    const body = el(
      'div',
      { class: 'form-stack' },
      el(
        'div',
        { class: 'form-row' },
        el('div', { class: 'field' }, el('label', { for: 'bld-label', text: 'Version Label' }), el('input', { id: 'bld-label', name: 'label', type: 'text', required: true, placeholder: 'v0.1.0-alpha' })),
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'bld-target', text: 'Target Board' }),
          el(
            'select',
            { id: 'bld-target', name: 'target' },
            el('option', { value: 'fm1', text: 'MVAVE FM-1', selected: project.target === 'fm1' }),
            el('option', { value: 'smk37-pro', text: 'M-VAVE SMK-37 Pro', selected: project.target === 'smk37-pro' })
          )
        )
      ),
      el(
        'div',
        { class: 'form-row' },
        el('div', { class: 'field' }, el('label', { for: 'bld-format', text: 'Artifact Format' }), formatSel),
        el('div', { class: 'field' }, el('label', { for: 'bld-entry', text: 'XIP Entry Address (raw-xip only)' }), entryInput)
      ),
      el(
        'div',
        { class: 'form-row' },
        el(
          'div',
          { class: 'field' },
          el('label', { for: 'bld-mhz', text: 'Virtual Clock (MHz)' }),
          el(
            'select',
            { id: 'bld-mhz', name: 'mhz' },
            el('option', { value: '24', text: '24 MHz' }),
            el('option', { value: '60', text: '60 MHz' }),
            el('option', { value: '120', text: '120 MHz', selected: true }),
            el('option', { value: '240', text: '240 MHz' })
          )
        ),
        el('div', { class: 'field' }, el('label', { for: 'bld-commit', text: 'Git Commit / Tag (optional)' }), el('input', { id: 'bld-commit', name: 'commit', type: 'text', class: 'mono', placeholder: 'e.g. 9a2f1c0' }))
      ),
      el('div', { class: 'field' }, el('label', { for: 'bld-file', text: 'Firmware Binary File' }), fileField),
      el('div', { class: 'field' }, el('label', { for: 'bld-notes', text: 'Release / Build Notes' }), el('textarea', { id: 'bld-notes', name: 'notes', rows: 3 }))
    );

    openModal({
      title: 'Upload Firmware Build',
      body,
      submitLabel: 'Store Build',
      onSubmit: async (form) => {
        const fd = new FormData(form);
        const file = fileField.files?.[0];
        await store.addBuild(
          project.id,
          {
            label: fd.get('label'),
            target: fd.get('target'),
            format: fd.get('format'),
            entry: Number(fd.get('entry')),
            mhz: Number(fd.get('mhz')),
            commit: fd.get('commit'),
            notes: fd.get('notes'),
          },
          file
        );
        notify('Firmware build stored with SHA-256 verification.', 'success');
        await renderProjectDetail(project.id, 'builds');
      },
    });
  };

  const card = el('section', { class: 'card' });
  card.append(
    el(
      'div',
      { class: 'card-header' },
      el('h2', { class: 'card-title', text: 'Firmware Builds' }),
      el('button', { type: 'button', class: 'btn btn-sm btn-primary', text: '+ Upload Build', onclick: openUploadBuild })
    )
  );

  if (!project.builds.length) {
    card.append(el('p', { class: 'text-muted text-sm', text: 'No firmware builds stored yet. Upload a raw-XIP .bin to boot it directly in the browser emulator, or publish builds via scripts/zx-agent.mjs.' }));
    panel.append(card);
    return;
  }

  const list = el('div', { class: 'feed-list' });
  for (const b of project.builds) {
    const bootBtn = b.format === 'raw-xip'
      ? el('button', {
          type: 'button',
          class: 'btn btn-sm btn-primary',
          text: 'Boot in Emulator →',
          onclick: () => {
            location.hash = `#/emulator?project=${encodeURIComponent(project.id)}&build=${encodeURIComponent(b.id)}`;
          },
        })
      : null;

    list.append(
      el(
        'article',
        { class: 'feed-item' },
        el(
          'div',
          { class: 'feed-item-head' },
          el(
            'div',
            { class: 'btn-row' },
            el('strong', { text: b.label }),
            el('span', { class: `badge ${b.format === 'raw-xip' ? 'badge-teal' : ''}`, text: b.format }),
            el('span', { class: 'badge badge-amber', text: store.TARGET_LABELS[b.target] || b.target }),
            b.commit ? el('code', { class: 'text-sm text-muted', text: b.commit }) : null
          ),
          el('span', { class: 'feed-item-time', text: store.formatRelativeTime(b.createdAt) })
        ),
        el('div', {
          class: 'text-sm text-muted mono mt-1',
          text: `${b.fileName || 'firmware.bin'} · ${store.formatBytes(b.bytes)}${b.entry ? ` · entry 0x${b.entry.toString(16).padStart(8, '0')} @ ${b.mhz} MHz` : ''} · SHA-256 ${String(b.sha256 || '').slice(0, 16)}…`,
        }),
        b.notes ? el('p', { class: 'feed-item-body', text: b.notes }) : null,
        el(
          'div',
          { class: 'btn-row mt-2' },
          bootBtn,
          el('button', {
            type: 'button',
            class: 'btn btn-sm',
            text: 'Download',
            onclick: async () => {
              try {
                const bytes = await store.getBlobBytes(project, b);
                downloadBlob(b.fileName || `${b.label}.bin`, bytes);
              } catch (err) {
                notify(err.message, 'error');
              }
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-sm btn-danger',
            text: 'Remove',
            onclick: async () => {
              if (!confirm(`Remove build "${b.label}"?`)) return;
              await store.deleteBuild(project.id, b.id);
              await renderProjectDetail(project.id, 'builds');
            },
          })
        )
      )
    );
  }
  card.append(list);
  panel.append(card);
}

function renderFilesTab(panel, project) {
  const filePicker = el('input', {
    type: 'file',
    multiple: true,
    class: 'hidden',
    onchange: async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      for (const f of files) {
        try {
          await store.addFile(project.id, f);
        } catch (err) {
          notify(`Failed on ${f.name}: ${err.message}`, 'error');
        }
      }
      if (files.length) {
        notify(`Stored ${files.length} file(s).`, 'success');
        await renderProjectDetail(project.id, 'files');
      }
    },
  });

  const card = el('section', { class: 'card' });
  card.append(
    filePicker,
    el(
      'div',
      { class: 'card-header' },
      el('h2', { class: 'card-title', text: 'Files & Assets' }),
      el('button', { type: 'button', class: 'btn btn-sm btn-primary', text: '+ Upload Files', onclick: () => filePicker.click() })
    )
  );

  if (!project.files.length) {
    card.append(el('p', { class: 'text-muted text-sm', text: 'No supporting files attached yet (schematics, UI mockups, audio samples, linker scripts, etc.).' }));
    panel.append(card);
    return;
  }

  const previewHost = el('div', { class: 'mt-2' });
  const table = el(
    'table',
    { class: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', { text: 'File' }), el('th', { text: 'Size' }), el('th', { text: 'SHA-256' }), el('th', { text: 'Actions' }))),
    el(
      'tbody',
      {},
      ...project.files.map((f) =>
        el(
          'tr',
          {},
          el('td', {}, el('strong', { text: f.name }), f.note ? el('div', { class: 'text-sm text-muted', text: f.note }) : null),
          el('td', { class: 'mono text-sm', text: store.formatBytes(f.bytes) }),
          el('td', { class: 'mono text-sm text-muted', text: String(f.sha256 || '').slice(0, 14) + '…' }),
          el(
            'td',
            {},
            el(
              'div',
              { class: 'btn-row' },
              /^(image|audio)\//.test(f.mime || '')
                ? el('button', {
                    type: 'button',
                    class: 'btn btn-sm',
                    text: 'Preview',
                    onclick: async () => {
                      const bytes = await store.getBlobBytes(project, f);
                      const url = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
                      previewHost.replaceChildren(
                        f.mime.startsWith('image/')
                          ? el('img', { src: url, alt: f.name, style: 'max-width:100%;max-height:360px;border-radius:var(--bg-radius);border:1px solid var(--bg-line)' })
                          : el('audio', { src: url, controls: true, style: 'width:100%' })
                      );
                    },
                  })
                : null,
              el('button', {
                type: 'button',
                class: 'btn btn-sm',
                text: 'Download',
                onclick: async () => {
                  const bytes = await store.getBlobBytes(project, f);
                  downloadBlob(f.name, bytes, f.mime);
                },
              }),
              el('button', {
                type: 'button',
                class: 'btn btn-sm btn-danger',
                text: 'Delete',
                onclick: async () => {
                  await store.deleteFile(project.id, f.id);
                  await renderProjectDetail(project.id, 'files');
                },
              })
            )
          )
        )
      )
    )
  );

  card.append(el('div', { class: 'table-wrap' }, table), previewHost);
  panel.append(card);
}

function renderSettingsTab(panel, project) {
  const grid = el('div', { class: 'grid-2' });

  // Metadata Editor
  const metaForm = el(
    'form',
    {
      class: 'card form-stack',
      onsubmit: async (e) => {
        e.preventDefault();
        const fd = new FormData(metaForm);
        await store.updateProjectMeta(project.id, {
          title: fd.get('title'),
          target: fd.get('target'),
          status: fd.get('status'),
          summary: fd.get('summary'),
          repoUrl: fd.get('repoUrl'),
          hardwareNotes: fd.get('hardwareNotes'),
        });
        notify('Project settings updated.', 'success');
        await renderProjectDetail(project.id, 'settings');
      },
    },
    el('h2', { class: 'card-title', text: 'Project Metadata' }),
    el('div', { class: 'field' }, el('label', { text: 'Project Name' }), el('input', { name: 'title', type: 'text', required: true, value: project.title })),
    el(
      'div',
      { class: 'form-row' },
      el(
        'div',
        { class: 'field' },
        el('label', { text: 'Target Board' }),
        el(
          'select',
          { name: 'target' },
          el('option', { value: 'fm1', text: 'MVAVE FM-1', selected: project.target === 'fm1' }),
          el('option', { value: 'smk37-pro', text: 'M-VAVE SMK-37 Pro', selected: project.target === 'smk37-pro' })
        )
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { text: 'Stage' }),
        el(
          'select',
          { name: 'status' },
          ...store.STATUS_OPTIONS.map(([v, label]) => el('option', { value: v, text: label, selected: project.status === v }))
        )
      )
    ),
    el('div', { class: 'field' }, el('label', { text: 'Summary' }), el('textarea', { name: 'summary', rows: 3 }, project.summary)),
    el('div', { class: 'field' }, el('label', { text: 'Repository URL' }), el('input', { name: 'repoUrl', type: 'url', value: project.repoUrl || '' })),
    el('div', { class: 'field' }, el('label', { text: 'Hardware / Flash Assumptions' }), el('textarea', { name: 'hardwareNotes', rows: 3 }, project.hardwareNotes || '')),
    el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save Changes' }))
  );

  // Cloud Sync & Danger Zone
  const syncStatus = el('p', {
    class: 'text-sm text-muted',
    text: project.cloud ? `Last synced to Invisible Support: ${store.formatRelativeTime(project.cloud.syncedAt)}` : 'Not synced to Invisible Support cloud yet.',
  });

  const right = el(
    'div',
    { class: 'form-stack' },
    el(
      'section',
      { class: 'card form-stack' },
      el('h2', { class: 'card-title', text: 'Portable Backup & Cloud Sync' }),
      syncStatus,
      el(
        'div',
        { class: 'btn-row' },
        el('button', {
          type: 'button',
          class: 'btn',
          text: 'Export Complete Bundle (.json)',
          onclick: async () => {
            const bundle = await store.exportBundle(project.id);
            downloadJson(`${project.id}-bundle.json`, bundle);
            notify('Exported complete project bundle.', 'success');
          },
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-teal',
          text: 'Push to Invisible Support Cloud',
          onclick: async () => {
            try {
              syncStatus.textContent = 'Preparing verified bundle…';
              const bundle = await store.exportBundle(project.id);
              const meta = await cloud.pushProject(bundle, (msg) => { syncStatus.textContent = msg; });
              await store.updateProjectMeta(project.id, { cloud: meta });
              notify('Cloud snapshot pushed and verified.', 'success');
              await renderProjectDetail(project.id, 'settings');
            } catch (err) {
              syncStatus.textContent = err.message;
              notify(err.message, 'error');
            }
          },
        })
      )
    ),
    el(
      'section',
      { class: 'card form-stack', style: 'border-color:var(--bg-error)' },
      el('h2', { class: 'card-title', text: 'Remove Project' }),
      el('p', { class: 'text-sm text-muted', text: 'Deletes this project from local browser storage. (Projects committed in site/workspace/ can be removed via zx-agent.mjs remove-project.)' }),
      el(
        'div',
        { class: 'btn-row' },
        el('button', {
          type: 'button',
          class: 'btn btn-danger',
          text: 'Delete Local Project',
          onclick: async () => {
            if (!confirm(`Delete "${project.title}" from browser storage?`)) return;
            await store.deleteProject(project.id);
            notify(`Deleted "${project.title}".`, 'success');
            location.hash = '#/projects';
          },
        })
      )
    )
  );

  grid.append(metaForm, right);
  panel.append(grid);
}

// ---------- View 3: Agent & Cloud Sync Hub ----------

async function renderAgentSyncView() {
  appRoot.replaceChildren();

  const stats = await store.storageStats();
  const manifest = await store.fetchWorkspaceManifest(true);

  appRoot.append(
    el(
      'div',
      { class: 'page-head' },
      el(
        'div',
        {},
        el('h1', { text: 'Agent Storage & Cloud Sync' }),
        el('p', { text: 'Clean contract for AI agents to write firmware projects, docs, milestones, and builds — plus optional Invisible Support private cloud sync.' })
      ),
      el('span', { class: 'badge badge-teal', text: `${manifest.projects.length} Workspace · ${stats.localProjects} Local` })
    )
  );

  const grid = el('div', { class: 'grid-2' });

  // Dropzone for Agent Bundles
  const dropInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'hidden',
    onchange: (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) void triggerBundleImport(f);
    },
  });
  const dropzone = el(
    'div',
    {
      class: 'dropzone',
      onclick: () => dropInput.click(),
      ondragover: (e) => { e.preventDefault(); dropzone.classList.add('dragover'); },
      ondragleave: () => dropzone.classList.remove('dragover'),
      ondrop: (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const f = e.dataTransfer?.files?.[0];
        if (f) void triggerBundleImport(f);
      },
    },
    el('strong', { text: 'Drop a ZX-FM1-BUNDLE-1 or project.json file here' }),
    el('p', { class: 'text-sm text-muted mt-1', style: 'margin-bottom:0', text: 'or click to select a JSON project bundle exported by an agent or another browser' })
  );

  const agentCard = el(
    'section',
    { class: 'card form-stack' },
    el('h2', { class: 'card-title', text: 'Agent-First CLI & Static Feed' }),
    el('p', { class: 'card-muted', style: 'margin:0', text: 'Every project stored under site/workspace/projects/<slug>/ is automatically indexed in site/workspace/manifest.json and rendered live on GitHub Pages.' }),
    el('pre', {
      class: 'codebox',
      text:
        '# 1. Create a fresh FM-1 project\n' +
        'node scripts/zx-agent.mjs init-project --title "My FM-1 OS" --target fm1\n\n' +
        '# 2. Publish docs, milestones, logs, or raw-XIP builds\n' +
        'node scripts/zx-agent.mjs set-milestone --project my-fm-1-os --title "Audio DMA" --status in_progress\n' +
        'node scripts/zx-agent.mjs add-log --project my-fm-1-os --title "48 kHz I2S locked" --body "Zero underruns"\n' +
        'node scripts/zx-agent.mjs add-build --project my-fm-1-os --label v0.1.0 --file out/fm1.bin\n\n' +
        '# 3. Verify digests & export portable bundle\n' +
        'node scripts/zx-agent.mjs verify\n' +
        'node scripts/zx-agent.mjs export-bundle --project my-fm-1-os',
    }),
    dropInput,
    dropzone
  );

  // Invisible Support Cloud Sync + Local Storage Card
  const cloudStatus = el('p', { class: 'text-sm text-muted', text: 'Not checked yet. Click "Check Session" if signed in via Invisible Support.' });
  const cloudListHost = el('div', { class: 'feed-list' });

  const cloudCard = el(
    'section',
    { class: 'card form-stack' },
    el('h2', { class: 'card-title', text: 'Invisible Support Private Cloud Sync' }),
    el('p', { class: 'card-muted', style: 'margin:0', text: 'Optional private Supabase storage reusing your existing Invisible Support session. Works automatically when hosted on invisibleacropolis-ops.github.io.' }),
    cloudStatus,
    el(
      'div',
      { class: 'btn-row' },
      el('a', { class: 'btn btn-sm', href: cloud.SUPPORT.portal, target: '_blank', rel: 'noopener noreferrer', text: 'Open Invisible Support Portal ↗' }),
      el('button', {
        type: 'button',
        class: 'btn btn-sm btn-teal',
        text: 'Check Session & List Snapshots',
        onclick: async () => {
          try {
            cloudStatus.textContent = 'Checking session…';
            const { owner, rows } = await cloud.listCloudProjects();
            cloudStatus.textContent = `Connected as ${owner.email || owner.id} · ${rows.length} cloud snapshot(s) found.`;
            cloudListHost.replaceChildren();
            if (!rows.length) {
              cloudListHost.append(el('p', { class: 'text-sm text-dim', text: 'No ZX-Vave cloud snapshots saved yet.' }));
              return;
            }
            for (const row of rows) {
              const isNewFormat = row?.exif?.zxfirmwares?.schema === 'ZXF-FM1-ASSET-1';
              cloudListHost.append(
                el(
                  'div',
                  { class: 'feed-item flex-between' },
                  el(
                    'div',
                    {},
                    el('div', { class: 'feed-item-title', text: row.title || row.name }),
                    el('div', { class: 'feed-item-time', text: `${store.formatBytes(row.size_bytes)} · ${store.formatRelativeTime(row.created_at)}` })
                  ),
                  isNewFormat
                    ? el('button', {
                        type: 'button',
                        class: 'btn btn-sm btn-primary',
                        text: 'Restore',
                        onclick: async () => {
                          try {
                            const bundle = await cloud.pullProject(row.id, (m) => { cloudStatus.textContent = m; });
                            const p = await store.importBundle(bundle);
                            notify(`Restored "${p.title}" from cloud.`, 'success');
                            location.hash = `#/projects/${p.id}/overview`;
                          } catch (err) {
                            notify(err.message, 'error');
                          }
                        },
                      })
                    : el('span', { class: 'badge', text: 'Legacy archive' })
                )
              );
            }
          } catch (err) {
            cloudStatus.textContent = err.message;
            notify(err.message, 'error');
          }
        },
      })
    ),
    cloudListHost
  );

  // Local Browser Storage Inspector
  const storageCard = el(
    'section',
    { class: 'card form-stack mt-3' },
    el('h2', { class: 'card-title', text: 'Browser Storage & Programmatic API' }),
    el('p', {
      class: 'text-sm text-muted',
      style: 'margin:0',
      text: `IndexedDB ("zx-fm1-workbench"): ${stats.localProjects} local project(s), ${stats.localBlobs} binary blob(s) (${store.formatBytes(stats.localBlobBytes)}), ${stats.localRuns} saved emulator session(s). Persistent storage: ${stats.persisted ? 'Granted' : 'Standard'}.`,
    }),
    el(
      'div',
      { class: 'btn-row' },
      el('button', {
        type: 'button',
        class: 'btn btn-sm',
        text: 'Request Persistent Storage',
        onclick: async () => {
          const ok = await navigator.storage?.persist?.();
          notify(ok ? 'Persistent browser storage granted.' : 'Browser did not grant persistent storage.');
          await renderAgentSyncView();
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn btn-sm btn-danger',
        text: 'Clear All Local Projects',
        onclick: async () => {
          if (!confirm('Remove all locally stored projects, files, and emulator runs from this browser?')) return;
          await store.clearLocalWorkspace();
          notify('Cleared all local browser projects.', 'success');
          await renderAgentSyncView();
        },
      })
    ),
    el('pre', {
      class: 'codebox',
      text:
        '// Browser Agent API available on window.ZXWorkbench:\n' +
        'await ZXWorkbench.listProjects()\n' +
        'await ZXWorkbench.createProject({ title: "FM1-OS", target: "fm1", summary: "..." })\n' +
        'await ZXWorkbench.importBundle(jsonObject)\n' +
        'await ZXWorkbench.exportBundle("fm1-os")',
    })
  );

  grid.append(agentCard, cloudCard);
  appRoot.append(grid, storageCard);
}

// ---------- Main Router ----------

async function renderRoute() {
  const { section, segments, params } = parseHash();

  if (activeView === 'emulator' && section !== 'emulator') {
    emulator.unmount();
  }
  activeView = section;
  setActiveNav(section === 'projects' || section === 'emulator' || section === 'hardware' || section === 'agent' ? section : 'projects');

  try {
    if (section === 'emulator') {
      await emulator.mount(appRoot, {
        projectId: params.get('project'),
        buildId: params.get('build'),
      });
    } else if (section === 'hardware') {
      renderHardwareGuide(appRoot);
    } else if (section === 'agent') {
      await renderAgentSyncView();
    } else if (segments[1]) {
      await renderProjectDetail(decodeURIComponent(segments[1]), segments[2] || 'overview');
    } else {
      await renderProjectsIndex();
    }
    blockgui.triggerMaterialize(appRoot);
    spectrumBar.pulse();
  } catch (err) {
    appRoot.replaceChildren(
      el(
        'section',
        { class: 'empty-hero' },
        el('h2', { text: 'View Error' }),
        el('p', { text: err.message }),
        el('a', { class: 'btn btn-primary', href: '#/projects', text: 'Return to Projects' })
      )
    );
  }
}

// Expose clean Agent + BlockGUI API on window
window.ZXWorkbench = Object.freeze({
  version: '2.1.0-blockgui',
  listProjects: store.listProjects,
  getProject: store.getProject,
  createProject: store.createProject,
  updateProjectMeta: store.updateProjectMeta,
  deleteProject: store.deleteProject,
  addMilestone: store.addMilestone,
  addActivity: store.addActivity,
  saveDoc: store.saveDoc,
  addBuild: store.addBuild,
  exportBundle: store.exportBundle,
  importBundle: store.importBundle,
  clearLocalWorkspace: store.clearLocalWorkspace,
  cloud,
  blockgui: {
    getAppearance: blockgui.getAppearance,
    setAppearance: blockgui.setAppearance,
    pulseSpectrum: () => spectrumBar.pulse(),
    openAppearance: () => document.getElementById('btn-appearance')?.click(),
  },
  refresh: renderRoute,
});

window.addEventListener('hashchange', () => void renderRoute());
void renderRoute();

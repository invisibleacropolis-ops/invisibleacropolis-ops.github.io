/**
 * store.js — Unified Agent-First + Local Browser Storage Engine.
 *
 * Combines:
 *   1. Static Agent Workspace feed (./workspace/manifest.json + project files)
 *   2. Fresh Local IndexedDB store ('zx-fm1-workbench', v1) — zero legacy bloat
 *   3. Portable ZX-FM1-BUNDLE-1 JSON import/export for Agents & Cloud Sync
 */

const DB_NAME = 'zx-fm1-workbench';
const DB_VERSION = 1;

export const LIMITS = Object.freeze({
  maxFileBytes: 16 * 1024 * 1024,
  maxBundleBytes: 96 * 1024 * 1024,
});

export const TARGET_LABELS = Object.freeze({
  fm1: 'MVAVE FM-1',
  'smk37-pro': 'M-VAVE SMK-37 Pro',
});

export const STATUS_OPTIONS = Object.freeze([
  ['planning', 'Planning'],
  ['active', 'Active Development'],
  ['testing', 'Testing'],
  ['release', 'Release'],
  ['paused', 'Paused'],
  ['archived', 'Archived'],
]);

export const now = () => new Date().toISOString();
export const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;

export function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export async function sha256Hex(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i += 16384) {
    out += String.fromCharCode(...arr.subarray(i, i + 16384));
  }
  return btoa(out);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatRelativeTime(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diff = Math.round((Date.now() - ms) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 14) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs', { keyPath: 'sha256' });
      }
      if (!db.objectStoreNames.contains('runs')) {
        const runs = db.createObjectStore('runs', { keyPath: 'id' });
        runs.createIndex('projectId', 'projectId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local database'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function idbReq(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('Database operation failed'));
  });
}

async function tx(stores, mode, fn) {
  const db = await openDb();
  const transaction = db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
  });
  const map = Object.fromEntries(stores.map((s) => [s, transaction.objectStore(s)]));
  const result = await fn(map);
  await done;
  return result;
}

// ---------- Static Agent Workspace Loader ----------

let cachedManifest = null;

export async function fetchWorkspaceManifest(force = false) {
  if (cachedManifest && !force) return cachedManifest;
  try {
    const url = new URL('../../workspace/manifest.json', import.meta.url);
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return { schema: 'ZX-FM1-MANIFEST-1', projects: [] };
    const data = await res.json();
    if (data?.schema !== 'ZX-FM1-MANIFEST-1' || !Array.isArray(data.projects)) {
      return { schema: 'ZX-FM1-MANIFEST-1', projects: [] };
    }
    cachedManifest = data;
    return data;
  } catch {
    return { schema: 'ZX-FM1-MANIFEST-1', projects: [] };
  }
}

async function fetchWorkspaceProject(summary) {
  const url = new URL(`../../workspace/${summary.projectPath}`, import.meta.url);
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Failed to fetch workspace project (${res.status})`);
  const project = await res.json();
  return normalizeProject({ ...project, origin: 'workspace' });
}

export async function fetchWorkspaceText(projectId, relPath) {
  const url = new URL(`../../workspace/projects/${encodeURIComponent(projectId)}/${relPath}`, import.meta.url);
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Document unavailable (${res.status})`);
  return res.text();
}

export async function fetchWorkspaceBytes(projectId, relPath) {
  const url = new URL(`../../workspace/projects/${encodeURIComponent(projectId)}/${relPath}`, import.meta.url);
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`File unavailable (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

// ---------- Normalization ----------

export function normalizeProject(input) {
  const stamp = now();
  return {
    schema: 'ZX-FM1-PROJECT-1',
    id: input.id,
    title: String(input.title || 'Untitled Project').trim(),
    target: input.target === 'smk37-pro' ? 'smk37-pro' : 'fm1',
    status: input.status || 'active',
    summary: String(input.summary || '').trim(),
    repoUrl: String(input.repoUrl || '').trim(),
    hardwareNotes: String(input.hardwareNotes || '').trim(),
    notebook: String(input.notebook || ''),
    origin: input.origin || 'local',
    cloud: input.cloud || null,
    createdAt: input.createdAt || stamp,
    updatedAt: input.updatedAt || stamp,
    milestones: Array.isArray(input.milestones) ? input.milestones : [],
    activity: Array.isArray(input.activity) ? input.activity : [],
    docs: Array.isArray(input.docs) ? input.docs : [],
    builds: Array.isArray(input.builds) ? input.builds : [],
    files: Array.isArray(input.files) ? input.files : [],
  };
}

// ---------- Unified Project Operations ----------

export async function listProjects() {
  const [manifest, localRows] = await Promise.all([
    fetchWorkspaceManifest(),
    tx(['projects'], 'readonly', (s) => idbReq(s.projects.getAll())).catch(() => []),
  ]);

  const byId = new Map();

  for (const item of manifest.projects || []) {
    byId.set(item.id, {
      id: item.id,
      title: item.title,
      target: item.target || 'fm1',
      status: item.status || 'active',
      summary: item.summary || '',
      origin: 'workspace',
      projectPath: item.projectPath,
      updatedAt: item.updatedAt,
      createdAt: item.createdAt,
      counts: item.counts || { docs: 0, builds: 0, files: 0, milestones: 0, milestonesDone: 0, activity: 0 },
      latestBuild: item.latestBuild || null,
      latestActivity: item.latestActivity || null,
    });
  }

  for (const raw of localRows) {
    const p = normalizeProject(raw);
    const done = p.milestones.filter((m) => m.status === 'done').length;
    const latestBuild = [...p.builds].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
    const latestActivity = [...p.activity].sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
    byId.set(p.id, {
      id: p.id,
      title: p.title,
      target: p.target,
      status: p.status,
      summary: p.summary,
      origin: p.cloud ? 'cloud' : 'local',
      cloud: p.cloud,
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
      counts: {
        docs: p.docs.length,
        builds: p.builds.length,
        files: p.files.length,
        milestones: p.milestones.length,
        milestonesDone: done,
        activity: p.activity.length,
      },
      latestBuild: latestBuild ? { label: latestBuild.label, format: latestBuild.format, createdAt: latestBuild.createdAt } : null,
      latestActivity: latestActivity ? { title: latestActivity.title, kind: latestActivity.kind, at: latestActivity.at } : null,
    });
  }

  return [...byId.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function getProject(id) {
  const local = await tx(['projects'], 'readonly', (s) => idbReq(s.projects.get(id))).catch(() => null);
  if (local) return normalizeProject(local);

  const manifest = await fetchWorkspaceManifest();
  const entry = (manifest.projects || []).find((p) => p.id === id);
  if (!entry) return null;
  return fetchWorkspaceProject(entry);
}

export async function saveLocalProject(project) {
  const next = normalizeProject({ ...project, updatedAt: now() });
  await tx(['projects'], 'readwrite', (s) => idbReq(s.projects.put(next)));
  return next;
}

export async function createProject({ title, id, target = 'fm1', status = 'active', summary = '', repoUrl = '' }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Project name is required.');
  const baseSlug = slugify(id || cleanTitle) || `fm1-${Date.now().toString(36)}`;
  const existing = await getProject(baseSlug);
  const finalId = existing ? `${baseSlug}-${crypto.randomUUID().slice(0, 4)}` : baseSlug;

  const stamp = now();
  const project = normalizeProject({
    id: finalId,
    title: cleanTitle,
    target: target === 'smk37-pro' ? 'smk37-pro' : 'fm1',
    status,
    summary: String(summary || '').trim(),
    repoUrl: String(repoUrl || '').trim(),
    origin: 'local',
    createdAt: stamp,
    updatedAt: stamp,
    milestones: [
      { id: uid('ms'), title: 'Define hardware & memory map constraints', status: 'todo', note: '', updatedAt: stamp },
      { id: uid('ms'), title: 'Boot first raw-XIP image in FM-1 emulator', status: 'todo', note: '', updatedAt: stamp },
    ],
    activity: [
      {
        id: uid('log'),
        at: stamp,
        author: 'Owner',
        kind: 'update',
        title: 'Project created',
        body: `Initialized ${cleanTitle} for ${TARGET_LABELS[target] || 'MVAVE FM-1'}.`,
      },
    ],
    docs: [],
    builds: [],
    files: [],
  });

  await saveLocalProject(project);
  return project;
}

async function ensureMutableProject(id) {
  const existing = await getProject(id);
  if (!existing) throw new Error(`Project "${id}" not found.`);
  return existing;
}

export async function updateProjectMeta(id, patch) {
  const p = await ensureMutableProject(id);
  if (patch.title !== undefined) {
    const t = String(patch.title).trim();
    if (!t) throw new Error('Project title cannot be empty.');
    p.title = t;
  }
  if (patch.target !== undefined) p.target = patch.target === 'smk37-pro' ? 'smk37-pro' : 'fm1';
  if (patch.status !== undefined) p.status = patch.status;
  if (patch.summary !== undefined) p.summary = String(patch.summary).trim();
  if (patch.repoUrl !== undefined) p.repoUrl = String(patch.repoUrl).trim();
  if (patch.hardwareNotes !== undefined) p.hardwareNotes = String(patch.hardwareNotes).trim();
  if (patch.notebook !== undefined) p.notebook = String(patch.notebook);
  if (patch.cloud !== undefined) p.cloud = patch.cloud;
  return saveLocalProject(p);
}

export async function deleteProject(id) {
  await tx(['projects', 'runs'], 'readwrite', async (s) => {
    await idbReq(s.projects.delete(id));
    const runs = await idbReq(s.runs.index('projectId').getAll(id));
    for (const r of runs) await idbReq(s.runs.delete(r.id));
  });
}

// ---------- Milestones & Activity ----------

export async function addMilestone(projectId, title, note = '') {
  const clean = String(title || '').trim();
  if (!clean) throw new Error('Milestone title is required.');
  const p = await ensureMutableProject(projectId);
  const stamp = now();
  p.milestones.push({ id: uid('ms'), title: clean, status: 'todo', note: String(note || '').trim(), updatedAt: stamp });
  p.activity.unshift({ id: uid('log'), at: stamp, author: 'Owner', kind: 'milestone', title: `Added milestone: ${clean}`, body: note });
  return saveLocalProject(p);
}

export async function cycleMilestone(projectId, milestoneId, nextStatus) {
  const p = await ensureMutableProject(projectId);
  const m = p.milestones.find((item) => item.id === milestoneId);
  if (!m) throw new Error('Milestone not found.');
  const order = ['todo', 'in_progress', 'done', 'blocked'];
  m.status = nextStatus || order[(order.indexOf(m.status) + 1) % order.length];
  m.updatedAt = now();
  return saveLocalProject(p);
}

export async function deleteMilestone(projectId, milestoneId) {
  const p = await ensureMutableProject(projectId);
  p.milestones = p.milestones.filter((m) => m.id !== milestoneId);
  return saveLocalProject(p);
}

export async function addActivity(projectId, { author = 'Owner', kind = 'update', title, body = '' }) {
  const clean = String(title || '').trim();
  if (!clean) throw new Error('Entry title is required.');
  const p = await ensureMutableProject(projectId);
  p.activity.unshift({
    id: uid('log'),
    at: now(),
    author: String(author || 'Owner').trim(),
    kind,
    title: clean,
    body: String(body || '').trim(),
  });
  return saveLocalProject(p);
}

// ---------- Docs ----------

export async function saveDoc(projectId, { id, title, category = 'spec', content = '' }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Document title is required.');
  const p = await ensureMutableProject(projectId);
  const buf = new TextEncoder().encode(content);
  const digest = await sha256Hex(buf);
  const stamp = now();

  const existingIdx = id ? p.docs.findIndex((d) => d.id === id) : -1;
  const doc = {
    id: existingIdx >= 0 ? p.docs[existingIdx].id : uid('doc'),
    title: cleanTitle,
    category,
    content,
    sha256: digest,
    bytes: buf.length,
    updatedAt: stamp,
  };

  if (existingIdx >= 0) p.docs[existingIdx] = doc;
  else p.docs.unshift(doc);

  p.activity.unshift({
    id: uid('log'),
    at: stamp,
    author: 'Owner',
    kind: 'update',
    title: `${existingIdx >= 0 ? 'Edited' : 'Added'} doc: ${cleanTitle}`,
    body: `Category: ${category} · ${formatBytes(buf.length)}`,
  });

  await saveLocalProject(p);
  return doc;
}

export async function deleteDoc(projectId, docId) {
  const p = await ensureMutableProject(projectId);
  p.docs = p.docs.filter((d) => d.id !== docId);
  return saveLocalProject(p);
}

export async function readDocContent(project, doc) {
  if (typeof doc.content === 'string') return doc.content;
  if (doc.path) return fetchWorkspaceText(project.id, doc.path);
  return '';
}

// ---------- Binary Blobs, Builds & Files ----------

export async function putBlob(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (arr.length > LIMITS.maxFileBytes) {
    throw new Error(`File exceeds ${formatBytes(LIMITS.maxFileBytes)} limit.`);
  }
  const digest = await sha256Hex(arr);
  await tx(['blobs'], 'readwrite', async (s) => {
    const existing = await idbReq(s.blobs.get(digest));
    if (!existing) {
      await idbReq(s.blobs.put({ sha256: digest, bytes: arr.length, blob: new Blob([arr]) }));
    }
  });
  return { sha256: digest, bytes: arr.length };
}

export async function getBlobBytes(project, item) {
  if (item.sha256) {
    const row = await tx(['blobs'], 'readonly', (s) => idbReq(s.blobs.get(item.sha256))).catch(() => null);
    if (row?.blob) {
      const bytes = new Uint8Array(await row.blob.arrayBuffer());
      if (await sha256Hex(bytes) !== item.sha256) throw new Error('Stored file failed SHA-256 verification.');
      return bytes;
    }
  }
  if (item.path && project?.id) {
    const bytes = await fetchWorkspaceBytes(project.id, item.path);
    if (item.sha256 && await sha256Hex(bytes) !== item.sha256) {
      throw new Error('Workspace file failed SHA-256 verification.');
    }
    return bytes;
  }
  throw new Error('Binary file bytes are not available locally.');
}

export async function addBuild(projectId, meta, file) {
  if (!file) throw new Error('Select a firmware file.');
  const label = String(meta.label || '').trim();
  if (!label) throw new Error('Version label is required.');
  const p = await ensureMutableProject(projectId);
  const raw = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  if (raw.length === 0) throw new Error('Firmware file is empty.');

  const format = meta.format || 'raw-xip';
  let entry = null;
  let mhz = null;
  if (format === 'raw-xip') {
    if (raw.length < 2 || raw.length > 1024 * 1024) {
      throw new Error('Raw XIP image must be between 2 bytes and 1 MiB.');
    }
    entry = Number(meta.entry ?? 0x02000000);
    mhz = Number(meta.mhz ?? 120);
    if (!Number.isInteger(entry) || entry % 2 !== 0 || entry < 0x02000000 || entry >= 0x02000000 + raw.length) {
      throw new Error('Entry address must be an even hex address inside this raw XIP image (starting at 0x02000000).');
    }
  }

  const stored = await putBlob(raw);
  const stamp = now();
  const build = {
    id: uid('build'),
    label,
    target: meta.target === 'smk37-pro' ? 'smk37-pro' : 'fm1',
    format,
    channel: meta.channel || 'dev',
    entry,
    mhz,
    fileName: file.name || `${label}.bin`,
    sha256: stored.sha256,
    bytes: stored.bytes,
    commit: String(meta.commit || '').trim(),
    notes: String(meta.notes || '').trim(),
    createdAt: stamp,
  };

  p.builds.unshift(build);
  p.activity.unshift({
    id: uid('log'),
    at: stamp,
    author: 'Owner',
    kind: 'build',
    title: `Uploaded build ${label} (${format})`,
    body: `${build.fileName} · ${formatBytes(build.bytes)} · SHA-256 ${build.sha256.slice(0, 12)}…`,
  });

  await saveLocalProject(p);
  return build;
}

export async function deleteBuild(projectId, buildId) {
  const p = await ensureMutableProject(projectId);
  p.builds = p.builds.filter((b) => b.id !== buildId);
  return saveLocalProject(p);
}

export async function addFile(projectId, file, { category = 'asset', note = '' } = {}) {
  if (!file) throw new Error('Select a file.');
  const p = await ensureMutableProject(projectId);
  const raw = new Uint8Array(await file.arrayBuffer());
  const stored = await putBlob(raw);
  const stamp = now();
  const item = {
    id: uid('file'),
    name: file.name || 'attachment.bin',
    category,
    mime: file.type || 'application/octet-stream',
    bytes: stored.bytes,
    sha256: stored.sha256,
    note: String(note || '').trim(),
    createdAt: stamp,
  };
  p.files.unshift(item);
  await saveLocalProject(p);
  return item;
}

export async function deleteFile(projectId, fileId) {
  const p = await ensureMutableProject(projectId);
  p.files = p.files.filter((f) => f.id !== fileId);
  return saveLocalProject(p);
}

// ---------- Emulator Run Logs ----------

export async function saveRun(run) {
  const record = { ...run, id: run.id || uid('run'), savedAt: now() };
  await tx(['runs'], 'readwrite', (s) => idbReq(s.runs.put(record)));
  return record;
}

export async function listRuns(projectId = null) {
  const rows = await tx(['runs'], 'readonly', (s) =>
    projectId ? idbReq(s.runs.index('projectId').getAll(projectId)) : idbReq(s.runs.getAll())
  ).catch(() => []);
  return rows.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

// ---------- Portable Bundle Export & Import ----------

export async function exportBundle(projectId) {
  const p = await getProject(projectId);
  if (!p) throw new Error('Project not found.');
  const copy = structuredClone(p);
  delete copy.origin;

  for (const doc of copy.docs) {
    if (typeof doc.content !== 'string' && doc.path) {
      doc.content = await readDocContent(p, doc);
    }
  }

  const blobMap = new Map();
  for (const item of [...copy.builds, ...copy.files]) {
    if (!item.sha256 || blobMap.has(item.sha256)) continue;
    try {
      const bytes = await getBlobBytes(p, item);
      blobMap.set(item.sha256, {
        sha256: item.sha256,
        bytes: bytes.length,
        data: bytesToBase64(bytes),
      });
    } catch {
      // Skip missing optional blobs gracefully
    }
  }

  return {
    schema: 'ZX-FM1-BUNDLE-1',
    exportedAt: now(),
    project: copy,
    blobs: [...blobMap.values()],
  };
}

export async function importBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') throw new Error('Invalid JSON bundle.');

  // Support both ZX-FM1-BUNDLE-1 and bare ZX-FM1-PROJECT-1 JSON files
  let project;
  let blobs = [];
  if (bundle.schema === 'ZX-FM1-BUNDLE-1' && bundle.project) {
    project = normalizeProject(bundle.project);
    blobs = Array.isArray(bundle.blobs) ? bundle.blobs : [];
  } else if (bundle.schema === 'ZX-FM1-PROJECT-1' && bundle.id) {
    project = normalizeProject(bundle);
  } else {
    throw new Error('Unsupported bundle format. Expected schema "ZX-FM1-BUNDLE-1" or "ZX-FM1-PROJECT-1".');
  }

  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(project.id)) {
    project.id = slugify(project.id || project.title) || `fm1-${Date.now().toString(36)}`;
  }

  for (const b of blobs) {
    if (!b?.sha256 || typeof b.data !== 'string') continue;
    const raw = base64ToBytes(b.data);
    const actual = await sha256Hex(raw);
    if (actual !== b.sha256) {
      throw new Error(`Bundle blob checksum mismatch for ${b.sha256.slice(0, 12)}…`);
    }
    await putBlob(raw);
  }

  project.origin = project.cloud ? 'cloud' : 'local';
  return saveLocalProject(project);
}

export async function clearLocalWorkspace() {
  await tx(['projects', 'blobs', 'runs'], 'readwrite', async (s) => {
    await idbReq(s.projects.clear());
    await idbReq(s.blobs.clear());
    await idbReq(s.runs.clear());
  });
}

export async function storageStats() {
  const [projects, blobs, runs] = await Promise.all([
    tx(['projects'], 'readonly', (s) => idbReq(s.projects.count())).catch(() => 0),
    tx(['blobs'], 'readonly', (s) => idbReq(s.blobs.getAll())).catch(() => []),
    tx(['runs'], 'readonly', (s) => idbReq(s.runs.count())).catch(() => 0),
  ]);
  const totalBlobBytes = blobs.reduce((sum, b) => sum + (b.bytes || 0), 0);
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  return {
    localProjects: projects,
    localBlobs: blobs.length,
    localBlobBytes: totalBlobBytes,
    localRuns: runs,
    persisted: !!persisted,
    quota: estimate?.quota || null,
    usage: estimate?.usage || null,
  };
}

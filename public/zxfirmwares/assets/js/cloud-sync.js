/**
 * cloud-sync.js — Optional Invisible Support Private Supabase Storage Sync.
 *
 * Reuses the existing same-origin Invisible Support auth session without
 * copying or replacing credentials. Stores verified ZX-FM1-BUNDLE-1 snapshots
 * and content-addressed blobs under the authenticated owner's private path.
 */

import { base64ToBytes, bytesToBase64, sha256Hex } from './store.js';

export const SUPPORT = Object.freeze({
  url: 'https://guoyqsfvqllyhlsrknml.supabase.co',
  key: 'sb_publishable_ed-VTx2u60tI9SnQeVbGRQ_IEHA36FO',
  bucket: 'invisible-support-assets',
  table: 'assets',
  sessionKey: 'sb-guoyqsfvqllyhlsrknml-auth-token',
  portal: '/InvisibleSupport/',
});

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH_RE = /^[a-f0-9]{64}$/;
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(SUPPORT.sessionKey) || 'null');
  } catch {
    return null;
  }
}

function getToken(expectedOwnerId = null) {
  const s = readSession();
  if (!s?.access_token || !UUID_RE.test(s.user?.id || '')) {
    throw new Error('Not signed in to Invisible Support. Open the Invisible Support portal to sign in, then return here.');
  }
  if (s.expires_at && s.expires_at * 1000 < Date.now() + 15000) {
    throw new Error('Invisible Support session expired. Renew it in the portal, then retry.');
  }
  if (expectedOwnerId && s.user.id !== expectedOwnerId) {
    throw new Error('Signed-in Invisible Support account does not match this project owner.');
  }
  return { token: s.access_token, userId: s.user.id };
}

async function apiRequest(path, { ownerId, method = 'GET', headers = {}, body } = {}) {
  const { token } = getToken(ownerId);
  const res = await fetch(SUPPORT.url + path, {
    method,
    headers: {
      apikey: SUPPORT.key,
      Authorization: `Bearer ${token}`,
      ...headers,
    },
    body,
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    throw new Error(`Invisible Support request failed (HTTP ${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function apiJson(path, opts) {
  const bytes = await apiRequest(path, opts);
  if (!bytes.length) return null;
  return JSON.parse(new TextDecoder().decode(bytes));
}

function objectPath(ownerId, assetId) {
  return `${ownerId}/documents/${assetId}/content`;
}

export async function checkSession() {
  const user = await apiJson('/auth/v1/user');
  if (!UUID_RE.test(user?.id || '')) {
    throw new Error('Invisible Support did not confirm an authenticated user.');
  }
  return { id: user.id, email: user.email || '' };
}

async function getRow(assetId, ownerId) {
  const rows = await apiJson(
    `/rest/v1/${SUPPORT.table}?id=eq.${encodeURIComponent(assetId)}&owner_id=eq.${ownerId}&select=*&limit=2`,
    { ownerId }
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function putVerifiedAsset({ ownerId, assetId, project, name, mime, bytes, role, sha256 }) {
  const storagePath = objectPath(ownerId, assetId);
  const existing = await getRow(assetId, ownerId);

  if (!existing) {
    try {
      await apiRequest(`/storage/v1/object/${SUPPORT.bucket}/${encodePath(storagePath)}`, {
        ownerId,
        method: 'POST',
        headers: { 'Content-Type': mime || 'application/octet-stream', 'x-upsert': 'false' },
        body: new Blob([bytes], { type: mime || 'application/octet-stream' }),
      });
    } catch {
      // May already exist in object storage from an earlier attempt; verify via read-back below.
    }

    const meta = {
      id: assetId,
      owner_id: ownerId,
      kind: 'document',
      name,
      title: `[ZX-Vave FM-1 / ${project.title}] ${name}`,
      description: 'Private ZX-Vave FM-1 workbench snapshot asset.',
      alt: '',
      mime_type: mime || 'application/octet-stream',
      size_bytes: bytes.length,
      storage_path: storagePath,
      exif: {
        zxfirmwares: {
          schema: 'ZXF-FM1-ASSET-1',
          projectId: project.id,
          role,
          sha256,
        },
      },
    };

    try {
      await apiJson(`/rest/v1/${SUPPORT.table}`, {
        ownerId,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(meta),
      });
    } catch (err) {
      const check = await getRow(assetId, ownerId);
      if (!check) throw err;
    }
  }

  // Authenticated read-back verification
  const readBack = await apiRequest(`/storage/v1/object/authenticated/${SUPPORT.bucket}/${encodePath(storagePath)}`, {
    ownerId,
  });
  if (readBack.length !== bytes.length || (await sha256Hex(readBack)) !== sha256) {
    throw new Error(`Cloud verification failed for ${name}`);
  }

  return { id: assetId, ownerId, path: storagePath, size: bytes.length, sha256 };
}

export async function pushProject(bundle, onProgress = () => {}) {
  const owner = await checkSession();
  const refs = [];
  const blobs = bundle.blobs || [];

  for (let i = 0; i < blobs.length; i++) {
    const b = blobs[i];
    if (!HASH_RE.test(b.sha256)) continue;
    onProgress(`Uploading blob ${i + 1}/${blobs.length}…`);
    const bytes = base64ToBytes(b.data);
    const assetId = `zxf-blob-${owner.id}_${b.sha256.slice(0, 32)}`;
    const ref = await putVerifiedAsset({
      ownerId: owner.id,
      assetId,
      project: bundle.project,
      name: `${b.sha256.slice(0, 12)}.bin`,
      mime: 'application/octet-stream',
      bytes,
      role: 'blob',
      sha256: b.sha256,
    });
    refs.push(ref);
  }

  onProgress('Uploading project snapshot manifest…');
  const snapshotId = `zxf-project-${owner.id}_${crypto.randomUUID()}`;
  const cloudMeta = {
    provider: 'invisible-support',
    ownerId: owner.id,
    assetId: snapshotId,
    syncedAt: new Date().toISOString(),
  };

  const payload = {
    schema: 'ZX-FM1-CLOUD-1',
    syncedAt: cloudMeta.syncedAt,
    project: { ...bundle.project, cloud: cloudMeta },
    refs,
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(payload));
  const manifestHash = await sha256Hex(manifestBytes);

  await putVerifiedAsset({
    ownerId: owner.id,
    assetId: snapshotId,
    project: bundle.project,
    name: `${bundle.project.id}-snapshot.json`,
    mime: 'application/json',
    bytes: manifestBytes,
    role: 'project',
    sha256: manifestHash,
  });

  onProgress('Cloud snapshot verified.');
  return cloudMeta;
}

export async function listCloudProjects() {
  const owner = await checkSession();
  const rows = await apiJson(
    `/rest/v1/${SUPPORT.table}?owner_id=eq.${owner.id}&exif->zxfirmwares->>role=eq.project&select=*&order=created_at.desc&limit=100`,
    { ownerId: owner.id }
  );
  return { owner, rows: Array.isArray(rows) ? rows : [] };
}

export async function pullProject(assetId, onProgress = () => {}) {
  const owner = await checkSession();
  const row = await getRow(assetId, owner.id);
  if (!row?.storage_path) throw new Error('Cloud snapshot not found.');

  onProgress('Downloading project manifest…');
  const raw = await apiRequest(`/storage/v1/object/authenticated/${SUPPORT.bucket}/${encodePath(row.storage_path)}`, {
    ownerId: owner.id,
  });
  const doc = JSON.parse(new TextDecoder().decode(raw));
  if (doc.schema !== 'ZX-FM1-CLOUD-1' || !doc.project) {
    throw new Error('This cloud asset uses an incompatible legacy snapshot format.');
  }

  const blobs = [];
  const refs = doc.refs || [];
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    onProgress(`Downloading verified file ${i + 1}/${refs.length}…`);
    const bytes = await apiRequest(`/storage/v1/object/authenticated/${SUPPORT.bucket}/${encodePath(ref.path)}`, {
      ownerId: owner.id,
    });
    if ((await sha256Hex(bytes)) !== ref.sha256) {
      throw new Error(`Checksum mismatch on cloud blob ${ref.sha256.slice(0, 12)}`);
    }
    blobs.push({ sha256: ref.sha256, bytes: bytes.length, data: bytesToBase64(bytes) });
  }

  onProgress('Cloud project restored.');
  return {
    schema: 'ZX-FM1-BUNDLE-1',
    exportedAt: doc.syncedAt,
    project: doc.project,
    blobs,
  };
}

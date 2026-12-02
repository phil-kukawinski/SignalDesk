const { databaseRequest } = require('./core');

// Deletes uploads nobody uses anymore. A file is removed only when it is older than
// KEEP_DAYS and no draft, saved post, or recent scheduled post refers to it. If any
// reference can't be read, nothing is deleted.

const BUCKET = 'social-media';
const KEEP_DAYS = 30;
const PATH_PATTERN = /\/storage\/v1\/object\/public\/social-media\/([^"'?#\s)\\]+)/g;

function storageRequest(path, { method = 'GET', body } = {}) {
  return fetch(`${process.env.SUPABASE_URL}/storage/v1/${path}`, {
    method,
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'content-type': 'application/json'
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  }).then(async (response) => {
    if (!response.ok) throw new Error(`Storage returned HTTP ${response.status}.`);
    return response.json().catch(() => null);
  });
}

async function listFolder(prefix) {
  const items = [];
  for (let offset = 0; offset < 10000; offset += 1000) {
    const page = await storageRequest(`object/list/${BUCKET}`, { method: 'POST', body: { prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } } }) || [];
    items.push(...page);
    if (page.length < 1000) break;
  }
  return items;
}

function collectPaths(value, into) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  for (const match of text.matchAll(PATH_PATTERN)) {
    try { into.add(decodeURIComponent(match[1])); } catch { into.add(match[1]); }
  }
}

async function referencedPaths(keepSince) {
  const used = new Set();
  const [posts, drafts, sharedDrafts, states, uploads, emails] = await Promise.all([
    databaseRequest(`scheduled_posts?or=(status.in.(pending_approval,scheduled,publishing),updated_at.gte.${keepSince})&select=content`),
    databaseRequest('user_drafts?select=draft,saved'),
    databaseRequest('saved_drafts?select=draft'),
    databaseRequest('workspace_state?select=state'),
    databaseRequest('client_uploads?select=path').catch(() => []),
    // Deleted emails count too: an exported email's pictures may be in people's inboxes.
    databaseRequest('emails?select=doc')
  ]);
  if (!Array.isArray(emails) || !Array.isArray(posts) || !Array.isArray(drafts) || !Array.isArray(sharedDrafts) || !Array.isArray(states)) throw new Error('Could not read media references.');
  (uploads || []).forEach((row) => used.add(row.path));
  posts.forEach((row) => collectPaths(row.content, used));
  drafts.forEach((row) => { collectPaths(row.draft, used); collectPaths(row.saved, used); });
  sharedDrafts.forEach((row) => collectPaths(row.draft, used));
  states.forEach((row) => collectPaths(row.state, used));
  emails.forEach((row) => collectPaths(row.doc, used));
  return used;
}

async function cleanupMedia({ limit = 200, now = Date.now() } = {}) {
  const cutoff = now - KEEP_DAYS * 86400000;
  const used = await referencedPaths(new Date(cutoff).toISOString());
  const stale = [];
  for (const folder of await listFolder('')) {
    if (folder.id) continue; // uploads always live in a per-person folder
    for (const file of await listFolder(folder.name)) {
      // Profile photos are in use for as long as the person keeps them, with no post pointing at them.
      if (!file.id || file.name.startsWith('avatar-')) continue;
      const path = `${folder.name}/${file.name}`;
      const created = Date.parse(file.created_at || file.updated_at);
      if (Number.isFinite(created) && created < cutoff && !used.has(path)) stale.push(path);
      if (stale.length >= limit) break;
    }
    if (stale.length >= limit) break;
  }
  if (stale.length) await storageRequest(`object/${BUCKET}`, { method: 'DELETE', body: { prefixes: stale } });
  return { deleted: stale.length, referenced: used.size };
}

// Storage used by each workspace, in media_files, for storage limits later (docs/pricing-plan.md).
// Uploads sit in each person's folder, and a person belongs to one workspace. Profile photos don't
// count. Files deleted since the last run drop out.
async function syncMediaFiles({ now = new Date() } = {}) {
  const members = await databaseRequest('workspace_members?select=user_id,workspace_id');
  if (!Array.isArray(members)) throw new Error('Could not read workspace members.');
  const workspaceOf = new Map(members.map((row) => [row.user_id, row.workspace_id]));
  const seenAt = now.toISOString();
  const rows = [];
  for (const folder of await listFolder('')) {
    if (folder.id) continue;
    const userId = /^[0-9a-f-]{36}$/i.test(folder.name) ? folder.name : null;
    // Files clients send through a review link live in c-<workspace id>/.
    const clientFolder = /^c-([0-9a-f-]{36})$/i.exec(folder.name)?.[1] || null;
    for (const file of await listFolder(folder.name)) {
      if (!file.id || file.name.startsWith('avatar-')) continue;
      rows.push({
        path: `${folder.name}/${file.name}`, workspace_id: clientFolder || workspaceOf.get(userId) || null, user_id: userId,
        size_bytes: Math.max(0, Number(file.metadata?.size) || 0), created_at: file.created_at || seenAt, seen_at: seenAt
      });
    }
  }
  for (let index = 0; index < rows.length; index += 500) {
    await databaseRequest('media_files?on_conflict=path', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(index, index + 500)) });
  }
  await databaseRequest(`media_files?seen_at=lt.${encodeURIComponent(seenAt)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  return { files: rows.length, bytes: rows.reduce((sum, row) => sum + row.size_bytes, 0) };
}

// --- Storage limits (docs/pricing-plan.md, step 3). The database enforces them on upload
// (storage_upload_allowed); these give the numbers and the Free up space list. ---
const one = (value) => (Array.isArray(value) ? value[0] : value);
const rpc = (name, args) => databaseRequest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

// Bytes stored now and the limit (null while there's no limit).
async function workspaceStorage(workspaceId) {
  const [used, limit] = await Promise.all([rpc('workspace_storage_used', { p_workspace: workspaceId }), rpc('workspace_storage_limit', { p_workspace: workspaceId })]);
  const cap = one(limit);
  return { used: Number(one(used)) || 0, limit: cap === null || cap === undefined ? null : Number(cap) };
}

// What each of a workspace's files is used for. Scheduled posts, drafts, the Content Library, and
// brand kits are protected: Free up space can't delete those files.
async function workspaceFileUses(workspaceId) {
  const [posts, members, sharedDrafts, states, uploads, emails] = await Promise.all([
    databaseRequest(`scheduled_posts?workspace_id=eq.${workspaceId}&select=status,content&order=scheduled_for.desc&limit=3000`),
    databaseRequest(`workspace_members?workspace_id=eq.${workspaceId}&select=user_id`),
    databaseRequest(`saved_drafts?workspace_id=eq.${workspaceId}&select=draft`),
    databaseRequest(`workspace_state?workspace_id=eq.${workspaceId}&select=state`),
    databaseRequest(`client_uploads?workspace_id=eq.${workspaceId}&select=path`).catch(() => []),
    databaseRequest(`emails?workspace_id=eq.${workspaceId}&select=doc`)
  ]);
  if (![emails, posts, members, sharedDrafts, states].every(Array.isArray)) throw new Error('Could not read what uses these files.');
  const drafts = members.length ? await databaseRequest(`user_drafts?user_id=in.(${members.map((row) => row.user_id).join(',')})&select=draft,saved`) : [];
  if (!Array.isArray(drafts)) throw new Error('Could not read drafts.');
  const uses = new Map();
  const mark = (paths, label, kept) => paths.forEach((path) => {
    const entry = uses.get(path) || { labels: new Set(), kept: false };
    entry.labels.add(label);
    entry.kept = entry.kept || kept;
    uses.set(path, entry);
  });
  const found = (value) => { const set = new Set(); collectPaths(value, set); return set; };
  // Failed posts keep their files so they can be tried again.
  const label = { pending_approval: 'Scheduled post', scheduled: 'Scheduled post', publishing: 'Scheduled post', failed: 'Post that failed', partial: 'Post that failed', canceled: 'Canceled post' };
  posts.forEach((row) => mark(found(row.content), label[row.status] || 'Published post', ['Scheduled post', 'Post that failed'].includes(label[row.status])));
  drafts.forEach((row) => { mark(found(row.draft), 'Draft', true); mark(found(row.saved), 'Draft', true); });
  sharedDrafts.forEach((row) => mark(found(row.draft), 'Draft', true));
  emails.forEach((row) => mark(found(row.doc), 'Email', true));
  states.forEach((row) => {
    const { library, ...rest } = row.state || {};
    mark(found(library), 'Content Library', true);
    mark(found(rest), 'Brand kit or settings', true);
  });
  (uploads || []).forEach((row) => mark([row.path], 'Sent by a client', false));
  return uses;
}

async function storageFiles(workspaceId) {
  const [rows, uses, storage] = await Promise.all([rpc('workspace_storage_files', { p_workspace: workspaceId, p_limit: 300 }), workspaceFileUses(workspaceId), workspaceStorage(workspaceId)]);
  const files = (Array.isArray(rows) ? rows : []).map(one).map((row) => {
    const use = uses.get(row.path);
    return {
      path: row.path, size: Number(row.size_bytes) || 0, at: row.created_at,
      url: `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${row.path.split('/').map(encodeURIComponent).join('/')}`,
      uses: use ? [...use.labels] : [], kept: Boolean(use?.kept)
    };
  });
  return { ...storage, files };
}

// Deletes files the team picked in Free up space, skipping any a scheduled post, draft, the Content
// Library, or a brand kit uses, and anything outside this workspace.
async function deleteStorageFiles(workspaceId, paths) {
  const wanted = [...new Set((Array.isArray(paths) ? paths : []).filter((path) => typeof path === 'string'))].slice(0, 100);
  if (!wanted.length) return { deleted: 0, kept: 0 };
  const [rows, uses] = await Promise.all([rpc('workspace_storage_files', { p_workspace: workspaceId, p_limit: 1000 }), workspaceFileUses(workspaceId)]);
  const mine = new Set((Array.isArray(rows) ? rows : []).map(one).map((row) => row.path));
  const removable = wanted.filter((path) => mine.has(path) && !uses.get(path)?.kept);
  if (removable.length) {
    await storageRequest(`object/${BUCKET}`, { method: 'DELETE', body: { prefixes: removable } });
    const list = removable.map((path) => `"${path.replace(/"/g, '')}"`).join(',');
    await databaseRequest(`media_files?path=in.(${encodeURIComponent(list)})`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }).catch(() => {});
    await databaseRequest(`client_uploads?workspace_id=eq.${workspaceId}&path=in.(${encodeURIComponent(list)})`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }).catch(() => {});
  }
  return { deleted: removable.length, kept: wanted.length - removable.length };
}

module.exports = { cleanupMedia, syncMediaFiles, collectPaths, referencedPaths, KEEP_DAYS, workspaceStorage, workspaceFileUses, storageFiles, deleteStorageFiles };

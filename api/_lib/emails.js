const { databaseRequest, httpError } = require('./core');
const { cleanDoc, PLATFORMS } = require('../../js/email-render.js');

// Email campaigns: designed in SignalDesk, approved on the client's review link, then exported to the
// client's own sending platform. SignalDesk doesn't send them, and keeps no contact lists.
// Status: draft → review (with the client) → approved → done (scheduled on the sending platform).

const FIELDS = 'id,client_id,title,subject,preheader,doc,status,client_status,scheduled_for,campaign,platform,exported_at,created_by,created_at,updated_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EMAILS = 500;

const publicEmail = (row) => ({
  id: row.id, clientId: row.client_id, title: row.title, subject: row.subject, preheader: row.preheader, doc: row.doc, status: row.status,
  clientStatus: row.client_status, scheduledFor: row.scheduled_for, campaign: row.campaign || '', platform: row.platform, exportedAt: row.exported_at, createdBy: row.created_by, updatedAt: row.updated_at
});

async function listEmails(workspaceId) {
  return (await databaseRequest(`emails?workspace_id=eq.${workspaceId}&deleted_at=is.null&select=${FIELDS}&order=updated_at.desc&limit=${MAX_EMAILS}`) || []).map(publicEmail);
}

async function getEmail(workspaceId, id) {
  if (!UUID.test(String(id || ''))) throw httpError(400, 'Choose an email.');
  const [row] = await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${id}&deleted_at=is.null&select=${FIELDS}`) || [];
  if (!row) throw httpError(404, 'That email wasn’t found.');
  return row;
}

function cleanEmail(body) {
  const clip = (value, max) => String(value ?? '').trim().slice(0, max);
  const when = body.scheduledFor ? Date.parse(body.scheduledFor) : NaN;
  const doc = cleanDoc(body.doc);
  if (JSON.stringify(doc).length > 400000) throw httpError(413, 'This email is too large to save.');
  return {
    title: clip(body.title, 120) || 'Untitled email', subject: clip(body.subject, 300), preheader: clip(body.preheader, 200), doc,
    scheduled_for: Number.isFinite(when) ? new Date(when).toISOString() : null, campaign: clip(body.campaign, 60) || null, platform: PLATFORMS[body.platform] ? body.platform : 'mailchimp'
  };
}

// What the client approves: changing any of it after approval sends the email back for review.
const CONTENT = ['subject', 'preheader', 'doc', 'scheduled_for'];
const canonical = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));
const contentOf = (row) => canonical(CONTENT.map((key) => (key === 'scheduled_for' ? (row[key] ? Date.parse(row[key]) : null) : key === 'doc' ? cleanDoc(row.doc) : row[key] || '')));

async function saveEmail({ workspaceId, userId, clientId, body }) {
  const fields = cleanEmail(body), now = new Date().toISOString();
  if (!body.id) {
    const existing = await databaseRequest(`emails?workspace_id=eq.${workspaceId}&deleted_at=is.null&select=id&limit=${MAX_EMAILS}`) || [];
    if (existing.length >= MAX_EMAILS) throw httpError(409, `A workspace can keep up to ${MAX_EMAILS} emails. Delete some old ones first.`);
    const [row] = await databaseRequest('emails', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ ...fields, workspace_id: workspaceId, client_id: clientId, created_by: userId, updated_at: now }) });
    return publicEmail(row);
  }
  const before = await getEmail(workspaceId, body.id);
  if (before.status === 'done') throw httpError(409, 'This email is marked as scheduled. Make a copy to change it.');
  const changed = contentOf(before) !== contentOf(fields);
  const reset = changed && before.status === 'approved' ? { status: 'draft', client_status: null } : changed && before.client_status === 'approved' ? { client_status: null } : {};
  // Only saves over the version this person was editing, so two people can't overwrite each other.
  const version = body.updatedAt || before.updated_at;
  const rows = await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${body.id}&updated_at=eq.${encodeURIComponent(version)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ ...fields, ...reset, ...(changed ? { due_notified_at: null } : {}), updated_at: now }) });
  if (!rows?.length) throw httpError(409, 'Someone else changed this email. Reload it to see their version.');
  return publicEmail(rows[0]);
}

async function setEmailStatus({ workspaceId, id, status, admin }) {
  const row = await getEmail(workspaceId, id);
  const patch = { updated_at: new Date().toISOString(), status };
  if (status === 'review') {
    if (!row.scheduled_for) throw httpError(400, 'Choose a date first, so the client sees when it goes out.');
    if (!row.subject) throw httpError(400, 'Add a subject line first.');
    if (row.status === 'done') throw httpError(409, 'This email is already marked as scheduled.');
    patch.client_status = null;
  } else if (status === 'draft') patch.client_status = null;
  else if (status === 'approved') { if (!admin) throw httpError(403, 'Only admins can approve emails.'); }
  else if (status === 'done') { if (!admin) throw httpError(403, 'Only admins can mark emails as scheduled.'); }
  else throw httpError(400, 'Choose a status.');
  const rows = await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${id}&updated_at=eq.${encodeURIComponent(row.updated_at)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(patch) });
  if (!rows?.length) throw httpError(409, 'This email just changed. Reload it and try again.');
  return publicEmail(rows[0]);
}

// Once exported, an email's pictures may be live in people's inboxes, so the row stays (hidden) to keep them.
async function deleteEmail(workspaceId, id) {
  const row = await getEmail(workspaceId, id);
  if (row.exported_at) await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ deleted_at: new Date().toISOString() }) });
  else await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  return row;
}

async function markExported(workspaceId, id) {
  await getEmail(workspaceId, id);
  await databaseRequest(`emails?workspace_id=eq.${workspaceId}&id=eq.${id}&exported_at=is.null`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ exported_at: new Date().toISOString() }) });
}

async function listEmailNotes(workspaceId, ids) {
  if (!ids.length) return [];
  return (await databaseRequest(`email_notes?workspace_id=eq.${workspaceId}&email_id=in.(${ids.join(',')})&select=id,email_id,author_name,author_kind,body,decision,client_visible,created_at&order=created_at.asc&limit=500`) || [])
    .map((row) => ({ id: row.id, emailId: row.email_id, author: row.author_name, kind: row.author_kind, body: row.body, decision: row.decision, clientVisible: row.client_visible, at: row.created_at }));
}

async function addEmailNote({ workspaceId, emailId, authorId = null, authorName, kind, body, decision = null, clientVisible = false }) {
  await databaseRequest('email_notes', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ workspace_id: workspaceId, email_id: emailId, author_id: authorId, author_name: String(authorName || 'Someone').slice(0, 80), author_kind: kind, body: String(body || '').slice(0, 2000), decision, client_visible: clientVisible }) });
}

// The day before an email should go out: a reminder to schedule it on the sending platform.
async function processEmailReminders({ now = Date.now(), limit = 20 } = {}) {
  const { notify } = require('./notify');
  const rows = await databaseRequest(`emails?deleted_at=is.null&status=in.(review,approved)&due_notified_at=is.null&scheduled_for=gt.${new Date(now).toISOString()}&scheduled_for=lte.${new Date(now + 86400000).toISOString()}&select=id,workspace_id,title,status,platform&limit=${limit}`) || [];
  for (const row of rows) {
    await databaseRequest(`emails?id=eq.${row.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ due_notified_at: new Date(now).toISOString() }) });
    const where = PLATFORMS[row.platform] && row.platform !== 'other' ? PLATFORMS[row.platform].label : 'the sending platform';
    await notify({ workspaceId: row.workspace_id, audience: 'admins', type: 'email_due', category: 'publishing', level: 'attention', title: `“${row.title}” goes out within a day`, body: row.status === 'approved' ? `It’s approved. Export it and schedule it in ${where}.` : 'The client hasn’t approved it yet.', view: 'emails', data: { emailId: row.id } });
  }
  return { reminded: rows.length };
}

module.exports = { listEmails, getEmail, saveEmail, setEmailStatus, deleteEmail, markExported, listEmailNotes, addEmailNote, processEmailReminders, publicEmail };

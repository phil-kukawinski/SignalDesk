const crypto = require('node:crypto');
const { send, getConfig, databaseRequest, getWorkspaceState } = require('./_lib/core');
const { approvePost, listNotes, addNote, contentFor, addHistory, CAMPAIGN_LINK_PREFIX } = require('./_lib/publishing');
const { notify, appUrl } = require('./_lib/notify');
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024, UPLOAD_MAX_FILES = 10, UPLOADS_PER_DAY = 40;

// The client review page. A client opens a private link (no SignalDesk account) to see a
// client's upcoming posts, approve them, or ask for changes. The link's secret is sent in
// the request body and only its hash is stored.

const LOOKAHEAD_DAYS = 60;
// A link opened on one campaign shows all of it, however far ahead it runs.
const CAMPAIGN_LOOKAHEAD_DAYS = 365;
const MAX_BATCH = 25;
const PLATFORM_LABELS = { facebook: 'Facebook', facebook_story: 'Facebook Story', instagram: 'Instagram', instagram_story: 'Instagram Story', linkedin: 'LinkedIn', pinterest: 'Pinterest', tiktok: 'TikTok', youtube: 'YouTube', twitter: 'X', threads: 'Threads', bluesky: 'Bluesky', gmb: 'Google Business Profile', reddit: 'Reddit', telegram: 'Telegram', snapchat: 'Snapchat', whatsapp: 'WhatsApp' };

async function findLink(token) {
  if (typeof token !== 'string' || !/^[\w-]{40,64}$/.test(token)) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const rows = await databaseRequest(`review_links?token_hash=eq.${hash}&revoked_at=is.null&select=id,workspace_id,client_id,expires_at,label`);
  const link = rows?.[0];
  return link && Date.parse(link.expires_at) > Date.now() ? link : null;
}

// What a client did on each post since the last finished review: the latest decision wins (approving after
// asking for changes counts as approved), and every comment is kept in order.
function reviewSummary(notes, postsById) {
  const byPost = new Map();
  for (const item of notes) {
    const entry = byPost.get(item.post_id) || { title: postsById.get(item.post_id)?.title || 'Untitled post', at: postsById.get(item.post_id)?.scheduled_for, decision: null, notes: [] };
    if (item.decision) entry.decision = item.decision;
    if (String(item.body || '').trim()) entry.notes.push(`${item.author_name}: ${String(item.body).trim().slice(0, 500)}`);
    byPost.set(item.post_id, entry);
  }
  const entries = [...byPost.values()];
  return {
    changes: entries.filter((item) => item.decision === 'changes_requested'),
    approved: entries.filter((item) => item.decision === 'approved'),
    comments: entries.filter((item) => !item.decision && item.notes.length),
    reviewers: [...new Set(notes.map((item) => item.author_name))],
    total: entries.length
  };
}

function publicPost(row, notes) {
  const platforms = [...new Set((row.publish_jobs || []).filter((job) => job.status !== 'canceled').map((job) => job.platform))];
  return {
    id: row.id, title: row.title, scheduledFor: row.scheduled_for, status: row.status === 'pending_approval' ? 'waiting' : 'scheduled',
    clientStatus: row.client_status, campaign: row.campaign || '',
    versions: platforms.map((platform) => ({ platform, label: PLATFORM_LABELS[platform] || platform, ...contentFor(row, platform) })),
    notes: notes.filter((note) => note.postId === row.id).map(({ author, body, decision, at, kind }) => ({ author, body, decision, at, ...(kind === 'team' ? { team: true } : {}) }))
  };
}

async function reviewablePost(link, postId) {
  if (typeof postId !== 'string' || !/^[0-9a-f-]{36}$/i.test(postId)) return null;
  const rows = await databaseRequest(`scheduled_posts?workspace_id=eq.${link.workspace_id}&client_id=eq.${encodeURIComponent(link.client_id)}&id=eq.${postId}&status=in.(pending_approval,scheduled)&select=id,title,status,client_status,scheduled_for,created_by`);
  return rows?.[0] || null;
}

function icsText(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (char) => `\\${char}`).replace(/\r?\n/g, '\\n');
}

function icsDate(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// A calendar feed of the client's upcoming posts for calendar apps. Calendar apps can't send
// a request body, so this one request takes the link's secret in the address.
async function calendarFeed(req, res) {
  const token = new URL(req.url, 'http://localhost').searchParams.get('t');
  const link = await findLink(token);
  if (!link) return send(res, 404, { error: 'This calendar link has expired or was turned off.' });
  const client = ((await getWorkspaceState(link.workspace_id)).clients || []).find((item) => item.id === link.client_id);
  const query = new URLSearchParams({ select: 'id,title,status,scheduled_for,content,publish_jobs(platform,status)', workspace_id: `eq.${link.workspace_id}`, client_id: `eq.${link.client_id}`, status: 'in.(pending_approval,scheduled,publishing,published,partial)', order: 'scheduled_for.asc', limit: '300' });
  query.append('scheduled_for', `gte.${new Date(Date.now() - 30 * 86400000).toISOString()}`);
  query.append('scheduled_for', `lte.${new Date(Date.now() + LOOKAHEAD_DAYS * 86400000).toISOString()}`);
  const rows = await databaseRequest(`scheduled_posts?${query}`) || [];
  const events = rows.map((row) => {
    const networks = [...new Set((row.publish_jobs || []).filter((job) => job.status !== 'canceled').map((job) => PLATFORM_LABELS[job.platform] || job.platform))].join(', ');
    return ['BEGIN:VEVENT', `UID:${row.id}@signaldesk`, `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(row.scheduled_for)}`, 'DURATION:PT15M',
      `SUMMARY:${icsText(`${row.title || 'Post'} (${networks})`)}`, `DESCRIPTION:${icsText(`${row.status === 'pending_approval' ? 'Waiting for approval. ' : ''}${(row.content?.text || '').slice(0, 900)}`)}`, 'END:VEVENT'].join('\r\n');
  });
  res.statusCode = 200;
  res.setHeader('content-type', 'text/calendar; charset=utf-8');
  res.setHeader('content-disposition', 'inline; filename="posts.ics"');
  res.end(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SignalDesk//Posts//EN', `X-WR-CALNAME:${icsText(`${client?.name || 'Client'} posts`)}`, 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n'));
}

module.exports = async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  if (req.method === 'GET' && new URL(req.url || '/', 'http://localhost').searchParams.get('format') === 'ics') {
    if (getConfig().missing.length) return send(res, 503, { error: 'Calendar feeds aren’t available right now.' });
    try { return await calendarFeed(req, res); } catch (error) { console.error('Calendar feed failed:', error.message);
    require('./_lib/platform').recordAppError('api/review', error); return send(res, 500, { error: 'Something went wrong.' }); }
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return send(res, 400, { error: 'Invalid request.' }); } }
  if (!body || typeof body !== 'object') return send(res, 400, { error: 'Invalid request.' });
  if (getConfig().missing.length) return send(res, 503, { error: 'Reviews aren’t available right now.' });
  try {
    const link = await findLink(body.token);
    if (!link) return send(res, 404, { error: 'This review link has expired or was turned off. Ask for a new one.' });
    await databaseRequest(`review_links?id=eq.${link.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ last_used_at: new Date().toISOString() }) });
    const state = await getWorkspaceState(link.workspace_id);
    const client = (state.clients || []).find((item) => item.id === link.client_id);
    if (!client) return send(res, 404, { error: 'This review link is no longer active.' });

    if (body.action === 'load') {
      const now = Date.now();
      const query = new URLSearchParams({
        select: 'id,title,status,scheduled_for,client_status,campaign,content,publish_jobs(platform,status)',
        workspace_id: `eq.${link.workspace_id}`, client_id: `eq.${link.client_id}`, status: 'in.(pending_approval,scheduled)', order: 'scheduled_for.asc', limit: '200'
      });
      // Campaign links: the link's own label names the campaign, so the link follows a rename.
      const asked = typeof body.campaign === 'string' ? body.campaign.trim().slice(0, 60) : '';
      const named = String(link.label || '').startsWith(CAMPAIGN_LINK_PREFIX) ? link.label.slice(CAMPAIGN_LINK_PREFIX.length).trim() : '';
      const campaign = asked ? named || asked : '';
      if (campaign) query.set('campaign', `eq.${campaign}`);
      query.append('scheduled_for', `gte.${new Date(now - 86400000).toISOString()}`);
      query.append('scheduled_for', `lte.${new Date(now + (campaign ? CAMPAIGN_LOOKAHEAD_DAYS : LOOKAHEAD_DAYS) * 86400000).toISOString()}`);
      const rows = await databaseRequest(`scheduled_posts?${query}`) || [];
      // Clients see their own comments and team notes marked "Show to client", never the team's internal notes.
      const notes = rows.length ? await listNotes(link.workspace_id, rows.map((row) => row.id), { clientOnly: true }) : [];
      // Memos from the team: pinned ones at the top, dated ones (and repeats) among the posts on their date.
      const { cleanMemo, memoOccurrences } = require('../js/client-memos.js');
      const { zonedParts, clientTimeZone } = require('./_lib/core');
      const today = zonedParts(new Date(now), clientTimeZone(state, client.id));
      const dayKey = (parts) => `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      const from = dayKey(today), to = new Date(Date.parse(`${from}T00:00:00Z`) + (campaign ? CAMPAIGN_LOOKAHEAD_DAYS : LOOKAHEAD_DAYS) * 86400000).toISOString().slice(0, 10);
      const memos = (Array.isArray(client.memos) ? client.memos : []).map(cleanMemo).filter(Boolean);
      const memoList = {
        pinned: memos.filter((memo) => !memo.date).map(({ id, text }) => ({ id, text })),
        dated: memos.filter((memo) => memo.date).flatMap((memo) => memoOccurrences(memo, from, to, 40).map((date) => ({ id: memo.id, text: memo.text, date }))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 100)
      };
      // Emails with the client: shown as the recipient would see them, with sample values. Quietly none until the database update.
      const emailQuery = new URLSearchParams({ select: 'id,title,subject,preheader,doc,status,client_status,scheduled_for,campaign,updated_at', workspace_id: `eq.${link.workspace_id}`, client_id: `eq.${link.client_id}`, status: 'in.(review,approved)', deleted_at: 'is.null', order: 'scheduled_for.asc', limit: '20' });
      if (campaign) emailQuery.set('campaign', `eq.${campaign}`);
      emailQuery.append('scheduled_for', `gte.${new Date(now - 86400000).toISOString()}`);
      emailQuery.append('scheduled_for', `lte.${new Date(now + (campaign ? CAMPAIGN_LOOKAHEAD_DAYS : LOOKAHEAD_DAYS) * 86400000).toISOString()}`);
      const emailRows = await databaseRequest(`emails?${emailQuery}`).catch(() => []) || [];
      const { listEmailNotes } = require('./_lib/emails'), { renderEmail } = require('../js/email-render.js');
      const emailNotes = (await listEmailNotes(link.workspace_id, emailRows.map((row) => row.id)).catch(() => [])).filter((note) => note.kind === 'client' || note.clientVisible);
      const emailItems = emailRows.map((row) => ({
        kind: 'email', id: row.id, title: row.title, subject: row.subject, preheader: row.preheader, html: renderEmail(row, 'preview'), version: row.updated_at,
        scheduledFor: row.scheduled_for, status: row.status === 'review' ? 'waiting' : 'scheduled', clientStatus: row.client_status, campaign: row.campaign || '', versions: [],
        notes: emailNotes.filter((note) => note.emailId === row.id).map(({ author, body: text, decision, at, kind }) => ({ author, body: text, decision, at, ...(kind === 'team' ? { team: true } : {}) }))
      }));
      return send(res, 200, {
        client: { name: client.name, language: ['es', 'fr'].includes(client.language) ? client.language : 'en', initials: client.initials, color: client.brand?.colors?.[0] || client.text || '#5b8db8', logo: /^https:\/\//.test(client.brand?.logo || '') ? client.brand.logo : '' },
        workspace: state.settings?.name || 'SignalDesk',
        // Links set to never expire are stored with the year 9999.
        expiresAt: new Date(link.expires_at).getUTCFullYear() >= 9999 ? null : link.expires_at,
        campaign,
        posts: [...rows.map((row) => publicPost(row, notes)), ...emailItems].sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor)),
        memos: memoList
      });
    }

    // Results for the client portal: the last 30 days on the client's connected accounts.
    if (body.action === 'results') {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const rows = await databaseRequest(`network_posts?workspace_id=eq.${link.workspace_id}&client_id=eq.${encodeURIComponent(link.client_id)}&published_at=gte.${since}&select=platform,text,url,published_at,metrics&order=published_at.desc&limit=500`).catch(() => []) || [];
      const sum = (key) => { const values = rows.map((row) => row.metrics?.[key]).filter((value) => typeof value === 'number'); return values.length ? values.reduce((a, b) => a + b, 0) : null; };
      const networks = {};
      rows.forEach((row) => { networks[row.platform] = (networks[row.platform] || 0) + 1; });
      const top = rows.filter((row) => typeof row.metrics?.engagements === 'number').sort((a, b) => b.metrics.engagements - a.metrics.engagements).slice(0, 3)
        .map((row) => ({ network: PLATFORM_LABELS[row.platform] || row.platform, text: String(row.text || '').slice(0, 200), url: /^https:\/\//.test(row.url || '') ? row.url : '', engagements: row.metrics.engagements, at: row.published_at }));
      return send(res, 200, { days: 30, posts: rows.length, views: sum('views'), reach: sum('reach'), engagements: sum('engagements'), networks: Object.entries(networks).map(([key, count]) => ({ network: PLATFORM_LABELS[key] || key, count })), top });
    }

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
    if (!name) return send(res, 400, { error: 'Add your name so the team knows who reviewed this.' });
    if (comment.length > 2000) return send(res, 400, { error: 'Comments can be up to 2,000 characters.' });

    // Files from the client: the server hands out one-time upload addresses in the workspace's client
    // folder, then confirms each file arrived before the team sees it in the Content Library.
    if (body.action === 'upload-start') {
      const files = Array.isArray(body.files) ? body.files.slice(0, UPLOAD_MAX_FILES + 1) : [];
      if (!files.length || files.length > UPLOAD_MAX_FILES) return send(res, 400, { error: `Send 1 to ${UPLOAD_MAX_FILES} files at a time.` });
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
      // The team's storage limit (docs/pricing-plan.md, step 3). No limit during the beta.
      const storage = await require('./_lib/media').workspaceStorage(link.workspace_id).catch(() => null);
      if (storage?.limit && storage.used >= storage.limit) return send(res, 409, { error: 'The team’s storage is full right now, so files can’t be sent. Let them know, or try again later.' });
      const day = new Date().toISOString().slice(0, 10), slots = [];
      for (const file of files) {
        const type = String(file?.type || ''), size = Number(file?.size) || 0, fileName = String(file?.name || 'file').replace(/[\u0000-\u001f/\\]/g, '').slice(0, 120) || 'file';
        if (!/^(image|video)\/[\w.+-]+$/.test(type)) return send(res, 400, { error: `${fileName} isn’t a photo or video.` });
        if (size < 1 || size > UPLOAD_MAX_BYTES) return send(res, 400, { error: `${fileName} is over 50 MB.` });
        const allowed = await databaseRequest('rpc/use_daily_allowance', { method: 'POST', body: JSON.stringify({ p_name: `client-upload:${link.id}:${day}`, p_limit: UPLOADS_PER_DAY }) });
        if (allowed === false) return send(res, 429, { error: `That’s the limit of ${UPLOADS_PER_DAY} files a day on this link. Try again tomorrow.` });
        const extension = (fileName.match(/\.([a-z0-9]{1,8})$/i)?.[1] || type.split('/')[1] || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
        const path = `c-${link.workspace_id}/${crypto.randomUUID()}.${extension}`;
        const signed = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/upload/sign/social-media/${path}`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' }, body: '{}' });
        const data = signed.ok ? await signed.json().catch(() => null) : null;
        if (!data?.url) throw new Error(`Storage refused an upload address (HTTP ${signed.status}).`);
        await databaseRequest('client_uploads', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ workspace_id: link.workspace_id, client_id: link.client_id, link_id: link.id, path, name: fileName, type, size_bytes: size, sender: name, note }) });
        slots.push({ path, uploadUrl: `${process.env.SUPABASE_URL}/storage/v1${data.url}` });
      }
      return send(res, 200, { uploads: slots });
    }

    if (body.action === 'upload-done') {
      const paths = Array.isArray(body.paths) ? body.paths.filter((path) => typeof path === 'string' && path.startsWith(`c-${link.workspace_id}/`)).slice(0, UPLOAD_MAX_FILES) : [];
      if (!paths.length) return send(res, 400, { error: 'No files to confirm.' });
      const rows = await databaseRequest(`client_uploads?workspace_id=eq.${link.workspace_id}&link_id=eq.${link.id}&status=eq.pending&path=in.(${paths.map((path) => `"${path}"`).join(',')})&select=id,path`) || [];
      let arrived = 0;
      for (const row of rows) {
        const head = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/public/social-media/${row.path}`, { method: 'HEAD' }).catch(() => null);
        if (!head?.ok) continue;
        await databaseRequest(`client_uploads?id=eq.${row.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ status: 'uploaded', size_bytes: Number(head.headers.get('content-length')) || 0 }) });
        arrived += 1;
      }
      if (arrived) await notify({ workspaceId: link.workspace_id, audience: 'admins', type: 'client_upload', category: 'approvals', level: 'good', title: `${client.name} sent ${arrived} file${arrived === 1 ? '' : 's'}`, body: `${name} sent ${arrived === 1 ? 'a file' : 'files'} through the review link. They’re in the Content Library under From clients.`, view: 'library' });
      return send(res, 200, { ok: true, arrived });
    }

    // Approve several at once. The team gets one notification with the total, not one per post.
    if (body.action === 'approve-many') {
      if (!Array.isArray(body.postIds) || !body.postIds.length || body.postIds.length > MAX_BATCH) return send(res, 400, { error: `Approve up to ${MAX_BATCH} posts at a time.` });
      let approved = 0, released = 0;
      for (const postId of body.postIds) {
        const item = await reviewablePost(link, postId);
        if (!item || item.client_status === 'approved') continue;
        await addNote({ workspaceId: link.workspace_id, postId: item.id, authorName: name, kind: 'client', body: comment, decision: 'approved' });
        await databaseRequest(`scheduled_posts?id=eq.${item.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ client_status: 'approved' }) });
        await addHistory(link.workspace_id, item.id, 'client_approved', { actorName: `${name} (client)`, detail: { comment } });
        if (item.status === 'pending_approval') { await approvePost(link.workspace_id, item.id, null); released += 1; }
        approved += 1;
      }
      // A long list arrives in several requests; only the last one (notify isn't false) tells the team.
      if (approved && body.notify !== false) {
        const total = Number.isInteger(body.total) && body.total > approved ? Math.min(body.total, 500) : approved;
        await notify({
          workspaceId: link.workspace_id, audience: 'admins', type: 'client_review', category: 'approvals',
          title: `${client.name} approved ${total} post${total === 1 ? '' : 's'}`,
          body: `${name}${comment ? `: ${comment.slice(0, 200)}` : ''}`, view: 'campaigns'
        });
      }
      return send(res, 200, { ok: true, approved, released });
    }

    // Finalize review: one email to the admins summing up what the client did since the last one,
    // instead of nothing (or an email per click). The per-post notifications in the app stay as they are.
    if (body.action === 'finish') {
      if (!name) return send(res, 400, { error: 'Add your name so the team knows who reviewed this.' });
      const note = comment.slice(0, 1000);
      const allowed = await databaseRequest('rpc/use_daily_allowance', { method: 'POST', body: JSON.stringify({ p_name: `review-finish:${link.id}:${new Date().toISOString().slice(0, 10)}`, p_limit: 10 }) });
      if (allowed === false) return send(res, 429, { error: 'That’s enough finished reviews for today on this link. The team has your feedback.' });
      const [row] = await databaseRequest(`review_links?id=eq.${link.id}&select=created_at,finished_at`).catch(() => null)
        || await databaseRequest(`review_links?id=eq.${link.id}&select=created_at`) || [];
      const since = row?.finished_at || row?.created_at || new Date(Date.now() - 30 * 86400000).toISOString();
      const notes = await databaseRequest(`post_notes?workspace_id=eq.${link.workspace_id}&author_kind=eq.client&created_at=gt.${encodeURIComponent(since)}&select=post_id,author_name,body,decision,created_at&order=created_at.asc&limit=500`) || [];
      const ids = [...new Set(notes.map((item) => item.post_id))];
      const postRows = ids.length ? await databaseRequest(`scheduled_posts?id=in.(${ids.join(',')})&client_id=eq.${encodeURIComponent(link.client_id)}&select=id,title,scheduled_for`) || [] : [];
      const postsById = new Map(postRows.map((item) => [item.id, item]));
      // Emails count in the same summary.
      const emailNotes = await databaseRequest(`email_notes?workspace_id=eq.${link.workspace_id}&author_kind=eq.client&created_at=gt.${encodeURIComponent(since)}&select=email_id,author_name,body,decision,created_at&order=created_at.asc&limit=500`).catch(() => []) || [];
      const emailIds = [...new Set(emailNotes.map((item) => item.email_id))];
      const emailRows = emailIds.length ? await databaseRequest(`emails?id=in.(${emailIds.join(',')})&client_id=eq.${encodeURIComponent(link.client_id)}&select=id,title,scheduled_for`).catch(() => []) || [] : [];
      emailRows.forEach((item) => postsById.set(item.id, { ...item, title: `Email: ${item.title}` }));
      notes.push(...emailNotes.map((item) => ({ ...item, post_id: item.email_id })));
      const summary = reviewSummary(notes.filter((item) => postsById.has(item.post_id)), postsById);
      if (!summary.total && !note) return send(res, 400, { error: 'Nothing new to send yet. Approve a post, ask for changes, or leave a comment first.' });
      const timeZone = require('./_lib/core').clientTimeZone(state, client.id);
      const when = (at) => (at ? new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }) : '');
      const counts = [summary.changes.length && `${summary.changes.length} need${summary.changes.length === 1 ? 's' : ''} changes`, summary.comments.length && `${summary.comments.length} comment${summary.comments.length === 1 ? '' : 's'}`, summary.approved.length && `${summary.approved.length} approved`].filter(Boolean).join(' · ');
      const sections = [
        ...(note ? [{ title: 'Their note', items: [{ title: '', body: note }] }] : []),
        ...(summary.changes.length ? [{ title: `Needs changes (${summary.changes.length})`, items: summary.changes.map((item) => ({ title: item.title, meta: when(item.at), body: item.notes.join('\n'), badge: 'Changes', color: '#ca8a04' })) }] : []),
        ...(summary.comments.length ? [{ title: `Comments (${summary.comments.length})`, items: summary.comments.map((item) => ({ title: item.title, meta: when(item.at), body: item.notes.join('\n') })) }] : []),
        ...(summary.approved.length ? [{ title: `Approved (${summary.approved.length})`, items: summary.approved.map((item) => ({ title: item.title, meta: when(item.at), ...(item.notes.length ? { body: item.notes.join('\n') } : {}), color: '#16a34a' })) }] : [])
      ];
      const reviewers = [...new Set([name, ...summary.reviewers])];
      await notify({
        workspaceId: link.workspace_id, audience: 'admins', type: 'client_review_done', category: 'approvals', level: summary.changes.length ? 'attention' : 'good',
        title: `${client.name} finished reviewing`, body: `${reviewers.join(', ')}: ${counts || 'a note for the team'}.`, view: 'calendar',
        email: { intro: `${reviewers.join(', ')} finished reviewing ${client.name}’s posts${counts ? `: ${counts}` : ''}.`, sections },
        // The button opens the same review page, where their notes sit next to each post.
        ...(appUrl() ? { cta: { label: 'Open the review page', url: `${appUrl().replace(/\/+$/, '')}/review.html#t=${body.token}` } } : {})
      });
      await databaseRequest(`review_links?id=eq.${link.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ finished_at: new Date().toISOString() }) }).catch(() => {});
      return send(res, 200, { ok: true, ...Object.fromEntries(['changes', 'comments', 'approved'].map((key) => [key, summary[key].length])) });
    }

    // Approving, asking for changes, or commenting on an email.
    if (body.kind === 'email' && (body.action === 'decide' || body.action === 'comment')) {
      const { addEmailNote } = require('./_lib/emails');
      const id = String(body.postId || '');
      const [email] = /^[0-9a-f-]{36}$/i.test(id) ? await databaseRequest(`emails?workspace_id=eq.${link.workspace_id}&client_id=eq.${encodeURIComponent(link.client_id)}&id=eq.${id}&status=in.(review,approved)&deleted_at=is.null&select=id,title,status,updated_at`) || [] : [];
      if (!email) return send(res, 404, { error: 'This email has already gone out or was removed.' });
      const deciding = body.action === 'decide', approved = body.decision === 'approved';
      if (deciding && !['approved', 'changes_requested'].includes(body.decision)) return send(res, 400, { error: 'Choose approve or request changes.' });
      if (!(deciding && approved) && !comment) return send(res, 400, { error: deciding ? 'Say what should change.' : 'Write a comment first.' });
      if (deciding) {
        // Only the version the client was looking at can be approved.
        const decided = await databaseRequest(`emails?id=eq.${email.id}&updated_at=eq.${encodeURIComponent(String(body.version || ''))}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ client_status: approved ? 'approved' : 'changes_requested', status: approved ? 'approved' : 'review' }) }).catch(() => []);
        if (!decided?.length) return send(res, 409, { error: 'This email was just updated. Reload the page to see the new version.' });
      }
      await addEmailNote({ workspaceId: link.workspace_id, emailId: email.id, authorName: name, kind: 'client', body: comment, decision: deciding ? body.decision : null });
      await notify({
        workspaceId: link.workspace_id, audience: 'admins', type: deciding ? 'client_review' : 'client_comment', category: 'approvals', level: deciding ? (approved ? 'good' : 'attention') : null,
        title: `${client.name} ${deciding ? (approved ? 'approved' : 'asked for changes to') : 'commented on'} the email “${email.title}”`, body: `${name}${comment ? `: ${comment.slice(0, 200)}` : ''}`, view: 'emails', data: { emailId: email.id }
      });
      return send(res, 200, { ok: true, released: false });
    }

    const post = await reviewablePost(link, body.postId);
    if (!post) return send(res, 404, { error: 'This post has already gone out or was removed.' });

    if (body.action === 'decide') {
      if (!['approved', 'changes_requested'].includes(body.decision)) return send(res, 400, { error: 'Choose approve or request changes.' });
      if (body.decision === 'changes_requested' && !comment) return send(res, 400, { error: 'Say what should change.' });
      await addNote({ workspaceId: link.workspace_id, postId: post.id, authorName: name, kind: 'client', body: comment, decision: body.decision });
      await databaseRequest(`scheduled_posts?id=eq.${post.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ client_status: body.decision }) });
      await addHistory(link.workspace_id, post.id, body.decision === 'approved' ? 'client_approved' : 'client_requested_changes', { actorName: `${name} (client)`, detail: { comment } });
      // A post the team sent for approval is released when the client approves it.
      let released = false;
      if (body.decision === 'approved' && post.status === 'pending_approval') {
        await approvePost(link.workspace_id, post.id, null);
        released = true;
      }
      await notify({
        workspaceId: link.workspace_id, audience: 'admins', type: 'client_review', category: 'approvals', level: body.decision === 'approved' ? 'good' : 'attention',
        title: body.decision === 'approved' ? `${client.name} approved “${post.title || 'a post'}”` : `${client.name} asked for changes to “${post.title || 'a post'}”`,
        body: `${name}${comment ? `: ${comment.slice(0, 200)}` : ''}${released ? ' It’s now scheduled.' : ''}`, view: 'calendar', data: { postId: post.id }
      });
      return send(res, 200, { ok: true, released });
    }

    if (body.action === 'comment') {
      if (!comment) return send(res, 400, { error: 'Write a comment first.' });
      await addNote({ workspaceId: link.workspace_id, postId: post.id, authorName: name, kind: 'client', body: comment });
      await notify({ workspaceId: link.workspace_id, audience: 'admins', type: 'client_comment', category: 'approvals', title: `${client.name} commented on “${post.title || 'a post'}”`, body: `${name}: ${comment.slice(0, 200)}`, view: 'calendar', data: { postId: post.id } });
      return send(res, 200, { ok: true });
    }

    return send(res, 400, { error: 'Unknown review action.' });
  } catch (error) {
    if (error.status && error.status < 500) return send(res, error.status, { error: error.message });
    console.error('Review request failed:', error.message);
    require('./_lib/platform').recordAppError('api/review', error);
    return send(res, 500, { error: 'Something went wrong. Try again.' });
  }
};

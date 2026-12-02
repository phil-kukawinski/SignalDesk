const crypto = require('node:crypto');
const { APIError } = require('@anthropic-ai/sdk');
const {
  PLATFORM_KEYS, MESSAGE_PLATFORMS, MEDIA_REQUIRED_PLATFORMS, COMMENT_PLATFORMS,
  httpError, send, getConfig, ayrshareConfigured, getUser, databaseRequest, ayrshareRequest,
  getBearerToken, getMembership, personProfile, workspacePeople, clientTimeZone, getWorkspaceState, assertClientInWorkspace,
  getProfile, getOrCreateProfile, requirePlatforms, decryptSecret, encryptSecret,
  validatePostOptions, processDueComments,
  readFeed, baselineFeed, runFeed, runAutopilot, WORKSPACE_TIMEZONES
} = require('./_lib/core');
const { DIRECT_PLATFORMS, CONNECTION_PLATFORM, PROVIDERS, providerConfigured, lookupInstagramAccount, instagramAccountPosts } = require('./_lib/platforms');
const {
  PLATFORM_LABELS, listConnections, loadConnection, saveConnection, createScheduledPost, assertTimeFree, occurrenceTimes, listPosts, getPost, approvePost, rejectPost,
  cancelPost, reschedulePost, setPostCover, retryJob, overviewData, checkWorkerHealth, assertEditable, adoptEdit,
  nextQueueSlot, listNotes, addNote, listJobComments, replyToComment, MANUAL_PLATFORMS, addHistory, listHistory, markManualDone, copyPosts, campaignSummary, campaignPosts, renameCampaign, postsById, OVERVIEW_RANGES,
  allRows, openComments, setCommentState, recordWorkerRun
} = require('./_lib/publishing');
const { draftCaptions, describeImage } = require('./_lib/captions');
const { readDocument, askQuestions, writePlan, rewritePost, cleanRequest, cleanSchedule, cleanPostLimit } = require('./_lib/campaign-builder');
const { pushConfigured } = require('./_lib/push');
const { reportTotals, reportHighlights } = require('./_lib/reports');
const { notify, emailConfigured } = require('./_lib/notify');
const { buildTopPostsReport, weekRange, saveWeeklyReport } = require('./_lib/reports');
const { TREND_PLATFORMS, byPopularity, generateTrendReport } = require('./_lib/trends');
const { proofreadTexts } = require('./_lib/proofread');
const { systemStatus } = require('./_lib/health');
const { platformUsage, isPlatformAdmin, inviteOnly, setInviteOnly, listInvites, createInvite, revokeInvite, recordAppError, recentErrors } = require('./_lib/platform');
const { deletionPlan, deleteAccount } = require('./_lib/account');
const { recordActivity, listActivity } = require('./_lib/activity');
const { brandFromSite } = require('./_lib/brandsite');
const { withAiUsage } = require('./_lib/ai');
const { runBackup, listBackups, lastBackup, backupDownloadUrl } = require('./_lib/backup');
const { DAILY_COUNTERS, workspaceAllowances } = require('./_lib/allowances');
const { listNetworkPosts, syncClient } = require('./_lib/sync');
const { latestPlanningNote, createPlanningNote, NOTE_MAX_AGE_DAYS } = require('./_lib/planning');
const { searchPhotos, usePhoto, stockConfigured } = require('./_lib/stock');
const { checkLink, fetchLinkPreview } = require('./_lib/core');

const CLIENT_ACTIONS = new Set([
  'connect', 'accounts', 'publish', 'update-post', 'analytics', 'comments', 'post-comment', 'messages', 'reply',
  'oauth-start', 'disconnect', 'ig-lookup'
]);
// Actions that go through Ayrshare and need its per-client profile.
const AYRSHARE_ACTIONS = new Set(['connect', 'analytics', 'comments', 'post-comment', 'messages', 'reply']);
const WORKSPACE_ACTIONS = new Set([
  'billing', 'billing-checkout', 'billing-portal', 'storage-files', 'storage-delete', 'emails', 'email-save', 'email-status', 'email-ask', 'email-test', 'email-delete', 'email-exported', 'email-notes', 'email-note', 'heard-from', 'report-error', 'connect-credentials', 'client-uploads', 'client-upload-dismiss', 'content-insights', 'compare-periods', 'suggest-reply', 'refresh-post', 'report-summary',
  'members', 'invite', 'update-member', 'remove-member', 'remove-invite',
  'autopilot', 'feed-preview', 'feed-save', 'feed-delete', 'feed-hook', 'autopilot-run', 'ig-browse', 'ig-repost',
  'notification-settings', 'top-posts', 'trends', 'trends-refresh', 'check-links', 'proofread', 'best-times',
  'posts', 'approve', 'reject', 'cancel-post', 'reschedule-post', 'set-cover', 'retry-job', 'oauth-session', 'oauth-finish', 'overview',
  'post-notes', 'add-note', 'assign-post', 'send-to-phone', 'review-links', 'create-review-link', 'revoke-review-link', 'client-report', 'job-comments', 'reply-comment', 'next-slot',
  'post-history', 'manual-done', 'draft-captions', 'alt-text', 'save-bio', 'push-config', 'push-subscribe', 'push-unsubscribe', 'export', 'record-restore',
  'system-status', 'stock-search', 'stock-use', 'link-preview',
  'platform-status', 'platform-usage', 'backup-now', 'backup-download', 'create-invite', 'revoke-invite', 'set-invite-only', 'brand-from-site', 'network-posts', 'sync-now', 'copy-posts', 'rename-campaign', 'post-metrics-history', 'campaigns', 'campaign-posts', 'posts-by-id',
  'planning-note', 'open-comments', 'comment-state', 'conversations', 'conversation', 'send-message', 'message-state', 'activity', 'campaign-questions', 'campaign-plan', 'campaign-post'
]);
// Users may load accounts, submit and view posts, withdraw their own pending posts, and use
// trends and checks; everything else is reserved for admins.
const USER_ACTIONS = new Set([
  'billing', 'report-error',
  'accounts', 'publish', 'update-post', 'posts', 'overview', 'cancel-post', 'notification-settings', 'trends', 'trends-refresh', 'check-links', 'proofread',
  'post-notes', 'add-note', 'assign-post', 'send-to-phone', 'client-uploads', 'client-upload-dismiss', 'content-insights', 'compare-periods', 'suggest-reply', 'refresh-post', 'report-summary', 'next-slot', 'post-history', 'manual-done', 'draft-captions', 'alt-text', 'push-config', 'push-subscribe', 'push-unsubscribe',
  'stock-search', 'stock-use', 'ig-lookup', 'ig-browse', 'ig-repost', 'link-preview', 'network-posts', 'post-metrics-history', 'campaigns', 'campaign-posts', 'planning-note', 'campaign-questions', 'campaign-plan', 'campaign-post'
]);
const ACCOUNT_ACTIONS = new Set(['account-plan', 'delete-account', 'send-feedback']);
const QUICK_TRENDS_PER_WEEK = 3;
const PUSH_HOSTS = /^https:\/\/[\w.-]+(:\d+)?\//;
// Per-workspace limits (AI help, posts a day, team size, trend scans) live in api/_lib/allowances.js.
const REVIEW_LINK_DAYS = { min: 1, max: 90, default: 30 };
const NO_EXPIRY = '9999-12-31T00:00:00.000Z';
const OAUTH_SESSION_MINUTES = 15;
// Trend scans are by far the largest AI request, so each workspace gets a few a week (trendScansPerWeek).
const TREND_WINDOW_MS = 7 * 86400000;
// Scans in the last 7 days, newest first, and when the next one opens up if they've all been used.
async function trendScanState(scope, select, weekly) {
  // Quick one-network checks have their own allowance and don't use up the weekly scan.
  const recent = await databaseRequest(`trend_reports?${scope}&created_at=gte.${new Date(Date.now() - TREND_WINDOW_MS).toISOString()}&focus=not.like.quick:*&select=${select}&order=created_at.desc`) || [];
  const blocking = recent[weekly - 1];
  return { recent, nextScanAt: blocking ? new Date(Date.parse(blocking.created_at) + TREND_WINDOW_MS).toISOString() : null };
}
const ROLES = new Set(['admin', 'user']);

function allowedOrigin(req) {
  const origin = req.headers.origin;
  const allowlist = (process.env.APP_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean);
  if (!origin || !allowlist.includes(origin)) {
    throw httpError(403, 'This site origin is not configured for social account linking.');
  }
  return origin;
}

function integrations() {
  return {
    meta: providerConfigured('meta'), linkedin: providerConfigured('linkedin'), linkedinPages: providerConfigured('linkedin_pages'), pinterest: providerConfigured('pinterest'),
    x: providerConfigured('x'), youtube: providerConfigured('google'), tiktok: providerConfigured('tiktok'), threads: providerConfigured('threads'), bluesky: true, mastodon: true,
    ayrshare: ayrshareConfigured(), stock: stockConfigured()
  };
}

// Direct connections win; Ayrshare covers the other networks when it is configured.
function publicAccounts({ connections = [], ayrshare = null }) {
  const active = new Set(ayrshare?.activeSocialAccounts || []);
  const details = new Map((ayrshare?.displayNames || []).map((item) => [item.platform, item]));
  const ayrshareReady = ayrshareConfigured();
  return [...PLATFORM_KEYS].map((platform) => {
    const directAvailable = Boolean(DIRECT_PLATFORMS[platform] && providerConfigured(DIRECT_PLATFORMS[platform]));
    const ayrshareAvailable = ayrshareReady && (platform !== 'twitter' || Boolean(process.env.X_TWITTER_OAUTH1_API_KEY && process.env.X_TWITTER_OAUTH1_API_SECRET));
    const direct = connections.find((item) => item.platform === (CONNECTION_PLATFORM[platform] || platform));
    if (direct) {
      return {
        platform, linked: direct.status === 'active', provider: 'direct', status: direct.status, directAvailable, ayrshareAvailable,
        available: true, username: direct.username || '', displayName: direct.display_name || '', profileUrl: direct.profile_url || '',
        userImage: direct.image_url || '', error: direct.status === 'active' ? '' : direct.last_error || '',
        // Networks with refresh tokens renew on their own until the refresh token itself runs out.
        autoRenews: Boolean(direct.refresh_expires_at && Date.parse(direct.refresh_expires_at) > Date.now()),
        expiresAt: direct.refresh_expires_at && Date.parse(direct.refresh_expires_at) > Date.now() ? direct.refresh_expires_at : direct.token_expires_at,
        ...(platform === 'pinterest' ? { boards: direct.meta?.boards || [], boardId: direct.meta?.boardId || '' } : {}),
        ...(platform === 'linkedin' ? { kind: direct.meta?.kind || 'member', app: direct.meta?.app || 'profile' } : {}),
        ...(CONNECTION_PLATFORM[platform] ? { via: CONNECTION_PLATFORM[platform] } : {})
      };
    }
    const linked = active.has(platform);
    const detail = details.get(platform) || {};
    return {
      platform, linked, provider: linked ? 'ayrshare' : null, status: linked ? 'active' : 'disconnected', directAvailable, ayrshareAvailable,
      available: directAvailable || ayrshareAvailable,
      username: detail.username || '',
      displayName: detail.displayName || detail.pageName || detail.channelTitle || '',
      profileUrl: detail.profileUrl || '',
      userImage: detail.userImage || ''
    };
  });
}

function validUuid(value) {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
}

async function clientName(workspaceId, clientId) {
  return ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === clientId)?.name || 'a client';
}

// Counts one AI request against the workspace's daily allowance; false once it's used up. The
// database counts in one step, so two requests at the same moment can't both slip past the limit.
async function useAiCredit(workspaceId, kind = 'ai-usage') {
  const limit = (await workspaceAllowances(workspaceId))[DAILY_COUNTERS[kind]];
  const counter = `${kind}:${workspaceId}:${new Date().toISOString().slice(0, 10)}`;
  try {
    return await databaseRequest('rpc/use_daily_allowance', { method: 'POST', body: JSON.stringify({ p_name: counter, p_limit: limit }) }) !== false;
  } catch {
    // Before the latest database update there's no use_daily_allowance: count the older way.
  }
  const used = (await databaseRequest(`worker_runs?name=eq.${encodeURIComponent(counter)}&select=last_result`))?.[0]?.last_result?.count || 0;
  if (used >= limit) return false;
  await databaseRequest('worker_runs?on_conflict=name', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ name: counter, last_run_at: new Date().toISOString(), last_result: { count: used + 1 } }) });
  return true;
}

// Errors from the AI service carry an HTTP status too, but their raw text isn't meant for people.
function aiErrorMessage(error) {
  if (error.status === 429 || error.status === 529 || error.status >= 500) return [503, 'The AI service is busy right now. Try again in a minute.'];
  if (error.status === 401 || error.status === 403) return [503, 'The AI key on the server isn’t working. Check ANTHROPIC_API_KEY in Vercel.'];
  return [502, 'The AI couldn’t handle this request. Try different wording or another image.'];
}

function providerResponseError(error, res, action = '') {
  if (error instanceof APIError) {
    console.error('AI request failed:', error.status, error.message);
    const [status, message] = aiErrorMessage(error);
    return send(res, status, { error: message });
  }
  if (error.status) return send(res, error.status, error.payload || { error: error.message });
  // Network problems (PublishError) carry a plain-language message meant for the person, not a crash.
  if (error.kind) return send(res, { auth: 401, rate_limit: 429, temporary: 503 }[error.kind] || 400, { error: error.message });
  console.error('Social integration request failed:', error.message);
  recordAppError(`api/social${action ? `:${action}` : ''}`, error);
  return send(res, 500, { error: 'Something went wrong on our side. It’s been logged; try again in a moment.' });
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) throw httpError(400, 'Enter a valid email address.');
  return email;
}

// Beta feedback from inside the app: emailed to the platform admins, with replies going to the sender.
async function sendFeedback(user, body) {
  const text = typeof body.message === 'string' ? body.message.trim().slice(0, 3000) : '';
  if (text.length < 3) throw httpError(400, 'Write a few words about what happened or what you’d like.');
  const kind = ['problem', 'idea', 'question'].includes(body.kind) ? body.kind : 'problem';
  const context = body.context && typeof body.context === 'object' ? body.context : {};
  const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);
  const membership = await getMembership(user.id).catch(() => null);
  const { renderEmail, emailConfigured } = require('./_lib/notify');
  const { platformAdmins, recordAppError } = require('./_lib/platform');
  const admins = platformAdmins();
  const label = { problem: 'Problem', idea: 'Idea', question: 'Question' }[kind];
  if (!emailConfigured() || !admins.length) {
    await recordAppError('feedback', `${label} from ${user.email}: ${text}`.slice(0, 900), membership?.workspace_id).catch(() => {});
    return { sent: true };
  }
  const content = renderEmail({
    eyebrow: 'BETA FEEDBACK', heading: `${label} from ${user.email}`, intro: 'Sent from inside SignalDesk. Reply to this email to answer them.',
    sections: [
      { title: 'Message', items: [{ title: label, body: text }] },
      { title: 'Where they were', items: [{ title: clean(context.view, 60) || 'Unknown page', body: clean(context.url, 300), meta: `${clean(context.userAgent, 200)}${context.viewport ? ` · ${clean(context.viewport, 20)}` : ''}${membership ? ` · workspace ${membership.workspace_id} (${membership.role})` : ' · no workspace yet'}` }] }
    ],
    showCta: false, footer: 'You get these because your email is in PLATFORM_ADMIN_EMAILS.'
  });
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: process.env.NOTIFY_FROM_EMAIL, to: admins, reply_to: user.email, subject: `SignalDesk ${label.toLowerCase()}: ${text.slice(0, 60)}${text.length > 60 ? '…' : ''}`, html: content.html, text: content.text })
  }).catch(() => null);
  if (!response?.ok) {
    await recordAppError('feedback', `${label} from ${user.email}: ${text}`.slice(0, 900), membership?.workspace_id).catch(() => {});
  }
  return { sent: true };
}

async function adminCount(workspaceId) {
  const rows = await databaseRequest(`workspace_members?${new URLSearchParams({ select: 'user_id', workspace_id: `eq.${workspaceId}`, role: 'eq.admin' })}`);
  return rows?.length || 0;
}

function validateFeedInput(input) {
  if (!input || typeof input !== 'object') throw httpError(400, 'Feed settings are missing.');
  requirePlatforms(input.platforms);
  if (input.platforms.includes('youtube')) throw httpError(400, 'YouTube needs a video, so it cannot be used with Autopilot.');
  const days = [...new Set(input.days)];
  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) throw httpError(400, 'Choose at least one posting day.');
  const times = [...new Set(input.times)];
  if (!times.length || times.length > 8 || times.some((time) => typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw httpError(400, 'Add one to eight posting times.');
  }
  const template = typeof input.template === 'string' ? input.template.trim() : '';
  if (!template || template.length > 2000) throw httpError(400, 'Add a post template up to 2,000 characters.');
  if (!['review', 'auto'].includes(input.mode)) throw httpError(400, 'Choose whether Autopilot posts need approval.');
  const keywords = (value) => (typeof value === 'string' ? value.slice(0, 500) : '');
  return {
    client_id: input.clientId,
    platforms: input.platforms,
    days,
    times,
    template,
    mode: input.mode,
    include_image: input.includeImage !== false,
    include_keywords: keywords(input.includeKeywords),
    exclude_keywords: keywords(input.excludeKeywords),
    // Only sent when set, so saving a feed still works before the database update adds the column.
    ...(['slots', 'soon'].includes(input.timing) ? { post_timing: input.timing } : {}),
    enabled: input.enabled !== false,
    updated_at: new Date().toISOString()
  };
}

// Feeds as the app sees them: whether an instant link is on, never its hash.
function publicFeed(feed) {
  const { hook_token_hash: hash, ...rest } = feed || {};
  return { ...rest, has_hook: Boolean(hash) };
}

function hookTokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Instant links use the site's own address, or the app's address when the request didn't say.
function hookOrigin(origin) {
  return /^https:\/\/[\w.-]+(:\d+)?$/.test(origin) ? origin : require('./_lib/notify').appUrl();
}

// The Instagram connection used to look at other public accounts: this client's, or any in the workspace.
async function instagramLookupConnection(workspaceId, clientId) {
  if (typeof clientId === 'string' && clientId) {
    const own = (await listConnections(workspaceId, clientId).catch(() => [])).find((item) => item.platform === 'instagram' && item.status === 'active');
    if (own) return own;
  }
  const [any] = await databaseRequest(`social_connections?workspace_id=eq.${workspaceId}&platform=eq.instagram&status=eq.active&select=id&order=created_at.asc&limit=1`) || [];
  return any || null;
}

// Instagram serves post media from its own CDNs; nothing else is copied.
function instagramMediaUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(url.hostname);
  } catch { return false; }
}

const REPOST_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const REPOST_MAX_BYTES = 100 * 1024 * 1024;

async function copyInstagramMedia(raw, userId) {
  const response = await fetch(raw, { signal: AbortSignal.timeout(45000) }).catch(() => null);
  if (!response?.ok) throw httpError(502, 'Instagram didn’t send the file. Browse the account again and pick the post once more.');
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const extension = REPOST_TYPES[type];
  if (!extension) throw httpError(400, 'That post’s media isn’t a photo or video SignalDesk can use.');
  if (Number(response.headers.get('content-length')) > REPOST_MAX_BYTES) throw httpError(400, 'That video is over 100 MB, too large to copy.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > REPOST_MAX_BYTES) throw httpError(400, 'That video is over 100 MB, too large to copy.');
  const path = `${userId}/repost-${crypto.randomUUID()}.${extension}`;
  const url = await require('./_lib/images').uploadPublic(path, bytes, type);
  return { path, url, type, name: `instagram-repost.${extension}`, size: bytes.length };
}

async function workspaceTimeZone(workspaceId) {
  const state = await getWorkspaceState(workspaceId);
  return WORKSPACE_TIMEZONES[state.settings?.timezone] || 'America/New_York';
}

async function trendFocus(workspaceId, body) {
  const clients = (await getWorkspaceState(workspaceId)).clients || [];
  if (body.focus === 'custom') {
    const custom = typeof body.customFocus === 'string' ? body.customFocus.trim() : '';
    if (!custom || custom.length > 200) throw httpError(400, 'Describe the niche in up to 200 characters.');
    return { key: `custom:${custom.toLowerCase()}`, label: custom, clients };
  }
  if (body.focus && body.focus !== 'all') {
    const client = clients.find((item) => item.id === body.focus);
    if (!client) throw httpError(404, 'Client not found in this workspace.');
    return { key: `client:${client.id}`, label: `${client.name} and brands like it`, clients: [client] };
  }
  return { key: 'all', label: 'Trends relevant to all of the clients below', clients };
}

async function handleWorkspaceAction(action, body, { user, membership, encryptionKey, origin = '' }, res) {
  // Settings → Plan & usage: the plan, credit balances, and this month's use. Works with billing off too.
  if (action === 'billing') {
    const billing = require('./_lib/billing');
    const workspaceId = membership.workspace_id, enabled = await billing.billingEnabled();
    const [row, allowances, credits, storage, postsToday, postsMonth, aiToday] = await Promise.all([
      billing.workspacePlan(workspaceId), workspaceAllowances(workspaceId), enabled ? billing.creditBalance(workspaceId) : null,
      require('./_lib/media').workspaceStorage(workspaceId).catch(() => null),
      databaseRequest(`scheduled_posts?workspace_id=eq.${workspaceId}&created_at=gte.${new Date(Date.now() - 86400000).toISOString()}&select=id&limit=1000`).catch(() => []),
      databaseRequest(`scheduled_posts?workspace_id=eq.${workspaceId}&created_at=gte.${new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()}&select=id&limit=5000`).catch(() => []),
      databaseRequest(`worker_runs?name=eq.${encodeURIComponent(`ai-usage:${workspaceId}:${new Date().toISOString().slice(0, 10)}`)}&select=last_result`).catch(() => [])
    ]);
    return send(res, 200, {
      enabled, plan: enabled ? (billing.activePlan(row)?.plan || 'beta') : 'beta', status: row.plan_status || null, trialEndsAt: row.trial_ends_at || null, periodEnd: row.current_period_end || null,
      hasBillingAccount: Boolean(row.stripe_customer_id), credits,
      prices: { pro: Boolean(process.env.STRIPE_PRICE_PRO_MONTHLY), business: Boolean(process.env.STRIPE_PRICE_BUSINESS_MONTHLY), yearly: Boolean(process.env.STRIPE_PRICE_PRO_YEARLY), creditsSmall: Boolean(process.env.STRIPE_PRICE_CREDITS_SMALL), creditsLarge: Boolean(process.env.STRIPE_PRICE_CREDITS_LARGE) },
      limits: { clients: allowances.clients, teamMembers: allowances.teamMembers, storageBytes: allowances.storageBytes, postsPerDay: allowances.postsPerDay, aiPerDay: allowances.aiPerDay, monthlyCredits: allowances.monthlyCredits || null },
      storageStep: enabled && process.env.STRIPE_PRICE_STORAGE ? require('./_lib/billing').STORAGE_STEP_GB : null,
      usage: { storageBytes: storage?.used || 0, postsToday: (postsToday || []).length, postsThisMonth: (postsMonth || []).length, aiToday: Number(aiToday?.[0]?.last_result?.count) || 0 }
    });
  }
  // Email campaigns (admins only; not in USER_ACTIONS).
  if (action.startsWith('email')) {
    const emails = require('./_lib/emails');
    const workspaceId = membership.workspace_id;
    if (action === 'emails') return send(res, 200, { emails: await emails.listEmails(workspaceId) });
    if (action === 'email-save') {
      if (!body.id) await assertClientInWorkspace(workspaceId, body.clientId);
      return send(res, 200, { email: await emails.saveEmail({ workspaceId, userId: user.id, clientId: body.clientId, body }) });
    }
    if (action === 'email-status') return send(res, 200, { email: await emails.setEmailStatus({ workspaceId, id: body.id, status: body.status, admin: membership.role === 'admin' }) });
    if (action === 'email-test') return send(res, 200, await emails.sendTest({ workspaceId, id: body.id, to: body.to }));
    if (action === 'email-ask') {
      const result = await emails.askForApproval({ workspaceId, userId: user.id, id: body.id, to: body.to, state: await getWorkspaceState(workspaceId), encryptionKey });
      await recordActivity(workspaceId, membership.name, 'email_sent_for_approval', { clientId: result.email.clientId, label: result.email.title, email: result.sent.join(', ') });
      return send(res, 200, result);
    }
    if (action === 'email-delete') {
      const row = await emails.deleteEmail(workspaceId, body.id);
      await recordActivity(workspaceId, membership.name, 'email_deleted', { clientId: row.client_id, label: row.title });
      return send(res, 200, { ok: true });
    }
    if (action === 'email-exported') { await emails.markExported(workspaceId, body.id); return send(res, 200, { ok: true }); }
    const row = await emails.getEmail(workspaceId, body.id);
    if (action === 'email-notes') return send(res, 200, { notes: await emails.listEmailNotes(workspaceId, [row.id]) });
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text || text.length > 2000) return send(res, 400, { error: 'Write a note up to 2,000 characters.' });
    await emails.addEmailNote({ workspaceId, emailId: row.id, authorId: user.id, authorName: membership.name, kind: 'team', body: text, clientVisible: body.clientVisible === true });
    return send(res, 200, { notes: await emails.listEmailNotes(workspaceId, [row.id]) });
  }
  // Settings → Plan & usage → Free up space: files largest first, what uses each, and deleting the unprotected ones.
  if (action === 'storage-files' || action === 'storage-delete') {
    if (membership.role !== 'admin') return send(res, 403, { error: 'Only workspace admins can free up space.' });
    const media = require('./_lib/media');
    if (action === 'storage-files') return send(res, 200, await media.storageFiles(membership.workspace_id));
    const result = await media.deleteStorageFiles(membership.workspace_id, body.paths);
    if (result.deleted) await recordActivity(membership.workspace_id, membership.name, 'files_deleted', { label: `${result.deleted} file${result.deleted === 1 ? '' : 's'}` });
    return send(res, 200, { ...result, ...await media.workspaceStorage(membership.workspace_id) });
  }
  if (action === 'billing-checkout' || action === 'billing-portal') {
    if (membership.role !== 'admin') return send(res, 403, { error: 'Only workspace admins can change the plan.' });
    const billing = require('./_lib/billing');
    const returnUrl = (origin || process.env.APP_URL || '').replace(/\/+$/, '');
    if (!/^https:\/\//.test(returnUrl)) return send(res, 400, { error: 'Open SignalDesk from its web address to change the plan.' });
    if (action === 'billing-portal') return send(res, 200, { url: await billing.portalSession({ workspaceId: membership.workspace_id, returnUrl }) });
    return send(res, 200, await billing.checkoutSession({ workspaceId: membership.workspace_id, email: membership.email || user.email, item: String(body.item || ''), interval: body.interval === 'year' ? 'year' : 'month', returnUrl }));
  }
  // "How did you hear about SignalDesk?" Asked once on the getting-started list; admins only.
  if (action === 'heard-from') {
    if (membership.role !== 'admin') return send(res, 403, { error: 'Only admins answer this one.' });
    const answer = typeof body.answer === 'string' ? body.answer.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
    if (!answer) return send(res, 400, { error: 'Pick or type an answer.' });
    await databaseRequest(`workspaces?id=eq.${membership.workspace_id}&heard_from=is.null`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ heard_from: answer }) });
    return send(res, 200, { ok: true });
  }
  // Errors in someone's browser, so problems show up without them having to report it. Messages only.
  if (action === 'report-error') {
    const message = typeof body.message === 'string' ? body.message.replace(/https?:\/\/\S+/g, '[link]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').slice(0, 300) : '';
    if (!message) return send(res, 400, { error: 'No error to report.' });
    const allowed = await databaseRequest('rpc/use_daily_allowance', { method: 'POST', body: JSON.stringify({ p_name: `browser-errors:${user.id}:${new Date().toISOString().slice(0, 10)}`, p_limit: 20 }) }).catch(() => false);
    if (allowed !== false) await require('./_lib/platform').recordAppError('browser', Object.assign(new Error(`${message}${typeof body.where === 'string' ? ` (at ${body.where.replace(/https?:\/\/[^/]+/g, '').slice(0, 80)})` : ''}`), {}), membership.workspace_id);
    return send(res, 200, { ok: true });
  }

  // AI helpers: reply suggestions (Social Inbox), a fresh take on a past top post, and the "What worked"
  // paragraph for client reports. Each uses the workspace's daily AI allowance.
  if (action === 'suggest-reply' || action === 'refresh-post' || action === 'report-summary') {
    const state = await getWorkspaceState(membership.workspace_id);
    const clientId = typeof body.clientId === 'string' ? body.clientId : '';
    const client = (state.clients || []).find((item) => item.id === clientId) || null;
    if (clientId && !client) return send(res, 404, { error: 'That client isn’t in this workspace.' });
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    if (action === 'suggest-reply' && !text(body.comment, 1500).trim()) return send(res, 400, { error: 'There’s no comment to reply to.' });
    if (action === 'refresh-post' && !text(body.text, 3000).trim()) return send(res, 400, { error: 'This post has no caption to work from.' });
    if (action === 'report-summary' && !client) return send(res, 400, { error: 'Choose a client.' });
    if (!await useAiCredit(membership.workspace_id)) return send(res, 429, { error: 'This workspace has reached today’s limit for AI help. Try again tomorrow.' });
    const { suggestReplies, refreshPost, reportSummary } = require('./_lib/assist');
    if (action === 'suggest-reply') return send(res, 200, { replies: await suggestReplies({ client, post: text(body.post, 1200), comment: text(body.comment, 1500), author: text(body.author, 60), network: text(body.network, 30) }) });
    const { withCredits } = require('./_lib/billing');
    if (action === 'refresh-post') return send(res, 200, await withCredits(membership.workspace_id, 'refresh-post', () => refreshPost({ client, text: text(body.text, 3000), network: text(body.network, 30), results: text(body.results, 200) })));
    const safe = (value) => JSON.parse(JSON.stringify(value ?? null, (key, item) => (typeof item === 'string' ? item.slice(0, 300) : item)));
    return send(res, 200, { summary: await withCredits(membership.workspace_id, 'report-summary', () => reportSummary({ client, periodLabel: text(body.periodLabel, 60), totals: safe(body.totals), previous: safe(body.previous), top: safe(Array.isArray(body.top) ? body.top.slice(0, 5) : []), byNetwork: safe(body.byNetwork), highlights: safe(Array.isArray(body.highlights) ? body.highlights.slice(0, 6) : []) })) });
  }

  // Analytics → Posts → What works, and Analytics → Compare.
  if (action === 'content-insights' || action === 'compare-periods') {
    const clientId = typeof body.clientId === 'string' && body.clientId ? body.clientId : '';
    if (clientId) await assertClientInWorkspace(membership.workspace_id, clientId);
    const { loadInsights, periodTotals } = require('./_lib/insights');
    if (action === 'content-insights') {
      const days = [30, 90, 180, 365].includes(Number(body.days)) ? Number(body.days) : 90;
      return send(res, 200, { days, ...await loadInsights(membership.workspace_id, { clientId, days }) });
    }
    const range = (value) => { const from = Date.parse(value?.from), to = Date.parse(value?.to); return Number.isFinite(from) && Number.isFinite(to) && to > from && to - from <= 400 * 86400000 ? { from, to } : null; };
    const a = range(body.a), b = range(body.b);
    if (!a || !b) return send(res, 400, { error: 'Choose two time frames of up to a year each.' });
    const [first, second] = await Promise.all([periodTotals(membership.workspace_id, { clientId, ...a }), periodTotals(membership.workspace_id, { clientId, ...b })]);
    return send(res, 200, { a: first, b: second });
  }

  // Files clients sent through review links, newest first (Content Library → From clients).
  if (action === 'client-uploads') {
    const rows = await databaseRequest(`client_uploads?workspace_id=eq.${membership.workspace_id}&status=eq.uploaded&select=id,client_id,path,name,type,size_bytes,sender,note,created_at&order=created_at.desc&limit=100`).catch(() => []) || [];
    return send(res, 200, { uploads: rows.map((row) => ({ id: row.id, clientId: row.client_id, path: row.path, url: `${process.env.SUPABASE_URL}/storage/v1/object/public/social-media/${row.path}`, name: row.name, type: row.type, size: Number(row.size_bytes) || 0, sender: row.sender, note: row.note, at: row.created_at })) });
  }
  if (action === 'client-upload-dismiss') {
    if (typeof body.id !== 'string' || !validUuid(body.id)) return send(res, 400, { error: 'Choose a file.' });
    await databaseRequest(`client_uploads?workspace_id=eq.${membership.workspace_id}&id=eq.${body.id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    return send(res, 200, { ok: true });
  }

  const workspaceId = membership.workspace_id;
  const scope = `workspace_id=eq.${workspaceId}`;

  if (action === 'members') {
    const [members, invites] = await Promise.all([
      databaseRequest(`workspace_members?${scope}&select=user_id,email,role,created_at&order=created_at.asc`),
      databaseRequest(`workspace_invites?${scope}&select=email,role,created_at&order=created_at.asc`)
    ]);
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const withProfiles = await Promise.all((members || []).map(async (member) => {
      const found = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users/${member.user_id}`, { headers: { apikey: service, authorization: `Bearer ${service}` } }).catch(() => null);
      return { ...member, ...(found?.ok ? personProfile(await found.json().catch(() => null)) : {}) };
    }));
    return send(res, 200, { members: withProfiles, invites: invites || [], currentUserId: user.id });
  }

  if (action === 'invite') {
    const email = normalizeEmail(body.email);
    const [members, pending] = await Promise.all([databaseRequest(`workspace_members?${scope}&select=user_id`), databaseRequest(`workspace_invites?${scope}&select=email`)]);
    const { teamMembers } = await workspaceAllowances(workspaceId);
    if ((members?.length || 0) + (pending?.length || 0) >= teamMembers) return send(res, 409, { error: `Workspaces can have up to ${teamMembers} people during the beta. Remove someone or cancel an invite first.` });
    if (!ROLES.has(body.role)) return send(res, 400, { error: 'Choose Admin or User.' });
    const existing = await databaseRequest(`workspace_members?${new URLSearchParams({ select: 'workspace_id', email: `eq.${email}`, limit: '1' })}`);
    if (existing?.length) {
      return send(res, 409, { error: existing[0].workspace_id === workspaceId ? 'That person is already a member.' : 'That email already belongs to another SignalDesk workspace.' });
    }
    await databaseRequest('workspace_invites?on_conflict=workspace_id,email', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ workspace_id: workspaceId, email, role: body.role, invited_by: user.id })
    });
    // Let them know: a SignalDesk email with a link that opens sign-up with their address filled in.
    let emailed = false;
    try {
      const { sendEmail, renderEmail, appUrl } = require('./_lib/notify');
      const workspaceName = (await getWorkspaceState(workspaceId))?.settings?.name || 'a SignalDesk workspace';
      const roleText = body.role === 'admin' ? 'an Admin (full access)' : 'a User (posts go to an admin for approval)';
      emailed = await sendEmail(email, `${user.email} invited you to ${workspaceName} on SignalDesk`, renderEmail({
        eyebrow: 'TEAM INVITE', heading: `Join ${workspaceName} on SignalDesk`,
        intro: `${user.email} invited you to plan and publish social media with their team, as ${roleText}. Create your SignalDesk account with this email address (${email}) and you’ll join the workspace automatically. No invite code needed.`,
        sections: [], ctaLabel: 'Create your account', ctaUrl: `${appUrl()}/?join=${encodeURIComponent(email)}`,
        footer: 'If you weren’t expecting this, you can ignore it.'
      }));
    } catch (error) { console.error('Team invite email failed:', error.message); }
    await recordActivity(workspaceId, membership.name, 'member_invited', { email, role: body.role });
    return send(res, 200, { invited: email, emailed });
  }

  if (action === 'update-member' || action === 'remove-member') {
    if (typeof body.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.userId)) return send(res, 400, { error: 'Choose a team member.' });
    const target = `${scope}&user_id=eq.${body.userId}`;
    const rows = await databaseRequest(`workspace_members?${target}&select=role,email`);
    if (!rows?.length) return send(res, 404, { error: 'Team member not found.' });
    const demotingAdmin = rows[0].role === 'admin' && (action === 'remove-member' || body.role !== 'admin');
    if (demotingAdmin && await adminCount(workspaceId) <= 1) return send(res, 400, { error: 'A workspace needs at least one admin.' });
    if (action === 'update-member') {
      if (!ROLES.has(body.role)) return send(res, 400, { error: 'Choose Admin or User.' });
      await databaseRequest(`workspace_members?${target}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ role: body.role }) });
      await recordActivity(workspaceId, membership.name, 'member_role_changed', { email: rows[0].email, role: body.role });
    } else {
      await databaseRequest(`workspace_members?${target}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      await recordActivity(workspaceId, membership.name, 'member_removed', { email: rows[0].email });
    }
    return send(res, 200, { ok: true });
  }

  if (action === 'remove-invite') {
    const email = normalizeEmail(body.email);
    await databaseRequest(`workspace_invites?${scope}&email=eq.${encodeURIComponent(email)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    await recordActivity(workspaceId, membership.name, 'invite_removed', { email });
    return send(res, 200, { ok: true });
  }

  if (action === 'autopilot') {
    const since = new Date(Date.now() - 62 * 86400000).toISOString();
    const [feeds, items, comments] = await Promise.all([
      databaseRequest(`autopilot_feeds?${scope}&select=*&order=created_at.asc`),
      databaseRequest(`autopilot_items?${scope}&status=in.(scheduled,in_review,failed,skipped)&created_at=gte.${since}&select=id,feed_id,title,link,image_url,status,scheduled_for,provider_post_id,post_id,platforms,error&order=scheduled_for.asc.nullslast&limit=500`),
      databaseRequest(`scheduled_comments?${scope}&status=in.(pending,failed)&select=id,provider_post_id,comment,run_at,status,attempts,last_error&order=run_at.asc&limit=200`)
    ]);
    return send(res, 200, { feeds: (feeds || []).map(publicFeed), items: items || [], comments: comments || [] });
  }

  if (action === 'feed-hook') {
    // The instant link for a feed: a new secret (shown once; only its hash is stored), or off.
    if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) return send(res, 400, { error: 'Choose a feed.' });
    const token = body.enable ? crypto.randomBytes(24).toString('base64url') : null;
    let rows;
    try {
      rows = await databaseRequest(`autopilot_feeds?${scope}&id=eq.${body.id}`, {
        method: 'PATCH', headers: { prefer: 'return=representation' },
        body: JSON.stringify({ hook_token_hash: token ? hookTokenHash(token) : null, updated_at: new Date().toISOString() })
      });
    } catch (error) {
      if (/hook_token_hash/.test(error.message)) return send(res, 503, { error: 'Instant links need the latest database update. Run supabase/schema.sql in Supabase, then try again.' });
      throw error;
    }
    if (!rows?.length) return send(res, 404, { error: 'Feed not found.' });
    await recordActivity(workspaceId, membership.name, token ? 'autopilot_link_created' : 'autopilot_link_removed', { url: rows[0].url });
    return send(res, 200, { feed: publicFeed(rows[0]), url: token ? `${hookOrigin(origin)}/hook/${token}` : null });
  }

  if (action === 'ig-browse') {
    const username = typeof body.username === 'string' ? body.username.trim().replace(/^@/, '').toLowerCase() : '';
    if (!/^[a-z0-9._]{1,30}$/.test(username)) return send(res, 400, { error: 'Enter an Instagram username.' });
    if (body.after !== undefined && (typeof body.after !== 'string' || !/^[A-Za-z0-9_=-]{1,400}$/.test(body.after))) return send(res, 400, { error: 'Start the search again.' });
    const connection = await instagramLookupConnection(workspaceId, body.clientId);
    if (!connection) return send(res, 200, { status: 'unavailable', reason: 'Connect an Instagram account (in Social Accounts) to browse other accounts.' });
    const full = await loadConnection(connection.id, encryptionKey);
    try {
      return send(res, 200, await instagramAccountPosts(full, username, body.after));
    } catch (error) {
      return send(res, 200, { status: 'unavailable', reason: error.kind === 'rate_limit' ? 'Instagram is limiting lookups right now. Try again in a few minutes.' : `Instagram didn’t answer: ${error.message}` });
    }
  }

  if (action === 'ig-repost') {
    // Copies a public Instagram post's photos or video into SignalDesk's storage (Instagram's own
    // links expire after a few days), so it can be scheduled like an upload.
    if (body.permission !== true) return send(res, 400, { error: 'Confirm you have permission to repost this.' });
    const media = Array.isArray(body.media) ? body.media.slice(0, 10) : [];
    if (!media.length || media.some((item) => typeof item?.url !== 'string' || !instagramMediaUrl(item.url))) return send(res, 400, { error: 'Choose an Instagram post to repost.' });
    const copies = [];
    for (const item of media) copies.push(await copyInstagramMedia(item.url, user.id));
    return send(res, 200, { media: copies });
  }

  if (action === 'feed-preview') {
    if (typeof body.url !== 'string' || body.url.length > 2000) return send(res, 400, { error: 'Enter a feed URL.' });
    const feed = await readFeed(body.url.trim());
    return send(res, 200, { title: feed.title, items: feed.items.slice(0, 5) });
  }

  if (action === 'feed-save') {
    const input = body.feed || {};
    await assertClientInWorkspace(workspaceId, input.clientId);
    const fields = validateFeedInput(input);
    if (input.id) {
      if (typeof input.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.id)) return send(res, 400, { error: 'Choose a feed.' });
      const rows = await databaseRequest(`autopilot_feeds?${scope}&id=eq.${input.id}`, {
        method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(fields)
      });
      if (!rows?.length) return send(res, 404, { error: 'Feed not found.' });
      return send(res, 200, { feed: publicFeed(rows[0]) });
    }
    if (typeof input.url !== 'string' || input.url.length > 2000) return send(res, 400, { error: 'Enter a feed URL.' });
    const url = input.url.trim();
    const parsed = await readFeed(url);
    const [feed] = await databaseRequest('autopilot_feeds', {
      method: 'POST', headers: { prefer: 'return=representation' },
      body: JSON.stringify({ ...fields, workspace_id: workspaceId, url, feed_title: parsed.title || null, created_by: user.id })
    });
    // Existing articles are marked as seen so connecting a feed does not flood the calendar.
    const newestFirst = [...parsed.items].sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    await baselineFeed(feed, body.queueLatest ? newestFirst.slice(1) : newestFirst);
    const run = body.queueLatest && feed.enabled ? await runFeed(feed, { encryptionKey, timeZone: await workspaceTimeZone(workspaceId) }) : null;
    await recordActivity(workspaceId, membership.name, 'autopilot_saved', { url: input.url });
    return send(res, 200, { feed: publicFeed(feed), run });
  }

  if (action === 'feed-delete') {
    if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) return send(res, 400, { error: 'Choose a feed.' });
    const removed = await databaseRequest(`autopilot_feeds?${scope}&id=eq.${body.id}`, { method: 'DELETE', headers: { prefer: 'return=representation' } });
    if (!removed?.length) return send(res, 404, { error: 'Feed not found.' });
    await recordActivity(workspaceId, membership.name, 'autopilot_deleted', {});
    return send(res, 200, { ok: true });
  }

  if (action === 'check-links') {
    const urls = Array.isArray(body.urls) ? [...new Set(body.urls.filter((url) => typeof url === 'string' && url.length <= 2000))] : [];
    if (!urls.length || urls.length > 20) return send(res, 400, { error: 'Send between 1 and 20 links to check.' });
    return send(res, 200, { results: await Promise.all(urls.map(checkLink)) });
  }

  if (action === 'proofread') {
    const texts = Array.isArray(body.texts) ? body.texts.filter((item) => item && typeof item.key === 'string' && /^[\w:-]{1,40}$/.test(item.key) && typeof item.text === 'string' && item.text.trim()) : [];
    if (!texts.length || texts.length > 20) return send(res, 400, { error: 'Add post copy to proofread.' });
    if (texts.reduce((sum, item) => sum + item.text.length, 0) > 30000) return send(res, 400, { error: 'This post is too long to proofread at once.' });
    const brand = typeof body.brand === 'string' ? body.brand.slice(0, 2000) : '';
    const issues = await proofreadTexts(texts.map((item) => ({ key: item.key, label: typeof item.label === 'string' ? item.label.slice(0, 60) : item.key, text: item.text })), brand);
    return send(res, 200, { issues });
  }

  if (action === 'best-times') {
    // Every post on the client's connected accounts (synced from each network), so the Studio can
    // suggest times per network; the weekly reports fill in for workspaces that haven't synced yet.
    const since = new Date(Date.now() - 84 * 86400000);
    const filter = typeof body.clientId === 'string' && body.clientId ? `&client_id=eq.${encodeURIComponent(body.clientId)}` : '';
    const rate = (metrics) => {
      const audience = metrics?.reach || metrics?.views;
      return typeof metrics?.engagements === 'number' && audience ? Math.round(metrics.engagements / audience * 10000) / 100 : null;
    };
    const synced = await allRows(`network_posts?${scope}${filter}&published_at=gte.${since.toISOString()}&select=client_id,platform,published_at,metrics&order=published_at.desc`, { maxRows: 3000 }).catch(() => []) || [];
    if (synced.length) {
      const points = synced.map((row) => ({ t: row.published_at, rate: row.metrics?.engagementRate ?? rate(row.metrics), engagements: row.metrics?.engagements ?? null, platform: row.platform, clientId: row.client_id }));
      return send(res, 200, { points, weeks: Math.max(1, Math.ceil((Date.now() - Math.min(...synced.map((row) => Date.parse(row.published_at)))) / (7 * 86400000))) });
    }
    const reports = await databaseRequest(`weekly_reports?${scope}${filter}&week_start=gte.${since.toISOString().slice(0, 10)}&select=client_id,week_start,data`) || [];
    const seen = new Set();
    const points = [];
    for (const report of reports) {
      for (const row of report.data?.rows || []) {
        if (!row.publishedAt || seen.has(row.id)) continue;
        seen.add(row.id);
        points.push({ t: row.publishedAt, rate: row.metrics?.engagementRate ?? null, engagements: row.metrics?.engagements ?? null, platform: row.platform, clientId: report.client_id });
      }
    }
    return send(res, 200, { points, weeks: new Set(reports.map((report) => report.week_start)).size });
  }

  if (action === 'planning-note') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const state = await getWorkspaceState(workspaceId);
    const client = (state.clients || []).find((item) => item.id === body.clientId);
    const latest = await latestPlanningNote(workspaceId, client.id);
    const usable = latest && !latest.failed ? latest : null;
    const age = usable ? Date.now() - Date.parse(usable.createdAt) : Infinity;
    if (!body.refresh) return send(res, 200, { note: usable, stale: age > NOTE_MAX_AGE_DAYS * 86400000 });
    // Asking again within 10 minutes returns the same note instead of spending another AI call.
    if (age < 10 * 60000) return send(res, 200, { note: usable, stale: false });
    if (!await useAiCredit(workspaceId)) return send(res, 429, { error: 'This workspace has reached today’s limit for AI help. Try again tomorrow.' });
    const timeZone = WORKSPACE_TIMEZONES[state.settings?.timezone] || 'America/New_York';
    return send(res, 200, { note: await createPlanningNote({ workspaceId, client, timeZone, userId: user.id }) });
  }

  if (action === 'open-comments') {
    return send(res, 200, await openComments(workspaceId, { clientId: typeof body.clientId === 'string' ? body.clientId : '', encryptionKey }));
  }

  // Direct messages (Social Inbox → Messages), read live from Meta.
  if (action === 'conversations' || action === 'conversation' || action === 'send-message' || action === 'message-state') {
    const { listConversations, conversationMessages, sendMessage, setConversationArchived } = require('./_lib/messages');
    if (action === 'message-state') return send(res, 200, await setConversationArchived(workspaceId, { connectionId: body.connectionId, conversationId: body.conversationId, archived: body.archived === true, userId: user.id }));
    if (action === 'conversations') return send(res, 200, await listConversations(workspaceId, { clientId: typeof body.clientId === 'string' ? body.clientId : '', encryptionKey }));
    if (action === 'conversation') return send(res, 200, await conversationMessages(workspaceId, { connectionId: body.connectionId, conversationId: body.conversationId, encryptionKey }));
    return send(res, 200, { message: await sendMessage(workspaceId, { connectionId: body.connectionId, conversationId: body.conversationId, text: body.text, encryptionKey }) });
  }

  if (action === 'comment-state') {
    if (typeof body.commentId !== 'string' || !body.commentId || body.commentId.length > 300 || !validUuid(body.jobId)) return send(res, 400, { error: 'Choose a comment.' });
    await setCommentState(workspaceId, body.jobId, body.commentId, body.done === false ? null : 'done', user.id);
    return send(res, 200, { ok: true });
  }

  if (action === 'notification-settings') {
    return send(res, 200, { emailConfigured: emailConfigured(), role: membership.role });
  }

  if (action === 'top-posts') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const client = ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === body.clientId);
    const profile = ayrshareConfigured() ? await getProfile(workspaceId, body.clientId, encryptionKey) : null;
    const connections = await listConnections(workspaceId, body.clientId);
    if (!profile && !connections.length) return send(res, 400, { error: `Connect social accounts for ${client.name} to see Top Posts.` });
    const reportInput = { profile, workspaceId, encryptionKey, clientId: client.id, clientName: client.name };
    if (body.range === 'last7' || !body.range) {
      const end = Date.now();
      return send(res, 200, { report: await buildTopPostsReport({ ...reportInput, start: end - 7 * 86400000, end }), range: 'last7' });
    }
    if (typeof body.range !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.range)) return send(res, 400, { error: 'Choose a valid week.' });
    const stored = await databaseRequest(`weekly_reports?${scope}&client_id=eq.${encodeURIComponent(client.id)}&week_start=eq.${body.range}&select=data`);
    if (stored?.length && body.refresh !== true) return send(res, 200, { report: stored[0].data, range: body.range, stored: true });
    const { start, end } = weekRange(body.range, await workspaceTimeZone(workspaceId));
    if (start > Date.now()) return send(res, 400, { error: 'That week has not started yet.' });
    const report = await buildTopPostsReport({ ...reportInput, start, end });
    if (end < Date.now()) await saveWeeklyReport(workspaceId, client.id, body.range, report);
    return send(res, 200, { report, range: body.range, stored: end < Date.now() });
  }

  if (action === 'trends') {
    const [latest, recent, scans] = await Promise.all([
      databaseRequest(`trend_reports?${scope}${typeof body.id === 'string' && /^[0-9a-f-]{36}$/i.test(body.id) ? `&id=eq.${body.id}` : ''}&select=id,focus,platforms,data,model,created_at&order=created_at.desc&limit=1`),
      databaseRequest(`trend_reports?${scope}&select=id,focus,platforms,created_at&order=created_at.desc&limit=8`),
      workspaceAllowances(workspaceId).then((allow) => trendScanState(scope, 'created_at', allow.trendScansPerWeek))
    ]);
    return send(res, 200, { report: latest?.[0] || null, recent: recent || [], platforms: TREND_PLATFORMS, nextScanAt: scans.nextScanAt });
  }

  if (action === 'trends-refresh') {
    const platforms = Array.isArray(body.platforms) ? byPopularity([...new Set(body.platforms)].filter((platform) => TREND_PLATFORMS[platform])) : [];
    if (!platforms.length) return send(res, 400, { error: 'Choose at least one network.' });
    const focus = await trendFocus(workspaceId, body);
    // Quick check: one network, two searches, a few a week on top of the weekly full scan.
    if (body.quick === true) {
      if (platforms.length !== 1) return send(res, 400, { error: 'A quick check covers one network. Pick just one.' });
      const week = `${new Date().getUTCFullYear()}-${Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 1)) / (7 * 86400000))}`;
      const allowed = await databaseRequest('rpc/use_daily_allowance', { method: 'POST', body: JSON.stringify({ p_name: `quick-trend:${workspaceId}:${week}`, p_limit: QUICK_TRENDS_PER_WEEK }) });
      if (allowed === false) return send(res, 429, { error: `This workspace has used its ${QUICK_TRENDS_PER_WEEK} quick checks this week.` });
      const today = new Intl.DateTimeFormat('en-US', { timeZone: await workspaceTimeZone(workspaceId), weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
      const watchTerms = [...new Set(focus.clients.flatMap((item) => String(item.brand?.watchTerms || '').split(',').map((term) => term.trim()).filter(Boolean)))].slice(0, 12);
      const result = await require('./_lib/billing').withCredits(workspaceId, 'trends-quick', () => generateTrendReport({ clients: focus.clients, focus: focus.label, platforms, today, watchTerms, searches: 2 }));
      const [report] = await databaseRequest('trend_reports', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ workspace_id: workspaceId, focus: `quick:${focus.key}`, platforms, data: { ...result.report, focusLabel: focus.label, sources: result.sources, quick: true }, model: result.model, created_by: user.id }) });
      return send(res, 200, { report, cached: false, quick: true });
    }
    const focusLabel = `${focus.key}|${[...platforms].sort().join(',')}`;
    const { trendScansPerWeek } = await workspaceAllowances(workspaceId);
    const { recent, nextScanAt } = await trendScanState(scope, 'id,focus,created_at,platforms,data,model', trendScansPerWeek);
    const cached = recent.find((report) => `${report.focus}|${[...report.platforms].sort().join(',')}` === focusLabel);
    if (nextScanAt) {
      // The week's scan is used. The same focus gets that report; anything else waits.
      if (cached) return send(res, 200, { report: cached, cached: true, nextScanAt });
      const when = new Intl.DateTimeFormat('en-US', { timeZone: await workspaceTimeZone(workspaceId), weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(nextScanAt));
      return send(res, 429, { error: `This workspace has used its trend scan for this week. The next one opens ${when}.`, nextScanAt });
    }
    if (!await useAiCredit(workspaceId, 'trend-tries')) return send(res, 429, { error: 'Trend scans didn’t finish after a couple of tries today. Try again tomorrow.' });
    const today = new Intl.DateTimeFormat('en-US', { timeZone: await workspaceTimeZone(workspaceId), weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
    const watchTerms = [...new Set(focus.clients.flatMap((item) => String(item.brand?.watchTerms || '').split(',').map((term) => term.trim()).filter(Boolean)))].slice(0, 12);
    const result = await require('./_lib/billing').withCredits(workspaceId, 'trends-refresh', () => generateTrendReport({ clients: focus.clients, focus: focus.label, platforms, today, watchTerms }));
    const [report] = await databaseRequest('trend_reports', {
      method: 'POST', headers: { prefer: 'return=representation' },
      body: JSON.stringify({ workspace_id: workspaceId, focus: focus.key, platforms, data: { ...result.report, focusLabel: focus.label, sources: result.sources }, model: result.model, created_by: user.id })
    });
    return send(res, 200, { report, cached: false, nextScanAt: recent.length + 1 >= trendScansPerWeek ? new Date(Date.parse(report.created_at) + TREND_WINDOW_MS).toISOString() : null });
  }

  if (action === 'posts') {
    const from = Date.parse(body.from), to = Date.parse(body.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 101 * 86400000) return send(res, 400, { error: 'Choose a date range of up to 100 days.' });
    const [posts, people] = await Promise.all([listPosts(workspaceId, { from, to }), workspacePeople(workspaceId)]);
    return send(res, 200, { posts, people, now: new Date().toISOString() });
  }

  if (action === 'activity') {
    return send(res, 200, await listActivity(workspaceId, { group: typeof body.group === 'string' ? body.group : '', before: typeof body.before === 'string' ? body.before : '' }));
  }

  if (action === 'post-history') {
    await getPost(workspaceId, body.postId);
    return send(res, 200, { history: await listHistory(workspaceId, body.postId) });
  }

  if (action === 'manual-done') {
    return send(res, 200, await markManualDone(workspaceId, body.jobId, { url: body.url, userId: user.id, admin: membership.role === 'admin', actorName: membership.name }));
  }

  if (action === 'draft-captions' || action === 'alt-text' || action === 'brand-from-site') {
    // A generous daily cap per workspace keeps an accidental loop from running up the AI bill.
    if (!await useAiCredit(workspaceId)) return send(res, 429, { error: 'This workspace has reached today’s limit for AI writing help. Try again tomorrow.' });
    if (action === 'brand-from-site') {
      const client = ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === body.clientId);
      return send(res, 200, { brand: await brandFromSite({ url: body.url, clientName: client?.name || '' }) });
    }
    if (action === 'alt-text') {
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      if (!/^https:\/\/\S+$/.test(url) || url.length > 2000) return send(res, 400, { error: 'Alt text needs an uploaded image.' });
      const context = typeof body.context === 'string' ? body.context.slice(0, 1500) : '';
      return send(res, 200, { altText: await describeImage({ url, context }) });
    }
    await assertClientInWorkspace(workspaceId, body.clientId);
    const idea = typeof body.idea === 'string' ? body.idea.trim() : '';
    if (!idea || idea.length > 3000) return send(res, 400, { error: 'Describe the post in up to 3,000 characters.' });
    const platforms = Array.isArray(body.platforms) ? [...new Set(body.platforms)].filter((platform) => PLATFORM_KEYS.has(platform)).slice(0, 8) : [];
    if (!platforms.length) return send(res, 400, { error: 'Choose at least one network.' });
    const brandClient = ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === body.clientId);
    return send(res, 200, { variants: await require('./_lib/billing').withCredits(workspaceId, 'draft-captions', () => draftCaptions({ idea, brandClient, platforms })) });
  }

  if (action === 'campaign-questions' || action === 'campaign-plan' || action === 'campaign-post') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const state = await getWorkspaceState(workspaceId);
    const client = (state.clients || []).find((item) => item.id === body.clientId);
    const request = cleanRequest(body, new Set([...PLATFORM_KEYS, ...Object.keys(MANUAL_PLATFORMS)].filter((network) => network !== 'other')));
    const postLimit = cleanPostLimit(body);
    if (action === 'campaign-questions') {
      const link = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim().slice(0, 500) : '';
      const document = readDocument(body.file) || (link ? await require('./_lib/brandsite').readArticle(link) : null);
      if (!request.brief && !document) return send(res, 400, { error: 'Describe the campaign, add a document, or paste a link.' });
      if (!await useAiCredit(workspaceId)) return send(res, 429, { error: 'This workspace has reached today’s limit for AI help. Try again tomorrow.' });
      return send(res, 200, await askQuestions({ client, brief: request.brief, document, networks: request.networks, start: typeof body.start === 'string' ? body.start.slice(0, 10) : '', days: Number.isInteger(body.days) ? body.days : null, postLimit }));
    }
    if (!request.brief && !request.docNotes) return send(res, 400, { error: 'Describe the campaign or upload a document.' });
    if (action === 'campaign-post') {
      const post = body.post && typeof body.post === 'object' ? body.post : {};
      const networks = request.networks;
      if (!await useAiCredit(workspaceId)) return send(res, 429, { error: 'This workspace has reached today’s limit for AI help. Try again tomorrow.' });
      const clip = (value, max) => String(value ?? '').slice(0, max);
      return send(res, 200, { post: await require('./_lib/billing').withCredits(workspaceId, 'campaign-post', () => rewritePost({ client, ...request, angle: clip(body.angle, 1000), change: clip(body.change, 500).trim(), others: (Array.isArray(body.others) ? body.others : []).slice(0, 30).map((title) => clip(title, 100)), post: { networks, date: clip(post.date, 10), title: clip(post.title, 100), format: clip(post.format, 80), text: clip(post.text, 5000), creativeIdea: clip(post.creativeIdea, 3000) } })) });
    }
    const timeZone = WORKSPACE_TIMEZONES[state.settings?.timezone] || 'America/New_York';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const schedule = cleanSchedule(body, today);
    if (!await useAiCredit(workspaceId, 'campaign-usage')) return send(res, 429, { error: `This workspace has used its ${(await workspaceAllowances(workspaceId)).campaignPlansPerDay} campaign plans for today. Try again tomorrow.` });
    return send(res, 200, { plan: await require('./_lib/billing').withCredits(workspaceId, 'campaign-plan', () => writePlan({ workspaceId, client, timeZone, ...request, ...schedule, postLimit })) });
  }

  if (action === 'save-bio') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    if (!/^[a-z0-9-]{3,40}$/.test(slug)) return send(res, 400, { error: 'Use 3–40 lowercase letters, numbers, or dashes for the page address.' });
    const taken = await databaseRequest(`bio_pages?slug=eq.${slug}&select=workspace_id,client_id`);
    if (taken?.length && (taken[0].workspace_id !== workspaceId || taken[0].client_id !== body.clientId)) return send(res, 409, { error: 'That address is taken. Try another.' });
    await databaseRequest(`bio_pages?workspace_id=eq.${workspaceId}&client_id=eq.${encodeURIComponent(body.clientId)}&slug=neq.${slug}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    await databaseRequest('bio_pages?on_conflict=slug', {
      method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ slug, workspace_id: workspaceId, client_id: body.clientId, enabled: body.enabled !== false, updated_at: new Date().toISOString() })
    });
    return send(res, 200, { slug, enabled: body.enabled !== false });
  }

  if (['platform-status', 'platform-usage', 'backup-now', 'backup-download', 'create-invite', 'revoke-invite', 'set-invite-only'].includes(action)) {
    if (!isPlatformAdmin(user.email)) return send(res, 403, { error: 'Only SignalDesk platform owners can manage invites.' });
    if (action === 'create-invite') return send(res, 200, await createInvite({ label: body.label, maxUses: body.maxUses, days: body.days, email: body.email, createdBy: user.email }));
    if (action === 'revoke-invite') return send(res, 200, await revokeInvite(body.code));
    if (action === 'set-invite-only') return send(res, 200, { inviteOnly: await setInviteOnly(body.inviteOnly !== false) });
    if (action === 'platform-usage') {
      const [usage, allowances, backups, last] = await Promise.all([platformUsage({ days: [7, 30, 90].includes(body.days) ? body.days : 30 }), workspaceAllowances(workspaceId), listBackups(), lastBackup()]);
      return send(res, 200, { ...usage, allowances, backups, lastBackup: last });
    }
    if (action === 'backup-download') return send(res, 200, { url: await backupDownloadUrl(body.path) });
    if (action === 'backup-now') {
      const result = await runBackup();
      await recordWorkerRun('backup', result);
      return send(res, 200, { backup: result });
    }
    const [only, invites, errors] = await Promise.all([inviteOnly(), listInvites(), recentErrors(24 * 7)]);
    return send(res, 200, { inviteOnly: only, invites, errors });
  }

  if (action === 'system-status') {
    const state = await getWorkspaceState(workspaceId);
    return send(res, 200, await systemStatus({ workspaceId, origin, clients: state.clients || [] }));
  }

  if (action === 'campaigns') {
    const days = body.all === true ? 3650 : OVERVIEW_RANGES.includes(Number(body.days)) ? Number(body.days) : 90;
    const clientId = typeof body.clientId === 'string' && body.clientId ? body.clientId : null;
    if (clientId) await assertClientInWorkspace(workspaceId, clientId);
    return send(res, 200, { campaigns: await campaignSummary(workspaceId, { clientId, days }), days });
  }

  if (action === 'campaign-posts') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    if (typeof body.campaign !== 'string' || !body.campaign.trim()) return send(res, 400, { error: 'Choose a campaign.' });
    return send(res, 200, { posts: await campaignPosts(workspaceId, { clientId: body.clientId, campaign: body.campaign.trim() }) });
  }

  if (action === 'posts-by-id') {
    if (!Array.isArray(body.ids)) return send(res, 400, { error: 'Choose the posts to load.' });
    return send(res, 200, { posts: await postsById(workspaceId, body.ids) });
  }

  if (action === 'post-metrics-history') {
    if (!validUuid(body.postId)) return send(res, 400, { error: 'Choose a post.' });
    const { postMetricHistory } = require('./_lib/sync');
    const history = await postMetricHistory(workspaceId, body.postId);
    if (!history) return send(res, 404, { error: 'That post isn’t in this workspace.' });
    return send(res, 200, history);
  }

  if (action === 'network-posts') {
    const from = Date.parse(body.from), to = Date.parse(body.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 368 * 86400000) return send(res, 400, { error: 'Choose a date range of up to a year.' });
    const platform = typeof body.platform === 'string' && /^[a-z]{2,20}$/.test(body.platform) ? body.platform : '';
    const clientId = typeof body.clientId === 'string' && body.clientId ? body.clientId : '';
    const [posts, connections] = await Promise.all([listNetworkPosts(workspaceId, { from, to, clientId, platform }), databaseRequest(`social_connections?${scope}&select=client_id,platform,synced_at,sync_error`)]);
    return send(res, 200, { posts, accounts: (connections || []).map((row) => ({ clientId: row.client_id, platform: row.platform, syncedAt: row.synced_at, note: row.sync_error })) });
  }

  if (action === 'sync-now') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const recent = await databaseRequest(`social_connections?${scope}&client_id=eq.${encodeURIComponent(body.clientId)}&synced_at=gte.${new Date(Date.now() - 10 * 60000).toISOString()}&select=id`) || [];
    if (recent.length) return send(res, 429, { error: 'These accounts synced in the last 10 minutes. Try again shortly.' });
    return send(res, 200, { results: await syncClient(workspaceId, body.clientId, { encryptionKey }) });
  }

  if (action === 'link-preview') {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!/^https?:\/\/\S+$/.test(url) || url.length > 2000) return send(res, 400, { error: 'Enter a full web address.' });
    return send(res, 200, { preview: await fetchLinkPreview(url) });
  }

  if (action === 'stock-search') return send(res, 200, await searchPhotos({ query: body.query, page: body.page, orientation: body.orientation }));
  if (action === 'stock-use') return send(res, 200, { photo: await usePhoto(body.id) });

  if (action === 'push-config') {
    return send(res, 200, { publicKey: pushConfigured() ? process.env.VAPID_PUBLIC_KEY : null });
  }

  if (action === 'push-subscribe') {
    const subscription = body.subscription || {};
    if (typeof subscription.endpoint !== 'string' || !PUSH_HOSTS.test(subscription.endpoint) || subscription.endpoint.length > 1000
      || typeof subscription.keys?.p256dh !== 'string' || typeof subscription.keys?.auth !== 'string') return send(res, 400, { error: 'That browser subscription isn’t valid.' });
    await databaseRequest('push_subscriptions?on_conflict=endpoint', {
      method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ endpoint: subscription.endpoint, user_id: user.id, workspace_id: workspaceId, p256dh: subscription.keys.p256dh.slice(0, 200), auth: subscription.keys.auth.slice(0, 100) })
    });
    return send(res, 200, { subscribed: true });
  }

  if (action === 'push-unsubscribe') {
    if (typeof body.endpoint !== 'string') return send(res, 400, { error: 'Missing subscription.' });
    await databaseRequest(`push_subscriptions?user_id=eq.${user.id}&endpoint=eq.${encodeURIComponent(body.endpoint)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    return send(res, 200, { unsubscribed: true });
  }

  if (action === 'export') {
    const scope = `workspace_id=eq.${workspaceId}`;
    const [state, posts, notes, history, connections, links, feeds, bios, activity, emailRows] = await Promise.all([
      getWorkspaceState(workspaceId),
      databaseRequest(`scheduled_posts?${scope}&select=*,publish_jobs(id,platform,provider,status,run_at,published_at,external_url,last_error)&order=scheduled_for.asc&limit=5000`),
      databaseRequest(`post_notes?${scope}&select=post_id,author_name,author_kind,body,decision,created_at&limit=10000`),
      databaseRequest(`post_history?${scope}&select=post_id,action,actor_name,detail,created_at&limit=20000`),
      databaseRequest(`social_connections?${scope}&select=client_id,platform,display_name,username,profile_url,status,created_at`),
      databaseRequest(`review_links?${scope}&select=client_id,label,created_at,expires_at,revoked_at,last_used_at`),
      databaseRequest(`autopilot_feeds?${scope}&select=*`).then((rows) => (rows || []).map(publicFeed)),
      databaseRequest(`bio_pages?${scope}&select=slug,client_id,enabled`),
      databaseRequest(`activity_log?${scope}&select=actor_name,action,detail,created_at&order=created_at.desc&limit=20000`).catch(() => []),
      databaseRequest(`emails?${scope}&deleted_at=is.null&select=client_id,title,subject,preheader,doc,status,client_status,scheduled_for,campaign,platform`).catch(() => [])
    ]);
    // Noted in Activity, so the wrap-up email only suggests a copy when nobody has made one recently.
    await recordActivity(workspaceId, membership.name, 'workspace_exported', { posts: (posts || []).length });
    // Sign-in tokens and link secrets are never exported.
    return send(res, 200, {
      exportedAt: new Date().toISOString(), format: 'signaldesk-export-1',
      workspace: state, posts: posts || [], notes: notes || [], history: history || [], activity: activity || [], connections: connections || [], reviewLinks: links || [], autopilotFeeds: feeds || [], bioPages: bios || [], emails: emailRows || []
    });
  }

  if (action === 'record-restore') {
    // What a restore from a copy brought back, kept in Activity (the browser saves the workspace itself).
    const clip = (value, max) => String(value ?? '').slice(0, max);
    const KINDS = ['clients', 'savedPosts', 'templates', 'snippets', 'assets', 'replyTemplates'];
    const items = (Array.isArray(body.items) ? body.items : []).filter((item) => KINDS.includes(item?.kind)).map((item) => ({
      kind: item.kind, count: Math.max(0, Math.min(10000, parseInt(item.count, 10) || 0)), names: (Array.isArray(item.names) ? item.names : []).slice(0, 20).map((name) => clip(name, 80))
    })).filter((item) => item.count);
    const copyMadeAt = Number.isFinite(Date.parse(body.copyMadeAt)) ? new Date(body.copyMadeAt).toISOString() : null;
    const posts = Math.max(0, Math.min(10000, parseInt(body.posts, 10) || 0));
    if (!items.length && !body.settings && !posts) return send(res, 400, { error: 'Nothing was restored.' });
    await recordActivity(workspaceId, membership.name, 'workspace_restored', { copyMadeAt, items, settings: body.settings === true, posts });
    return send(res, 200, { recorded: true });
  }

  if (action === 'post-notes') {
    await getPost(workspaceId, body.postId);
    return send(res, 200, { notes: await listNotes(workspaceId, body.postId) });
  }

  if (action === 'add-note') {
    const post = await getPost(workspaceId, body.postId);
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text || text.length > 2000) return send(res, 400, { error: 'Write a note up to 2,000 characters.' });
    const note = await addNote({ workspaceId, postId: post.id, authorId: user.id, authorName: membership.name, kind: 'team', body: text, clientVisible: body.clientVisible === true });
    const asked = Array.isArray(body.mentions) ? [...new Set(body.mentions.filter((id) => typeof id === 'string' && validUuid(id) && id !== user.id))].slice(0, 20) : [];
    const mentioned = asked.length ? ((await databaseRequest(`workspace_members?workspace_id=eq.${workspaceId}&user_id=in.(${asked.join(',')})&select=user_id`)) || []).map((row) => row.user_id) : [];
    if (mentioned.length) {
      await notify({ workspaceId, audience: 'users', userIds: mentioned, type: 'post_mention', category: 'team', title: `${membership.name || 'A teammate'} mentioned you on “${post.title || 'a post'}”`, body: text.slice(0, 280), view: 'calendar', data: { postId: post.id } });
    }
    if (post.created_by && post.created_by !== user.id && !mentioned.includes(post.created_by)) {
      await notify({ workspaceId, audience: 'users', userIds: [post.created_by], type: 'post_note', category: 'approvals', title: `New note on “${post.title || 'your post'}”`, body: `${membership.email || 'A teammate'}: ${text.slice(0, 160)}`, view: 'calendar', data: { postId: post.id } });
    }
    return send(res, 200, { note });
  }

  // Send to my phone: a notification on your own devices that opens this post, to copy its caption and save
  // its files where you'll post them by hand.
  if (action === 'send-to-phone') {
    const post = await getPost(workspaceId, body.postId);
    const { pushConfigured, sendPush } = require('./_lib/push');
    if (!pushConfigured()) return send(res, 400, { error: 'Phone notifications aren’t set up for SignalDesk yet.' });
    const devices = await databaseRequest(`push_subscriptions?user_id=eq.${user.id}&select=endpoint&limit=1`) || [];
    if (!devices.length) return send(res, 400, { error: 'Turn on notifications on your phone first: open SignalDesk there, then Settings → Notifications → Notifications on this device.' });
    const networks = post.publish_jobs.filter((job) => job.provider === 'manual' && job.status !== 'canceled').map((job) => MANUAL_PLATFORMS[job.platform] || PLATFORM_LABELS[job.platform] || job.platform);
    const sent = await sendPush([user.id], { title: `Ready to post: ${post.title || 'your post'}`, body: `${networks.length ? `For ${networks.join(', ')}. ` : ''}Tap to copy the caption and save the files.`, view: 'calendar', post: post.id });
    if (!sent) return send(res, 400, { error: 'Your phone didn’t accept the notification. Turn notifications off and on again there.' });
    return send(res, 200, { sent });
  }

  if (action === 'assign-post') {
    const post = await getPost(workspaceId, body.postId);
    const to = body.userId === null || body.userId === '' ? null : body.userId;
    if (to !== null && (typeof to !== 'string' || !validUuid(to))) return send(res, 400, { error: 'Choose a teammate.' });
    const people = await workspacePeople(workspaceId);
    if (to && !people[to] && !((await databaseRequest(`workspace_members?workspace_id=eq.${workspaceId}&user_id=eq.${to}&select=user_id`)) || []).length) return send(res, 400, { error: 'That person isn’t in this workspace.' });
    await databaseRequest(`scheduled_posts?workspace_id=eq.${workspaceId}&id=eq.${post.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ assigned_to: to, updated_at: new Date().toISOString() }) });
    await addHistory(workspaceId, post.id, 'assigned', { actorName: membership.name, detail: { to: to ? people[to] : null } });
    if (to && to !== user.id) {
      await notify({ workspaceId, audience: 'users', userIds: [to], type: 'post_assigned', category: 'team', title: `${membership.name || 'A teammate'} assigned you “${post.title || 'a post'}”`, body: `Scheduled for ${new Date(post.scheduled_for).toLocaleString('en-US', { timeZone: await workspaceTimeZone(workspaceId), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`, view: 'calendar', data: { postId: post.id } });
    }
    return send(res, 200, { assignedTo: to });
  }

  if (action === 'next-slot') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const state = await getWorkspaceState(workspaceId);
    const client = (state.clients || []).find((item) => item.id === body.clientId);
    return send(res, 200, { slot: new Date(await nextQueueSlot(workspaceId, client, clientTimeZone(state, client?.id))).toISOString() });
  }

  if (action === 'review-links') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const links = await databaseRequest(`review_links?workspace_id=eq.${workspaceId}&client_id=eq.${encodeURIComponent(body.clientId)}&revoked_at=is.null&select=id,label,created_at,expires_at,last_used_at&order=created_at.desc`) || [];
    return send(res, 200, { links });
  }

  if (action === 'create-review-link') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    // "Doesn't expire" is stored as a far-off date, so every expiry check keeps working. Turning the link off still ends it.
    const expiresAt = body.days === 'never' ? NO_EXPIRY : null;
    const days = Number.isInteger(body.days) ? Math.min(REVIEW_LINK_DAYS.max, Math.max(REVIEW_LINK_DAYS.min, body.days)) : REVIEW_LINK_DAYS.default;
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) : '';
    const token = crypto.randomBytes(32).toString('base64url');
    const [link] = await databaseRequest('review_links', {
      method: 'POST', headers: { prefer: 'return=representation' },
      body: JSON.stringify({ workspace_id: workspaceId, client_id: body.clientId, token_hash: crypto.createHash('sha256').update(token).digest('hex'), token_ciphertext: encryptSecret(token, encryptionKey), label: label || null, created_by: user.id, expires_at: expiresAt || new Date(Date.now() + days * 86400000).toISOString() })
    });
    // Links are looked up by the secret's hash; the encrypted copy is only used to put the link in reminder emails.
    await recordActivity(workspaceId, membership.name, 'review_link_created', { clientId: body.clientId, label });
    return send(res, 200, { link: { id: link.id, label: link.label, expires_at: link.expires_at }, token });
  }

  if (action === 'revoke-review-link') {
    if (!validUuid(body.id)) return send(res, 400, { error: 'Choose a link.' });
    const revoked = await databaseRequest(`review_links?workspace_id=eq.${workspaceId}&id=eq.${body.id}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ revoked_at: new Date().toISOString() }) });
    if (!revoked?.length) return send(res, 404, { error: 'Link not found.' });
    await recordActivity(workspaceId, membership.name, 'review_link_revoked', {});
    return send(res, 200, { revoked: true });
  }

  if (action === 'client-report') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const start = Date.parse(body.start), end = Date.parse(body.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 93 * 86400000) return send(res, 400, { error: 'Choose a period of up to 3 months.' });
    const client = ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === body.clientId);
    const profile = ayrshareConfigured() ? await getProfile(workspaceId, client.id, encryptionKey) : null;
    const report = await buildTopPostsReport({ profile, workspaceId, encryptionKey, clientId: client.id, clientName: client.name, start, end: Math.min(end, Date.now()) });
    const campaign = typeof body.campaign === 'string' ? body.campaign.trim() : '';
    if (campaign) {
      report.rows = report.rows.filter((row) => row.campaign === campaign);
      report.totals = reportTotals(report.rows);
      report.postCount = new Set(report.rows.map((row) => row.providerPostId)).size;
    }
    const posts = await databaseRequest(`scheduled_posts?workspace_id=eq.${workspaceId}&client_id=eq.${encodeURIComponent(client.id)}&scheduled_for=gte.${new Date(start).toISOString()}&scheduled_for=lt.${new Date(end).toISOString()}${campaign ? `&campaign=eq.${encodeURIComponent(campaign)}` : ''}&select=status`) || [];
    // The same length of time just before, for "vs. before" and the highlights.
    let previous = null;
    try {
      const length = end - start;
      previous = await buildTopPostsReport({ profile, workspaceId, encryptionKey, clientId: client.id, clientName: client.name, start: start - length, end: start });
      if (campaign) { previous.rows = previous.rows.filter((row) => row.campaign === campaign); previous.totals = reportTotals(previous.rows); previous.postCount = new Set(previous.rows.map((row) => row.providerPostId)).size; }
    } catch (error) { console.error('Previous period unavailable:', error.message); }
    const state = await getWorkspaceState(workspaceId);
    const highlights = reportHighlights(report, previous, { timeZone: WORKSPACE_TIMEZONES[state.settings?.timezone] || 'America/New_York', language: client?.language });
    return send(res, 200, { report, campaign, scheduled: posts.filter((post) => ['scheduled', 'pending_approval'].includes(post.status)).length, previous: previous ? { totals: previous.totals, postCount: previous.postCount } : null, highlights });
  }

  if (action === 'job-comments') {
    return send(res, 200, { comments: await listJobComments(workspaceId, body.jobId, encryptionKey) });
  }

  if (action === 'reply-comment') {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 2000) return send(res, 400, { error: 'Write a reply up to 2,000 characters.' });
    return send(res, 200, { reply: await replyToComment(workspaceId, body.jobId, body.commentId, text, encryptionKey, user.id) });
  }

  if (action === 'overview') {
    const clientId = typeof body.clientId === 'string' && /^[\w-]{1,80}$/.test(body.clientId) ? body.clientId : null;
    const days = Number(body.days) || 30;
    const [data] = await Promise.all([
      overviewData(workspaceId, await workspaceTimeZone(workspaceId), clientId, days),
      checkWorkerHealth().catch((error) => console.error('Health check failed:', error.message))
    ]);
    return send(res, 200, data);
  }

  if (action === 'approve') {
    const { post, late } = await approvePost(workspaceId, body.postId, user.id);
    await addHistory(workspaceId, post.id, 'approved', { actorName: membership.name, detail: { late } });
    if (post.created_by && post.created_by !== user.id) {
      await notify({
        workspaceId, audience: 'users', userIds: [post.created_by], type: 'approval_decided', category: 'approvals',
        title: 'Your post was approved',
        body: `“${post.title || 'Your post'}” was approved by ${membership.name}${late ? ' and is publishing now because its time had passed' : ' and will publish as scheduled'}.`,
        view: 'calendar', data: { postId: post.id }
      });
    }
    return send(res, 200, { approved: true, late });
  }

  if (action === 'reject') {
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const post = await rejectPost(workspaceId, body.postId, note);
    await addHistory(workspaceId, post.id, 'changes_requested', { actorName: membership.name, detail: { note } });
    if (post.created_by && post.created_by !== user.id) {
      await notify({
        workspaceId, audience: 'users', userIds: [post.created_by], type: 'approval_decided', category: 'approvals',
        level: 'attention', title: 'Your post needs changes', body: `“${post.title || 'Your post'}” wasn’t approved${note ? `: ${note}` : '.'}`, view: 'composer', data: { postId: post.id }
      });
    }
    return send(res, 200, { rejected: true });
  }

  if (action === 'cancel-post') {
    const scope = ['one', 'following'].includes(body.scope) ? body.scope : null;
    const result = await cancelPost(workspaceId, body.postId, { userId: user.id, admin: membership.role === 'admin', scope });
    await addHistory(workspaceId, body.postId, 'canceled', { actorName: membership.name, detail: { keptPublished: result.keptPublished } });
    return send(res, 200, result);
  }

  if (action === 'rename-campaign') {
    await assertClientInWorkspace(workspaceId, body.clientId);
    const client = ((await getWorkspaceState(workspaceId)).clients || []).find((item) => item.id === body.clientId);
    return send(res, 200, await renameCampaign(workspaceId, { client, from: body.from, to: body.to, actorName: membership.name }));
  }

  if (action === 'copy-posts') {
    const ids = Array.isArray(body.postIds) ? [...new Set(body.postIds.filter((id) => typeof id === 'string' && validUuid(id)))] : [];
    const offsetDays = parseInt(body.offsetDays, 10);
    if (!ids.length || ids.length > 50) return send(res, 400, { error: 'Choose between 1 and 50 posts to copy.' });
    if (!Number.isInteger(offsetDays) || offsetDays < 1 || offsetDays > 365) return send(res, 400, { error: 'Copy posts between 1 and 365 days later.' });
    const since = new Date(Date.now() - 86400000).toISOString();
    const { postsPerDay } = await workspaceAllowances(workspaceId);
    const recent = await databaseRequest(`scheduled_posts?${scope}&created_at=gte.${since}&select=id&limit=${postsPerDay}`) || [];
    if (recent.length + ids.length > postsPerDay) return send(res, 429, { error: `That would pass the limit of ${postsPerDay} new posts in 24 hours. Copy fewer posts or try again later.` });
    const state = await getWorkspaceState(workspaceId);
    const result = await copyPosts(workspaceId, { postIds: ids, offsetDays, userId: user.id, timeZone: WORKSPACE_TIMEZONES[state.settings?.timezone] || 'America/New_York', encryptionKey, actorName: membership.name });
    return send(res, 200, result);
  }

  if (action === 'reschedule-post') {
    const before = await getPost(workspaceId, body.postId);
    const result = await reschedulePost(workspaceId, body.postId, Date.parse(body.scheduleDate));
    await addHistory(workspaceId, body.postId, 'rescheduled', { actorName: membership.name, detail: { from: before.scheduled_for, to: result.scheduledFor } });
    return send(res, 200, result);
  }

  if (action === 'set-cover') {
    const result = await setPostCover(workspaceId, body.postId, body.url ?? null, body.offsetMs ?? null);
    await addHistory(workspaceId, body.postId, 'edited', { actorName: membership.name, detail: { cover: result.cover ? 'changed' : 'removed' } });
    return send(res, 200, { cover: result.cover });
  }

  if (action === 'retry-job') {
    return send(res, 200, await retryJob(workspaceId, body.jobId, { confirmed: body.confirmed === true }));
  }

  // Bluesky (handle + app password) and Mastodon (server + access token): checked with the network, then
  // saved like any other connection. The password or token is encrypted; nothing else is kept.
  if (action === 'connect-credentials') {
    const platform = body.platform === 'bluesky' || body.platform === 'mastodon' ? body.platform : null;
    if (!platform) return send(res, 400, { error: 'Choose Bluesky or Mastodon.' });
    const clientId = body.clientId;
    await assertClientInWorkspace(workspaceId, clientId);
    let result;
    try {
      result = await PROVIDERS[platform].login(platform === 'bluesky' ? { handle: body.handle, password: body.password } : { instance: body.instance, token: body.token });
    } catch (error) {
      return send(res, 400, { error: error.kind === 'auth' ? (platform === 'bluesky' ? 'Bluesky didn’t accept that handle and app password.' : 'Mastodon didn’t accept that token. Check it has read and write access.') : error.message });
    }
    await saveConnection({ workspaceId, clientId, userId: user.id, candidate: result.candidate, connection: result.connection, encryptionKey });
    await recordActivity(workspaceId, membership.name, 'account_connected', { clientId, platform });
    return send(res, 200, { connected: { platform, displayName: result.candidate.displayName, username: result.candidate.username } });
  }

  if (action === 'oauth-session' || action === 'oauth-finish') {
    if (!validUuid(body.sessionId)) return send(res, 400, { error: 'Start connecting again.' });
    const rows = await databaseRequest(`oauth_sessions?id=eq.${body.sessionId}&workspace_id=eq.${workspaceId}&user_id=eq.${user.id}&select=*`);
    const session = rows?.[0];
    if (!session) return send(res, 404, { error: 'That sign-in was not found. Start connecting again.' });
    if (action === 'oauth-session') {
      return send(res, 200, { status: session.status, provider: session.provider, clientId: session.client_id, candidates: session.candidates, error: session.error });
    }
    if (session.status !== 'authorized' || !session.secret_ciphertext || Date.parse(session.expires_at) < Date.now()) {
      return send(res, 409, { error: 'This sign-in expired. Start connecting again.' });
    }
    const selections = Array.isArray(body.selections) ? body.selections.slice(0, 4) : [];
    const chosen = selections.map((selection) => ({ selection, candidate: session.candidates.find((item) => item.key === selection?.key) }));
    if (!chosen.length || chosen.some((item) => !item.candidate)) return send(res, 400, { error: 'Choose at least one account to connect.' });
    if (new Set(chosen.map((item) => item.candidate.platform)).size !== chosen.length) return send(res, 400, { error: 'Choose one account per network for each client.' });
    await assertClientInWorkspace(workspaceId, session.client_id);
    const secret = JSON.parse(decryptSecret(session.secret_ciphertext, encryptionKey));
    const adapter = PROVIDERS[session.provider];
    for (const { candidate, selection } of chosen) {
      const connection = adapter.connectionFor(candidate, secret, selection);
      await saveConnection({ workspaceId, clientId: session.client_id, userId: user.id, candidate, connection, encryptionKey });
      await recordActivity(workspaceId, membership.name, 'account_connected', { clientId: session.client_id, platform: candidate.platform });
    }
    await databaseRequest(`oauth_sessions?id=eq.${session.id}`, {
      method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ status: 'completed', secret_ciphertext: null })
    });
    return send(res, 200, { connected: chosen.map((item) => item.candidate.platform) });
  }

  if (action === 'autopilot-run') {
    const [feeds, comments] = await Promise.all([
      runAutopilot({ workspaceId, encryptionKey }),
      processDueComments({ workspaceId, encryptionKey })
    ]);
    return send(res, 200, { feeds, comments });
  }

  return send(res, 400, { error: 'Unknown workspace action.' });
}

// Checks a post from the Publishing Studio; used for new posts and edits.
function validatePublishInput(body) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const manual = Array.isArray(body.manual) ? [...new Set(body.manual)] : [];
  if (manual.some((platform) => !MANUAL_PLATFORMS[platform]) || manual.length > 6) throw httpError(400, 'Choose valid networks for reminders.');
  const platforms = Array.isArray(body.platforms) && !body.platforms.length && manual.length ? [] : body.platforms;
  if (platforms.length || !manual.length) requirePlatforms(platforms);
  if (new Set(platforms).size !== platforms.length) throw httpError(400, 'Choose each network once.');
  if (manual.some((platform) => !platform.endsWith('_story')) && !text) throw httpError(400, 'Write the shared post copy for your reminders.');
  const mediaUrls = body.mediaUrls || [];
  const isMediaList = (urls) => Array.isArray(urls) && urls.length <= 10 && urls.every((url) => typeof url === 'string' && url.startsWith('https://') && url.length <= 2000);
  if (!isMediaList(mediaUrls)) throw httpError(400, 'Media must use publicly accessible HTTPS URLs.');
  const overrides = body.platformContent && typeof body.platformContent === 'object' ? body.platformContent : {};
  const options = validatePostOptions(body.options, platforms);
  const platformContent = {};
  for (const platform of platforms) {
    const override = overrides[platform] || {};
    const postText = typeof override.text === 'string' ? override.text.trim() : text;
    const postMedia = override.mediaUrls === undefined ? mediaUrls : override.mediaUrls;
    // Stories have no caption, so they can go out without text.
    if (!postText && !['instagram_story', 'facebook_story'].includes(platform)) throw httpError(400, `Write post copy for ${platform} before publishing.`);
    if (postText.length > 10000) throw httpError(400, `Post copy for ${platform} must be 10,000 characters or fewer.`);
    if (!isMediaList(postMedia)) throw httpError(400, 'Media must use publicly accessible HTTPS URLs.');
    if (MEDIA_REQUIRED_PLATFORMS.has(platform) && !postMedia.length) {
      throw httpError(400, `${platform} requires media. Attach an image or video for it before publishing.`);
    }
    const custom = {};
    if (postText !== text) custom.text = postText;
    if (override.mediaUrls !== undefined) custom.media = postMedia;
    if (Object.keys(custom).length) platformContent[platform] = custom;
  }
  let scheduledFor = Date.now();
  if (body.scheduleDate) {
    scheduledFor = Date.parse(body.scheduleDate);
    if (!Number.isFinite(scheduledFor) || scheduledFor <= Date.now()) throw httpError(400, 'Choose a valid future schedule time.');
  }
  const title = (text || Object.values(platformContent).find((item) => item.text)?.text || '').split('\n')[0].slice(0, 120) || 'Untitled post';
  const allMedia = new Set([...mediaUrls, ...Object.values(platformContent).flatMap((item) => item.media || [])]);
  const mediaAlt = {};
  if (body.mediaAlt && typeof body.mediaAlt === 'object') {
    for (const [url, alt] of Object.entries(body.mediaAlt).slice(0, 20)) {
      if (allMedia.has(url) && typeof alt === 'string' && alt.trim()) mediaAlt[url] = alt.trim().slice(0, 1000);
    }
  }
  const campaign = typeof body.campaign === 'string' ? body.campaign.trim().replace(/\s+/g, ' ') : '';
  if (campaign.length > 60) throw httpError(400, 'Campaign names can be up to 60 characters.');
  return { text, platforms, manual, mediaUrls, mediaAlt, platformContent, options, scheduledFor, title, campaign: campaign || null, evergreen: body.evergreen === true };
}

async function publish(body, { user, membership, clientId, encryptionKey }, res) {
  const input = validatePublishInput(body);
  if (!body.postId) {
    const since = new Date(Date.now() - 86400000).toISOString();
    const { postsPerDay } = await workspaceAllowances(membership.workspace_id);
    const recent = await databaseRequest(`scheduled_posts?workspace_id=eq.${membership.workspace_id}&created_at=gte.${since}&select=id&limit=${postsPerDay}`) || [];
    if (recent.length >= postsPerDay) return send(res, 429, { error: `This workspace has created ${postsPerDay} posts in the last 24 hours, the limit. Try again later.` });
  }
  const state = await getWorkspaceState(membership.workspace_id);
  const timeZone = clientTimeZone(state, clientId);
  if (body.queue === true) {
    const client = (state.clients || []).find((item) => item.id === clientId);
    input.scheduledFor = await nextQueueSlot(membership.workspace_id, client, timeZone);
  }
  const actorName = membership.name;
  // Posts from members with the User role are always held until an admin approves them.
  const held = membership.role !== 'admin' || body.requiresApproval === true;
  let original = null;
  if (body.postId !== undefined) {
    original = await getPost(membership.workspace_id, body.postId);
    assertEditable(original, { userId: user.id, admin: membership.role === 'admin' });
  }
  // Post now has no time to clash over, and the queue already picks a free slot.
  if (body.scheduleDate && body.queue !== true) await assertTimeFree(membership.workspace_id, clientId, { platforms: [...input.platforms, ...input.manual], times: occurrenceTimes(input.scheduledFor, input.options.autoRepost, timeZone), original });
  const post = await createScheduledPost({ workspaceId: membership.workspace_id, clientId, userId: original?.created_by || user.id, ...input, held, encryptionKey, timeZone, actorName, replaces: original?.id || null });
  if (original) post.id = await adoptEdit(membership.workspace_id, original, post.id, actorName);
  if (held) {
    await notify({
      workspaceId: membership.workspace_id, audience: 'admins', excludeUserId: user.id, type: 'approval_requested', category: 'approvals',
      title: `${original ? 'Edited post' : 'New post'} awaiting approval for ${await clientName(membership.workspace_id, clientId)}`,
      body: `${actorName} ${original ? 'updated' : 'submitted'} “${input.title}” for ${[...input.platforms.map((platform) => PLATFORM_LABELS[platform] || platform), ...input.manual.map((platform) => `${MANUAL_PLATFORMS[platform]} (reminder)`)].join(', ')}.`,
      view: 'approvals', data: { postId: post.id, clientId }
    });
  }
  return send(res, 200, { status: held ? 'pending_approval' : 'scheduled', post, requiresApproval: held, queuedComments: post.queuedComments, replaced: original?.id || null });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return send(res, 400, { error: 'Invalid JSON request.' }); }
  }
  if (!body || typeof body !== 'object') return send(res, 400, { error: 'Invalid request.' });

  const action = body.action;
  if (!CLIENT_ACTIONS.has(action) && !WORKSPACE_ACTIONS.has(action) && !ACCOUNT_ACTIONS.has(action)) return send(res, 400, { error: 'Unknown social integration action.' });
  const { encryptionKey, missing } = getConfig();
  if (missing.length) return send(res, 503, { error: 'Social integrations are not configured.', missing });

  try {
    // Speed: the workspace lookup starts alongside the sign-in check, using the user id the token
    // claims. It is only used once Supabase has confirmed the token belongs to that same user.
    let claimed = '';
    try { claimed = JSON.parse(Buffer.from(String(getBearerToken(req)).split('.')[1], 'base64url').toString('utf8')).sub || ''; } catch { /* checked below */ }
    const early = /^[0-9a-f-]{36}$/i.test(claimed) && !ACCOUNT_ACTIONS.has(action) ? getMembership(claimed).catch(() => undefined) : null;
    const user = await getUser(req);
    if (!user?.id) return send(res, 401, { error: 'Sign in to continue.' });
    // Account actions work even before someone has a workspace (for example, without an invite code).
    if (action === 'account-plan') return send(res, 200, await deletionPlan(user.id));
    if (action === 'delete-account') {
      if (body.confirm !== 'DELETE') return send(res, 400, { error: 'Type DELETE to confirm.' });
      return send(res, 200, await deleteAccount(user));
    }
    if (action === 'send-feedback') return send(res, 200, await sendFeedback(user, body));
    // Two-factor sign-in: once someone has turned it on, their sessions must have given a code (aal2).
    if ((user.factors || []).some((factor) => factor.status === 'verified')) {
      let aal = 'aal1';
      try { aal = JSON.parse(Buffer.from(String(getBearerToken(req)).split('.')[1], 'base64url').toString('utf8')).aal || 'aal1'; } catch { /* treat as not verified */ }
      if (aal !== 'aal2') return send(res, 401, { error: 'Enter your two-factor code to continue. Reload SignalDesk to get the prompt.', mfa: true });
    }
    const prefetched = early && claimed === user.id ? await early : undefined;
    const membership = prefetched === undefined ? await getMembership(user.id) : prefetched;
    if (!membership) return send(res, 403, { error: 'Reload SignalDesk to finish setting up your workspace.' });
    membership.name = personProfile(user).name || membership.email || user.email || 'Teammate';
    if (membership.role !== 'admin' && !USER_ACTIONS.has(action)) return send(res, 403, { error: 'Only workspace admins can do that.' });
    if (WORKSPACE_ACTIONS.has(action)) {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
      // AI requests made while handling this action are recorded against the workspace (api/_lib/ai.js).
      return await withAiUsage({ workspaceId: membership.workspace_id, action }, () => handleWorkspaceAction(action, body, { user, membership, encryptionKey, origin }, res));
    }

    const workspaceId = membership.workspace_id;
    const clientId = body.clientId;
    await assertClientInWorkspace(workspaceId, clientId);

    if (action === 'accounts') {
      const [connections, profile] = await Promise.all([
        listConnections(workspaceId, clientId),
        ayrshareConfigured() ? getProfile(workspaceId, clientId, encryptionKey) : null
      ]);
      let ayrshare = null;
      let warning = '';
      if (profile) {
        try { ayrshare = await ayrshareRequest('/user', { profileKey: profile.profileKey }); } catch (error) { warning = `Couldn't load Ayrshare accounts: ${error.message}`; }
      }
      return send(res, 200, { accounts: publicAccounts({ connections, ayrshare }), refId: profile?.refId || null, role: membership.role, integrations: integrations(), warning });
    }

    if (action === 'publish') return await publish({ ...body, postId: undefined }, { user, membership, clientId, encryptionKey }, res);
    if (action === 'update-post') {
      if (typeof body.postId !== 'string') return send(res, 400, { error: 'Choose a post to edit.' });
      return await publish(body, { user, membership, clientId, encryptionKey }, res);
    }

    if (action === 'oauth-start') {
      if (!PROVIDERS[body.provider]?.authorizeUrl) return send(res, 400, { error: 'Choose a network to connect.' });
      const providerName = { meta: 'Meta', linkedin: 'LinkedIn', pinterest: 'Pinterest', x: 'X', google: 'YouTube', tiktok: 'TikTok', threads: 'Threads' }[body.provider];
      if (!providerConfigured(body.provider) && !(body.provider === 'linkedin' && body.variant === 'pages')) return send(res, 503, { error: `${providerName} isn't set up on the server yet. Add its app keys in Vercel.` });
      const pages = body.provider === 'linkedin' && body.variant === 'pages';
      if (pages && !providerConfigured('linkedin_pages')) return send(res, 503, { error: 'Company Pages need a second LinkedIn app. Add LINKEDIN_PAGES_CLIENT_ID and LINKEDIN_PAGES_CLIENT_SECRET in Vercel.' });
      const state = (pages ? 'lp_' : '') + crypto.randomBytes(32).toString('base64url');
      const url = PROVIDERS[body.provider].authorizeUrl(state);
      const [session] = await databaseRequest('oauth_sessions', {
        method: 'POST', headers: { prefer: 'return=representation' },
        body: JSON.stringify({ state, workspace_id: workspaceId, user_id: user.id, client_id: clientId, provider: body.provider, expires_at: new Date(Date.now() + OAUTH_SESSION_MINUTES * 60000).toISOString() })
      });
      return send(res, 200, { sessionId: session.id, url });
    }

    if (action === 'ig-lookup') {
      const username = typeof body.username === 'string' ? body.username.trim().replace(/^@/, '').toLowerCase() : '';
      if (!/^[a-z0-9._]{1,30}$/.test(username)) return send(res, 400, { error: 'Enter an Instagram username.' });
      const connection = (await listConnections(workspaceId, clientId)).find((item) => item.platform === 'instagram' && item.status === 'active');
      if (!connection) return send(res, 200, { status: 'unavailable', reason: 'Connect this client’s Instagram account to look up usernames.' });
      const full = await loadConnection(connection.id, encryptionKey);
      try {
        return send(res, 200, await lookupInstagramAccount(full, username));
      } catch (error) {
        return send(res, 200, { status: 'unavailable', reason: error.kind === 'rate_limit' ? 'Instagram is limiting lookups right now. Try again in a few minutes.' : 'Instagram lookups aren’t working right now.' });
      }
    }

    if (action === 'disconnect') {
      if (!DIRECT_PLATFORMS[body.platform] || CONNECTION_PLATFORM[body.platform]) return send(res, 400, { error: 'Choose a directly connected network.' });
      const scope = `workspace_id=eq.${workspaceId}&client_id=eq.${encodeURIComponent(clientId)}`;
      const waiting = await databaseRequest(`publish_jobs?${scope}&platform=eq.${body.platform}&provider=eq.direct&status=in.(held,queued)&select=id`) || [];
      await databaseRequest(`social_connections?${scope}&platform=eq.${body.platform}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      await recordActivity(workspaceId, membership.name, 'account_disconnected', { clientId, platform: body.platform });
      return send(res, 200, { disconnected: true, waitingPosts: waiting.length });
    }

    if (!AYRSHARE_ACTIONS.has(action)) return send(res, 400, { error: 'Unknown social integration action.' });
    if (!ayrshareConfigured()) return send(res, 503, { error: 'This needs Ayrshare, which isn’t configured on the server.' });
    const origin = action === 'connect' ? allowedOrigin(req) : null;
    const profile = await getOrCreateProfile(workspaceId, clientId, encryptionKey);

    if (action === 'connect') {
      const allowedSocial = [...PLATFORM_KEYS].filter((platform) => platform !== 'twitter' || process.env.X_TWITTER_OAUTH1_API_KEY);
      const sessionBody = { allowedSocial, origin };
      if (process.env.AYRSHARE_DOMAIN) sessionBody.domain = process.env.AYRSHARE_DOMAIN;
      const session = await ayrshareRequest('/profiles/link-sessions', {
        method: 'POST',
        profileKey: profile.profileKey,
        body: sessionBody
      });
      return send(res, 200, { url: session.url, expiresAt: session.expiresAt, title: session.title });
    }

    if (action === 'analytics') {
      const platforms = body.platforms;
      requirePlatforms(platforms);
      const result = await ayrshareRequest('/analytics/social', {
        method: 'POST', profileKey: profile.profileKey,
        body: { platforms, quarters: Math.min(4, Math.max(1, Number(body.quarters) || 1)) }
      });
      return send(res, 200, result);
    }

    if (action === 'comments') {
      if (typeof body.postId !== 'string' || !body.postId.trim()) return send(res, 400, { error: 'A post ID is required to load comments.' });
      const result = await ayrshareRequest(`/comments/${encodeURIComponent(body.postId)}`, { profileKey: profile.profileKey });
      return send(res, 200, result);
    }

    if (action === 'post-comment') {
      if (typeof body.postId !== 'string' || !body.postId.trim() || typeof body.comment !== 'string' || !body.comment.trim() || !COMMENT_PLATFORMS.has(body.platform)) {
        return send(res, 400, { error: 'Choose a supported platform, post, and comment.' });
      }
      const result = await ayrshareRequest('/comments', {
        method: 'POST', profileKey: profile.profileKey,
        body: { id: body.postId, comment: body.comment.trim(), platforms: [body.platform] }
      });
      return send(res, 200, result);
    }

    if (action === 'messages') {
      if (!MESSAGE_PLATFORMS.has(body.platform)) return send(res, 400, { error: 'Messages are currently available for Facebook, Instagram, X, and WhatsApp.' });
      const query = { status: body.status === 'archived' ? 'archived' : 'active', conversationsOnly: body.conversationsOnly ? 'true' : undefined, conversationId: body.conversationId, limit: '100', next: body.next };
      const result = await ayrshareRequest(`/messages/${body.platform}`, { profileKey: profile.profileKey, query });
      return send(res, 200, result);
    }

    if (action === 'reply') {
      if (!MESSAGE_PLATFORMS.has(body.platform) || typeof body.recipientId !== 'string' || !body.recipientId.trim() || typeof body.message !== 'string' || !body.message.trim()) {
        return send(res, 400, { error: 'Choose a supported platform, recipient, and message.' });
      }
      const result = await ayrshareRequest(`/messages/${body.platform}`, {
        method: 'POST', profileKey: profile.profileKey,
        body: { recipientId: body.recipientId, message: body.message.trim() }
      });
      return send(res, 200, result);
    }

    return send(res, 400, { error: 'Unknown social integration action.' });
  } catch (error) {
    return providerResponseError(error, res, body?.action);
  }
};

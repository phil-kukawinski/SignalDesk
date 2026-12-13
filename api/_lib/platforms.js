const crypto = require('node:crypto');
const { assertPublicUrl, fetchLinkPreview } = require('./core');

// Direct connections to the official Facebook/Instagram (Meta), LinkedIn, and Pinterest APIs.
// Each adapter signs in, lists the accounts a person can publish to, publishes, and
// comments. Errors are thrown as PublishError so the queue knows whether to retry.

const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v23.0';
// Meta's AI label (is_ai_generated) is documented from Graph API v27.0, so calls that carry it use v27.0 or newer.
const META_AI_LABEL_VERSION = Number(META_GRAPH_VERSION.replace(/^v/, '')) >= 27 ? META_GRAPH_VERSION : 'v27.0';
const LINKEDIN_VERSION = process.env.LINKEDIN_API_VERSION || '202607';
const REQUEST_TIMEOUT_MS = 25000;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const VIDEO_PATTERN = /\.(mp4|mov|m4v|webm)(?:[?#]|$)/i;

const DIRECT_PLATFORMS = {
  facebook: 'meta', facebook_story: 'meta', instagram: 'meta', instagram_story: 'meta', linkedin: 'linkedin', pinterest: 'pinterest',
  twitter: 'x', youtube: 'google', tiktok: 'tiktok', threads: 'threads', bluesky: 'bluesky', mastodon: 'mastodon'
};
// Instagram Stories post through the client's Instagram connection.
const CONNECTION_PLATFORM = { instagram_story: 'instagram', facebook_story: 'facebook' };

class PublishError extends Error {
  // kind: auth (reconnect needed), rate_limit and temporary (retry), invalid (fix the post), unknown (may have posted)
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

function redirectUri() {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  if (!base.startsWith('https://') && !base.startsWith('http://localhost')) throw new PublishError('invalid', 'Set APP_URL to your SignalDesk address before connecting accounts.');
  return `${base}/api/oauth`;
}

function providerConfigured(provider) {
  if (provider === 'meta') return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
  if (provider === 'linkedin') return Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET);
  // LinkedIn requires the Community Management API (company Pages) to be the only product on its
  // app, so Pages use a second LinkedIn app.
  if (provider === 'linkedin_pages') return Boolean(process.env.LINKEDIN_PAGES_CLIENT_ID && process.env.LINKEDIN_PAGES_CLIENT_SECRET);
  if (provider === 'pinterest') return Boolean(process.env.PINTEREST_APP_ID && process.env.PINTEREST_APP_SECRET);
  if (provider === 'x') return Boolean(process.env.X_CLIENT_ID && process.env.X_CLIENT_SECRET);
  if (provider === 'google') return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  if (provider === 'tiktok') return Boolean(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET);
  if (provider === 'threads') return Boolean(process.env.THREADS_APP_ID && process.env.THREADS_APP_SECRET);
  // Bluesky and Mastodon connect with the account's own app password or token; nothing to set up.
  if (provider === 'bluesky' || provider === 'mastodon') return true;
  return false;
}

// An image description for networks that accept one, when the post has it.
function altParam(content, url, name) {
  const text = content.alt?.[url];
  return text ? { [name]: text.slice(0, 1000) } : {};
}

function mediaKind(url) {
  return VIDEO_PATTERN.test(url) ? 'video' : 'image';
}

function firstLink(text) {
  const match = (String(text || '').match(/https?:\/\/[^\s<>"')\]]+/) || [])[0] || '';
  return match.replace(/[.,!?;:]+$/, '');
}

function firstLine(text, max) {
  const line = String(text || '').split('\n').map((item) => item.replace(/https?:\/\/\S+/g, '').trim()).find(Boolean) || '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

async function request(url, options = {}, { sending = false } = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    // A timeout on the request that creates the post may mean it went through anyway.
    const timedOut = error.name === 'TimeoutError';
    throw new PublishError(sending && timedOut ? 'unknown' : 'temporary', timedOut ? 'The network took too long to respond.' : 'Could not reach the network.');
  }
  const text = await response.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { message: text.slice(0, 300) }; }
  return { response, body };
}

function httpKind(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'temporary';
  return 'invalid';
}

// --- Meta: Facebook Pages and Instagram professional accounts ---

const META_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'read_insights',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_insights', 'business_management',
  // Direct messages in the Social Inbox.
  'pages_messaging', 'instagram_manage_messages', 'pages_manage_metadata'
];

function appSecretProof(token) {
  return crypto.createHmac('sha256', process.env.META_APP_SECRET).update(token).digest('hex');
}

function metaError(body, status) {
  const error = body.error || {};
  const code = Number(error.code);
  const message = error.error_user_msg || error.message || `Meta returned HTTP ${status}.`;
  if (code === 190 || code === 102 || code === 10 || (code >= 200 && code < 300)) return new PublishError('auth', message);
  if ([4, 17, 32, 613].includes(code) || (code >= 80000 && code < 80100) || error.error_subcode === 2207042) return new PublishError('rate_limit', message);
  if (error.is_transient || code === 1 || code === 2 || status >= 500) return new PublishError('temporary', message);
  return new PublishError('invalid', message);
}

async function graph(path, { method = 'GET', token, params = {}, sending = false, version = META_GRAPH_VERSION } = {}) {
  const url = new URL(`https://graph.facebook.com/${version}/${path.replace(/^\//, '')}`);
  const auth = token ? { access_token: token, appsecret_proof: appSecretProof(token) } : {};
  let options;
  if (method === 'GET') {
    Object.entries({ ...params, ...auth }).forEach(([key, value]) => url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : value));
    options = { method };
  } else {
    options = { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...params, ...auth }) };
  }
  const { response, body } = await request(url, options, { sending });
  if (!response.ok || body.error) throw metaError(body, response.status);
  return body;
}

// Looks up a public Instagram business or creator account by username (Business Discovery), so
// people can confirm they're tagging the right account. Personal accounts can't be looked up.
async function lookupInstagramAccount(connection, username) {
  try {
    const result = await graph(connection.external_id, { token: connection.token, params: { fields: `business_discovery.username(${username}){username,name,profile_picture_url,followers_count,media_count}` } });
    const found = result.business_discovery;
    if (!found?.username) return { status: 'unverified' };
    return { status: 'found', username: found.username, name: found.name || '', picture: found.profile_picture_url || '', followers: found.followers_count ?? null, posts: found.media_count ?? null };
  } catch (error) {
    // Instagram answers "not found" both for missing accounts and for personal accounts.
    if (error.kind === 'invalid' || error.kind === 'unknown') return { status: 'unverified' };
    throw error;
  }
}

// Recent posts from a public Instagram business or creator account (Business Discovery), for
// reposting with credit. Media links are Instagram's own and expire, so a repost copies them.
async function instagramAccountPosts(connection, username, after) {
  const page = `media.limit(18)${after ? `.after(${after})` : ''}{id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{media_type,media_url,thumbnail_url}}`;
  let found;
  try {
    const result = await graph(connection.external_id, { token: connection.token, params: { fields: `business_discovery.username(${username}){username,name,profile_picture_url,followers_count,media_count,${page}}` } });
    found = result.business_discovery;
  } catch (error) {
    if (error.kind === 'invalid' || error.kind === 'unknown') return { status: 'not-found' };
    throw error;
  }
  if (!found?.username) return { status: 'not-found' };
  const item = (media) => ({ type: media.media_type === 'VIDEO' ? 'video' : 'image', url: media.media_url || '', thumb: media.thumbnail_url || media.media_url || '' });
  const posts = (found.media?.data || []).map((media) => {
    const items = media.media_type === 'CAROUSEL_ALBUM' ? (media.children?.data || []).map(item) : [item(media)];
    return {
      id: media.id, caption: media.caption || '', kind: media.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : media.media_product_type === 'REELS' ? 'reel' : items[0].type,
      permalink: media.permalink || '', timestamp: media.timestamp || null, likes: media.like_count ?? null, comments: media.comments_count ?? null,
      thumb: items.find((entry) => entry.thumb)?.thumb || '',
      // Instagram leaves the media link out for some posts (for example Reels with licensed music); those can't be reposted.
      items: items.filter((entry) => entry.url), available: items.length > 0 && items.every((entry) => entry.url)
    };
  });
  const next = found.media?.paging?.next ? found.media?.paging?.cursors?.after || null : null;
  return {
    status: 'found',
    account: { username: found.username, name: found.name || '', picture: found.profile_picture_url || '', followers: found.followers_count ?? null, posts: found.media_count ?? null },
    posts, next
  };
}

// Facebook post reach and views. Meta replaced the old impressions metrics with media views
// (post_total_media_view_unique = unique viewers, used as reach; post_media_view = views);
// the old post_impressions_unique stays as a fallback for older API versions.
async function facebookPostViews(connection, postId) {
  const read = async (metric) => {
    const insights = await graph(`${postId}/insights`, { token: connection.token, params: { metric } });
    const value = (name) => insights.data?.find((item) => item.name === name)?.values?.[0]?.value ?? null;
    return value;
  };
  try {
    const value = await read('post_total_media_view_unique,post_media_view');
    const result = {};
    if (value('post_total_media_view_unique') !== null) result.reach = value('post_total_media_view_unique');
    if (value('post_media_view') !== null) result.views = value('post_media_view');
    if (Object.keys(result).length) return result;
  } catch { /* try the older metric */ }
  try {
    const reach = (await read('post_impressions_unique'))('post_impressions_unique');
    return reach !== null ? { reach } : {};
  } catch {
    return {};
  }
}

const meta = {
  authorizeUrl(state) {
    const url = new URL(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`);
    url.searchParams.set('client_id', process.env.META_APP_ID);
    url.searchParams.set('redirect_uri', redirectUri());
    url.searchParams.set('state', state);
    url.searchParams.set('response_type', 'code');
    // Apps set up with Facebook Login for Business use a configuration ID instead of scopes.
    if (process.env.META_LOGIN_CONFIG_ID) url.searchParams.set('config_id', process.env.META_LOGIN_CONFIG_ID);
    else url.searchParams.set('scope', META_SCOPES.join(','));
    return url.href;
  },

  async exchange(code) {
    const short = await graph('oauth/access_token', { params: { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET, redirect_uri: redirectUri(), code } });
    const long = await graph('oauth/access_token', { params: { grant_type: 'fb_exchange_token', client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET, fb_exchange_token: short.access_token } });
    // The app-scoped user ID lets Meta's data deletion callback find this person's connections.
    const me = await graph('me', { token: long.access_token, params: { fields: 'id' } });
    const pages = await graph('me/accounts', {
      token: long.access_token,
      params: { fields: 'id,name,access_token,link,picture{url},instagram_business_account{id,username,name,profile_picture_url}', limit: '100' }
    });
    const tokens = {};
    const candidates = [];
    for (const page of pages.data || []) {
      if (!page.access_token) continue;
      tokens[page.id] = page.access_token;
      candidates.push({
        key: `facebook:${page.id}`, platform: 'facebook', externalId: page.id, displayName: page.name, metaUserId: me.id,
        profileUrl: page.link || `https://www.facebook.com/${page.id}`, imageUrl: page.picture?.data?.url || '', tokenRef: page.id
      });
      const ig = page.instagram_business_account;
      if (ig?.id) {
        candidates.push({
          key: `instagram:${ig.id}`, platform: 'instagram', externalId: ig.id, displayName: ig.name || ig.username, username: ig.username || '', metaUserId: me.id,
          profileUrl: ig.username ? `https://www.instagram.com/${ig.username}/` : '', imageUrl: ig.profile_picture_url || '', tokenRef: page.id,
          note: `Linked to the ${page.name} Page`
        });
      }
    }
    // Page tokens made from a long-lived user token don't expire unless access is revoked.
    return { candidates, secret: { tokens } };
  },

  connectionFor(candidate, secret) {
    const token = secret.tokens?.[candidate.tokenRef];
    if (!token) throw new PublishError('auth', 'That account is no longer available. Sign in again.');
    const meta = candidate.metaUserId ? { metaUserId: candidate.metaUserId } : {};
    if (candidate.platform === 'instagram') meta.pageId = candidate.tokenRef;
    return { token, refreshToken: null, expiresAt: null, refreshExpiresAt: null, meta };
  },

  async publish(ctx) {
    if (ctx.job.platform === 'instagram_story') return publishInstagramStory(ctx);
    if (ctx.job.platform === 'facebook_story') return publishFacebookStory(ctx);
    return ctx.job.platform === 'instagram' ? publishInstagram(ctx) : publishFacebook(ctx);
  },

  async comment({ connection, externalId, text }) {
    const result = await graph(`${externalId}/comments`, { method: 'POST', token: connection.token, params: { message: text } });
    return { id: result.id };
  },

  async listComments({ connection, job }) {
    if (job.platform === 'instagram') {
      const result = await graph(`${job.external_id}/comments`, { token: connection.token, params: { fields: 'id,text,username,from{id},timestamp,replies{id,text,username,from{id},timestamp}', limit: '50' } });
      // `mine`: written by this account, so a comment with a reply of ours counts as answered.
      const shape = (item) => ({ id: item.id, author: item.username ? `@${item.username}` : 'Instagram user', text: item.text || '', at: item.timestamp || null, mine: item.from?.id === connection.external_id || Boolean(item.username && item.username === connection.username) });
      return (result.data || []).map((item) => ({ ...shape(item), replies: (item.replies?.data || []).map(shape) }));
    }
    const result = await graph(`${job.external_id}/comments`, { token: connection.token, params: { fields: 'id,message,from{id,name},created_time,comments.limit(20){id,message,from{id,name},created_time}', limit: '50', order: 'reverse_chronological' } });
    const shape = (item) => ({ id: item.id, author: item.from?.name || 'Facebook user', text: item.message || '', at: item.created_time || null, mine: item.from?.id === connection.external_id });
    return (result.data || []).map((item) => ({ ...shape(item), replies: (item.comments?.data || []).map(shape) }));
  },

  async reply({ connection, job, commentId, text }) {
    const path = job.platform === 'instagram' ? `${commentId}/replies` : `${commentId}/comments`;
    const result = await graph(path, { method: 'POST', token: connection.token, params: { message: text } });
    return { id: result.id };
  },

  async metrics({ connection, job }) {
    // Story insights disappear after 24 hours, so they aren't tracked.
    if (job.platform === 'instagram_story' || job.platform === 'facebook_story') return {};
    if (job.platform === 'instagram') {
      const insights = await graph(`${job.external_id}/insights`, { token: connection.token, params: { metric: 'views,reach,likes,comments,shares,saved,total_interactions' } });
      const value = (name) => insights.data?.find((item) => item.name === name)?.values?.[0]?.value ?? null;
      return { views: value('views'), reach: value('reach'), likes: value('likes'), comments: value('comments'), shares: value('shares'), saves: value('saved'), engagements: value('total_interactions') };
    }
    const post = await graph(job.external_id, { token: connection.token, params: { fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares' } });
    const metrics = { likes: post.reactions?.summary?.total_count ?? null, comments: post.comments?.summary?.total_count ?? null, shares: post.shares?.count ?? 0 };
    return { ...metrics, ...(await facebookPostViews(connection, job.external_id)) };
  }
};

// Sets a Facebook video's cover from an uploaded image. A missing cover never fails the post.
async function setFacebookVideoCover(connection, videoId, coverUrl) {
  try {
    const file = await downloadMedia(coverUrl, { maxBytes: 10 * 1024 * 1024 });
    const form = new FormData();
    form.set('is_preferred', 'true');
    form.set('access_token', connection.token);
    form.set('appsecret_proof', appSecretProof(connection.token));
    form.set('source', new Blob([file.bytes], { type: file.type || 'image/jpeg' }), 'cover.jpg');
    const { response, body } = await request(`https://graph.facebook.com/${META_GRAPH_VERSION}/${videoId}/thumbnails`, { method: 'POST', body: form });
    if (!response.ok || body.error) console.error('Facebook video cover not set:', body.error?.message || response.status);
  } catch (error) {
    console.error('Facebook video cover not set:', error.message);
  }
}

// Meta only lets apps add the AI label to a Page post by editing it after it's live (Graph API v27.0+).
// The post is already out by then, so a refusal is logged rather than failing it.
async function labelFacebookAi(connection, postId, videoId) {
  try {
    let id = postId;
    if (!id && videoId) id = (await graph(videoId, { token: connection.token, params: { fields: 'post_id' } })).post_id;
    if (!id) throw new Error('Facebook didn’t return the post’s ID.');
    await graph(id, { method: 'POST', token: connection.token, params: { is_ai_generated: true }, version: META_AI_LABEL_VERSION });
    return true;
  } catch (error) {
    console.error('Facebook AI label not added:', error.message);
    return false;
  }
}

async function publishFacebook({ connection, job, content, options = {}, stage, saveStage, markSent }) {
  const page = connection.external_id;
  const images = content.media.filter((url) => mediaKind(url) === 'image');
  const videos = content.media.filter((url) => mediaKind(url) === 'video');
  if (videos.length && (videos.length > 1 || images.length)) throw new PublishError('invalid', 'Facebook posts can include one video or several images, not both.');
  if (videos.length) {
    await markSent();
    const result = await graph(`${page}/videos`, { method: 'POST', token: connection.token, params: { file_url: videos[0], description: content.text }, sending: true });
    if (options.cover?.url) await setFacebookVideoCover(connection, result.id, options.cover.url);
    if (options.aiGenerated) await labelFacebookAi(connection, result.post_id, result.id);
    return { externalId: result.id, url: `https://www.facebook.com/${page}/videos/${result.id}` };
  }
  if (images.length === 1) {
    await markSent();
    const result = await graph(`${page}/photos`, { method: 'POST', token: connection.token, params: { url: images[0], message: content.text, ...altParam(content, images[0], 'alt_text_custom') }, sending: true });
    const id = result.post_id || result.id;
    if (options.aiGenerated) await labelFacebookAi(connection, result.post_id || id);
    return { externalId: id, url: `https://www.facebook.com/${id}` };
  }
  let photoIds = stage.photoIds || [];
  if (images.length > 1 && photoIds.length !== images.length) {
    // Unpublished photos are uploaded first, then attached to a single post.
    photoIds = [];
    for (const url of images) photoIds.push((await graph(`${page}/photos`, { method: 'POST', token: connection.token, params: { url, published: false, ...altParam(content, url, 'alt_text_custom') } })).id);
    await saveStage({ photoIds });
  }
  await markSent();
  const params = { message: content.text };
  if (photoIds.length) params.attached_media = photoIds.map((id) => ({ media_fbid: id }));
  // Posts made through the API only get a link preview card when the link is sent separately.
  else if (firstLink(content.text)) params.link = firstLink(content.text);
  const result = await graph(`${page}/feed`, { method: 'POST', token: connection.token, params, sending: true });
  if (options.aiGenerated) await labelFacebookAi(connection, result.id);
  return { externalId: result.id, url: `https://www.facebook.com/${result.id}` };
}

const IG_PROCESSING_LIMIT_MS = 30 * 60000;
// Reels take a cover image, or failing that a frame time.
function reelCover(cover) {
  if (cover?.url) return { cover_url: cover.url };
  if (Number.isInteger(cover?.offsetMs)) return { thumb_offset: cover.offsetMs };
  return {};
}

async function publishInstagram({ connection, job, content, options, stage, saveStage, markSent }) {
  const account = connection.external_id;
  const media = content.media.slice(0, 10);
  if (!media.length) throw new PublishError('invalid', 'Instagram posts need an image or video.');
  if (content.text.length > 2200) throw new PublishError('invalid', 'Instagram captions can be up to 2,200 characters.');
  const instagram = options.instagramOptions || {};
  let containers = stage.containers;
  if (!containers) {
    // Convert images Instagram would reject (not JPEG, or outside 4:5 to 1.91:1) before sending.
    let prepared = stage.prepared;
    if (!prepared) {
      const { instagramImageUrl } = require('./images');
      prepared = [];
      for (const [index, url] of media.entries()) {
        if (mediaKind(url) === 'video') { prepared.push(url); continue; }
        try {
          prepared.push((await instagramImageUrl(url, { download: downloadMedia, key: `${job.id}-${index}` })).url);
        } catch (error) {
          if (error instanceof PublishError) throw error;
          throw new PublishError('invalid', `Couldn’t prepare image ${index + 1} for Instagram: ${error.message}`);
        }
      }
      await saveStage({ prepared });
      stage = { ...stage, prepared };
    }
    // Image descriptions are keyed by the original URL.
    const altFor = (index) => altParam(content, media[index], 'alt_text');
    const create = (params) => graph(`${account}/media`, { method: 'POST', token: connection.token, params }).then((result) => result.id);
    // Meta's AI label. Only the post itself takes it; on a carousel's slides Meta refuses it.
    const aiLabel = options?.aiGenerated ? { is_ai_generated: true } : {};
    const createPost = (params) => (options?.aiGenerated
      ? graph(`${account}/media`, { method: 'POST', token: connection.token, params: { ...params, ...aiLabel }, version: META_AI_LABEL_VERSION }).then((result) => result.id)
      : create(params));
    const tags = (withPosition) => (instagram.userTags || []).map((tag) => (withPosition ? { username: tag.username, x: tag.x ?? 0.5, y: tag.y ?? 0.9 } : { username: tag.username }));
    const collaborators = instagram.collaborators?.length ? { collaborators: instagram.collaborators } : {};
    if (media.length === 1) {
      const video = mediaKind(media[0]) === 'video';
      let cover = options?.cover;
      if (video && cover?.url) {
        // Instagram takes only JPEG covers. If the cover can't be prepared, the Reel goes out with its first frame
        // (or the chosen frame) instead of failing.
        try {
          cover = { ...cover, url: (await require('./images').reelCoverUrl(cover.url, { download: downloadMedia, key: job.id })).url };
        } catch (error) {
          console.error('Instagram Reel cover skipped:', error.message);
          cover = Number.isInteger(cover.offsetMs) ? { offsetMs: cover.offsetMs } : null;
        }
      }
      const params = video
        ? { media_type: 'REELS', video_url: media[0], caption: content.text, share_to_feed: true, ...collaborators, ...reelCover(cover) }
        : { image_url: prepared[0], caption: content.text, ...collaborators, ...altFor(0) };
      if (instagram.userTags?.length) params.user_tags = tags(!video);
      const id = await createPost(params);
      containers = { parent: id, children: [] };
    } else {
      const children = [];
      for (const [index, url] of media.entries()) {
        const video = mediaKind(url) === 'video';
        const params = video ? { media_type: 'VIDEO', video_url: url, is_carousel_item: true } : { image_url: prepared[index], is_carousel_item: true, ...altFor(index) };
        if (index === 0 && !video && instagram.userTags?.length) params.user_tags = tags(true);
        children.push(await create(params));
      }
      const parent = await createPost({ media_type: 'CAROUSEL', children: children.join(','), caption: content.text, ...collaborators });
      containers = { parent, children };
    }
    stage = { ...stage, containers, processingSince: new Date().toISOString() };
    await saveStage(stage);
  }
  // Videos take a while to process; come back on a later run instead of waiting here.
  for (const id of [...containers.children, containers.parent]) {
    const status = await graph(id, { token: connection.token, params: { fields: 'status_code,status' } });
    if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
      await saveStage({ ...stage, containers: null });
      throw new PublishError('invalid', `Instagram couldn't process the media${status.status ? `: ${status.status}` : '.'}`);
    }
    if (status.status_code && status.status_code !== 'FINISHED' && status.status_code !== 'PUBLISHED') {
      if (Date.now() - Date.parse(stage.processingSince) > IG_PROCESSING_LIMIT_MS) throw new PublishError('invalid', 'Instagram was still processing the media after 30 minutes.');
      return { pending: true, retryInSeconds: 60 };
    }
  }
  await markSent();
  const published = await graph(`${account}/media_publish`, { method: 'POST', token: connection.token, params: { creation_id: containers.parent }, sending: true });
  let url = '';
  try { url = (await graph(published.id, { token: connection.token, params: { fields: 'permalink' } })).permalink || ''; } catch { /* the post is live either way */ }
  return { externalId: published.id, url };
}

// Instagram Stories: one image or video, full screen. Images are converted to a 9:16 JPEG.
async function publishInstagramStory({ connection, job, content, stage, saveStage, markSent }) {
  const account = connection.external_id;
  const url = content.media[0];
  if (!url) throw new PublishError('invalid', 'Instagram Stories need an image or video.');
  if (content.media.length > 1) throw new PublishError('invalid', 'An Instagram Story takes one image or video. Schedule each one as its own Story.');
  let container = stage.storyContainer;
  if (!container) {
    const video = mediaKind(url) === 'video';
    let mediaUrl = url;
    if (!video) {
      const { storyImageUrl } = require('./images');
      try { mediaUrl = (await storyImageUrl(url, { download: downloadMedia, key: job.id })).url; } catch (error) {
        if (error instanceof PublishError) throw error;
        throw new PublishError('invalid', `Couldn’t prepare the image for the Story: ${error.message}`);
      }
    }
    container = (await graph(`${account}/media`, { method: 'POST', token: connection.token, params: { media_type: 'STORIES', [video ? 'video_url' : 'image_url']: mediaUrl } })).id;
    await saveStage({ storyContainer: container, processingSince: new Date().toISOString() });
    stage = { ...stage, storyContainer: container, processingSince: new Date().toISOString() };
  }
  const status = await graph(container, { token: connection.token, params: { fields: 'status_code,status' } });
  if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
    await saveStage({ storyContainer: null });
    throw new PublishError('invalid', `Instagram couldn't process the Story${status.status ? `: ${status.status}` : '.'}`);
  }
  if (status.status_code && status.status_code !== 'FINISHED') {
    if (Date.now() - Date.parse(stage.processingSince) > IG_PROCESSING_LIMIT_MS) throw new PublishError('invalid', 'Instagram was still processing the Story after 30 minutes.');
    return { pending: true, retryInSeconds: 45 };
  }
  await markSent();
  const published = await graph(`${account}/media_publish`, { method: 'POST', token: connection.token, params: { creation_id: container }, sending: true });
  return { externalId: published.id, url: connection.username ? `https://www.instagram.com/stories/${connection.username}/` : '' };
}

// Facebook Page Stories: a photo is uploaded unpublished, then published as a Story. A video is started, fetched by
// Facebook from its link, then finished. Stories have no caption, so the post text isn't sent.
async function publishFacebookStory({ connection, content, stage, saveStage, markSent }) {
  const page = connection.external_id;
  const url = content.media[0];
  if (!url) throw new PublishError('invalid', 'Facebook Stories need an image or video.');
  if (content.media.length > 1) throw new PublishError('invalid', 'A Facebook Story takes one image or video. Schedule each one as its own Story.');
  const storyUrl = `https://www.facebook.com/${page}`;
  if (mediaKind(url) !== 'video') {
    let photoId = stage.storyPhotoId;
    if (!photoId) {
      photoId = (await graph(`${page}/photos`, { method: 'POST', token: connection.token, params: { url, published: false } })).id;
      await saveStage({ storyPhotoId: photoId });
    }
    await markSent();
    const result = await graph(`${page}/photo_stories`, { method: 'POST', token: connection.token, params: { photo_id: photoId }, sending: true });
    return { externalId: result.post_id ? String(result.post_id) : photoId, url: storyUrl };
  }
  let videoId = stage.storyVideoId;
  if (!videoId) {
    const start = await graph(`${page}/video_stories`, { method: 'POST', token: connection.token, params: { upload_phase: 'start' } });
    if (!start.video_id || !/^https:\/\/rupload\.facebook\.com\//.test(start.upload_url || '')) throw new PublishError('temporary', 'Facebook didn’t start the Story upload. Trying again shortly.');
    const { response, body } = await request(start.upload_url, { method: 'POST', headers: { authorization: `OAuth ${connection.token}`, file_url: url } });
    if (!response.ok || body.error || body.success === false) throw metaError(body, response.status);
    videoId = start.video_id;
    const since = new Date().toISOString();
    await saveStage({ storyVideoId: videoId, processingSince: since });
    stage = { ...stage, storyVideoId: videoId, processingSince: since };
  }
  const status = (await graph(videoId, { token: connection.token, params: { fields: 'status' } })).status || {};
  if (['error', 'expired'].includes(status.video_status) || status.uploading_phase?.status === 'error' || status.processing_phase?.status === 'error') {
    await saveStage({ storyVideoId: null });
    const reason = status.processing_phase?.error?.message || status.uploading_phase?.error?.message;
    throw new PublishError('invalid', `Facebook couldn't process the Story video${reason ? `: ${reason}` : '.'}`);
  }
  if (status.uploading_phase?.status && status.uploading_phase.status !== 'complete') {
    if (Date.now() - Date.parse(stage.processingSince) > IG_PROCESSING_LIMIT_MS) throw new PublishError('invalid', 'Facebook was still receiving the Story video after 30 minutes.');
    return { pending: true, retryInSeconds: 45 };
  }
  await markSent();
  const result = await graph(`${page}/video_stories`, { method: 'POST', token: connection.token, params: { upload_phase: 'finish', video_id: videoId }, sending: true });
  return { externalId: result.post_id ? String(result.post_id) : videoId, url: storyUrl };
}

// --- LinkedIn: personal profiles and Pages ---

function linkedInHeaders(token, extra = {}) {
  return { authorization: `Bearer ${token}`, 'linkedin-version': LINKEDIN_VERSION, 'x-restli-protocol-version': '2.0.0', ...extra };
}

async function linkedIn(path, { method = 'GET', token, body, sending = false } = {}) {
  const url = path.startsWith('https://') ? path : `https://api.linkedin.com/rest/${path.replace(/^\//, '')}`;
  const { response, body: payload } = await request(url, {
    method,
    headers: linkedInHeaders(token, body ? { 'content-type': 'application/json' } : {}),
    ...(body ? { body: JSON.stringify(body) } : {})
  }, { sending });
  if (!response.ok) throw new PublishError(httpKind(response.status), payload.message || `LinkedIn returned HTTP ${response.status}.`);
  return { payload, headers: response.headers };
}

// The LinkedIn app to use: 'profile' (Sign In with LinkedIn + Share on LinkedIn) or 'pages'
// (a separate app with only the Community Management API).
function linkedInApp(app) {
  if (app === 'pages' && providerConfigured('linkedin_pages')) {
    return { app: 'pages', id: process.env.LINKEDIN_PAGES_CLIENT_ID, secret: process.env.LINKEDIN_PAGES_CLIENT_SECRET, scopes: 'r_organization_admin w_organization_social r_organization_social' };
  }
  return { app: 'profile', id: process.env.LINKEDIN_CLIENT_ID, secret: process.env.LINKEDIN_CLIENT_SECRET, scopes: 'openid profile w_member_social' };
}
// Sign-ins for the Pages app carry an "lp_" prefix on their state, so the callback knows which app to use.
const linkedInAppForState = (state) => (String(state || '').startsWith('lp_') ? 'pages' : 'profile');

// LinkedIn's "little text" format treats these characters as markup, so they must be escaped.
function linkedInCommentary(text) {
  const tags = [];
  const withTokens = String(text).replace(/(^|\s)#([\p{L}\p{N}_]+)/gu, (match, space, tag) => {
    tags.push(tag);
    return `${space}\u0000${tags.length - 1}\u0000`;
  });
  const escaped = withTokens.replace(/[\\|{}@[\]()<>#*_~]/g, (char) => `\\${char}`);
  return escaped.replace(/\u0000(\d+)\u0000/g, (match, index) => `{hashtag|\\#|${tags[Number(index)]}}`);
}

async function tokenRequest(url, params, headers = {}) {
  const { response, body } = await request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(params).toString()
  });
  if (!response.ok || !body.access_token) {
    throw new PublishError(response.status >= 500 ? 'temporary' : 'auth', body.error_description || body.message || body.error || 'Sign-in was not accepted.');
  }
  return body;
}

function expiresAt(seconds) {
  return Number(seconds) > 0 ? new Date(Date.now() + Number(seconds) * 1000).toISOString() : null;
}

// Downloads media for networks that need the file itself, following redirects only to public hosts.
async function downloadMedia(url, { maxBytes = MAX_UPLOAD_BYTES } = {}) {
  let target = url;
  let response;
  for (let hop = 0; hop < 4; hop += 1) {
    let checked;
    try { checked = await assertPublicUrl(target, 'Media links'); } catch (error) { throw new PublishError('invalid', error.message); }
    try {
      response = await fetch(checked, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'manual' });
    } catch {
      throw new PublishError('temporary', 'Could not download the media to upload it.');
    }
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) { target = new URL(location, checked).href; continue; }
    break;
  }
  if (!response.ok) throw new PublishError('invalid', `The media link returned HTTP ${response.status}.`);
  const limitText = `Media must be ${Math.round(maxBytes / 1048576)} MB or smaller.`;
  if (Number(response.headers.get('content-length')) > maxBytes) throw new PublishError('invalid', limitText);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new PublishError('invalid', limitText);
  return { bytes, type: response.headers.get('content-type') || 'application/octet-stream' };
}

const LINKEDIN_VISIBILITY = { public: 'PUBLIC', connections: 'CONNECTIONS', loggedin: 'LOGGED_IN' };

const linkedin = {
  authorizeUrl(state) {
    const app = linkedInApp(linkedInAppForState(state));
    const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', app.id);
    url.searchParams.set('redirect_uri', redirectUri());
    url.searchParams.set('state', state);
    url.searchParams.set('scope', app.scopes);
    return url.href;
  },

  async exchange(code, { state } = {}) {
    const app = linkedInApp(linkedInAppForState(state));
    const token = await tokenRequest('https://www.linkedin.com/oauth/v2/accessToken', {
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: app.id, client_secret: app.secret
    });
    const candidates = [];
    if (app.app === 'profile') {
      const { response, body: me } = await request('https://api.linkedin.com/v2/userinfo', { headers: { authorization: `Bearer ${token.access_token}` } });
      if (!response.ok || !me.sub) throw new PublishError('auth', 'LinkedIn did not share your profile. Make sure the app has "Sign In with LinkedIn using OpenID Connect".');
      candidates.push({
        key: `linkedin:urn:li:person:${me.sub}`, platform: 'linkedin', externalId: `urn:li:person:${me.sub}`,
        displayName: me.name || 'Your LinkedIn profile', imageUrl: me.picture || '', profileUrl: '', kind: 'member', note: 'Your personal profile'
      });
    }
    const granted = String(token.scope || app.scopes).split(/[\s,]+/);
    if (granted.includes('w_organization_social')) {
      try {
        const { payload } = await linkedIn('organizationAcls?q=roleAssignee&state=APPROVED&count=50', { token: token.access_token });
        const orgs = (payload.elements || []).filter((item) => ['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER'].includes(item.role) || !item.role);
        for (const urn of [...new Set(orgs.map((item) => item.organization).filter(Boolean))].slice(0, 20)) {
          const id = urn.split(':').pop();
          let org = {};
          try { org = (await linkedIn(`organizations/${id}`, { token: token.access_token })).payload; } catch { /* fall back to the ID */ }
          candidates.push({
            key: `linkedin:${urn}`, platform: 'linkedin', externalId: urn, displayName: org.localizedName || `Organization ${id}`,
            profileUrl: `https://www.linkedin.com/company/${org.vanityName || id}/`, imageUrl: '', kind: 'organization', note: 'Company Page'
          });
        }
      } catch (error) {
        console.error('LinkedIn organization lookup failed:', error.message);
      }
    }
    if (app.app === 'pages' && !candidates.length) throw new PublishError('invalid', 'LinkedIn didn’t list any company Pages you administer. You need to be a Super admin or Content admin of the Page.');
    return {
      candidates,
      secret: { app: app.app, token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiresAt(token.expires_in), refreshExpiresAt: expiresAt(token.refresh_token_expires_in) }
    };
  },

  connectionFor(candidate, secret) {
    return { token: secret.token, refreshToken: secret.refreshToken, expiresAt: secret.expiresAt, refreshExpiresAt: secret.refreshExpiresAt, meta: { kind: candidate.kind, app: secret.app || 'profile' } };
  },

  async refresh(connection) {
    const app = linkedInApp(connection.meta?.app);
    const token = await tokenRequest('https://www.linkedin.com/oauth/v2/accessToken', {
      grant_type: 'refresh_token', refresh_token: connection.refreshToken, client_id: app.id, client_secret: app.secret
    });
    return { token: token.access_token, refreshToken: token.refresh_token || connection.refreshToken, expiresAt: expiresAt(token.expires_in), refreshExpiresAt: expiresAt(token.refresh_token_expires_in) || connection.refresh_expires_at };
  },

  async publish({ connection, content, options, stage, saveStage, markSent }) {
    const author = connection.external_id;
    const organization = author.startsWith('urn:li:organization:');
    const images = content.media.filter((url) => mediaKind(url) === 'image');
    const videos = content.media.filter((url) => mediaKind(url) === 'video');
    if (videos.length && (videos.length > 1 || images.length)) throw new PublishError('invalid', 'LinkedIn posts take one video, without images.');
    if (images.length > 20) throw new PublishError('invalid', 'LinkedIn posts can include up to 20 images.');
    if (content.text.length > 3000) throw new PublishError('invalid', 'LinkedIn posts can be up to 3,000 characters.');
    const visibility = LINKEDIN_VISIBILITY[options.linkedin?.visibility] || 'PUBLIC';
    if (organization && visibility === 'CONNECTIONS') throw new PublishError('invalid', 'Company Pages can’t post to connections only. Choose Public.');
    // Video: upload in the parts LinkedIn asks for, finish the upload, then wait until LinkedIn has processed it.
    let videoUrn = stage.videoUrn;
    if (videos.length && !videoUrn) {
      const file = await downloadMedia(videos[0], { maxBytes: 250 * 1024 * 1024 });
      const thumbnail = Boolean(options.cover?.url);
      const { payload } = await linkedIn('videos?action=initializeUpload', { method: 'POST', token: connection.token, body: { initializeUploadRequest: { owner: author, fileSizeBytes: file.bytes.length, uploadCaptions: false, uploadThumbnail: thumbnail } } });
      const upload = payload.value || {};
      const partIds = [];
      for (const part of upload.uploadInstructions || []) {
        const { response } = await request(part.uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: file.bytes.subarray(part.firstByte, part.lastByte + 1) });
        if (!response.ok) throw new PublishError('temporary', `LinkedIn didn’t accept the video upload (HTTP ${response.status}).`);
        partIds.push(response.headers.get('etag'));
      }
      await linkedIn('videos?action=finalizeUpload', { method: 'POST', token: connection.token, body: { finalizeUploadRequest: { video: upload.video, uploadToken: upload.uploadToken || '', uploadedPartIds: partIds } } });
      if (thumbnail && upload.thumbnailUploadUrl) {
        // The cover is a nice-to-have: the video posts with LinkedIn's own cover if this fails.
        try {
          const image = await downloadMedia(options.cover.url, { maxBytes: 10 * 1024 * 1024 });
          const sent = await request(upload.thumbnailUploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${connection.token}`, 'content-type': image.type || 'image/jpeg' }, body: image.bytes });
          if (!sent.response.ok) console.error('LinkedIn video cover not set: HTTP', sent.response.status);
        } catch (error) {
          console.error('LinkedIn video cover not set:', error.message);
        }
      }
      videoUrn = upload.video;
      await saveStage({ videoUrn, processingSince: new Date().toISOString() });
      return { pending: true, retryInSeconds: 30 };
    }
    if (videoUrn) {
      const { payload: video } = await linkedIn(`videos/${encodeURIComponent(videoUrn)}`, { token: connection.token });
      if (video.status === 'PROCESSING_FAILED') { await saveStage({ videoUrn: null }); throw new PublishError('invalid', `LinkedIn couldn’t process the video${video.processingFailureReason ? `: ${video.processingFailureReason}` : '.'}`); }
      if (video.status !== 'AVAILABLE') {
        if (Date.now() - Date.parse(stage.processingSince || 0) > 30 * 60000) { await saveStage({ videoUrn: null }); throw new PublishError('temporary', 'LinkedIn was still processing the video after 30 minutes.'); }
        return { pending: true, retryInSeconds: 30 };
      }
    }
    let imageUrns = stage.imageUrns || [];
    if (images.length && imageUrns.length !== images.length) {
      imageUrns = [];
      for (const url of images) {
        const file = await downloadMedia(url);
        const { payload } = await linkedIn('images?action=initializeUpload', { method: 'POST', token: connection.token, body: { initializeUploadRequest: { owner: author } } });
        const upload = await request(payload.value.uploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${connection.token}`, 'content-type': file.type }, body: file.bytes });
        if (!upload.response.ok) throw new PublishError(httpKind(upload.response.status), 'LinkedIn did not accept the image upload.');
        imageUrns.push(payload.value.image);
      }
      await saveStage({ imageUrns });
    }
    const body = {
      author,
      commentary: linkedInCommentary(content.text),
      visibility,
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false
    };
    const withAlt = (id, index) => ({ id, ...(content.alt?.[images[index]] ? { altText: content.alt[images[index]].slice(0, 4086) } : {}) });
    if (videoUrn) body.content = { media: { id: videoUrn, title: firstLine(content.text, 200) || 'Video' } };
    else if (imageUrns.length === 1) body.content = { media: withAlt(imageUrns[0], 0) };
    else if (imageUrns.length > 1) body.content = { multiImage: { images: imageUrns.map(withAlt) } };
    else if (firstLink(content.text)) {
      // LinkedIn's API doesn't read the page, so SignalDesk fills in the card's title,
      // description, and image from the page's Open Graph tags.
      const link = firstLink(content.text);
      let article = stage.article;
      if (!article) {
        const preview = await fetchLinkPreview(link);
        article = { source: link, title: preview?.title || firstLine(content.text, 200) || new URL(link).hostname };
        if (preview?.description) article.description = preview.description;
        if (preview?.image) {
          try {
            const file = await downloadMedia(preview.image);
            if (/^image\/(jpeg|png|gif)$/.test(file.type)) {
              const { payload } = await linkedIn('images?action=initializeUpload', { method: 'POST', token: connection.token, body: { initializeUploadRequest: { owner: author } } });
              const upload = await request(payload.value.uploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${connection.token}`, 'content-type': file.type }, body: file.bytes });
              if (upload.response.ok) article.thumbnail = payload.value.image;
            }
          } catch (error) {
            console.error('LinkedIn link image skipped:', error.message);
          }
        }
        await saveStage({ article });
      }
      body.content = { article };
    }
    await markSent();
    const { headers } = await linkedIn('posts', { method: 'POST', token: connection.token, body, sending: true });
    const urn = headers.get('x-restli-id') || headers.get('x-linkedin-id') || '';
    return { externalId: urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : '' };
  },

  async comment({ connection, externalId, text }) {
    const { headers } = await linkedIn(`socialActions/${encodeURIComponent(externalId)}/comments`, {
      method: 'POST', token: connection.token, body: { actor: connection.external_id, object: externalId, message: { text } }
    });
    return { id: headers.get('x-restli-id') || '' };
  },

  async listComments({ connection, job }) {
    const { payload } = await linkedIn(`socialActions/${encodeURIComponent(job.external_id)}/comments?count=50`, { token: connection.token });
    // LinkedIn returns member IDs, not names, without extra profile permissions.
    return (payload.elements || []).map((item) => ({
      id: item.$URN || item.commentUrn || item.id, text: item.message?.text || '',
      author: item.actor === connection.external_id ? 'You' : 'LinkedIn member', at: item.created?.time ? new Date(item.created.time).toISOString() : null, replies: [], mine: item.actor === connection.external_id
    }));
  },

  async reply({ connection, job, commentId, text }) {
    const { headers } = await linkedIn(`socialActions/${encodeURIComponent(job.external_id)}/comments`, {
      method: 'POST', token: connection.token, body: { actor: connection.external_id, object: job.external_id, parentComment: commentId, message: { text } }
    });
    return { id: headers.get('x-restli-id') || '' };
  },

  async metrics({ connection, job }) {
    const { payload } = await linkedIn(`socialActions/${encodeURIComponent(job.external_id)}`, { token: connection.token });
    return { likes: payload.likesSummary?.totalLikes ?? null, comments: payload.commentsSummary?.aggregatedTotalComments ?? payload.commentsSummary?.totalFirstLevelComments ?? null };
  }
};

// --- Pinterest ---

function pinterestBase() {
  // Apps with trial access can test against Pinterest's sandbox.
  return process.env.PINTEREST_SANDBOX === 'true' ? 'https://api-sandbox.pinterest.com/v5' : 'https://api.pinterest.com/v5';
}

function pinterestBasicAuth() {
  return `Basic ${Buffer.from(`${process.env.PINTEREST_APP_ID}:${process.env.PINTEREST_APP_SECRET}`).toString('base64')}`;
}

async function pinterestApi(path, { method = 'GET', token, body, sending = false, base = pinterestBase() } = {}) {
  const { response, body: payload } = await request(`${base}/${path.replace(/^\//, '')}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  }, { sending });
  // Trial apps can't create live Pins. Reconnecting can't fix that, so it mustn't flag the account as signed out.
  if (!response.ok && /trial access/i.test(payload.message || '')) throw new PublishError('invalid', 'Pinterest hasn’t approved SignalDesk for live Pins yet (Trial access). Retry after Standard access is approved.');
  if (!response.ok) throw new PublishError(httpKind(response.status), payload.message || `Pinterest returned HTTP ${response.status}.`);
  return payload;
}

const pinterest = {
  authorizeUrl(state) {
    const url = new URL('https://www.pinterest.com/oauth/');
    url.searchParams.set('client_id', process.env.PINTEREST_APP_ID);
    url.searchParams.set('redirect_uri', redirectUri());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'boards:read,boards:write,pins:read,pins:write,user_accounts:read');
    url.searchParams.set('state', state);
    return url.href;
  },

  async exchange(code) {
    const token = await tokenRequest('https://api.pinterest.com/v5/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri() }, { authorization: pinterestBasicAuth() });
    const account = await pinterestApi('user_account', { token: token.access_token, base: 'https://api.pinterest.com/v5' });
    const boards = await pinterestApi('boards?page_size=100', { token: token.access_token });
    const boardList = (boards.items || []).map((board) => ({ id: board.id, name: board.name }));
    return {
      candidates: [{
        key: `pinterest:${account.username}`, platform: 'pinterest', externalId: account.username, displayName: account.business_name || account.username,
        username: account.username, profileUrl: `https://www.pinterest.com/${account.username}/`, imageUrl: account.profile_image || '', boards: boardList,
        note: boardList.length ? 'Choose the board new Pins go to' : 'Create a board on Pinterest first'
      }],
      secret: { token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiresAt(token.expires_in), refreshExpiresAt: expiresAt(token.refresh_token_expires_in) }
    };
  },

  connectionFor(candidate, secret, selection = {}) {
    const board = (candidate.boards || []).find((item) => item.id === selection.boardId) || candidate.boards?.[0];
    if (!board) throw new PublishError('invalid', 'Create a Pinterest board first, then connect again.');
    return { token: secret.token, refreshToken: secret.refreshToken, expiresAt: secret.expiresAt, refreshExpiresAt: secret.refreshExpiresAt, meta: { boardId: board.id, boardName: board.name, boards: candidate.boards } };
  },

  async refresh(connection) {
    const token = await tokenRequest('https://api.pinterest.com/v5/oauth/token', { grant_type: 'refresh_token', refresh_token: connection.refreshToken }, { authorization: pinterestBasicAuth() });
    return { token: token.access_token, refreshToken: token.refresh_token || connection.refreshToken, expiresAt: expiresAt(token.expires_in), refreshExpiresAt: expiresAt(token.refresh_token_expires_in) || connection.refresh_expires_at };
  },

  async publish({ connection, content, options, stage = {}, saveStage = async () => {}, markSent }) {
    // "Post the video's cover as an image Pin": the chosen cover goes up as a still image instead of the video.
    const still = options.pinterest?.coverAsImage && content.media.some((url) => mediaKind(url) === 'video');
    if (still && !options.cover?.url) throw new PublishError('invalid', 'Choose a cover frame or image for this Pin, or post the video instead.');
    const media = still ? [options.cover.url] : content.media;
    const images = media.filter((url) => mediaKind(url) === 'image');
    const videos = media.filter((url) => mediaKind(url) === 'video');
    if (videos.length && (videos.length > 1 || images.length)) throw new PublishError('invalid', 'A video Pin takes one video, without images.');
    if (!images.length && !videos.length) throw new PublishError('invalid', 'Pins need an image or video.');
    if (images.length > 5) throw new PublishError('invalid', 'Pins can include up to 5 images.');
    const pin = options.pinterest || {};
    const boardId = pin.boardId || connection.meta?.boardId;
    if (!boardId) throw new PublishError('invalid', 'Choose a Pinterest board for this Pin.');
    const link = pin.link || firstLink(content.text);
    const body = {
      board_id: boardId,
      title: (pin.title || firstLine(content.text, 100)).slice(0, 100),
      description: content.text.slice(0, 800)
    };
    if (videos.length) {
      // Video Pins: register the upload, send the file, wait for Pinterest to process it, then create the Pin.
      let mediaId = stage.pinMediaId;
      if (!mediaId) {
        const registered = await pinterestApi('media', { method: 'POST', token: connection.token, body: { media_type: 'video' } });
        const file = await downloadMedia(videos[0], { maxBytes: 250 * 1024 * 1024 });
        const form = new FormData();
        for (const [key, value] of Object.entries(registered.upload_parameters || {})) form.set(key, value);
        form.set('file', new Blob([file.bytes], { type: file.type || 'video/mp4' }), 'video.mp4');
        const upload = await request(registered.upload_url, { method: 'POST', body: form });
        if (!upload.response.ok) throw new PublishError('temporary', `Pinterest didn’t accept the video upload (HTTP ${upload.response.status}).`);
        mediaId = registered.media_id;
        await saveStage({ pinMediaId: mediaId, processingSince: new Date().toISOString() });
        return { pending: true, retryInSeconds: 30 };
      }
      const media = await pinterestApi(`media/${encodeURIComponent(mediaId)}`, { token: connection.token });
      if (media.status === 'failed') { await saveStage({ pinMediaId: null }); throw new PublishError('invalid', 'Pinterest couldn’t process the video.'); }
      if (media.status !== 'succeeded') {
        if (Date.now() - Date.parse(stage.processingSince || 0) > 30 * 60000) { await saveStage({ pinMediaId: null }); throw new PublishError('temporary', 'Pinterest was still processing the video after 30 minutes.'); }
        return { pending: true, retryInSeconds: 30 };
      }
      // Pinterest needs a cover: the one chosen in SignalDesk, or the video's first frame.
      body.media_source = { source_type: 'video_id', media_id: mediaId, ...(options.cover?.url ? { cover_image_url: options.cover.url } : { cover_image_key_frame_time: 0 }) };
    } else {
      body.media_source = images.length === 1 ? { source_type: 'image_url', url: images[0] } : { source_type: 'multiple_image_urls', items: images.map((url) => ({ url })) };
      if (content.alt?.[images[0]]) body.alt_text = content.alt[images[0]].slice(0, 500);
    }
    if (link) body.link = link;
    await markSent();
    const result = await pinterestApi('pins', { method: 'POST', token: connection.token, body, sending: true });
    return { externalId: result.id, url: `https://www.pinterest.com/pin/${result.id}/` };
  },

  async metrics({ connection, job }) {
    const end = new Date().toISOString().slice(0, 10);
    const start = new Date(Math.max(Date.parse(job.published_at || end), Date.now() - 89 * 86400000)).toISOString().slice(0, 10);
    const result = await pinterestApi(`pins/${encodeURIComponent(job.external_id)}/analytics?start_date=${start}&end_date=${end}&metric_types=IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK,TOTAL_COMMENTS,TOTAL_REACTIONS`, { token: connection.token });
    const summary = result.all?.summary_metrics || result.all?.lifetime_metrics || {};
    const clicks = [summary.PIN_CLICK, summary.OUTBOUND_CLICK].filter((value) => typeof value === 'number');
    return { views: summary.IMPRESSION ?? null, saves: summary.SAVE ?? null, clicks: clicks.length ? clicks.reduce((a, b) => a + b, 0) : null, comments: summary.TOTAL_COMMENTS ?? null, likes: summary.TOTAL_REACTIONS ?? null };
  }
};

// --- Account history: every post on a connected account, wherever it was posted from ---
// Used to fill the calendar and analytics with the whole picture, not just SignalDesk's posts.
// Each returns { posts: [{ externalId, url, text, mediaUrl, mediaType, publishedAt, metrics }], account: { followers, ... } }.
const HISTORY_PAGES = 4;
const DETAILED_METRICS = 20;
const tryOr = async (work, fallback) => { try { return await work(); } catch { return fallback; } };

async function facebookHistory(connection, since) {
  const page = connection.external_id;
  const posts = [];
  let after = '';
  for (let index = 0; index < HISTORY_PAGES; index += 1) {
    const result = await graph(`${page}/published_posts`, { token: connection.token, params: { fields: 'id,message,created_time,permalink_url,full_picture,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)', since: Math.floor(since / 1000), limit: '50', ...(after ? { after } : {}) } });
    for (const item of result.data || []) {
      posts.push({
        externalId: item.id, url: item.permalink_url || `https://www.facebook.com/${item.id}`, text: item.message || '', mediaUrl: item.full_picture || '',
        mediaType: item.status_type || '', publishedAt: item.created_time,
        metrics: { likes: item.reactions?.summary?.total_count ?? null, comments: item.comments?.summary?.total_count ?? null, shares: item.shares?.count ?? 0 }
      });
    }
    after = result.paging?.cursors?.after;
    if (!after || !result.paging?.next) break;
  }
  // Reach and views for the most recent posts.
  for (const post of posts.slice(0, DETAILED_METRICS)) Object.assign(post.metrics, await facebookPostViews(connection, post.externalId));
  const info = await tryOr(() => graph(page, { token: connection.token, params: { fields: 'followers_count,fan_count' } }), {});
  return { posts, account: { followers: info.followers_count ?? info.fan_count ?? null } };
}

async function instagramHistory(connection, since) {
  const account = connection.external_id;
  const posts = [];
  let after = '';
  for (let index = 0; index < HISTORY_PAGES; index += 1) {
    const result = await graph(`${account}/media`, { token: connection.token, params: { fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count', limit: '50', ...(after ? { after } : {}) } });
    let reachedOld = false;
    for (const item of result.data || []) {
      if (Date.parse(item.timestamp) < since) { reachedOld = true; continue; }
      posts.push({
        externalId: item.id, url: item.permalink || '', text: item.caption || '', mediaUrl: item.media_type === 'VIDEO' ? item.thumbnail_url || '' : item.media_url || '',
        mediaType: item.media_type || '', publishedAt: item.timestamp, metrics: { likes: item.like_count ?? null, comments: item.comments_count ?? null }
      });
    }
    after = result.paging?.cursors?.after;
    if (reachedOld || !after || !result.paging?.next) break;
  }
  for (const post of posts.slice(0, DETAILED_METRICS)) {
    const detail = await tryOr(() => meta.metrics({ connection, job: { platform: 'instagram', external_id: post.externalId } }), null);
    if (detail) post.metrics = { ...post.metrics, ...Object.fromEntries(Object.entries(detail).filter(([, value]) => value !== null)) };
  }
  const info = await tryOr(() => graph(account, { token: connection.token, params: { fields: 'followers_count,media_count' } }), {});
  const day = (metric) => tryOr(async () => (await graph(`${account}/insights`, { token: connection.token, params: { metric, period: 'day', metric_type: 'total_value', since: Math.floor((Date.now() - 86400000) / 1000), until: Math.floor(Date.now() / 1000) } })).data?.[0]?.total_value?.value ?? null, null);
  return { posts, account: { followers: info.followers_count ?? null, reach: await day('reach'), views: await day('views') } };
}

async function linkedinHistory(connection, since) {
  // LinkedIn only lets apps read company Pages' posts; reading a member's own posts is a closed permission.
  if (!String(connection.external_id).startsWith('urn:li:organization:')) return { posts: [], account: {}, note: 'LinkedIn doesn’t let apps read a personal profile’s posts, so only posts made through SignalDesk appear.' };
  const author = encodeURIComponent(connection.external_id);
  const posts = [];
  for (let start = 0; start < 150; start += 50) {
    const { payload } = await linkedIn(`posts?author=${author}&q=author&count=50&start=${start}&sortBy=CREATED`, { token: connection.token });
    let reachedOld = false;
    for (const item of payload.elements || []) {
      const at = item.publishedAt || item.createdAt;
      if (at && at < since) { reachedOld = true; continue; }
      posts.push({
        externalId: item.id, url: `https://www.linkedin.com/feed/update/${item.id}/`, text: String(item.commentary || '').replace(/\{hashtag\|\\#\|([^}]+)\}/g, '#$1').replace(/\\([\\|{}@[\]()<>#*_~])/g, '$1'),
        mediaUrl: '', mediaType: item.content?.media ? 'media' : item.content?.article ? 'article' : 'text', publishedAt: new Date(at || Date.now()).toISOString(), metrics: {}
      });
    }
    if (reachedOld || (payload.elements || []).length < 50) break;
  }
  for (const post of posts.slice(0, DETAILED_METRICS)) {
    const detail = await tryOr(() => linkedin.metrics({ connection, job: { external_id: post.externalId } }), null);
    if (detail) post.metrics = detail;
  }
  const followers = await tryOr(async () => (await linkedIn(`networkSizes/${author}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, { token: connection.token })).payload.firstDegreeSize ?? null, null);
  return { posts, account: { followers } };
}

async function pinterestHistory(connection, since) {
  const posts = [];
  let bookmark = '';
  for (let index = 0; index < 3; index += 1) {
    const payload = await pinterestApi(`pins?page_size=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''}`, { token: connection.token });
    let reachedOld = false;
    for (const item of payload.items || []) {
      if (Date.parse(item.created_at) < since) { reachedOld = true; continue; }
      const image = item.media?.images?.['600x'] || item.media?.images?.['400x300'] || Object.values(item.media?.images || {})[0];
      posts.push({ externalId: item.id, url: `https://www.pinterest.com/pin/${item.id}/`, text: [item.title, item.description].filter(Boolean).join('\n'), mediaUrl: image?.url || '', mediaType: item.media?.media_type || 'image', publishedAt: item.created_at, metrics: {} });
    }
    bookmark = payload.bookmark;
    if (reachedOld || !bookmark) break;
  }
  for (const post of posts.slice(0, DETAILED_METRICS)) {
    const detail = await tryOr(() => pinterest.metrics({ connection, job: { external_id: post.externalId } }), null);
    if (detail) post.metrics = detail;
  }
  const info = await tryOr(() => pinterestApi('user_account', { token: connection.token }), {});
  const count = (value) => (typeof value === 'number' && value >= 0 ? value : null);
  return { posts, account: { followers: count(info.follower_count), monthlyViews: count(info.monthly_views) } };
}

async function accountHistory(platform, connection, since) {
  if (platform === 'facebook') return facebookHistory(connection, since);
  if (platform === 'instagram') return instagramHistory(connection, since);
  if (platform === 'linkedin') return linkedinHistory(connection, since);
  if (platform === 'pinterest') return pinterestHistory(connection, since);
  return { posts: [], account: {} };
}

const { bluesky, mastodon } = require('./fediverse')({ request, PublishError, httpKind, downloadMedia, mediaKind, assertPublicUrl });
const PROVIDERS = { meta, linkedin, pinterest, bluesky, mastodon, ...require('./networks')({ request, tokenRequest, PublishError, httpKind, redirectUri, downloadMedia, mediaKind, expiresAt, firstLine }) };
const COMMENTABLE = new Set(['facebook', 'instagram', 'linkedin']);

function adapterFor(platform) {
  return PROVIDERS[DIRECT_PLATFORMS[platform]];
}

module.exports = { instagramAccountPosts, graph,
  CONNECTION_PLATFORM, accountHistory, lookupInstagramAccount, DIRECT_PLATFORMS, PROVIDERS, COMMENTABLE, PublishError, providerConfigured, adapterFor, mediaKind, linkedInCommentary, redirectUri
};

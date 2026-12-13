// X, YouTube, TikTok, Threads, and Instagram Stories against simulated network responses.
const ROOT = require('node:path').resolve(__dirname, '../..');
const assert = require('node:assert');
const crypto = require('node:crypto');
Object.assign(process.env, {
  APP_URL: 'https://signaldesk.test', SOCIAL_PROFILE_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'svc',
  X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsecret', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret',
  TIKTOK_CLIENT_KEY: 'tkey', TIKTOK_CLIENT_SECRET: 'tsecret', THREADS_APP_ID: 'thid', THREADS_APP_SECRET: 'thsecret',
  META_APP_ID: 'm', META_APP_SECRET: 'ms'
});
const calls = [];
let routes = [];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
global.fetch = async (input, init = {}) => {
  const url = String(input);
  calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
  for (const [pattern, reply] of routes) if (pattern.test(url)) return typeof reply === 'function' ? reply(url, init) : reply.clone();
  return json({ error: { message: `no route for ${url}` } }, 404);
};
// Public-host check for media downloads: resolve everything to a public address.
require('node:dns').promises.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const { PROVIDERS, providerConfigured, DIRECT_PLATFORMS, CONNECTION_PLATFORM, adapterFor } = require(ROOT + '/api/_lib/platforms.js');
const media = (type, size = 2048) => new Response(Buffer.alloc(size, 1), { status: 200, headers: { 'content-type': type, 'content-length': String(size) } });
const ctx = (extra) => { const stage = {}; return { stage, saveStage: async (patch) => Object.assign(stage, patch), markSent: async () => {}, options: {}, job: { id: 'job-1', platform: 'x' }, ...extra }; };

(async () => {
  for (const provider of ['x', 'google', 'tiktok', 'threads']) assert.ok(providerConfigured(provider), provider);
  assert.equal(DIRECT_PLATFORMS.twitter, 'x'); assert.equal(DIRECT_PLATFORMS.youtube, 'google'); assert.equal(CONNECTION_PLATFORM.instagram_story, 'instagram');
  assert.equal(adapterFor('instagram_story'), PROVIDERS.meta);

  // --- Every network's sign-in page is on the browser's allowed list (js/publishing.js)
  const hosts = JSON.parse(require('node:fs').readFileSync(ROOT + '/js/publishing.js', 'utf8').match(/const OAUTH_HOSTS=(\[[^\]]*\])/)[1].replace(/'/g, '"'));
  for (const [name, adapter] of Object.entries(PROVIDERS)) {
    if (!providerConfigured(name) || !adapter.authorizeUrl) continue; // Bluesky and Mastodon have no sign-in page
    const signIn = new URL(adapter.authorizeUrl('state-' + 'b'.repeat(40)));
    assert.ok(hosts.includes(signIn.hostname), `${name} signs in at ${signIn.hostname}, which js/publishing.js would block`);
  }

  // --- Pinterest: creating a Pin needs boards:write as well as pins:write, or every Pin fails
  const pinterestId = process.env.PINTEREST_APP_ID; process.env.PINTEREST_APP_ID = pinterestId || 'test-pinterest-app';
  const pinterestScopes = new URL(PROVIDERS.pinterest.authorizeUrl('state-' + 'c'.repeat(40))).searchParams.get('scope').split(',');
  if (pinterestId === undefined) delete process.env.PINTEREST_APP_ID; else process.env.PINTEREST_APP_ID = pinterestId;
  for (const scope of ['boards:read', 'boards:write', 'pins:read', 'pins:write', 'user_accounts:read']) assert.ok(pinterestScopes.includes(scope), `Pinterest sign-in should ask for ${scope}`);

  // --- Pinterest: Trial access is explained, and doesn't flag the account as needing a reconnect
  const realFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ code: 29, message: 'Apps with Trial access may not create Pins in production https://api.pinterest.com - use API Sandbox https://api-sandbox.pinterest.com instead.' }), { status: 403, headers: { 'content-type': 'application/json' } });
  await assert.rejects(PROVIDERS.pinterest.publish({ connection: { token: 'pt', meta: { boardId: 'b1' } }, job: { id: 'job-t', platform: 'pinterest' }, content: { text: 'Pin', media: ['https://cdn.test/a.jpg'] }, options: {}, stage: {}, saveStage: async () => {}, markSent: async () => {} }), (error) => error.kind === 'invalid' && /Standard access/.test(error.message));
  global.fetch = realFetch;

  // --- X: PKCE challenge in the sign-in link matches the verifier sent with the code
  const state = 'state-' + 'a'.repeat(40);
  const authUrl = new URL(PROVIDERS.x.authorizeUrl(state));
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authUrl.searchParams.get('scope'), /tweet\.write/);
  routes = [
    [/api\.x\.com\/2\/oauth2\/token/, json({ access_token: 'xa', refresh_token: 'xr', expires_in: 7200 })],
    [/api\.x\.com\/2\/users\/me/, json({ data: { id: '42', username: 'pkworks', name: 'PK Works' } })]
  ];
  const xs = await PROVIDERS.x.exchange('code1', { state });
  const tokenCall = calls.find((c) => /oauth2\/token/.test(c.url));
  const verifier = new URLSearchParams(tokenCall.body).get('code_verifier');
  assert.equal(crypto.createHash('sha256').update(verifier).digest('base64url'), authUrl.searchParams.get('code_challenge'));
  assert.match(tokenCall.headers.authorization, /^Basic /);
  assert.equal(xs.candidates[0].platform, 'twitter'); assert.equal(xs.candidates[0].username, 'pkworks');

  // --- X: post with an image
  calls.length = 0;
  routes = [
    [/cdn\.test\/photo\.jpg/, media('image/jpeg')],
    [/api\.x\.com\/2\/media\/upload\?command=STATUS/, json({ data: {} })],
    [/api\.x\.com\/2\/media\/upload$/, json({ data: { id: 'm1' } })],
    [/api\.x\.com\/2\/tweets$/, json({ data: { id: '999' } }, 201)]
  ];
  let c = ctx({ connection: { token: 'xa', username: 'pkworks' }, content: { text: 'Hello X', media: ['https://cdn.test/photo.jpg'] } });
  let out = await PROVIDERS.x.publish(c);
  assert.deepEqual(out, { externalId: '999', url: 'https://x.com/pkworks/status/999' });
  const tweet = calls.find((call) => /\/2\/tweets$/.test(call.url));
  assert.deepEqual(JSON.parse(tweet.body), { text: 'Hello X', media: { media_ids: ['m1'] } });
  await assert.rejects(PROVIDERS.x.publish(ctx({ connection: { token: 'xa' }, content: { text: 'x'.repeat(281), media: [] } })), /280 characters/);

  // --- YouTube: resumable upload
  calls.length = 0;
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/upload\/youtube\/v3\/videos\?uploadType=resumable/, new Response('', { status: 200, headers: { location: 'https://upload.test/session-1' } })],
    [/upload\.test\/session-1/, json({ id: 'vid123' })]
  ];
  out = await PROVIDERS.google.publish(ctx({ connection: { token: 'ga' }, content: { text: 'Fall kits are here\nMore below', media: ['https://cdn.test/clip.mp4'] }, options: { youtube: { visibility: 'unlisted' } } }));
  assert.deepEqual(out, { externalId: 'vid123', url: 'https://www.youtube.com/watch?v=vid123' });
  const startCall = calls.find((call) => /uploadType=resumable/.test(call.url));
  const meta = JSON.parse(startCall.body);
  assert.equal(meta.snippet.title, 'Fall kits are here'); assert.equal(meta.status.privacyStatus, 'unlisted');
  assert.equal(calls.find((call) => /session-1/.test(call.url)).method, 'PUT');
  await assert.rejects(PROVIDERS.google.publish(ctx({ connection: { token: 'ga' }, content: { text: 'no video', media: [] } })), /need a video/);

  // --- TikTok: privacy falls back to what the creator allows, then upload and status
  calls.length = 0;
  let statusReplies = ['PROCESSING_UPLOAD', 'PUBLISH_COMPLETE'];
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/creator_info\/query/, json({ data: { privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } })],
    [/post\/publish\/video\/init/, json({ data: { publish_id: 'pub1', upload_url: 'https://upload.tiktok.test/u1' }, error: { code: 'ok' } })],
    [/upload\.tiktok\.test/, new Response('', { status: 201 })],
    [/status\/fetch/, () => json({ data: { status: statusReplies.shift(), publicaly_available_post_id: ['7001'] }, error: { code: 'ok' } })]
  ];
  c = ctx({ connection: { token: 'ta' }, content: { text: 'TikTok caption', media: ['https://cdn.test/clip.mp4'] }, options: { tiktok: { visibility: 'public' } } });
  out = await PROVIDERS.tiktok.publish(c);
  assert.equal(out.pending, true);
  const init = JSON.parse(calls.find((call) => /video\/init/.test(call.url)).body);
  assert.equal(init.post_info.privacy_level, 'SELF_ONLY'); assert.equal(init.source_info.video_size, 4096); assert.equal(init.source_info.total_chunk_count, 1);
  assert.equal(calls.find((call) => /upload\.tiktok\.test/.test(call.url)).headers['content-range'], 'bytes 0-4095/4096');
  out = await PROVIDERS.tiktok.publish(c);
  assert.deepEqual(out, { externalId: '7001', url: '' });
  assert.equal(calls.filter((call) => /video\/init/.test(call.url)).length, 1, 'upload happens once');

  // --- Threads: text posts publish right away; media waits for processing first
  calls.length = 0;
  routes = [
    [/graph\.threads\.net\/v1\.0\/u1\/threads_publish/, json({ id: 'th-post' })],
    [/graph\.threads\.net\/v1\.0\/u1\/threads/, json({ id: 'container-1' })],
    [/graph\.threads\.net\/v1\.0\/container-1/, json({ status: 'FINISHED' })],
    [/graph\.threads\.net\/v1\.0\/th-post/, json({ permalink: 'https://www.threads.net/@pk/post/abc' })]
  ];
  out = await PROVIDERS.threads.publish(ctx({ connection: { token: 'tha', external_id: 'u1' }, content: { text: 'Hello Threads', media: [] } }));
  assert.deepEqual(out, { externalId: 'th-post', url: 'https://www.threads.net/@pk/post/abc' });
  assert.equal(new URLSearchParams(calls[0].body).get('media_type'), 'TEXT');
  c = ctx({ connection: { token: 'tha', external_id: 'u1' }, content: { text: 'With a photo', media: ['https://cdn.test/photo.jpg'] } });
  assert.equal((await PROVIDERS.threads.publish(c)).pending, true);
  assert.equal((await PROVIDERS.threads.publish(c)).externalId, 'th-post');
  await assert.rejects(PROVIDERS.threads.publish(ctx({ connection: { token: 'tha', external_id: 'u1' }, content: { text: 'x'.repeat(501), media: [] } })), /500 characters/);

  // --- Threads token renewal uses the long-lived token itself
  routes = [[/refresh_access_token/, json({ access_token: 'tha2', expires_in: 5184000 })]];
  const renewed = await PROVIDERS.threads.refresh({ token: 'tha', refreshToken: 'tha' });
  assert.equal(renewed.token, 'tha2'); assert.equal(renewed.refreshToken, 'tha2');

  // --- Instagram Story: a video goes straight to a STORIES container
  calls.length = 0;
  routes = [
    [/graph\.facebook\.com\/v23\.0\/ig1\/media_publish/, json({ id: 'story-1' })],
    [/graph\.facebook\.com\/v23\.0\/ig1\/media/, json({ id: 'sc1' })],
    [/graph\.facebook\.com\/v23\.0\/sc1/, json({ status_code: 'FINISHED' })]
  ];
  c = ctx({ job: { id: 'job-s', platform: 'instagram_story' }, connection: { token: 'pt', external_id: 'ig1', username: 'pkworks' }, content: { text: '', media: ['https://cdn.test/clip.mp4'] } });
  out = await PROVIDERS.meta.publish(c);
  assert.deepEqual(out, { externalId: 'story-1', url: 'https://www.instagram.com/stories/pkworks/' });
  const create = calls.find((call) => /ig1\/media\?/.test(call.url) || (/ig1\/media$/.test(call.url.split('?')[0])));
  assert.match(create.url + String(create.body || ''), /STORIES/);
  await assert.rejects(PROVIDERS.meta.publish(ctx({ job: { id: 'j', platform: 'instagram_story' }, connection: { token: 'pt', external_id: 'ig1' }, content: { text: '', media: ['https://cdn.test/a.mp4', 'https://cdn.test/b.mp4'] } })), /one image or video/);

  // --- Facebook Page Stories: a photo is uploaded unpublished then published as a Story; a video is started,
  // fetched by Facebook from its link, checked, then finished. No caption is sent.
  calls.length = 0;
  routes = [
    [/graph\.facebook\.com\/v23\.0\/page1\/photos/, json({ id: 'photo-9' })],
    [/graph\.facebook\.com\/v23\.0\/page1\/photo_stories/, json({ success: true, post_id: 4321 })]
  ];
  c = ctx({ job: { id: 'job-fs', platform: 'facebook_story' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: 'Not shown', media: ['https://cdn.test/kit.jpg'] } });
  out = await PROVIDERS.meta.publish(c);
  assert.deepEqual(out, { externalId: '4321', url: 'https://www.facebook.com/page1' });
  const upload = JSON.parse(calls.find((call) => /page1\/photos/.test(call.url)).body);
  assert.equal(upload.published, false); assert.equal(upload.url, 'https://cdn.test/kit.jpg'); assert.equal(upload.message, undefined, 'stories carry no caption');
  assert.equal(JSON.parse(calls.find((call) => /photo_stories/.test(call.url)).body).photo_id, 'photo-9');
  assert.equal(c.stage.storyPhotoId, 'photo-9');
  calls.length = 0;
  let uploading = 'in_progress';
  routes = [
    [/graph\.facebook\.com\/v23\.0\/page1\/video_stories/, (url, init) => JSON.parse(init.body).upload_phase === 'start' ? json({ video_id: 'v77', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/v77' }) : json({ success: true, post_id: 'vs-1' })],
    [/rupload\.facebook\.com\/video-upload\/v23\.0\/v77/, json({ success: true })],
    [/graph\.facebook\.com\/v23\.0\/v77/, () => json({ status: { video_status: 'processing', uploading_phase: { status: uploading } } })]
  ];
  c = ctx({ job: { id: 'job-fv', platform: 'facebook_story' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: '', media: ['https://cdn.test/clip.mp4'] } });
  out = await PROVIDERS.meta.publish(c);
  assert.deepEqual(out, { pending: true, retryInSeconds: 45 }, 'waits while Facebook is still receiving the video');
  const rupload = calls.find((call) => /rupload/.test(call.url));
  assert.equal(rupload.headers.file_url, 'https://cdn.test/clip.mp4'); assert.equal(rupload.headers.authorization, 'OAuth pt');
  uploading = 'complete';
  out = await PROVIDERS.meta.publish(c);
  assert.deepEqual(out, { externalId: 'vs-1', url: 'https://www.facebook.com/page1' });
  assert.equal(calls.filter((call) => /rupload/.test(call.url)).length, 1, 'the video is sent once');
  assert.equal(JSON.parse(calls.filter((call) => /video_stories/.test(call.url)).pop().body).video_id, 'v77');
  await assert.rejects(PROVIDERS.meta.publish(ctx({ job: { id: 'j', platform: 'facebook_story' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: '', media: ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'] } })), /one image or video/);
  assert.equal(CONNECTION_PLATFORM.facebook_story, 'facebook'); assert.equal(adapterFor('facebook_story'), PROVIDERS.meta);

  // --- Video covers: TikTok takes the frame time, YouTube the uploaded image, Reels either
  calls.length = 0;
  statusReplies = ['PUBLISH_COMPLETE'];
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/creator_info\/query/, json({ data: { privacy_level_options: ['PUBLIC_TO_EVERYONE'] }, error: { code: 'ok' } })],
    [/post\/publish\/video\/init/, json({ data: { publish_id: 'pub2', upload_url: 'https://upload.tiktok.test/u2' }, error: { code: 'ok' } })],
    [/upload\.tiktok\.test/, new Response('', { status: 201 })],
    [/status\/fetch/, () => json({ data: { status: statusReplies.shift() || 'PUBLISH_COMPLETE' }, error: { code: 'ok' } })]
  ];
  await PROVIDERS.tiktok.publish(ctx({ connection: { token: 'ta' }, content: { text: 'With cover', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg', offsetMs: 2500 } } }));
  assert.equal(JSON.parse(calls.find((call) => /video\/init/.test(call.url)).body).post_info.video_cover_timestamp_ms, 2500);

  calls.length = 0;
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/cdn\.test\/cover\.jpg/, media('image/jpeg', 1024)],
    [/upload\/youtube\/v3\/videos\?uploadType=resumable/, new Response('', { status: 200, headers: { location: 'https://upload.test/session-2' } })],
    [/upload\.test\/session-2/, json({ id: 'vid456' })],
    [/thumbnails\/set/, json({ items: [] })]
  ];
  out = await PROVIDERS.google.publish(ctx({ connection: { token: 'ga' }, content: { text: 'Cover test', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' } } }));
  assert.equal(out.externalId, 'vid456');
  const thumb = calls.find((call) => /thumbnails\/set/.test(call.url));
  assert.ok(thumb && /videoId=vid456/.test(thumb.url) && thumb.method === 'POST', 'YouTube thumbnail is set');
  // A refused thumbnail (unverified channel) doesn't fail the upload.
  routes[4] = [/thumbnails\/set/, json({ error: { message: 'The authenticated user doesn’t have permissions to upload and set custom video thumbnails.' } }, 403)];
  routes[3] = [/upload\.test\/session-2/, json({ id: 'vid789' })];
  const originalError = console.error; console.error = () => {};
  out = await PROVIDERS.google.publish(ctx({ connection: { token: 'ga' }, content: { text: 'Cover test', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' } } }));
  console.error = originalError;
  assert.equal(out.externalId, 'vid789');

  // Reel covers must be JPEG: a JPEG cover goes as is; a PNG cover is converted first; an unreadable one is dropped.
  const sharp = require('sharp');
  const picture = (format) => sharp({ create: { width: 90, height: 160, channels: 3, background: '#3366cc' } })[format]().toBuffer();
  const jpegCover = await picture('jpeg'), pngCover = await picture('png');
  const image = (bytes, type) => () => new Response(bytes, { status: 200, headers: { 'content-type': type, 'content-length': String(bytes.length) } });
  calls.length = 0;
  routes = [
    [/cdn\.test\/cover\.jpg/, image(jpegCover, 'image/jpeg')],
    [/cdn\.test\/cover\.png/, image(pngCover, 'image/png')],
    [/cdn\.test\/broken\.png/, media('image/png', 512)],
    [/sb\.test\/storage\/v1\/object\/social-media\//, json({ Key: 'ok' })],
    [/graph\.facebook\.com\/v23\.0\/ig1\/media_publish/, json({ id: 'reel-1' })],
    [/graph\.facebook\.com\/v23\.0\/ig1\/media/, json({ id: 'rc1' })],
    [/graph\.facebook\.com\/v23\.0\/rc1/, json({ status_code: 'FINISHED', permalink: 'https://www.instagram.com/reel/x/' })],
    [/graph\.facebook\.com\/v23\.0\/reel-1/, json({ permalink: 'https://www.instagram.com/reel/x/' })]
  ];
  c = ctx({ job: { id: 'job-r', platform: 'instagram' }, connection: { token: 'pt', external_id: 'ig1', username: 'pkworks' }, content: { text: 'Reel', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg', offsetMs: 1200 } } });
  for (let i = 0; i < 3; i += 1) { const result = await PROVIDERS.meta.publish(c); if (!result.pending) break; }
  const reel = calls.find((call) => /ig1\/media$/.test(call.url.split('?')[0]) && /REELS/.test(String(call.body)));
  assert.ok(reel, 'Reel container created');
  assert.equal(JSON.parse(reel.body).cover_url, 'https://cdn.test/cover.jpg');
  const reelWith = async (cover, id) => {
    calls.length = 0;
    const job = ctx({ job: { id, platform: 'instagram' }, connection: { token: 'pt', external_id: 'ig1', username: 'pkworks' }, content: { text: 'Reel', media: ['https://cdn.test/clip.mp4'] }, options: { cover } });
    for (let i = 0; i < 3; i += 1) { const result = await PROVIDERS.meta.publish(job); if (!result.pending) break; }
    return JSON.parse(calls.find((call) => /ig1\/media$/.test(call.url.split('?')[0]) && /REELS/.test(String(call.body))).body);
  };
  let made = await reelWith({ url: 'https://cdn.test/cover.png' }, 'job-png');
  assert.equal(made.cover_url, 'https://sb.test/storage/v1/object/public/social-media/system/instagram/job-png-cover.jpg', 'a PNG cover is sent as a converted JPEG');
  const quiet = console.error; console.error = () => {};
  made = await reelWith({ url: 'https://cdn.test/broken.png', offsetMs: 800 }, 'job-bad');
  console.error = quiet;
  assert.ok(!('cover_url' in made) && made.thumb_offset === 800, 'an unreadable cover falls back to the chosen frame instead of failing the Reel');

  // --- Facebook video with a cover image: the cover is uploaded to the video's thumbnails
  calls.length = 0;
  routes = [
    [/cdn\.test\/cover\.jpg/, media('image/jpeg', 1024)],
    [/graph\.facebook\.com\/v23\.0\/page1\/videos/, json({ id: 'fbv1' })],
    [/graph\.facebook\.com\/v23\.0\/fbv1\/thumbnails/, json({ success: true })]
  ];
  out = await PROVIDERS.meta.publish(ctx({ job: { id: 'job-f', platform: 'facebook' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: 'FB video', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' } } }));
  assert.equal(out.externalId, 'fbv1');
  const fbThumb = calls.find((call) => /fbv1\/thumbnails/.test(call.url));
  assert.ok(fbThumb && fbThumb.body instanceof FormData && fbThumb.body.get('source') && fbThumb.body.get('is_preferred') === 'true', 'Facebook cover uploaded');

  // --- Made with AI: Facebook adds Meta's label by editing the live post (v27.0); a refusal doesn't fail the post
  calls.length = 0;
  routes = [
    [/graph\.facebook\.com\/v23\.0\/page1\/feed/, json({ id: 'page1_77' })],
    [/graph\.facebook\.com\/v27\.0\/page1_77/, json({ success: true })]
  ];
  out = await PROVIDERS.meta.publish(ctx({ job: { id: 'job-ai', platform: 'facebook' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: 'Made with AI', media: [] }, options: { aiGenerated: true } }));
  assert.equal(out.externalId, 'page1_77');
  const aiEdit = calls.find((call) => /v27\.0\/page1_77/.test(call.url));
  assert.ok(aiEdit && aiEdit.method === 'POST' && JSON.parse(aiEdit.body).is_ai_generated === true, 'Facebook post gets the AI label');
  calls.length = 0;
  await PROVIDERS.meta.publish(ctx({ job: { id: 'job-noai', platform: 'facebook' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: 'Not AI', media: [] }, options: {} }));
  assert.ok(!calls.some((call) => /v27\.0/.test(call.url)), 'no label call when the box is not ticked');
  routes[1] = [/graph\.facebook\.com\/v27\.0\/page1_77/, json({ error: { message: 'Unsupported post request.', code: 100 } }, 400)];
  const quietError = console.error; console.error = () => {};
  out = await PROVIDERS.meta.publish(ctx({ job: { id: 'job-ai2', platform: 'facebook' }, connection: { token: 'pt', external_id: 'page1' }, content: { text: 'Made with AI', media: [] }, options: { aiGenerated: true } }));
  console.error = quietError;
  assert.equal(out.externalId, 'page1_77', 'the post still counts as published');

  // --- Made with AI on an Instagram carousel: the label goes on the carousel, never its slides
  calls.length = 0;
  let child = 0;
  routes = [
    [/graph\.facebook\.com\/v23\.0\/ig1\/media_publish/, json({ id: 'car-1' })],
    [/graph\.facebook\.com\/v23\.0\/ig1\/media/, () => json({ id: `ch${++child}` })],
    [/graph\.facebook\.com\/v27\.0\/ig1\/media/, json({ id: 'parent-1' })],
    [/graph\.facebook\.com\/v23\.0\/(ch\d|parent-1)/, json({ status_code: 'FINISHED' })],
    [/graph\.facebook\.com\/v23\.0\/car-1/, json({ permalink: 'https://www.instagram.com/p/c/' })]
  ];
  c = ctx({ job: { id: 'job-car', platform: 'instagram' }, connection: { token: 'pt', external_id: 'ig1' }, content: { text: 'AI carousel', media: ['https://cdn.test/a.mp4', 'https://cdn.test/b.mp4'] }, options: { aiGenerated: true } });
  for (let i = 0; i < 3; i += 1) { const result = await PROVIDERS.meta.publish(c); if (!result.pending) break; }
  const containers = calls.filter((call) => /\/ig1\/media$/.test(call.url.split('?')[0]) && call.method === 'POST').map((call) => ({ version: call.url.match(/v\d+\.0/)[0], body: JSON.parse(call.body) }));
  assert.equal(containers.length, 3);
  assert.ok(containers.filter((item) => item.body.is_carousel_item).every((item) => item.version === 'v23.0' && !('is_ai_generated' in item.body)), 'slides never carry the label');
  const carousel = containers.find((item) => item.body.media_type === 'CAROUSEL');
  assert.equal(carousel.version, 'v27.0'); assert.equal(carousel.body.is_ai_generated, true);

  // --- Video Pins: register, upload to the address Pinterest gives, wait, then pin with the cover
  calls.length = 0;
  let pinStatus = ['processing', 'succeeded'];
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/pinterest\.com\/v5\/media\/m-1/, () => json({ media_id: 'm-1', status: pinStatus.shift() })],
    [/pinterest\.com\/v5\/media$/, json({ media_id: 'm-1', upload_url: 'https://pinterest-uploads.test/s3', upload_parameters: { key: 'k1', policy: 'p1' } })],
    [/pinterest-uploads\.test/, new Response(null, { status: 204 })],
    [/pinterest\.com\/v5\/pins$/, json({ id: 'pin-9' }, 201)]
  ];
  c = ctx({ job: { id: 'job-p', platform: 'pinterest' }, connection: { token: 'pt', meta: { boardId: 'b1' } }, content: { text: 'Fall kits video', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' } } });
  assert.equal((await PROVIDERS.pinterest.publish(c)).pending, true, 'uploaded, now processing');
  const s3 = calls.find((call) => /pinterest-uploads/.test(call.url));
  assert.ok(s3.body instanceof FormData && s3.body.get('key') === 'k1' && s3.body.get('file'), 'upload carries Pinterest’s fields and the file');
  assert.equal((await PROVIDERS.pinterest.publish(c)).pending, true, 'still processing');
  out = await PROVIDERS.pinterest.publish(c);
  assert.deepEqual(out, { externalId: 'pin-9', url: 'https://www.pinterest.com/pin/pin-9/' });
  assert.deepEqual(JSON.parse(calls.find((call) => /v5\/pins$/.test(call.url)).body).media_source, { source_type: 'video_id', media_id: 'm-1', cover_image_url: 'https://cdn.test/cover.jpg' });
  assert.equal(calls.filter((call) => /v5\/media$/.test(call.url)).length, 1, 'registered once');

  // --- Cover as an image Pin: the chosen cover is pinned, the video never uploads
  calls.length = 0;
  out = await PROVIDERS.pinterest.publish(ctx({ job: { id: 'job-ps', platform: 'pinterest' }, connection: { token: 'pt', meta: { boardId: 'b1' } }, content: { text: 'Fall kits still', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' }, pinterest: { coverAsImage: true } } }));
  assert.equal(out.externalId, 'pin-9');
  assert.deepEqual(JSON.parse(calls.find((call) => /v5\/pins$/.test(call.url)).body).media_source, { source_type: 'image_url', url: 'https://cdn.test/cover.jpg' });
  assert.ok(!calls.some((call) => /v5\/media|clip\.mp4/.test(call.url)), 'no video upload');
  await assert.rejects(PROVIDERS.pinterest.publish(ctx({ job: { id: 'job-pn', platform: 'pinterest' }, connection: { token: 'pt', meta: { boardId: 'b1' } }, content: { text: 'x', media: ['https://cdn.test/clip.mp4'] }, options: { pinterest: { coverAsImage: true } } })), /cover frame/);

  // --- LinkedIn video: parts uploaded with their ETags, finalized, posted once available
  calls.length = 0;
  let videoStatus = ['PROCESSING', 'AVAILABLE'];
  routes = [
    [/cdn\.test\/clip\.mp4/, media('video/mp4', 4096)],
    [/cdn\.test\/cover\.jpg/, media('image/jpeg', 512)],
    [/videos\?action=initializeUpload/, json({ value: { video: 'urn:li:video:V1', uploadToken: 'tok', thumbnailUploadUrl: 'https://li-upload.test/thumb', uploadInstructions: [{ uploadUrl: 'https://li-upload.test/p1', firstByte: 0, lastByte: 2047 }, { uploadUrl: 'https://li-upload.test/p2', firstByte: 2048, lastByte: 4095 }] } })],
    [/li-upload\.test\/p1/, new Response('', { status: 200, headers: { etag: 'e1' } })],
    [/li-upload\.test\/p2/, new Response('', { status: 200, headers: { etag: 'e2' } })],
    [/li-upload\.test\/thumb/, new Response('', { status: 201 })],
    [/videos\?action=finalizeUpload/, json({})],
    [/rest\/videos\/urn/, () => json({ status: videoStatus.shift() })],
    [/rest\/posts$/, new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:77' } })]
  ];
  c = ctx({ job: { id: 'job-l', platform: 'linkedin' }, connection: { token: 'lt', external_id: 'urn:li:person:abc' }, content: { text: 'New video\nMore', media: ['https://cdn.test/clip.mp4'] }, options: { cover: { url: 'https://cdn.test/cover.jpg' } } });
  assert.equal((await PROVIDERS.linkedin.publish(c)).pending, true);
  assert.equal(calls.find((call) => /li-upload\.test\/p2/.test(call.url)).body.length, 2048, 'second part is the second half');
  assert.deepEqual(JSON.parse(calls.find((call) => /finalizeUpload/.test(call.url)).body).finalizeUploadRequest.uploadedPartIds, ['e1', 'e2']);
  assert.ok(calls.some((call) => /li-upload\.test\/thumb/.test(call.url)), 'cover uploaded');
  assert.equal((await PROVIDERS.linkedin.publish(c)).pending, true, 'still processing');
  out = await PROVIDERS.linkedin.publish(c);
  assert.equal(out.externalId, 'urn:li:share:77');
  assert.deepEqual(JSON.parse(calls.find((call) => /rest\/posts$/.test(call.url)).body).content, { media: { id: 'urn:li:video:V1', title: 'New video' } });

  // --- Threads stats, and quiet when the account hasn't granted insights yet
  routes = [[/th-post\/insights/, json({ data: [{ name: 'views', values: [{ value: 120 }] }, { name: 'likes', values: [{ value: 9 }] }, { name: 'replies', values: [{ value: 2 }] }, { name: 'reposts', values: [{ value: 1 }] }, { name: 'quotes', values: [{ value: 1 }] }, { name: 'shares', values: [{ value: 0 }] }] })]];
  assert.deepEqual(await PROVIDERS.threads.metrics({ connection: { token: 'tha' }, job: { external_id: 'th-post' } }), { views: 120, likes: 9, comments: 2, shares: 2 });
  routes = [[/th-post\/insights/, json({ error: { message: 'Application does not have permission for this action', code: 10 } }, 403)]];
  assert.deepEqual(await PROVIDERS.threads.metrics({ connection: { token: 'tha' }, job: { external_id: 'th-post' } }), {});

  console.log('network tests passed');
})().catch((error) => { console.error(error); process.exit(1); });

-- SignalDesk schema. Safe to re-run: it creates missing objects and migrates
-- older single-user installs (workspace_state keyed by user_id) to team workspaces.

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My workspace',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'user')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_email_idx on public.workspace_members (email);

create table if not exists public.workspace_invites (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'user')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, email)
);

create table if not exists public.workspace_state (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.social_profiles (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  ayrshare_ref_id text not null,
  profile_key_ciphertext text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, client_id)
);

-- Migrate single-user installs: each existing user becomes the admin of their own workspace.
do $$
declare
  legacy record;
  ws uuid;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'workspace_state' and column_name = 'user_id') then
    alter table public.workspace_state add column if not exists workspace_id uuid;
    alter table public.workspace_state add column if not exists updated_by uuid;
    for legacy in select s.user_id, s.state from public.workspace_state s where s.workspace_id is null loop
      ws := null;
      select m.workspace_id into ws from public.workspace_members m where m.user_id = legacy.user_id;
      if ws is null then
        insert into public.workspaces (name, created_by)
        values (coalesce(nullif(legacy.state -> 'settings' ->> 'name', ''), 'My workspace'), legacy.user_id)
        returning id into ws;
        insert into public.workspace_members (workspace_id, user_id, email, role)
        select ws, u.id, lower(coalesce(u.email, '')), 'admin' from auth.users u where u.id = legacy.user_id;
      end if;
      update public.workspace_state set workspace_id = ws, updated_by = legacy.user_id where user_id = legacy.user_id;
    end loop;
    drop policy if exists "Users can read their workspace state" on public.workspace_state;
    drop policy if exists "Users can create their workspace state" on public.workspace_state;
    drop policy if exists "Users can update their workspace state" on public.workspace_state;
    alter table public.workspace_state drop constraint if exists workspace_state_pkey;
    alter table public.workspace_state drop column user_id;
    alter table public.workspace_state alter column workspace_id set not null;
    alter table public.workspace_state add primary key (workspace_id);
    alter table public.workspace_state add constraint workspace_state_workspace_id_fkey
      foreign key (workspace_id) references public.workspaces (id) on delete cascade;
    alter table public.workspace_state add constraint workspace_state_updated_by_fkey
      foreign key (updated_by) references auth.users (id) on delete set null;
  end if;

  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'social_profiles' and column_name = 'user_id') then
    alter table public.social_profiles add column if not exists workspace_id uuid;
    update public.social_profiles p set workspace_id = m.workspace_id
      from public.workspace_members m where m.user_id = p.user_id and p.workspace_id is null;
    delete from public.social_profiles where workspace_id is null;
    alter table public.social_profiles drop constraint if exists social_profiles_pkey;
    alter table public.social_profiles drop column user_id;
    alter table public.social_profiles alter column workspace_id set not null;
    alter table public.social_profiles add primary key (workspace_id, client_id);
    alter table public.social_profiles add constraint social_profiles_workspace_id_fkey
      foreign key (workspace_id) references public.workspaces (id) on delete cascade;
  end if;
end $$;

create table if not exists public.user_drafts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  draft jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
-- Saved drafts (More → Saved drafts in the Publishing Studio), besides the one being edited.
alter table public.user_drafts add column if not exists saved jsonb not null default '[]'::jsonb;

-- Saved drafts the whole workspace shares. Replaces user_drafts.saved, which belonged to one person;
-- anything still there moves here, and the emptied column means re-running this can't bring back deleted drafts.
create table if not exists public.saved_drafts (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null,
  draft jsonb not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);
with moving as (
  select u.user_id, coalesce(u.workspace_id, m.workspace_id) as workspace_id, u.saved
  from public.user_drafts u left join public.workspace_members m on m.user_id = u.user_id
  where jsonb_typeof(u.saved) = 'array' and jsonb_array_length(u.saved) > 0 and coalesce(u.workspace_id, m.workspace_id) is not null
), copied as (
  insert into public.saved_drafts (workspace_id, id, draft, updated_by, updated_at)
  select moving.workspace_id, item ->> 'id', item, moving.user_id, coalesce((item ->> 'savedAt')::timestamptz, now())
  from moving cross join lateral jsonb_array_elements(moving.saved) as item
  where item ->> 'id' is not null
  on conflict (workspace_id, id) do nothing
)
update public.user_drafts set saved = '[]'::jsonb where user_id in (select user_id from moving);

create table if not exists public.autopilot_feeds (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  url text not null,
  feed_title text,
  platforms text[] not null,
  days int[] not null default '{1,2,3,4,5}',
  times text[] not null default '{09:00}',
  template text not null default E'{title}\n\n{link}',
  mode text not null default 'review' check (mode in ('review', 'auto')),
  include_image boolean not null default true,
  include_keywords text not null default '',
  exclude_keywords text not null default '',
  enabled boolean not null default true,
  last_checked_at timestamptz,
  last_error text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists autopilot_feeds_workspace_idx on public.autopilot_feeds (workspace_id);

create table if not exists public.autopilot_items (
  id uuid primary key default gen_random_uuid(),
  feed_id uuid not null references public.autopilot_feeds (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  guid text not null,
  title text,
  link text,
  image_url text,
  published_at timestamptz,
  status text not null check (status in ('baseline', 'filtered', 'skipped', 'scheduled', 'in_review', 'failed')),
  scheduled_for timestamptz,
  platforms text[],
  provider_post_id text,
  error text,
  created_at timestamptz not null default now(),
  unique (feed_id, guid)
);
create index if not exists autopilot_items_workspace_idx on public.autopilot_items (workspace_id, scheduled_for);

create table if not exists public.scheduled_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  provider_post_id text not null,
  platforms text[] not null,
  comment text not null,
  run_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'posted', 'failed')),
  attempts int not null default 0,
  last_error text,
  posted_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists scheduled_comments_due_idx on public.scheduled_comments (status, run_at);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  category text not null check (category in ('approvals', 'autopilot', 'reports', 'team', 'publishing')),
  title text not null,
  body text not null default '',
  view text,
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  email_frequency text not null default 'monthly',
  email_categories text[] not null default '{approvals,autopilot,reports,team,publishing,planning}',
  weekly_day int not null default 1 check (weekly_day between 0 and 6),
  last_digest_at timestamptz,
  updated_at timestamptz not null default now()
);
-- Wrap-ups can be daily, weekly, monthly (the default), yearly, or every few days.
alter table public.notification_preferences add column if not exists monthly_day int not null default 1;
alter table public.notification_preferences add column if not exists yearly_month int not null default 1;
alter table public.notification_preferences add column if not exists custom_days int not null default 14;
alter table public.notification_preferences alter column email_frequency set default 'monthly';
alter table public.notification_preferences drop constraint if exists notification_preferences_email_frequency_check;
alter table public.notification_preferences add constraint notification_preferences_email_frequency_check check (email_frequency in ('immediate', 'daily', 'weekly', 'monthly', 'yearly', 'custom', 'off'));
alter table public.notification_preferences drop constraint if exists notification_preferences_schedule_check;
alter table public.notification_preferences add constraint notification_preferences_schedule_check check (monthly_day between 1 and 28 and yearly_month between 1 and 12 and custom_days between 2 and 180);
-- Planning reminders: how many days ahead to hear about holidays and key dates (none = never), and
-- whether to cover only the major dates or every date. The first time this runs, everyone gets the new
-- Planning email category added.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notification_preferences' and column_name = 'planning_leads') then
    alter table public.notification_preferences add column planning_leads int[] not null default '{30}';
    update public.notification_preferences set email_categories = array_append(email_categories, 'planning') where not ('planning' = any (email_categories));
  end if;
end $$;
alter table public.notification_preferences add column if not exists planning_scope text not null default 'major';
alter table public.notification_preferences alter column email_categories set default '{approvals,autopilot,reports,team,publishing,planning}';
alter table public.notification_preferences drop constraint if exists notification_preferences_planning_check;
alter table public.notification_preferences add constraint notification_preferences_planning_check check (planning_scope in ('major', 'all') and planning_leads <@ array[7, 14, 30, 60, 90]);

-- Who submitted each held post, so the approver's decision can notify them.
create table if not exists public.post_submissions (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider_post_id text not null,
  client_id text not null,
  submitted_by uuid references auth.users (id) on delete set null,
  title text,
  platforms text[],
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (workspace_id, provider_post_id)
);

create table if not exists public.weekly_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  week_start date not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, client_id, week_start)
);

create table if not exists public.trend_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  focus text not null,
  platforms text[] not null,
  data jsonb not null,
  model text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists trend_reports_workspace_idx on public.trend_reports (workspace_id, created_at desc);

-- Accounts connected directly to Facebook, Instagram, LinkedIn, and Pinterest. Tokens are
-- encrypted by the server with SOCIAL_PROFILE_ENCRYPTION_KEY.
create table if not exists public.social_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  platform text not null check (platform in ('facebook', 'instagram', 'linkedin', 'pinterest', 'twitter', 'youtube', 'tiktok', 'threads')),
  external_id text not null,
  display_name text,
  username text,
  profile_url text,
  image_url text,
  token_ciphertext text not null,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  meta jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active', 'needs_reauth')),
  last_error text,
  expiry_notified_at timestamptz,
  connected_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_id, platform)
);

-- Short-lived sign-in attempts with Meta, LinkedIn, or Pinterest.
create table if not exists public.oauth_sessions (
  id uuid primary key default gen_random_uuid(),
  state text not null unique,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id text not null,
  provider text not null check (provider in ('meta', 'linkedin', 'pinterest', 'x', 'google', 'tiktok', 'threads')),
  status text not null default 'started' check (status in ('started', 'authorized', 'completed', 'failed')),
  candidates jsonb not null default '[]'::jsonb,
  secret_ciphertext text,
  error text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Posts SignalDesk publishes itself at the scheduled time.
create table if not exists public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  created_by uuid references auth.users (id) on delete set null,
  title text not null default '',
  source text not null default 'composer' check (source in ('composer', 'autopilot')),
  scheduled_for timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('pending_approval', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'canceled')),
  content jsonb not null,
  options jsonb not null default '{}'::jsonb,
  parent_id uuid references public.scheduled_posts (id) on delete cascade,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists scheduled_posts_workspace_idx on public.scheduled_posts (workspace_id, scheduled_for);
create index if not exists scheduled_posts_parent_idx on public.scheduled_posts (parent_id);

-- One job per post and network, so each destination succeeds, fails, and retries on its own.
create table if not exists public.publish_jobs (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.scheduled_posts (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  platform text not null,
  provider text not null check (provider in ('direct', 'ayrshare')),
  connection_id uuid references public.social_connections (id) on delete set null,
  run_at timestamptz not null,
  status text not null default 'queued'
    check (status in ('held', 'queued', 'publishing', 'published', 'failed', 'unknown', 'canceled')),
  attempts int not null default 0,
  locked_at timestamptz,
  lock_token uuid,
  sent_at timestamptz,
  stage jsonb not null default '{}'::jsonb,
  external_id text,
  external_url text,
  last_error text,
  error_kind text,
  published_at timestamptz,
  notified_at timestamptz,
  metrics jsonb,
  metrics_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, platform)
);
create index if not exists publish_jobs_due_idx on public.publish_jobs (status, run_at);
create index if not exists publish_jobs_workspace_idx on public.publish_jobs (workspace_id, published_at);

create table if not exists public.publish_attempts (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.publish_jobs (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  outcome text not null,
  error text,
  error_kind text
);
create index if not exists publish_attempts_job_idx on public.publish_attempts (job_id);

-- Campaign labels, evergreen recycling, and the client's review decision on scheduled posts.
alter table public.scheduled_posts add column if not exists campaign text;
alter table public.scheduled_posts add column if not exists evergreen boolean not null default false;
alter table public.scheduled_posts add column if not exists recycled_at timestamptz;
alter table public.scheduled_posts add column if not exists client_status text;
alter table public.scheduled_posts drop constraint if exists scheduled_posts_client_status_check;
alter table public.scheduled_posts add constraint scheduled_posts_client_status_check check (client_status in ('approved', 'changes_requested'));
create index if not exists scheduled_posts_campaign_idx on public.scheduled_posts (workspace_id, campaign);

-- Private links that let a client review upcoming posts without a SignalDesk account.
-- Only a hash of each link's secret is stored.
create table if not exists public.review_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  token_hash text not null unique,
  label text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz
);
-- An encrypted copy of the link's secret, so reminder emails can include the link.
alter table public.review_links add column if not exists token_ciphertext text;

-- Conversation on a post: team notes and client comments or decisions.
create table if not exists public.post_notes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.scheduled_posts (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  author_name text not null,
  author_kind text not null check (author_kind in ('team', 'client')),
  body text not null default '',
  decision text check (decision in ('approved', 'changes_requested')),
  created_at timestamptz not null default now()
);
create index if not exists post_notes_post_idx on public.post_notes (post_id, created_at);

-- Manual reminders: networks you post to yourself get a reminder job instead of an API call.
alter table public.publish_jobs drop constraint if exists publish_jobs_provider_check;
alter table public.publish_jobs add constraint publish_jobs_provider_check check (provider in ('direct', 'ayrshare', 'manual'));
alter table public.publish_jobs drop constraint if exists publish_jobs_status_check;
alter table public.publish_jobs add constraint publish_jobs_status_check
  check (status in ('held', 'queued', 'publishing', 'manual_due', 'published', 'failed', 'unknown', 'canceled'));

-- What happened to each post and who did it, including the content before each edit.
create table if not exists public.post_history (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.scheduled_posts (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_name text,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists post_history_post_idx on public.post_history (post_id, created_at);

-- Browser push subscriptions, one row per device.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- Public link-in-bio pages; the page content lives with the client in workspace state.
create table if not exists public.bio_pages (
  slug text primary key check (slug ~ '^[a-z0-9-]{3,40}$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_id)
);

-- Short links (/l/<code>) that count clicks per post and network. One link per job and
-- destination, created when the post publishes. Clicks are also counted per day.
create table if not exists public.short_links (
  code text primary key check (code ~ '^[A-Za-z0-9]{6,12}$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  post_id uuid references public.scheduled_posts (id) on delete set null,
  job_id uuid references public.publish_jobs (id) on delete set null,
  platform text not null,
  url text not null check (url ~ '^https?://'),
  clicks integer not null default 0,
  last_clicked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (job_id, url)
);
create index if not exists short_links_workspace_idx on public.short_links (workspace_id, created_at desc);

create table if not exists public.link_click_days (
  code text not null references public.short_links (code) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  clicks integer not null default 0,
  primary key (code, day)
);
create index if not exists link_click_days_workspace_idx on public.link_click_days (workspace_id, day);

-- Every post on a connected account, wherever it was posted from (SignalDesk, the network's own
-- app, or another tool), read from the networks so the calendar and analytics show the whole picture.
create table if not exists public.network_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  connection_id uuid references public.social_connections (id) on delete cascade,
  platform text not null,
  external_id text not null,
  url text,
  text text,
  media_url text,
  media_type text,
  published_at timestamptz not null,
  job_id uuid references public.publish_jobs (id) on delete set null,
  metrics jsonb not null default '{}'::jsonb,
  metrics_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, platform, external_id)
);
create index if not exists network_posts_time_idx on public.network_posts (workspace_id, published_at desc);

-- Account-level numbers per day (followers, reach, views), from each network's account insights.
create table if not exists public.account_stats (
  connection_id uuid not null references public.social_connections (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  platform text not null,
  day date not null,
  metrics jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (connection_id, day)
);
create index if not exists account_stats_workspace_idx on public.account_stats (workspace_id, day);
-- Each post's numbers once a day for its first 90 days, so a post's details can show how it grew.
create table if not exists public.post_metric_days (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  connection_id uuid references public.social_connections (id) on delete cascade,
  platform text not null,
  external_id text not null,
  day date not null,
  metrics jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, platform, external_id, day)
);
-- "What to post next" notes: AI suggestions per client from its recent results, schedule gaps, and upcoming dates.
create table if not exists public.planning_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  data jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists planning_notes_client_idx on public.planning_notes (workspace_id, client_id, created_at desc);
-- Comments on published posts marked done, or answered from SignalDesk, so the inbox knows what still needs a reply.
create table if not exists public.comment_states (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  job_id uuid not null references public.publish_jobs (id) on delete cascade,
  comment_id text not null,
  state text not null check (state in ('done', 'replied')),
  user_id uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, job_id, comment_id)
);
-- Invite requests from the public landing page. Only the server (service role) reads or writes them.
create table if not exists public.invite_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  email text not null check (char_length(email) between 3 and 200),
  brands text,
  note text check (char_length(note) <= 600),
  ip_hash text,
  status text not null default 'new' check (status in ('new', 'invited', 'declined')),
  created_at timestamptz not null default now()
);
create index if not exists invite_requests_ip_idx on public.invite_requests (ip_hash, created_at desc);
alter table public.invite_requests enable row level security;

-- X, YouTube, TikTok, and Threads connect directly too (added October 2026).
alter table public.social_connections drop constraint if exists social_connections_platform_check;
alter table public.social_connections add constraint social_connections_platform_check check (platform in ('facebook', 'instagram', 'linkedin', 'pinterest', 'twitter', 'youtube', 'tiktok', 'threads'));
alter table public.oauth_sessions drop constraint if exists oauth_sessions_provider_check;
alter table public.oauth_sessions add constraint oauth_sessions_provider_check check (provider in ('meta', 'linkedin', 'pinterest', 'x', 'google', 'tiktok', 'threads'));
alter table public.social_connections add column if not exists synced_at timestamptz;
alter table public.social_connections add column if not exists sync_error text;

-- Requests from Meta to delete someone's data after they remove SignalDesk from their Facebook
-- settings. Only the confirmation code and outcome are kept, so the person can check the status.
create table if not exists public.data_deletion_requests (
  code text primary key check (code ~ '^[a-f0-9]{24}$'),
  platform text not null check (platform in ('meta')),
  status text not null default 'received' check (status in ('received', 'completed')),
  connections_removed integer not null default 0,
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

-- When each background job last ran, so a stopped scheduler can be noticed.
create table if not exists public.worker_runs (
  name text primary key,
  last_run_at timestamptz not null,
  last_result jsonb not null default '{}'::jsonb
);

alter table public.scheduled_comments add column if not exists job_id uuid references public.publish_jobs (id) on delete cascade;
alter table public.scheduled_comments alter column provider_post_id drop not null;
alter table public.autopilot_items add column if not exists post_id uuid references public.scheduled_posts (id) on delete set null;
-- Instant links: a website or CMS calls /hook/<secret> when a story is published, and the feed is checked right away.
-- Only a hash of the secret is stored. post_timing: 'slots' (next posting time) or 'soon' (about 5 minutes after it's found).
alter table public.autopilot_feeds add column if not exists hook_token_hash text;
alter table public.autopilot_feeds add column if not exists last_hook_at timestamptz;
alter table public.autopilot_feeds add column if not exists post_timing text not null default 'slots';
create unique index if not exists autopilot_feeds_hook_idx on public.autopilot_feeds (hook_token_hash) where hook_token_hash is not null;

-- Keeps each post's status in step with its per-network jobs.
create or replace function public.refresh_post_status(target uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  current_status text;
  total int; held int; queued int; running int; done int; bad int;
  next_status text;
begin
  select p.status into current_status from public.scheduled_posts p where p.id = target;
  if current_status is null or current_status = 'canceled' then return; end if;
  select count(*) filter (where j.status <> 'canceled'),
         count(*) filter (where j.status = 'held'),
         count(*) filter (where j.status = 'queued'),
         count(*) filter (where j.status in ('publishing', 'manual_due')),
         count(*) filter (where j.status = 'published'),
         count(*) filter (where j.status in ('failed', 'unknown'))
    into total, held, queued, running, done, bad
    from public.publish_jobs j where j.post_id = target;
  if total = 0 then next_status := 'canceled';
  elsif held > 0 then next_status := 'pending_approval';
  elsif running > 0 or (queued > 0 and (done > 0 or bad > 0)) then next_status := 'publishing';
  elsif queued > 0 then next_status := 'scheduled';
  elsif done = total then next_status := 'published';
  elsif done > 0 then next_status := 'partial';
  else next_status := 'failed';
  end if;
  update public.scheduled_posts set status = next_status, updated_at = now()
    where id = target and status is distinct from next_status;
end;
$$;

create or replace function public.publish_job_changed()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.refresh_post_status(new.post_id);
  return new;
end;
$$;
drop trigger if exists publish_job_changed on public.publish_jobs;
create trigger publish_job_changed after insert or update of status on public.publish_jobs
  for each row execute function public.publish_job_changed();

-- Claims due jobs for one worker run. Jobs stuck mid-publish for 10 minutes are retried
-- if nothing reached the network yet, and otherwise flagged for a manual check so a
-- post is never published twice.
create or replace function public.claim_publish_jobs(p_limit int, p_token uuid)
returns setof public.publish_jobs
language plpgsql security definer set search_path = public
as $$
begin
  update public.publish_jobs
    set status = case when sent_at is null then 'queued' else 'unknown' end,
        last_error = case when sent_at is null then last_error
          else 'Publishing was interrupted after the post was sent to the network. Check the account before retrying.' end,
        error_kind = case when sent_at is null then error_kind else 'unknown' end,
        lock_token = null, locked_at = null, updated_at = now()
    where status = 'publishing' and locked_at < now() - interval '10 minutes';
  return query
    update public.publish_jobs j
      set status = 'publishing', locked_at = now(), lock_token = p_token, attempts = j.attempts + 1, updated_at = now()
      where j.id in (
        select q.id from public.publish_jobs q
        where q.status = 'queued' and q.run_at <= now()
        order by q.run_at
        limit p_limit
        for update skip locked
      )
      returning j.*;
end;
$$;
revoke all on function public.refresh_post_status(uuid) from public, anon, authenticated;
revoke all on function public.publish_job_changed() from public, anon, authenticated;
revoke all on function public.claim_publish_jobs(int, uuid) from public, anon, authenticated;
grant execute on function public.claim_publish_jobs(int, uuid) to service_role;

-- Role lookup used by row-level security.
-- Counts a click and returns where the link goes, in one round trip.
create or replace function public.record_link_click(p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  target record;
begin
  update public.short_links set clicks = clicks + 1, last_clicked_at = now()
    where code = p_code returning url, workspace_id into target;
  if not found then return null; end if;
  insert into public.link_click_days (code, workspace_id, day, clicks)
    values (p_code, target.workspace_id, (now() at time zone 'utc')::date, 1)
    on conflict (code, day) do update set clicks = public.link_click_days.clicks + 1;
  return target.url;
end;
$$;
revoke all on function public.record_link_click(text) from public, anon, authenticated;
grant execute on function public.record_link_click(text) to service_role;

create or replace function public.workspace_role(target uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select m.role from public.workspace_members m where m.workspace_id = target and m.user_id = auth.uid()
$$;
revoke all on function public.workspace_role(uuid) from public;
grant execute on function public.workspace_role(uuid) to authenticated;

-- Called by the app after sign-in: joins a pending invite (verified email only) or creates a new workspace.
-- Invite-only beta: codes that let a new person create their own workspace. Teammates invited to an
-- existing workspace don't need one. Only the server (service role) reads or writes these tables.
create table if not exists public.beta_invites (
  code text primary key check (code ~ '^[A-Z0-9]{6,20}$'),
  label text,
  max_uses integer not null default 1 check (max_uses between 1 and 1000),
  uses integer not null default 0,
  created_by_email text,
  sent_to text,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.beta_redemptions (
  code text not null references public.beta_invites (code) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  email text,
  redeemed_at timestamptz not null default now(),
  primary key (code, user_id)
);
-- Platform switches. invite_only defaults to on; set it to false to open sign-ups.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (key, value) values ('invite_only', 'true'::jsonb) on conflict (key) do nothing;
-- Server errors and repeated failures, for the platform owner. Same message within an hour is counted, not duplicated.
create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  source text not null,
  message text not null,
  workspace_id uuid,
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  alerted_at timestamptz
);
create index if not exists app_errors_recent_idx on public.app_errors (last_seen desc);

-- What each AI request cost, per workspace and action (api/_lib/ai.js), so credit prices come from
-- real numbers. Only token and search counts, never the prompt or reply. Kept for about 13 months.
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  action text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  web_searches integer not null default 0,
  cost_usd numeric(10, 5),
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_workspace_idx on public.ai_usage (workspace_id, created_at desc);
create index if not exists ai_usage_recent_idx on public.ai_usage (created_at desc);

-- Every uploaded file and its size, by workspace, refreshed daily by the worker from Storage
-- (syncMediaFiles in api/_lib/media.js). Profile photos aren't counted.
create table if not exists public.media_files (
  path text primary key,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  user_id uuid,
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists media_files_workspace_idx on public.media_files (workspace_id);

-- Counts one use of a daily allowance in a single step, so two requests at the same moment can't
-- both get past the limit. Returns false once the limit is reached.
create or replace function public.use_daily_allowance(p_name text, p_limit integer)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare used integer;
begin
  if p_limit is null or p_limit < 1 then return false; end if;
  insert into public.worker_runs as w (name, last_run_at, last_result)
  values (p_name, now(), jsonb_build_object('count', 1))
  on conflict (name) do update
    set last_run_at = now(), last_result = jsonb_build_object('count', coalesce((w.last_result ->> 'count')::integer, 0) + 1)
    where coalesce((w.last_result ->> 'count')::integer, 0) < p_limit
  returning (last_result ->> 'count')::integer into used;
  return used is not null;
end;
$$;
revoke all on function public.use_daily_allowance(text, integer) from public, anon, authenticated;
grant execute on function public.use_daily_allowance(text, integer) to service_role;

-- Platform owners' Workspaces list (Settings → Beta invites): each workspace's size and usage since a date.
create or replace function public.platform_workspace_usage(p_since timestamptz)
returns table (workspace_id uuid, name text, created_at timestamptz, members bigint, clients integer, posts bigint,
  ai_requests bigint, ai_cost numeric, files bigint, storage_bytes bigint)
language sql stable security definer set search_path = public
as $$
  select w.id, w.name, w.created_at,
    (select count(*) from public.workspace_members m where m.workspace_id = w.id),
    coalesce((select case when jsonb_typeof(s.state -> 'clients') = 'array' then jsonb_array_length(s.state -> 'clients') else 0 end
      from public.workspace_state s where s.workspace_id = w.id), 0),
    (select count(*) from public.scheduled_posts p where p.workspace_id = w.id and p.parent_id is null and p.created_at >= p_since),
    (select count(*) from public.ai_usage a where a.workspace_id = w.id and a.created_at >= p_since),
    (select coalesce(sum(a.cost_usd), 0) from public.ai_usage a where a.workspace_id = w.id and a.created_at >= p_since),
    (select count(*) from public.media_files f where f.workspace_id = w.id),
    (select coalesce(sum(f.size_bytes), 0)::bigint from public.media_files f where f.workspace_id = w.id)
  from public.workspaces w
  order by w.created_at;
$$;
revoke all on function public.platform_workspace_usage(timestamptz) from public, anon, authenticated;
grant execute on function public.platform_workspace_usage(timestamptz) to service_role;

-- What each kind of AI request costs on average, across every workspace, since a date.
create or replace function public.platform_ai_costs(p_since timestamptz)
returns table (action text, model text, requests bigint, total_cost numeric, average_cost numeric, highest_cost numeric,
  average_input bigint, average_output bigint, searches bigint)
language sql stable security definer set search_path = public
as $$
  select a.action, a.model, count(*), coalesce(sum(a.cost_usd), 0), round(avg(a.cost_usd), 5), max(a.cost_usd),
    round(avg(a.input_tokens + a.cache_read_tokens + a.cache_write_tokens))::bigint, round(avg(a.output_tokens))::bigint, sum(a.web_searches)::bigint
  from public.ai_usage a
  where a.created_at >= p_since
  group by a.action, a.model
  order by 4 desc;
$$;
revoke all on function public.platform_ai_costs(timestamptz) from public, anon, authenticated;
grant execute on function public.platform_ai_costs(timestamptz) to service_role;

-- Gets or creates the signed-in person's workspace. New people join a workspace they were invited
-- to; otherwise, while sign-ups are invite-only, they need a valid invite code (passed in, or
-- saved on their account at sign-up) to create their own.
drop function if exists public.ensure_workspace();
create or replace function public.ensure_workspace(p_invite text default null)
returns table (workspace_id uuid, role text, workspace_name text)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  user_email text;
  confirmed boolean;
  meta_code text;
  ws uuid;
  member_role text;
  invite record;
  code_used text;
  invite_only boolean;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select lower(coalesce(u.email, '')), u.email_confirmed_at is not null, u.raw_user_meta_data->>'invite_code'
    into user_email, confirmed, meta_code from auth.users u where u.id = uid;
  select m.workspace_id, m.role into ws, member_role from public.workspace_members m where m.user_id = uid;
  if ws is null and confirmed then
    select i.* into invite from public.workspace_invites i where i.email = user_email order by i.created_at limit 1;
    if found then
      insert into public.workspace_members (workspace_id, user_id, email, role) values (invite.workspace_id, uid, user_email, invite.role);
      delete from public.workspace_invites i where i.email = user_email;
      insert into public.notifications (workspace_id, user_id, type, category, title, body, view)
      select invite.workspace_id, m.user_id, 'member_joined', 'team', user_email || ' joined the workspace',
        'They have ' || case when invite.role = 'admin' then 'Admin' else 'User' end || ' access.', 'settings'
      from public.workspace_members m where m.workspace_id = invite.workspace_id and m.role = 'admin' and m.user_id <> uid;
      ws := invite.workspace_id;
      member_role := invite.role;
    end if;
  end if;
  if ws is null then
    select coalesce((select a.value::text = 'true' from public.app_settings a where a.key = 'invite_only'), true) into invite_only;
    if invite_only then
      code_used := upper(regexp_replace(coalesce(nullif(p_invite, ''), meta_code, ''), '[^A-Za-z0-9]', '', 'g'));
      if code_used = '' then
        raise exception 'SignalDesk is invite-only for now. Enter your invite code to create a workspace.' using errcode = 'P0001', hint = 'invite_required';
      end if;
      update public.beta_invites b set uses = b.uses + 1
        where b.code = code_used and b.revoked_at is null and (b.expires_at is null or b.expires_at > now()) and b.uses < b.max_uses
        returning b.code into code_used;
      if code_used is null then
        raise exception 'That invite code isn’t valid. It may be mistyped, used up, or expired.' using errcode = 'P0001', hint = 'invite_invalid';
      end if;
      insert into public.beta_redemptions (code, user_id, email) values (code_used, uid, user_email) on conflict do nothing;
    end if;
    insert into public.workspaces (name, created_by) values ('My workspace', uid) returning id into ws;
    insert into public.workspace_members (workspace_id, user_id, email, role) values (ws, uid, user_email, 'admin');
    member_role := 'admin';
  end if;
  insert into public.workspace_state (workspace_id, updated_by) values (ws, uid) on conflict (workspace_id) do nothing;
  return query select ws, member_role, w.name from public.workspaces w where w.id = ws;
end;
$$;
revoke all on function public.ensure_workspace(text) from public;
grant execute on function public.ensure_workspace(text) to authenticated;

-- How many clients a workspace may have. Keep in step with `clients` in api/_lib/allowances.js;
-- when plans arrive, this reads the workspace's plan.
create or replace function public.workspace_client_limit(p_workspace uuid)
returns integer
language sql stable security definer set search_path = public
as $$ select 50 $$;

-- Members with the User role can save posts and drafts but cannot change clients, settings, or approvals.
create or replace function public.guard_workspace_state()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Limits for everyone, admins included: the workspace's client allowance, and about 2 MB of workspace data.
  if auth.uid() is not null and jsonb_typeof(new.state -> 'clients') = 'array'
    and jsonb_array_length(new.state -> 'clients') > public.workspace_client_limit(new.workspace_id) then
    raise exception 'Workspaces can have up to % clients during the beta.', public.workspace_client_limit(new.workspace_id);
  end if;
  if auth.uid() is not null and octet_length(new.state::text) > 2000000 then
    raise exception 'This workspace has grown past the beta size limit. Remove old saved posts or library items.';
  end if;
  -- A new workspace's first save is checked against the limits above; the role checks compare with the old save.
  if tg_op = 'INSERT' then return new; end if;
  if auth.uid() is null or public.workspace_role(new.workspace_id) = 'admin' then return new; end if;
  if (new.state -> 'clients') is distinct from (old.state -> 'clients')
    or (new.state -> 'settings') is distinct from (old.state -> 'settings') then
    raise exception 'Only workspace admins can change clients or settings.';
  end if;
  if (select count(*) from jsonb_array_elements(case when jsonb_typeof(new.state -> 'approvals') = 'array' then new.state -> 'approvals' else '[]'::jsonb end) e where e ->> 'status' = 'Approved')
    > (select count(*) from jsonb_array_elements(case when jsonb_typeof(old.state -> 'approvals') = 'array' then old.state -> 'approvals' else '[]'::jsonb end) e where e ->> 'status' = 'Approved') then
    raise exception 'Only workspace admins can approve posts.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_workspace_state on public.workspace_state;
create trigger guard_workspace_state before insert or update on public.workspace_state
  for each row execute function public.guard_workspace_state();

-- The server checks a time is free before saving, but two people saving at the same moment can both
-- pass that check. This repeats it in the database, one at a time per client and minute. Post now,
-- Autopilot, and recycled evergreen posts aren't held to it, and an edit doesn't clash with its old version.
create or replace function public.assert_slot_free(target public.scheduled_posts, at_time timestamptz, wanted text[])
returns void
language plpgsql security definer set search_path = public
as $$
declare
  slot timestamptz := date_trunc('minute', at_time);
  replaced uuid;
  replaced_slot timestamptz;
  taken text;
begin
  if at_time <= now() + interval '1 minute' or target.source = 'autopilot' or target.options ? 'autoPlaced' then return; end if;
  if coalesce((select state -> 'settings' ->> 'preventDoubleBooking' from public.workspace_state where workspace_id = target.workspace_id), 'true') = 'false' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(target.workspace_id::text || '|' || target.client_id || '|' || extract(epoch from slot)::text, 0));
  if target.options ? 'replaces' then
    select coalesce(parent_id, id), date_trunc('minute', scheduled_for) into replaced, replaced_slot from public.scheduled_posts where id = (target.options ->> 'replaces')::uuid;
    -- Rewording a post that stays where it is never counts as a new clash.
    if replaced_slot = slot then return; end if;
  end if;
  select j.platform into taken
    from public.scheduled_posts p join public.publish_jobs j on j.post_id = p.id
    where p.workspace_id = target.workspace_id and p.client_id = target.client_id
      and p.scheduled_for >= slot and p.scheduled_for < slot + interval '1 minute'
      and p.status in ('pending_approval', 'scheduled', 'publishing')
      and j.status in ('held', 'queued', 'publishing', 'manual_due') and j.platform = any(wanted)
      and coalesce(p.parent_id, p.id) <> coalesce(target.parent_id, target.id)
      and (replaced is null or coalesce(p.parent_id, p.id) <> replaced)
    limit 1;
  if taken is not null then raise exception 'double_booked' using errcode = '23505', detail = taken; end if;
end;
$$;
revoke all on function public.assert_slot_free(public.scheduled_posts, timestamptz, text[]) from public;

create or replace function public.publish_job_slot_check()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  post public.scheduled_posts;
begin
  if new.status not in ('held', 'queued') then return new; end if;
  select * into post from public.scheduled_posts where id = new.post_id;
  if found then perform public.assert_slot_free(post, post.scheduled_for, array[new.platform]); end if;
  return new;
end;
$$;
drop trigger if exists publish_job_slot_check on public.publish_jobs;
create trigger publish_job_slot_check before insert on public.publish_jobs
  for each row execute function public.publish_job_slot_check();

create or replace function public.scheduled_post_slot_check()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  wanted text[];
begin
  if date_trunc('minute', new.scheduled_for) = date_trunc('minute', old.scheduled_for) or new.status not in ('pending_approval', 'scheduled') then return new; end if;
  select array_agg(platform) into wanted from public.publish_jobs where post_id = new.id and status in ('held', 'queued');
  if wanted is not null then perform public.assert_slot_free(new, new.scheduled_for, wanted); end if;
  return new;
end;
$$;
drop trigger if exists scheduled_post_slot_check on public.scheduled_posts;
create trigger scheduled_post_slot_check before update of scheduled_for on public.scheduled_posts
  for each row execute function public.scheduled_post_slot_check();

-- Workspace activity for admins: team, account, client, and settings changes. Post events live in post_history.
create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_name text,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists activity_log_workspace_idx on public.activity_log (workspace_id, created_at desc);

-- Clients and settings are saved straight from the browser, so the database notes what changed.
-- Only ids, names, and setting names are kept, and a problem here never blocks the save.
create or replace function public.log_workspace_state()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  actor text;
  item record;
  keys jsonb;
begin
  if auth.uid() is null then return new; end if;
  select coalesce(nullif(raw_user_meta_data ->> 'display_name', ''), email) into actor from auth.users where id = auth.uid();
  for item in
    select coalesce(n.id, o.id) as id, n.value as after, o.value as before
    from (select e ->> 'id' as id, e as value from jsonb_array_elements(case when jsonb_typeof(new.state -> 'clients') = 'array' then new.state -> 'clients' else '[]'::jsonb end) e) n
    full join (select e ->> 'id' as id, e as value from jsonb_array_elements(case when jsonb_typeof(old.state -> 'clients') = 'array' then old.state -> 'clients' else '[]'::jsonb end) e) o on n.id = o.id
    where n.value is distinct from o.value
  loop
    if item.before is null then
      insert into public.activity_log (workspace_id, actor_name, action, detail) values (new.workspace_id, actor, 'client_added', jsonb_build_object('client', item.after ->> 'name'));
    elsif item.after is null then
      insert into public.activity_log (workspace_id, actor_name, action, detail) values (new.workspace_id, actor, 'client_removed', jsonb_build_object('client', item.before ->> 'name'));
    elsif not exists (select 1 from public.activity_log where workspace_id = new.workspace_id and action = 'client_updated' and actor_name is not distinct from actor and detail ->> 'clientId' = item.id and created_at > now() - interval '10 minutes') then
      -- Editing a brand kit saves often, so a run of edits to one client counts once.
      insert into public.activity_log (workspace_id, actor_name, action, detail) values (new.workspace_id, actor, 'client_updated', jsonb_build_object('client', item.after ->> 'name', 'clientId', item.id));
    end if;
  end loop;
  if jsonb_typeof(new.state -> 'settings') = 'object' and jsonb_typeof(old.state -> 'settings') = 'object' then
    select jsonb_agg(n.key) into keys from jsonb_each(new.state -> 'settings') n where n.value is distinct from old.state -> 'settings' -> n.key;
    if keys is not null then
      insert into public.activity_log (workspace_id, actor_name, action, detail) values (new.workspace_id, actor, 'settings_changed', jsonb_build_object('settings', keys));
    end if;
  end if;
  return new;
exception when others then
  return new;
end;
$$;
drop trigger if exists log_workspace_state on public.workspace_state;
create trigger log_workspace_state after update on public.workspace_state
  for each row execute function public.log_workspace_state();

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.workspace_state enable row level security;
alter table public.social_profiles enable row level security;
alter table public.user_drafts enable row level security;
alter table public.autopilot_feeds enable row level security;
alter table public.autopilot_items enable row level security;
alter table public.scheduled_comments enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.post_submissions enable row level security;
alter table public.weekly_reports enable row level security;
alter table public.trend_reports enable row level security;
alter table public.social_connections enable row level security;
alter table public.oauth_sessions enable row level security;
alter table public.scheduled_posts enable row level security;
alter table public.publish_jobs enable row level security;
alter table public.publish_attempts enable row level security;
alter table public.worker_runs enable row level security;
alter table public.review_links enable row level security;
alter table public.post_notes enable row level security;
alter table public.post_history enable row level security;
alter table public.activity_log enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.bio_pages enable row level security;
alter table public.data_deletion_requests enable row level security;
alter table public.short_links enable row level security;
alter table public.network_posts enable row level security;
alter table public.account_stats enable row level security;
alter table public.post_metric_days enable row level security;
alter table public.planning_notes enable row level security;
alter table public.comment_states enable row level security;
alter table public.beta_invites enable row level security;
alter table public.beta_redemptions enable row level security;
alter table public.app_settings enable row level security;
alter table public.app_errors enable row level security;
alter table public.ai_usage enable row level security;
alter table public.media_files enable row level security;
alter table public.link_click_days enable row level security;

-- Team, provider, publishing, Autopilot, comment, report, and trend tables are managed only by the server API.
revoke all on public.workspaces, public.workspace_members, public.workspace_invites, public.social_profiles,
  public.autopilot_feeds, public.autopilot_items, public.scheduled_comments, public.post_submissions,
  public.weekly_reports, public.trend_reports, public.social_connections, public.oauth_sessions,
  public.scheduled_posts, public.publish_jobs, public.publish_attempts, public.worker_runs, public.review_links, public.post_notes, public.post_history, public.activity_log, public.push_subscriptions,
  public.bio_pages, public.data_deletion_requests, public.short_links, public.link_click_days,
  public.beta_invites, public.beta_redemptions, public.app_settings, public.app_errors, public.network_posts, public.account_stats, public.post_metric_days, public.planning_notes, public.comment_states, public.ai_usage, public.media_files from anon, authenticated;
grant all on public.workspaces, public.workspace_members, public.workspace_invites, public.social_profiles,
  public.autopilot_feeds, public.autopilot_items, public.scheduled_comments, public.workspace_state, public.user_drafts,
  public.notifications, public.notification_preferences, public.post_submissions, public.weekly_reports,
  public.trend_reports, public.social_connections, public.oauth_sessions, public.scheduled_posts,
  public.publish_jobs, public.publish_attempts, public.worker_runs, public.review_links, public.post_notes, public.post_history, public.activity_log, public.push_subscriptions,
  public.bio_pages, public.data_deletion_requests, public.short_links, public.link_click_days,
  public.beta_invites, public.beta_redemptions, public.app_settings, public.app_errors, public.network_posts, public.account_stats, public.post_metric_days, public.planning_notes, public.comment_states, public.ai_usage, public.media_files to service_role;

-- People read their own notifications and can only mark them read.
drop policy if exists "Users can read their notifications" on public.notifications;
create policy "Users can read their notifications"
  on public.notifications for select
  to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can mark their notifications read" on public.notifications;
create policy "Users can mark their notifications read"
  on public.notifications for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

drop policy if exists "Users can manage their notification preferences" on public.notification_preferences;
create policy "Users can manage their notification preferences"
  on public.notification_preferences for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and (workspace_id is null or public.workspace_role(workspace_id) is not null));
revoke all on public.notification_preferences from anon, authenticated;
grant select on public.notification_preferences to authenticated;
grant insert (user_id, workspace_id, email_frequency, email_categories, weekly_day, monthly_day, yearly_month, custom_days, updated_at),
  update (user_id, workspace_id, email_frequency, email_categories, weekly_day, monthly_day, yearly_month, custom_days, updated_at)
  on public.notification_preferences to authenticated;

drop policy if exists "Members can read workspace state" on public.workspace_state;
create policy "Members can read workspace state"
  on public.workspace_state for select
  to authenticated
  using (public.workspace_role(workspace_id) is not null);

drop policy if exists "Members can update workspace state" on public.workspace_state;
create policy "Members can update workspace state"
  on public.workspace_state for update
  to authenticated
  using (public.workspace_role(workspace_id) is not null)
  with check (public.workspace_role(workspace_id) is not null);

revoke all on public.workspace_state from anon;
revoke insert, delete on public.workspace_state from authenticated;
grant select, update on public.workspace_state to authenticated;

drop policy if exists "Users can manage their own draft" on public.user_drafts;
create policy "Users can manage their own draft"
  on public.user_drafts for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and (workspace_id is null or public.workspace_role(workspace_id) is not null));

revoke all on public.user_drafts from anon;
grant select, insert, update on public.user_drafts to authenticated;

alter table public.saved_drafts enable row level security;
drop policy if exists "Workspace members can manage saved drafts" on public.saved_drafts;
create policy "Workspace members can manage saved drafts"
  on public.saved_drafts for all
  to authenticated
  using (public.workspace_role(workspace_id) is not null)
  with check (public.workspace_role(workspace_id) is not null);
revoke all on public.saved_drafts from anon;
grant select, insert, update, delete on public.saved_drafts to authenticated;
grant all on public.saved_drafts to service_role;

insert into storage.buckets (id, name, public)
values ('social-media', 'social-media', true)
on conflict (id) do nothing;
-- Uploads: images and video only, 50 MB each (the composer checks this too, but this can't be skipped).
update storage.buckets set file_size_limit = 52428800, allowed_mime_types = array['image/*', 'video/*'] where id = 'social-media';

drop policy if exists "Users can upload their social media" on storage.objects;
create policy "Users can upload their social media"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'social-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can manage their social media" on storage.objects;
create policy "Users can manage their social media"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'social-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Run the worker from Supabase (works on any Vercel plan). Enable the pg_cron and pg_net
-- extensions first, replace the URL and secret below, and run this block once.
-- The first job publishes due posts every minute; the second runs Autopilot, comments,
-- token checks, reports, and email digests every 10 minutes.
-- select cron.schedule('signaldesk-publish', '* * * * *', $cron$
--   select net.http_post(
--     url := 'https://YOUR-APP.vercel.app/api/cron?only=publish',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
--     body := '{}'::jsonb
--   );
-- $cron$);
-- select cron.schedule('signaldesk-worker', '*/10 * * * *', $cron$
--   select net.http_post(
--     url := 'https://YOUR-APP.vercel.app/api/cron',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
--     body := '{}'::jsonb
--   );
-- $cron$);

-- November 2026, roadmap batch 2: who a post is assigned to, and the Monday week-ahead email
-- (on by default, sent on the person's weekly day at 8 AM).
alter table public.scheduled_posts add column if not exists assigned_to uuid references auth.users (id) on delete set null;
alter table public.notification_preferences add column if not exists week_ahead boolean not null default true;
alter table public.notification_preferences add column if not exists last_week_ahead_at timestamptz;

-- Editing a scheduled post keeps its ID: the edited version is built as a new post (so every check runs
-- on it), then this moves its content, jobs, and repeats onto the original in one transaction and removes
-- the temporary copy. Notes, history, assignment, and links to the post all stay put.
create or replace function public.adopt_post_edit(p_original uuid, p_replacement uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.scheduled_posts;
  r public.scheduled_posts;
begin
  select * into o from public.scheduled_posts where id = p_original for update;
  select * into r from public.scheduled_posts where id = p_replacement for update;
  if o.id is null or r.id is null or o.workspace_id <> r.workspace_id then raise exception 'edit_mismatch'; end if;
  if exists (select 1 from public.publish_jobs j join public.scheduled_posts p on p.id = j.post_id
             where (p.id = o.id or p.parent_id = o.id) and j.status in ('publishing', 'published')) then
    raise exception 'edit_started';
  end if;
  delete from public.scheduled_posts where parent_id = o.id;
  delete from public.publish_jobs where post_id = o.id;
  update public.scheduled_posts set title = r.title, content = r.content, options = r.options - 'replaces', scheduled_for = r.scheduled_for,
    status = r.status, campaign = r.campaign, evergreen = r.evergreen, client_status = null, approved_by = null, approved_at = null,
    decision_note = null, updated_at = now()
    where id = o.id;
  update public.publish_jobs set post_id = o.id where post_id = r.id;
  update public.scheduled_posts set parent_id = o.id, options = jsonb_set(options - 'replaces', '{repostOf}', to_jsonb(o.id::text)) where parent_id = r.id;
  update public.post_notes set post_id = o.id where post_id = r.id;
  delete from public.scheduled_posts where id = r.id;
end;
$$;
revoke all on function public.adopt_post_edit(uuid, uuid) from public;

-- Live updates: when a workspace's posts, jobs, notes, or shared state change, Supabase Realtime gets a
-- "changed" signal on the topic ws:<workspace id> (only the table name, never any content), and open
-- copies of SignalDesk reload what changed. Does nothing where Realtime isn't available, and a failure
-- here never blocks the change itself.
create or replace function public.broadcast_workspace_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  ws uuid;
begin
  if tg_op = 'DELETE' then ws := old.workspace_id; else ws := new.workspace_id; end if;
  if ws is not null and to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    begin
      execute 'select realtime.send($1, $2, $3, false)' using jsonb_build_object('table', tg_table_name), 'changed', 'ws:' || ws::text;
    exception when others then null;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.broadcast_workspace_change() from public;
drop trigger if exists broadcast_post_change on public.scheduled_posts;
create trigger broadcast_post_change after insert or update or delete on public.scheduled_posts for each row execute function public.broadcast_workspace_change();
drop trigger if exists broadcast_job_change on public.publish_jobs;
create trigger broadcast_job_change after insert or update of status, run_at, post_id or delete on public.publish_jobs for each row execute function public.broadcast_workspace_change();
drop trigger if exists broadcast_note_change on public.post_notes;
create trigger broadcast_note_change after insert or update or delete on public.post_notes for each row execute function public.broadcast_workspace_change();
drop trigger if exists broadcast_state_change on public.workspace_state;
create trigger broadcast_state_change after update on public.workspace_state for each row execute function public.broadcast_workspace_change();

-- November 2026, roadmap batch 5. Files clients send through their review link (stored under
-- c-<workspace id>/ in the social-media bucket), shown in the Content Library until the team adds or
-- dismisses them. Only the server reads and writes these rows.
create table if not exists public.client_uploads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  link_id uuid references public.review_links (id) on delete set null,
  path text not null unique,
  name text not null default '',
  type text not null default '',
  size_bytes bigint not null default 0,
  sender text not null default '',
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'uploaded')),
  created_at timestamptz not null default now()
);
create index if not exists client_uploads_workspace_idx on public.client_uploads (workspace_id, created_at desc);
alter table public.client_uploads enable row level security;

-- Review emails a client can answer by replying (APPROVE, or CHANGES and what to change). Each email
-- gets its own code in its reply-to address; the code names the posts that email listed.
create table if not exists public.email_reply_codes (
  code text primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  link_id uuid references public.review_links (id) on delete cascade,
  post_ids uuid[] not null default '{}',
  sent_to text not null default '',
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.email_reply_codes enable row level security;

-- November 2026, roadmap batch 8: Bluesky and Mastodon connect directly.
alter table public.social_connections drop constraint if exists social_connections_platform_check;
alter table public.social_connections add constraint social_connections_platform_check check (platform in ('facebook', 'instagram', 'linkedin', 'pinterest', 'twitter', 'youtube', 'tiktok', 'threads', 'bluesky', 'mastodon'));

-- November 2026, roadmap batch 9: plans and credits (docs/pricing-plan.md). Nothing changes while
-- billing is off (app_settings billing_enabled is not true and BILLING_ENABLED isn't set): every
-- workspace keeps the beta allowances. Existing and new workspaces start on 'beta', a permanent comp.
alter table public.workspaces add column if not exists plan text not null default 'beta';
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces add constraint workspaces_plan_check check (plan in ('beta', 'free', 'pro', 'business', 'internal'));
alter table public.workspaces add column if not exists plan_status text;
alter table public.workspaces add column if not exists current_period_end timestamptz;
alter table public.workspaces add column if not exists trial_ends_at timestamptz;
alter table public.workspaces add column if not exists stripe_customer_id text;
alter table public.workspaces add column if not exists stripe_subscription_id text;
alter table public.workspaces add column if not exists extra_clients integer not null default 0;
alter table public.workspaces add column if not exists heard_from text;

-- Every grant, purchase, spend, and refund is one row with a unique key, so a retry can't count twice.
-- Kinds are spent in this order: monthly, promotional, purchased.
create table if not exists public.credit_ledger (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('monthly', 'promotional', 'purchased')),
  amount integer not null,
  reason text not null default '',
  key text not null unique,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists credit_ledger_workspace_idx on public.credit_ledger (workspace_id, kind);
alter table public.credit_ledger enable row level security;
drop policy if exists "Members read their credits" on public.credit_ledger;
create policy "Members read their credits" on public.credit_ledger for select to authenticated using (public.workspace_role(workspace_id) is not null);

create table if not exists public.stripe_events (
  id text primary key,
  type text not null default '',
  created_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;

-- Balance per kind. Monthly credits stop counting when their month ends.
create or replace function public.credit_balance(p_workspace uuid)
returns table (monthly integer, promotional integer, purchased integer)
language sql stable security definer set search_path = public
as $$
  select
    coalesce(sum(amount) filter (where kind = 'monthly' and (expires_at is null or expires_at > now())), 0)::integer,
    coalesce(sum(amount) filter (where kind = 'promotional'), 0)::integer,
    coalesce(sum(amount) filter (where kind = 'purchased' and (expires_at is null or expires_at > now())), 0)::integer
  from public.credit_ledger where workspace_id = p_workspace
$$;
revoke all on function public.credit_balance(uuid) from public, anon;

-- Spends credits in one step (monthly, then promotional, then purchased) or not at all. The same key
-- twice spends once. Spends of monthly credits carry the grant's expiry so they leave the balance with it.
create or replace function public.spend_credits(p_workspace uuid, p_amount integer, p_reason text, p_key text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  left_to_spend integer := p_amount;
  m integer; pr integer; pu integer; take integer; month_end timestamptz;
begin
  if p_amount is null or p_amount < 1 then return true; end if;
  if exists (select 1 from public.credit_ledger where key like p_key || ':%') then return true; end if;
  perform 1 from public.workspaces where id = p_workspace for update;
  select monthly, promotional, purchased into m, pr, pu from public.credit_balance(p_workspace);
  if m + pr + pu < p_amount then return false; end if;
  select max(expires_at) into month_end from public.credit_ledger where workspace_id = p_workspace and kind = 'monthly' and amount > 0 and (expires_at is null or expires_at > now());
  take := least(m, left_to_spend);
  if take > 0 then insert into public.credit_ledger (workspace_id, kind, amount, reason, key, expires_at) values (p_workspace, 'monthly', -take, p_reason, p_key || ':monthly', month_end); left_to_spend := left_to_spend - take; end if;
  take := least(pr, left_to_spend);
  if take > 0 then insert into public.credit_ledger (workspace_id, kind, amount, reason, key) values (p_workspace, 'promotional', -take, p_reason, p_key || ':promotional'); left_to_spend := left_to_spend - take; end if;
  take := least(pu, left_to_spend);
  if take > 0 then insert into public.credit_ledger (workspace_id, kind, amount, reason, key) values (p_workspace, 'purchased', -take, p_reason, p_key || ':purchased'); end if;
  return true;
end;
$$;
revoke all on function public.spend_credits(uuid, integer, text, text) from public, anon, authenticated;

-- Gives back what a spend took, to the same kinds, when the AI request it paid for fails.
create or replace function public.refund_credits(p_key text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.credit_ledger (workspace_id, kind, amount, reason, key, expires_at)
  select workspace_id, kind, -amount, 'Refund: ' || reason, key || ':refund', expires_at from public.credit_ledger
  where key like p_key || ':%' and key not like '%:refund' and amount < 0
  on conflict (key) do nothing
$$;
revoke all on function public.refund_credits(text) from public, anon, authenticated;

-- The client limit follows the plan once billing is on; until then it stays 50.
create or replace function public.workspace_client_limit(p_workspace uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select case when coalesce((select value #>> '{}' from public.app_settings where key = 'billing_enabled'), 'false') <> 'true' then 50
    else coalesce((select case plan when 'free' then 2 when 'pro' then 5 when 'business' then 15 + greatest(extra_clients, 0) when 'internal' then 1000 else 50 end from public.workspaces where id = p_workspace), 50) end
$$;

-- With billing on, a new workspace starts a 14-day Pro trial (no card).
create or replace function public.start_trial()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce((select value #>> '{}' from public.app_settings where key = 'billing_enabled'), 'false') = 'true' and new.plan = 'beta' then
    new.plan := 'pro'; new.plan_status := 'trialing'; new.trial_ends_at := now() + interval '14 days';
  end if;
  return new;
end;
$$;
drop trigger if exists start_trial on public.workspaces;
create trigger start_trial before insert on public.workspaces for each row execute function public.start_trial();

-- Weekly planning reminders use their own notification category.
alter table public.notifications drop constraint if exists notifications_category_check;
alter table public.notifications add constraint notifications_category_check check (category in ('approvals', 'autopilot', 'reports', 'team', 'publishing', 'planning'));

-- Social Inbox → Messages: conversations a team archived. Meta doesn't let apps archive, so this is SignalDesk's
-- own list; a conversation comes back to the inbox when the person writes again. Only the server reads or writes it.
create table if not exists public.message_states (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  connection_id uuid not null references public.social_connections (id) on delete cascade,
  conversation_id text not null,
  state text not null check (state in ('archived')),
  user_id uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, conversation_id)
);
alter table public.message_states enable row level security;
revoke all on public.message_states from anon, authenticated;
grant all on public.message_states to service_role;

-- December 2026: storage limits (docs/pricing-plan.md, step 3). Nothing changes while billing is off.
-- The plan a workspace is using right now, matching activePlan() in api/_lib/billing.js: 'beta' while
-- billing is off, Pro during a trial, Free once a trial or a paid plan has ended.
alter table public.workspaces add column if not exists extra_storage_gb integer not null default 0;
create or replace function public.workspace_plan_now(p_workspace uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case when coalesce((select value #>> '{}' from public.app_settings where key = 'billing_enabled'), 'false') <> 'true' then 'beta'
    else coalesce((select case
      when w.plan_status = 'trialing' and w.stripe_subscription_id is null and w.trial_ends_at > now() then 'pro'
      when w.plan_status = 'trialing' and w.stripe_subscription_id is null then 'free'
      when w.plan in ('pro', 'business') and w.plan_status in ('canceled', 'unpaid', 'incomplete_expired') then 'free'
      else w.plan end from public.workspaces w where w.id = p_workspace), 'beta') end
$$;
revoke all on function public.workspace_plan_now(uuid) from public, anon;

create or replace function public.workspace_client_limit(p_workspace uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select case public.workspace_plan_now(p_workspace) when 'free' then 2 when 'pro' then 5
    when 'business' then 15 + coalesce((select greatest(extra_clients, 0) from public.workspaces where id = p_workspace), 0)
    when 'internal' then 1000 else 50 end
$$;

-- Bytes a workspace may store; null means no limit (the beta, and internal workspaces). Extra storage
-- is bought in 25 GB steps and recorded in extra_storage_gb by the Stripe webhook.
create or replace function public.workspace_storage_limit(p_workspace uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select (case public.workspace_plan_now(p_workspace) when 'free' then 2::bigint when 'pro' then 10::bigint when 'business' then 50::bigint else null end
    + coalesce((select greatest(extra_storage_gb, 0)::bigint from public.workspaces where id = p_workspace), 0)) * 1073741824
$$;
revoke all on function public.workspace_storage_limit(uuid) from public, anon;

-- Bytes a workspace stores right now, read from Storage itself (media_files lags by up to a day):
-- every member's folder plus the folder clients upload to. Profile photos don't count.
create or replace function public.workspace_storage_used(p_workspace uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
  from storage.objects o
  where o.bucket_id = 'social-media'
    and split_part(o.name, '/', 1) in (select m.user_id::text from public.workspace_members m where m.workspace_id = p_workspace union all select 'c-' || p_workspace::text)
    and split_part(o.name, '/', 2) not like 'avatar-%'
$$;
revoke all on function public.workspace_storage_used(uuid) from public, anon, authenticated;
grant execute on function public.workspace_storage_used(uuid) to service_role;

-- A workspace's files, largest first, for Settings → Plan & usage → Free up space. Server only.
create or replace function public.workspace_storage_files(p_workspace uuid, p_limit integer default 300)
returns table (path text, size_bytes bigint, created_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select o.name, coalesce((o.metadata ->> 'size')::bigint, 0), o.created_at
  from storage.objects o
  where o.bucket_id = 'social-media'
    and split_part(o.name, '/', 1) in (select m.user_id::text from public.workspace_members m where m.workspace_id = p_workspace union all select 'c-' || p_workspace::text)
    and split_part(o.name, '/', 2) not like 'avatar-%'
  order by 2 desc, 1
  limit greatest(1, least(coalesce(p_limit, 300), 1000))
$$;
revoke all on function public.workspace_storage_files(uuid, integer) from public, anon, authenticated;
grant execute on function public.workspace_storage_files(uuid, integer) to service_role;

-- Whether the signed-in person may upload a file now: profile photos always; anything else while
-- their workspace is under its storage limit. A file's size isn't known yet when this runs, so the
-- last file may go slightly over. Reaching the limit never touches files already stored.
create or replace function public.storage_upload_allowed(p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select split_part(p_name, '/', 2) like 'avatar-%' or not exists (
    select 1 from public.workspace_members m
    where m.user_id = auth.uid()
      and public.workspace_storage_limit(m.workspace_id) is not null
      and public.workspace_storage_used(m.workspace_id) >= public.workspace_storage_limit(m.workspace_id))
$$;
revoke all on function public.storage_upload_allowed(text) from public, anon;
grant execute on function public.storage_upload_allowed(text) to authenticated;

drop policy if exists "Users can upload their social media" on storage.objects;
create policy "Users can upload their social media"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'social-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.storage_upload_allowed(name)
  );

-- December 2026: Finalize review on client review links sends the admins one summary email. The time of the
-- last one, so the next summary covers only what's new.
alter table public.review_links add column if not exists finished_at timestamptz;

-- December 2026: a team note on a post can be shown to the client on their review link ("Show to client").
-- Other team notes stay internal.
alter table public.post_notes add column if not exists client_visible boolean not null default false;

-- December 2026: email campaigns. Designed and approved in SignalDesk, then exported to the client's own
-- sending platform. Only the server reads or writes these. An exported email's row stays after deletion
-- (deleted_at), because its pictures may be in people's inboxes.
create table if not exists public.emails (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id text not null,
  title text not null default '',
  subject text not null default '',
  preheader text not null default '',
  doc jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'done')),
  client_status text check (client_status in ('approved', 'changes_requested')),
  scheduled_for timestamptz,
  campaign text,
  platform text not null default 'mailchimp' check (platform in ('mailchimp', 'brevo', 'resend', 'other')),
  exported_at timestamptz,
  due_notified_at timestamptz,
  deleted_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists emails_workspace_idx on public.emails (workspace_id, client_id);
alter table public.emails enable row level security;
revoke all on public.emails from anon, authenticated;
grant all on public.emails to service_role;

create table if not exists public.email_notes (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references public.emails (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  author_name text not null,
  author_kind text not null check (author_kind in ('team', 'client')),
  body text not null default '',
  decision text check (decision in ('approved', 'changes_requested')),
  client_visible boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists email_notes_email_idx on public.email_notes (email_id, created_at);
alter table public.email_notes enable row level security;
revoke all on public.email_notes from anon, authenticated;
grant all on public.email_notes to service_role;

-- Coming up: dates a person dismissed as not worth posting about ("YYYY-MM-DD|Name"). They stay hidden in
-- Plan ahead and Needs your attention, and their planning reminders and email "Coming up" lines are skipped.
alter table public.notification_preferences add column if not exists planning_hidden text[] not null default '{}';
alter table public.notification_preferences drop constraint if exists notification_preferences_hidden_check;
alter table public.notification_preferences add constraint notification_preferences_hidden_check check (cardinality(planning_hidden) <= 300);

-- People save these settings from the browser, so they can write them too: planning reminders, the week-ahead email,
-- and hidden Coming up dates. (Re-run after adding a column people save themselves.)
grant insert (planning_leads, planning_scope, planning_hidden, week_ahead),
  update (planning_leads, planning_scope, planning_hidden, week_ahead)
  on public.notification_preferences to authenticated;

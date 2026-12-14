-- NS Trade: one database for the CRM, content studio, micro-workflows and system settings.
-- The web app talks to this database directly (protected by the access rules at the bottom).
-- The engine (on the VPS) uses the service key, which bypasses those rules.

-- ───────────────────────── Team ─────────────────────────

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  name text not null default '',
  role text not null default 'agent' check (role in ('owner', 'admin', 'agent', 'creator')),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

-- The very first person to sign up becomes the owner. Everyone after that starts inactive
-- until an owner/admin switches them on. Invites (created by the engine) arrive pre-approved:
-- that flag lives in app metadata, which only the server can write, so nobody can sign up
-- and approve themselves.
create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean;
  invited boolean := coalesce((new.raw_app_meta_data ->> 'invited')::boolean, false);
  invited_role text := new.raw_app_meta_data ->> 'role';
begin
  select not exists (select 1 from profiles) into first_user;
  insert into profiles (id, email, name, role, active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(coalesce(new.email, ''), '@', 1)),
    case when first_user then 'owner'
         when invited and invited_role in ('admin', 'agent', 'creator') then invited_role
         else 'agent' end,
    first_user or invited
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function handle_new_user();

create function has_role(variadic roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and role = any (roles));
$$;

create function is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active);
$$;
create function is_admin() returns boolean language sql stable as $$ select has_role('owner', 'admin'); $$;
create function is_crm() returns boolean language sql stable as $$ select has_role('owner', 'admin', 'agent'); $$;
create function is_content() returns boolean language sql stable as $$ select has_role('owner', 'admin', 'creator'); $$;

-- Only owners/admins may change someone's role or active flag.
create function guard_profile_update() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not is_admin() and (new.role <> old.role or new.active <> old.active) then
    raise exception 'Only admins can change roles';
  end if;
  if old.role = 'owner' and new.role <> 'owner' and (select count(*) from profiles where role = 'owner') <= 1 then
    raise exception 'There must always be one owner';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on profiles for each row execute function guard_profile_update();

-- ───────────────────────── System ─────────────────────────

-- Secrets (bot tokens, API keys). Write-only from the dashboard: nobody can read them back,
-- only the engine can.
create table secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create function set_secret(k text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if v is null or v = '' then
    delete from secrets where key = k;
  else
    insert into secrets (key, value) values (k, v)
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end $$;

create function secret_keys() returns setof text
language sql stable security definer set search_path = public as $$
  select key from secrets where is_admin();
$$;

create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Which AI "brain" each feature uses. Editable in Settings.
create table ai_routes (
  service text primary key,
  label text not null,
  area text not null,
  backend text not null check (backend in ('claude_code', 'opencode', 'antigravity', 'openrouter')),
  model text not null default '',
  position int not null default 0,
  updated_at timestamptz not null default now()
);

-- The engine reports here every few seconds: is it alive, which AI tools are installed.
create table engine_status (
  id text primary key default 'main',
  heartbeat_at timestamptz not null default now(),
  version text,
  host text,
  backends jsonb not null default '{}'::jsonb
);

-- Work orders. The dashboard drops a job here; the engine picks it up and reports back.
create table jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  result jsonb,
  error text,
  created_by uuid references profiles on delete set null default auth.uid(),
  run_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index jobs_queue on jobs (status, run_at);

-- ───────────────────────── CRM ─────────────────────────

create table bots (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  username text,
  telegram_id bigint,
  enabled boolean not null default true,
  status text not null default 'offline' check (status in ('offline', 'online', 'error')),
  status_detail text,
  description text not null default '',
  about text not null default '',
  commands jsonb not null default '[]'::jsonb,       -- [{command, description}]
  ai_mode text not null default 'off' check (ai_mode in ('off', 'suggest', 'auto')),
  created_at timestamptz not null default now()
);

create table folders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position int not null default 0
);

create table tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text not null default 'gray'
);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint unique,
  username text,
  name text not null default '',
  phone text,
  language text,
  folder_id uuid references folders on delete set null,
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index contacts_folder on contacts (folder_id);

create table contact_tags (
  contact_id uuid references contacts on delete cascade,
  tag_id uuid references tags on delete cascade,
  primary key (contact_id, tag_id)
);

create table contact_notes (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references contacts on delete cascade,
  author_id uuid references profiles on delete set null default auth.uid(),
  body text not null,
  created_at timestamptz not null default now()
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null references bots on delete cascade,
  contact_id uuid not null references contacts on delete cascade,
  chat_id bigint not null,
  business_connection_id text,                      -- set when the chat runs through a Telegram Business account
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  assignee_id uuid references profiles on delete set null,
  ai_mode text check (ai_mode in ('off', 'suggest', 'auto')),   -- null = follow the bot's setting
  unread int not null default 0,
  last_message_at timestamptz not null default now(),
  last_message_preview text not null default '',
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  ai_draft text,                                    -- AI-suggested reply waiting for a human
  summary text,
  summary_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index conversations_chat on conversations (bot_id, chat_id, coalesce(business_connection_id, ''));
create index conversations_recent on conversations (last_message_at desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  sender_type text not null check (sender_type in ('contact', 'agent', 'bot', 'ai', 'system')),
  sender_id uuid references profiles on delete set null,
  text text not null default '',
  media jsonb,                                      -- {type, path, name}
  buttons jsonb,                                    -- [[{text, url?}]]
  telegram_message_id bigint,
  status text not null default 'sent' check (status in ('pending', 'sent', 'failed', 'received')),
  error text,
  created_at timestamptz not null default now()
);
create index messages_thread on messages (conversation_id, created_at);
create index messages_pending on messages (status) where status = 'pending';

-- Keep the conversation's preview / unread counter fresh whenever a message lands.
create function touch_conversation() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sender_type = 'system' then return new; end if;   -- internal notes ("AI handed off") aren't real replies
  update conversations set
    last_message_at = new.created_at,
    last_message_preview = left(case when new.text <> '' then new.text else coalesce('[' || (new.media ->> 'type') || ']', '') end, 140),
    unread = case when new.direction = 'in' then unread + 1 else 0 end,
    last_inbound_at = case when new.direction = 'in' then new.created_at else last_inbound_at end,
    last_outbound_at = case when new.direction = 'out' then new.created_at else last_outbound_at end,
    status = case when new.direction = 'in' and status = 'closed' then 'open' else status end,
    ai_draft = case when new.direction = 'out' then null else ai_draft end
  where id = new.conversation_id;
  return new;
end $$;
create trigger messages_touch after insert on messages for each row execute function touch_conversation();

create table templates (
  id uuid primary key default gen_random_uuid(),
  shortcut text not null unique,                    -- typed after "/" in the reply box
  body text not null,
  created_at timestamptz not null default now()
);

create sequence ticket_number;
create table tickets (
  id uuid primary key default gen_random_uuid(),
  number int not null default nextval('ticket_number'),
  title text not null,
  description text not null default '',
  status text not null default 'open' check (status in ('open', 'in_progress', 'waiting', 'resolved')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  contact_id uuid references contacts on delete set null,
  conversation_id uuid references conversations on delete set null,
  assignee_id uuid references profiles on delete set null,
  created_by uuid references profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- Chatbot workflows: "when X happens, do these steps".
create table flows (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  bot_id uuid references bots on delete cascade,    -- null = every bot
  enabled boolean not null default true,
  trigger jsonb not null default '{"type":"command","value":"start"}'::jsonb,
  -- trigger.type: command | keyword | first_message | any_message
  steps jsonb not null default '[]'::jsonb,
  -- step.type: message{text,buttons} | tag{tag} | assign{profile_id} | ticket{title} | ai_reply | handoff | wait{seconds}
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table kb_docs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  content text not null default '',
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('simple', title || ' ' || content)) stored
);
create index kb_docs_search on kb_docs using gin (search);

create table followups (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations on delete cascade,
  due_at timestamptz not null,
  body text not null default '',                    -- empty = let the AI write it when due
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'cancelled', 'skipped')),
  rule_id uuid,
  created_by uuid references profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index followups_due on followups (status, due_at);

-- Smart follow-up: "if the customer goes quiet for N hours after our reply, nudge them".
create table followup_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  enabled boolean not null default true,
  after_hours int not null default 24,
  max_times int not null default 1,
  instruction text not null default '',
  mode text not null default 'suggest' check (mode in ('suggest', 'auto')),
  created_at timestamptz not null default now()
);

-- ───────────────────────── Content ─────────────────────────

create table projects (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,                        -- also the folder name on the engine
  name text not null,
  niche text not null default '',
  tone text not null default '',
  instructions text not null default '',            -- brand-specific agent instructions
  learnings text not null default '',               -- what the analysis loop has learned so far
  design jsonb not null default '{}'::jsonb,        -- {colors:{bg,fg,accent}, font, logo}
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table channels (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube', 'x', 'threads')),
  handle text not null default '',
  created_at timestamptz not null default now()
);

create table content (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  channel_id uuid not null references channels on delete cascade,
  platform text not null,
  format text not null check (format in ('reel', 'image', 'carousel', 'post', 'thread', 'video')),
  status text not null default 'idea' check (status in ('idea', 'generating', 'ready', 'scheduled', 'published', 'failed')),
  brief text not null default '',                   -- the idea / what to make
  caption text not null default '',
  body jsonb not null default '[]'::jsonb,          -- thread: ["post 1","post 2"], carousel: [{title,text}]
  media jsonb not null default '[]'::jsonb,         -- [{type:'video'|'image', url, poster?}]
  error text,
  scheduled_at timestamptz,
  published_at timestamptz,
  external_url text,
  metrics jsonb not null default '{}'::jsonb,       -- {views, likes, comments, shares, saves}
  created_by uuid references profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index content_channel on content (channel_id, created_at desc);

create table analyses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  project_id uuid references projects on delete cascade,  -- null = across every project
  instruction text not null default '',
  schedule text,                                    -- cron expression; null = manual only
  apply_learnings boolean not null default true,    -- feed findings back into the brand's future content
  enabled boolean not null default true,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);

create table reports (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid references analyses on delete set null,
  project_id uuid references projects on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Micro-workflows ─────────────────────────

create table workflows (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                               -- relay | reaction | news | ... (engine plugins)
  name text not null,
  enabled boolean not null default false,
  bot_id uuid references bots on delete set null,
  config jsonb not null default '{}'::jsonb,
  schedule text,
  last_run_at timestamptz,
  last_result text,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Analytics ─────────────────────────

create function crm_stats(days int default 14) returns jsonb
language sql stable security definer set search_path = public as $$
  with span as (
    select generate_series(date_trunc('day', now()) - make_interval(days => days - 1), date_trunc('day', now()), interval '1 day') as day
  ),
  per_day as (
    select s.day,
      (select count(*) from messages m where m.direction = 'in' and m.created_at >= s.day and m.created_at < s.day + interval '1 day') as inbound,
      (select count(*) from messages m where m.direction = 'out' and m.created_at >= s.day and m.created_at < s.day + interval '1 day') as outbound,
      (select count(*) from conversations c where c.created_at >= s.day and c.created_at < s.day + interval '1 day') as new_conversations
    from span s
  ),
  first_reply as (
    select c.id,
      (select min(m.created_at) from messages m where m.conversation_id = c.id and m.direction = 'in') as first_in,
      (select min(m.created_at) from messages m where m.conversation_id = c.id and m.direction = 'out' and m.sender_type in ('agent', 'ai')) as first_out
    from conversations c
    where c.created_at >= now() - make_interval(days => days)
  ),
  per_agent as (
    select p.name, count(*) as sent
    from messages m join profiles p on p.id = m.sender_id
    where m.direction = 'out' and m.sender_type = 'agent' and m.created_at >= now() - make_interval(days => days)
    group by p.name order by sent desc
  )
  select case when not is_crm() then '{}'::jsonb else jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', day::date, 'inbound', inbound, 'outbound', outbound, 'new', new_conversations) order by day), '[]'::jsonb) from per_day),
    'open', (select count(*) from conversations where status = 'open'),
    'unassigned', (select count(*) from conversations where status = 'open' and assignee_id is null),
    'contacts', (select count(*) from contacts),
    'new_contacts', (select count(*) from contacts where created_at >= now() - make_interval(days => days)),
    'first_reply_seconds', (select extract(epoch from percentile_cont(0.5) within group (order by first_out - first_in)) from first_reply where first_out > first_in),
    'ai_share', (select case when count(*) = 0 then 0 else round(100.0 * count(*) filter (where sender_type = 'ai') / count(*)) end
                 from messages where direction = 'out' and created_at >= now() - make_interval(days => days)),
    'tickets_open', (select count(*) from tickets where status <> 'resolved'),
    'tickets_resolved', (select count(*) from tickets where resolved_at >= now() - make_interval(days => days)),
    'agents', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'sent', sent)), '[]'::jsonb) from per_agent)
  ) end;
$$;

-- ───────────────────────── Access rules ─────────────────────────

alter table profiles enable row level security;
alter table secrets enable row level security;          -- no policies: unreadable from the dashboard
alter table settings enable row level security;
alter table ai_routes enable row level security;
alter table engine_status enable row level security;
alter table jobs enable row level security;
alter table bots enable row level security;
alter table folders enable row level security;
alter table tags enable row level security;
alter table contacts enable row level security;
alter table contact_tags enable row level security;
alter table contact_notes enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;
alter table templates enable row level security;
alter table tickets enable row level security;
alter table flows enable row level security;
alter table kb_docs enable row level security;
alter table followups enable row level security;
alter table followup_rules enable row level security;
alter table projects enable row level security;
alter table channels enable row level security;
alter table content enable row level security;
alter table analyses enable row level security;
alter table reports enable row level security;
alter table workflows enable row level security;

create policy profiles_read on profiles for select to authenticated using (is_staff() or id = auth.uid());
create policy profiles_update on profiles for update to authenticated using (is_admin() or id = auth.uid()) with check (is_admin() or id = auth.uid());
create policy profiles_delete on profiles for delete to authenticated using (is_admin() and role <> 'owner');

create policy settings_read on settings for select to authenticated using (is_staff());
create policy settings_write on settings for all to authenticated using (is_admin()) with check (is_admin());
create policy ai_routes_read on ai_routes for select to authenticated using (is_staff());
create policy ai_routes_write on ai_routes for all to authenticated using (is_admin()) with check (is_admin());
create policy engine_read on engine_status for select to authenticated using (is_staff());
create policy jobs_all on jobs for all to authenticated using (is_staff()) with check (is_staff());
create policy workflows_read on workflows for select to authenticated using (is_staff());
create policy workflows_write on workflows for all to authenticated using (is_admin()) with check (is_admin());

create policy bots_read on bots for select to authenticated using (is_staff());
create policy bots_write on bots for all to authenticated using (is_admin()) with check (is_admin());

do $$
declare t text;
begin
  foreach t in array array['folders', 'tags', 'contacts', 'contact_tags', 'contact_notes', 'conversations', 'messages',
                           'templates', 'tickets', 'flows', 'kb_docs', 'followups', 'followup_rules'] loop
    execute format('create policy %I on %I for all to authenticated using (is_crm()) with check (is_crm())', t || '_crm', t);
  end loop;
  foreach t in array array['projects', 'channels', 'content', 'analyses', 'reports'] loop
    execute format('create policy %I on %I for all to authenticated using (is_content()) with check (is_content())', t || '_content', t);
  end loop;
end $$;

-- The dashboard (signed-in teammates) may touch tables only through the rules above.
-- Visitors who are not signed in get nothing.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;

-- ───────────────────────── Live updates ─────────────────────────

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['profiles', 'ai_routes', 'engine_status', 'jobs', 'bots', 'folders', 'tags', 'contacts', 'contact_tags',
                             'contact_notes', 'conversations', 'messages', 'templates', 'tickets', 'flows', 'kb_docs', 'followups',
                             'followup_rules', 'projects', 'channels', 'content', 'analyses', 'reports', 'workflows', 'settings'] loop
      execute format('alter publication supabase_realtime add table %I', t);
    end loop;
  end if;
end $$;

-- ───────────────────────── File storage ─────────────────────────

insert into storage.buckets (id, name, public) values ('chat', 'chat', false), ('content', 'content', true)
on conflict (id) do nothing;

create policy chat_files on storage.objects for all to authenticated
  using (bucket_id = 'chat' and is_crm()) with check (bucket_id = 'chat' and is_crm());
create policy content_files on storage.objects for all to authenticated
  using (bucket_id = 'content' and is_content()) with check (bucket_id = 'content' and is_content());

-- ───────────────────────── Starting values ─────────────────────────

insert into ai_routes (service, label, area, backend, model, position) values
  ('crm.auto_reply',   'Auto reply',         'CRM',     'openrouter',  'anthropic/claude-haiku-5.5', 1),
  ('crm.suggest',      'Reply suggestions',  'CRM',     'openrouter',  'anthropic/claude-haiku-5.5', 2),
  ('crm.summary',      'Chat summaries',     'CRM',     'claude_code', 'haiku',  3),
  ('crm.followup',     'Smart follow-up',    'CRM',     'claude_code', 'sonnet', 4),
  ('content.ideas',    'Ideas',              'Content', 'claude_code', 'sonnet', 5),
  ('content.text',     'Posts & captions',   'Content', 'claude_code', 'sonnet', 6),
  ('content.video',    'Video & image',      'Content', 'claude_code', 'opus',   7),
  ('content.analysis', 'Analysis',           'Content', 'claude_code', 'opus',   8),
  ('workflow.text',    'Workflows',          'System',  'openrouter',  'anthropic/claude-haiku-5.5', 9);

insert into settings (key, value) values
  ('agent.instruction', '""'::jsonb),              -- general instruction that sits on top of every brand
  ('crm.persona', '""'::jsonb);                    -- how the AI should speak to customers

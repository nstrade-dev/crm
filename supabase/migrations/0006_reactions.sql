-- Bot → Reaction: Telegram accounts that react to new posts in chosen channels and groups.
-- The accounts run in the Reactor service on the VPS (apps/engine/src/reaction). Run this after 0005_chat_insights.sql.
-- Login sessions are kept in `secrets` (key "reaction:<account id>"), so nobody can read them from the dashboard.

-- One Telegram account that reacts. Its reactions are picked at random from `reactions` each time.
create table reaction_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null default '',                   -- your own name for it, e.g. "Account 7"
  phone text not null default '',
  telegram_id bigint,
  username text,
  name text not null default '',                    -- the name shown on Telegram
  reactions text[] not null default array['👍', E'\u2764', '🔥'],
  enabled boolean not null default true,
  status text not null default 'login' check (status in ('login', 'connecting', 'online', 'offline', 'error', 'logged_out')),
  status_detail text,
  proxy text not null default '',                   -- optional socks5://user:pass@host:port
  position int not null default 0,
  last_reaction_at timestamptz,
  created_at timestamptz not null default now()
);

-- Where to react (a channel or group) and, optionally, only to whom.
create table reaction_targets (
  id uuid primary key default gen_random_uuid(),
  chat text not null default '',                    -- as typed: @name, t.me link, invite link or numeric id; empty = any group
  chat_id bigint,                                   -- filled in by the Reactor once it finds the chat
  title text not null default '',
  from_users text[] not null default '{}',          -- user ids or usernames; empty = everyone in the chat
  accounts uuid[] not null default '{}',            -- which accounts react; empty = all of them
  delay_min int not null default 5 check (delay_min >= 0),
  delay_max int not null default 90 check (delay_max <= 3600),
  chance int not null default 100 check (chance between 1 and 100),   -- % of accounts that react to each post
  enabled boolean not null default true,
  status text not null default 'checking' check (status in ('checking', 'ready', 'error')),
  status_detail text,
  created_at timestamptz not null default now(),
  check (delay_max >= delay_min),
  check (chat <> '' or cardinality(from_users) > 0)
);

-- What happened, so the dashboard can show it live and explain failures.
create table reaction_events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('reaction', 'join')),
  status text not null check (status in ('ok', 'failed', 'skipped')),
  account_id uuid references reaction_accounts on delete cascade,
  target_id uuid references reaction_targets on delete set null,
  chat_id bigint,
  chat_title text not null default '',
  message_id bigint,
  emoji text,
  detail text,
  created_at timestamptz not null default now()
);
create index reaction_events_recent on reaction_events (created_at desc);
create index reaction_events_account on reaction_events (account_id, created_at desc);

-- Numbers for the top of the page: per account and in total, since a given moment (usually the start of today).
create function reaction_summary(since timestamptz) returns jsonb language sql stable as $$
  with e as (
    select account_id, status from reaction_events where kind = 'reaction' and created_at >= since
  ), per as (
    select account_id, count(*) filter (where status = 'ok') as ok, count(*) filter (where status = 'failed') as failed
    from e where account_id is not null group by account_id
  )
  select jsonb_build_object(
    'ok', (select count(*) from e where status = 'ok'),
    'failed', (select count(*) from e where status = 'failed'),
    'accounts', coalesce((select jsonb_object_agg(account_id, jsonb_build_object('ok', ok, 'failed', failed)) from per), '{}'::jsonb)
  )
$$;

-- Owners and admins only: these are the business's own Telegram accounts.
alter table reaction_accounts enable row level security;
alter table reaction_targets enable row level security;
alter table reaction_events enable row level security;
create policy reaction_accounts_admin on reaction_accounts for all to authenticated using (is_admin()) with check (is_admin());
create policy reaction_targets_admin on reaction_targets for all to authenticated using (is_admin()) with check (is_admin());
create policy reaction_events_admin on reaction_events for select to authenticated using (is_admin());
grant select, insert, update, delete on reaction_accounts, reaction_targets to authenticated;
grant select on reaction_events to authenticated;
grant all on reaction_accounts, reaction_targets, reaction_events to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke execute on function reaction_summary(timestamptz) from public, anon;
grant execute on function reaction_summary(timestamptz) to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table reaction_accounts, reaction_targets, reaction_events;
  end if;
end $$;

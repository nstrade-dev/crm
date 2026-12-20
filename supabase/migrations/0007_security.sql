-- Bot → Security: one of your Reaction accounts guards a group. When someone with a blocked name or a message with a
-- blocked word shows up, it deletes the message, kicks or bans the person, and reports it to your team's Telegram.
-- Runs in the same Reactor service as Bot → Reaction. Run this after 0006_reactions.sql.

-- A group (or channel discussion) being guarded, and which account guards it. That account must be an admin there
-- with "Delete messages" and "Ban users".
create table security_chats (
  id uuid primary key default gen_random_uuid(),
  chat text not null check (chat <> ''),            -- as typed: @name, t.me link, invite link or numeric id
  chat_id bigint,                                   -- filled in by the Reactor once it finds the chat
  title text not null default '',
  guard_id uuid references reaction_accounts on delete set null,
  enabled boolean not null default true,
  status text not null default 'checking' check (status in ('checking', 'ready', 'error')),
  status_detail text,
  created_at timestamptz not null default now()
);

-- What to look for. A "name" rule looks at the person's name and username (loosely: "N.S Trade Admin" and look-alike
-- letters still match). A "word" rule looks at the message text as whole words, or anywhere for links like "t.me/".
create table security_rules (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('name', 'word')),
  pattern text not null check (length(trim(pattern)) > 0),
  action text not null default 'delete' check (action in ('delete', 'kick', 'ban')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index security_rules_once on security_rules (kind, lower(trim(pattern)));

-- Everything the guard did, for the Activity list and the numbers at the top.
create table security_events (
  id bigint generated always as identity primary key,
  security_chat_id uuid references security_chats on delete set null,
  chat_title text not null default '',
  rule_id uuid references security_rules on delete set null,
  rule_kind text,
  pattern text,
  user_id bigint,
  user_name text not null default '',
  username text,
  message_id bigint,
  preview text,
  actions text[] not null default '{}',             -- deleted, kicked, banned, reported
  status text not null check (status in ('ok', 'failed')),
  detail text,
  created_at timestamptz not null default now()
);
create index security_events_recent on security_events (created_at desc);

alter table security_chats enable row level security;
alter table security_rules enable row level security;
alter table security_events enable row level security;
create policy security_chats_admin on security_chats for all to authenticated using (is_admin()) with check (is_admin());
create policy security_rules_admin on security_rules for all to authenticated using (is_admin()) with check (is_admin());
create policy security_events_admin on security_events for select to authenticated using (is_admin());
grant select, insert, update, delete on security_chats, security_rules to authenticated;
grant select on security_events to authenticated;
grant all on security_chats, security_rules, security_events to service_role;
grant usage, select on all sequences in schema public to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table security_chats, security_rules, security_events;
  end if;
end $$;

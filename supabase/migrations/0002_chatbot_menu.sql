-- Chatbot menu: the tree of buttons a customer taps through before (or instead of) talking to a person.
-- Run this after 0001_init.sql.

create table menus (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid references bots on delete cascade,     -- null = every bot that has no menu of its own
  enabled boolean not null default false,
  tree jsonb not null default '{}'::jsonb,
  -- A screen: {id, label, type, text, url?, tag?, assignee_id?, children: [screen]}. The first screen's id is "root".
  -- type: menu (message + buttons) | link (opens url) | ai (the AI answers from here) | team (hands the chat to a person)
  fallback text not null default 'menu' check (fallback in ('menu', 'ai', 'team')),   -- what typing instead of tapping does
  back_label text not null default '‹ Back',
  home_label text not null default 'Main menu',
  resume_hours int not null default 24,              -- after this much silence the customer starts at the menu again; 0 = never
  updated_at timestamptz not null default now()
);
create unique index menus_bot on menus (coalesce(bot_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Who is answering this customer right now: the menu, the AI, or the team.
alter table conversations
  add column handler text not null default 'bot' check (handler in ('bot', 'ai', 'team')),
  add column menu_shown_at timestamptz;

-- When set, the message is not sent as a new one: it rewrites that earlier Telegram message in place,
-- so tapping through the menu changes one message instead of piling up many.
alter table messages add column edit_message_id bigint;

-- A teammate replying takes the chat over from the bot.
create or replace function touch_conversation() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sender_type = 'system' then return new; end if;   -- internal notes ("AI handed off") aren't real replies
  update conversations set
    last_message_at = new.created_at,
    last_message_preview = left(case when new.text <> '' then new.text else coalesce('[' || (new.media ->> 'type') || ']', '') end, 140),
    unread = case when new.direction = 'in' then unread + 1 else 0 end,
    last_inbound_at = case when new.direction = 'in' then new.created_at else last_inbound_at end,
    last_outbound_at = case when new.direction = 'out' then new.created_at else last_outbound_at end,
    status = case when new.direction = 'in' and status = 'closed' then 'open' else status end,
    ai_draft = case when new.direction = 'out' then null else ai_draft end,
    handler = case when new.direction = 'out' and new.sender_type = 'agent' then 'team' else handler end
  where id = new.conversation_id;
  return new;
end $$;

-- Closing a chat gives it back to the bot: the customer's next message starts at the menu.
create function reset_handler() returns trigger language plpgsql as $$
begin
  if new.status = 'closed' and old.status <> 'closed' then
    new.handler := 'bot';
    new.menu_shown_at := null;
  end if;
  return new;
end $$;
create trigger conversations_reset_handler before update on conversations for each row execute function reset_handler();

alter table menus enable row level security;
create policy menus_crm on menus for all to authenticated using (is_crm()) with check (is_crm());
grant select, insert, update, delete on menus to authenticated;
grant all on menus to service_role;
revoke all on menus from anon;
revoke execute on function reset_handler() from public, anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table menus;
  end if;
end $$;

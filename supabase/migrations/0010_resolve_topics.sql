-- Resolving a chat names its topic. The customer's next message continues the same chat below a clear line,
-- so the team can scroll up to earlier topics. The title is required when a teammate resolves;
-- titles can be picked from templates the team manages.

alter table chat_marks
  add column title text,   -- "Deposit question": what the topic that ended here was about (close marks only)
  add column note text;    -- optional detail, shown when hovering the line

-- A teammate must give a title when resolving. Older close marks (before this) and the engine are left alone.
create function require_topic_title() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'close' and auth.uid() is not null and coalesce(btrim(new.title), '') = '' then
    raise exception 'Give the topic a title before resolving';
  end if;
  new.title := nullif(btrim(new.title), '');
  new.note := nullif(btrim(new.note), '');
  return new;
end $$;
create trigger chat_marks_topic_title before insert or update of title on chat_marks for each row execute function require_topic_title();
revoke execute on function require_topic_title() from public, anon;

-- Ready-made titles for the most common topics, managed by the CRM team.
create table topic_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null check (btrim(title) <> ''),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index topic_templates_title on topic_templates (lower(btrim(title)));

alter table topic_templates enable row level security;
create policy topic_templates_crm on topic_templates for all to authenticated using (is_crm()) with check (is_crm());
grant select, insert, update, delete on topic_templates to authenticated;
grant all on topic_templates to service_role;
revoke all on topic_templates from anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table topic_templates;
  end if;
end $$;

insert into topic_templates (title, position) values
  ('Registration question', 0),
  ('Deposit / withdrawal', 1),
  ('Move IB', 2),
  ('Account problem', 3),
  ('Signal / education question', 4),
  ('Complaint', 5)
on conflict do nothing;

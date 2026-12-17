-- Chat insights: tag groups ("Source: Instagram"), marks on single messages (close / reopen / NDA …),
-- source codes ("[ig]" at the end of a message tags where the customer came from), and the numbers behind
-- the Calendar and the Daily report. Run this after 0004_link_pixels.sql.

-- ───────────────────────── Tag groups ─────────────────────────

create table tag_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  color text not null default 'gray',
  single boolean not null default true,         -- a customer holds one value at a time (one source, one stage)
  on_messages boolean not null default false,   -- its tags are offered when right-clicking a message, and count on the day they were marked
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index tag_groups_name on tag_groups (lower(name));

alter table tags
  add column group_id uuid references tag_groups on delete cascade,   -- null = a plain tag
  add column position int not null default 0;
alter table tags drop constraint tags_name_key;
create unique index tags_name on tags (coalesce(group_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- When and where a customer got a tag, so reports can tell what was true on a given day.
alter table contact_tags
  add column created_at timestamptz not null default now(),
  add column created_by uuid references profiles on delete set null default auth.uid(),
  add column conversation_id uuid references conversations on delete set null,
  add column message_id uuid references messages on delete set null;

-- In a "one at a time" group, a new value replaces the old one (Source: Instagram → Source: TikTok).
create function one_per_group() returns trigger language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  select t.group_id into g from tags t join tag_groups tg on tg.id = t.group_id and tg.single where t.id = new.tag_id;
  if g is not null then
    delete from contact_tags ct using tags t
    where ct.contact_id = new.contact_id and ct.tag_id = t.id and t.group_id = g and t.id <> new.tag_id;
  end if;
  return new;
end $$;
create trigger contact_tags_one_per_group before insert on contact_tags for each row execute function one_per_group();

-- ───────────────────────── Marks on messages ─────────────────────────

-- A teammate right-clicks one message and marks it: the topic was closed here, a new one started here,
-- or the customer reached a stage here (NDA, Interest …). The mark stays on that exact message.
create table chat_marks (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations on delete cascade,
  message_id uuid not null references messages on delete cascade,
  kind text not null check (kind in ('close', 'reopen', 'tag')),
  tag_id uuid references tags on delete cascade,
  created_by uuid references profiles on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check ((kind = 'tag') = (tag_id is not null))
);
create index chat_marks_conversation on chat_marks (conversation_id);
create unique index chat_marks_once on chat_marks (message_id, kind, coalesce(tag_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- The chat's open/closed state follows its latest close or reopen mark (by where it sits in the thread).
-- A close followed by a newer customer message leaves the chat open: that message started a new topic.
create function sync_chat_status(conv uuid) returns void language plpgsql security definer set search_path = public as $$
declare
  last_kind text;
  last_at timestamptz;
begin
  select k.kind, m.created_at into last_kind, last_at
  from chat_marks k join messages m on m.id = k.message_id
  where k.conversation_id = conv and k.kind in ('close', 'reopen')
  order by m.created_at desc, k.created_at desc limit 1;
  if last_kind is null then return; end if;
  if last_kind = 'close' and not exists (
    select 1 from messages where conversation_id = conv and direction = 'in' and created_at > last_at
  ) then
    update conversations set status = 'closed' where id = conv and status <> 'closed';
  else
    update conversations set status = 'open' where id = conv and status = 'closed';
  end if;
end $$;

create function apply_mark() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from messages where id = new.message_id and conversation_id = new.conversation_id) then
      raise exception 'That message belongs to another chat';
    end if;
    if new.kind = 'tag' then
      insert into contact_tags (contact_id, tag_id, created_by, conversation_id, message_id)
      select c.contact_id, new.tag_id, new.created_by, c.id, new.message_id from conversations c where c.id = new.conversation_id
      on conflict (contact_id, tag_id) do nothing;
    else
      perform sync_chat_status(new.conversation_id);
    end if;
    return new;
  end if;
  -- Undoing a mark: a tag it added goes too, and the chat's state is worked out again.
  if old.kind = 'tag' then
    delete from contact_tags ct using conversations c
    where c.id = old.conversation_id and ct.contact_id = c.contact_id and ct.tag_id = old.tag_id and ct.message_id = old.message_id;
  else
    perform sync_chat_status(old.conversation_id);
  end if;
  return old;
end $$;
create trigger chat_marks_apply after insert or delete on chat_marks for each row execute function apply_mark();

-- ───────────────────────── Source codes ─────────────────────────

-- "[ig]" at the very end of a customer's message (put there by a pre-filled link) tags where they came from.
create table source_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[^\[\]\n]{1,40}$'),
  tag_ids uuid[] not null default '{}',
  note text not null default '',
  created_at timestamptz not null default now()
);
create unique index source_codes_code on source_codes (lower(trim(code)));

create function apply_source_code() returns trigger language plpgsql security definer set search_path = public as $$
declare
  found_code text := lower(trim(substring(new.text from '\[([^\[\]\n]{1,40})\]\s*$')));
  tags_to_add uuid[];
begin
  if found_code is null or found_code = '' then return new; end if;
  select tag_ids into tags_to_add from source_codes where lower(trim(code)) = found_code;
  if tags_to_add is null then return new; end if;
  insert into contact_tags (contact_id, tag_id, created_by, conversation_id, message_id)
  select c.contact_id, t.id, null, c.id, new.id
  from conversations c, unnest(tags_to_add) with ordinality as pick(tag_id, n) join tags t on t.id = pick.tag_id
  where c.id = new.conversation_id
  order by pick.n
  on conflict (contact_id, tag_id) do nothing;
  return new;
end $$;
create trigger messages_source_code after insert on messages
for each row when (new.direction = 'in' and new.text like '%]%') execute function apply_source_code();

-- ───────────────────────── Calendar & daily report ─────────────────────────

-- Days are counted in the team's time zone, so "today" means the same thing for everyone.
create function crm_tz() returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif((select value #>> '{}' from settings where key = 'crm.timezone'), ''), 'Asia/Jakarta');
$$;

-- Where topics start: a chat's first customer message, the first customer message after a close mark,
-- or any message marked "reopen". Everything else continues the topic before it.
create function topic_starts(p_from timestamptz, p_to timestamptz)
returns table (conversation_id uuid, message_id uuid, at timestamptz)
language sql stable security definer set search_path = public as $$
  with inbound as (
    select m.id, m.conversation_id, m.created_at,
           lag(m.created_at) over (partition by m.conversation_id order by m.created_at, m.id) as prev_at
    from messages m
    where m.direction = 'in'
      and m.conversation_id in (select x.conversation_id from messages x where x.direction = 'in' and x.created_at >= p_from and x.created_at < p_to)
  )
  select i.conversation_id, i.id, i.created_at from inbound i
  where i.created_at >= p_from and i.created_at < p_to and (
    i.prev_at is null
    or exists (
      select 1 from chat_marks k join messages km on km.id = k.message_id
      where k.conversation_id = i.conversation_id and k.kind = 'close' and km.created_at >= i.prev_at and km.created_at < i.created_at
    )
  )
  union
  select k.conversation_id, k.message_id, km.created_at
  from chat_marks k join messages km on km.id = k.message_id
  where k.kind = 'reopen' and km.created_at >= p_from and km.created_at < p_to;
$$;

-- One row per chat per day: every chat a customer wrote in that day, or that was marked that day.
-- Tags: what the customer carried at the end of that day, except "on messages" tags (NDA …), which count
-- only on the day they were marked.
create function chat_days(p_from date, p_to date)
returns table (
  day date, conversation_id uuid, contact_id uuid, messages_in int, messages_out int, first_at timestamptz, last_at timestamptz,
  new_topic boolean, closed boolean, agents uuid[], tags uuid[], marks jsonb
)
language sql stable security definer set search_path = public as $$
  with b as (
    select crm_tz() as z, (p_from::timestamp at time zone crm_tz()) as t0, ((p_to + 1)::timestamp at time zone crm_tz()) as t1
  ),
  msgs as (
    select m.id, m.conversation_id, m.direction, m.sender_type, m.sender_id, m.created_at, (m.created_at at time zone b.z)::date as day
    from messages m, b
    where m.created_at >= b.t0 and m.created_at < b.t1 and m.sender_type <> 'system'
  ),
  marks as (
    select k.*, km.created_at as at, (km.created_at at time zone b.z)::date as day
    from chat_marks k join messages km on km.id = k.message_id, b
    where km.created_at >= b.t0 and km.created_at < b.t1
  ),
  cd as (
    select day, conversation_id from msgs where direction = 'in'
    union
    select day, conversation_id from marks
  ),
  starts as (
    select distinct (s.at at time zone b.z)::date as day, s.conversation_id from topic_starts((select t0 from b), (select t1 from b)) s, b
  )
  select
    cd.day, cd.conversation_id, c.contact_id,
    (select count(*) from msgs m where m.conversation_id = cd.conversation_id and m.day = cd.day and m.direction = 'in')::int,
    (select count(*) from msgs m where m.conversation_id = cd.conversation_id and m.day = cd.day and m.direction = 'out')::int,
    (select min(m.created_at) from msgs m where m.conversation_id = cd.conversation_id and m.day = cd.day),
    (select max(m.created_at) from msgs m where m.conversation_id = cd.conversation_id and m.day = cd.day),
    exists (select 1 from starts s where s.day = cd.day and s.conversation_id = cd.conversation_id),
    exists (select 1 from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id and k.kind = 'close'),
    array(select distinct m.sender_id from msgs m
          where m.conversation_id = cd.conversation_id and m.day = cd.day and m.sender_type = 'agent' and m.sender_id is not null),
    array(
      select ct.tag_id from contact_tags ct join tags t on t.id = ct.tag_id left join tag_groups g on g.id = t.group_id
      where ct.contact_id = c.contact_id and not coalesce(g.on_messages, false)
        and ct.created_at < ((cd.day + 1)::timestamp at time zone b.z)
      union
      select k.tag_id from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id and k.kind = 'tag'
      union
      select ct.tag_id from contact_tags ct join tags t on t.id = ct.tag_id join tag_groups g on g.id = t.group_id and g.on_messages
      where ct.contact_id = c.contact_id and ct.message_id is null and (ct.created_at at time zone b.z)::date = cd.day
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object('kind', k.kind, 'tag_id', k.tag_id, 'message_id', k.message_id, 'at', k.at, 'by', k.created_by) order by k.at)
      from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id
    ), '[]'::jsonb)
  from cd join conversations c on c.id = cd.conversation_id, b
  where is_crm() or auth.uid() is null;
$$;

-- The Calendar: one summary per day.
create function calendar_stats(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with rows as (select * from chat_days(p_from, p_to)),
  days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d),
  tickets as (
    select (created_at at time zone crm_tz())::date as day, count(*) as n from tickets
    where created_at >= (p_from::timestamp at time zone crm_tz()) and created_at < ((p_to + 1)::timestamp at time zone crm_tz())
    group by 1
  )
  select case when not is_crm() then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
    'day', d.day,
    'chats', (select count(*) from rows r where r.day = d.day and r.messages_in > 0),
    'new_topics', (select count(*) from rows r where r.day = d.day and r.new_topic),
    'closed', (select count(*) from rows r where r.day = d.day and r.closed),
    'messages_in', (select coalesce(sum(r.messages_in), 0) from rows r where r.day = d.day),
    'tickets', coalesce((select n from tickets t where t.day = d.day), 0),
    'tags', coalesce((
      select jsonb_object_agg(u.tag_id, u.n) from (
        select tag_id, count(*) as n from (select unnest(r.tags) as tag_id from rows r where r.day = d.day) x group by tag_id
      ) u
    ), '{}'::jsonb)
  ) order by d.day), '[]'::jsonb) end
  from days d;
$$;

-- The Daily report and the Calendar's day view: every chat of one day, with who, what and which tags.
create function day_report(p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_crm() then '{}'::jsonb else jsonb_build_object(
    'day', p_day,
    'tickets', (
      select count(*) from tickets
      where created_at >= (p_day::timestamp at time zone crm_tz()) and created_at < ((p_day + 1)::timestamp at time zone crm_tz())
    ),
    'chats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'conversation_id', r.conversation_id,
        'contact', jsonb_build_object('id', ct.id, 'name', ct.name, 'username', ct.username),
        'bot_id', c.bot_id,
        'status', c.status,
        'assignee_id', c.assignee_id,
        'link_id', c.link_id,
        'messages_in', r.messages_in,
        'messages_out', r.messages_out,
        'first_at', r.first_at,
        'last_at', r.last_at,
        'new_topic', r.new_topic,
        'closed', r.closed,
        'agents', to_jsonb(r.agents),
        'tags', to_jsonb(r.tags),
        'marks', r.marks
      ) order by r.last_at desc nulls last)
      from chat_days(p_day, p_day) r
      join conversations c on c.id = r.conversation_id
      join contacts ct on ct.id = r.contact_id
    ), '[]'::jsonb)
  ) end;
$$;

-- ───────────────────────── Access, live updates, starting values ─────────────────────────

alter table tag_groups enable row level security;
alter table chat_marks enable row level security;
alter table source_codes enable row level security;
create policy tag_groups_crm on tag_groups for all to authenticated using (is_crm()) with check (is_crm());
create policy chat_marks_crm on chat_marks for all to authenticated using (is_crm()) with check (is_crm());
create policy source_codes_crm on source_codes for all to authenticated using (is_crm()) with check (is_crm());
grant select, insert, update, delete on tag_groups, chat_marks, source_codes to authenticated;
grant all on tag_groups, chat_marks, source_codes to service_role;
revoke all on tag_groups, chat_marks, source_codes from anon;

revoke execute on function one_per_group(), apply_mark(), apply_source_code(), sync_chat_status(uuid) from public, anon, authenticated;
revoke execute on function crm_tz(), topic_starts(timestamptz, timestamptz), chat_days(date, date), calendar_stats(date, date), day_report(date) from public, anon;
grant execute on function crm_tz(), topic_starts(timestamptz, timestamptz), chat_days(date, date), calendar_stats(date, date), day_report(date) to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table tag_groups, chat_marks, source_codes;
  end if;
end $$;

with stage as (
  insert into tag_groups (name, color, single, on_messages, position) values ('Stage', 'green', true, true, 0)
  on conflict do nothing returning id
)
insert into tags (name, color, group_id, position)
select v.name, v.color, stage.id, v.position from stage, (values ('NDA', 'green', 0), ('Interest', 'amber', 1)) as v(name, color, position);

insert into tag_groups (name, color, single, on_messages, position) values ('Source', 'blue', true, false, 1) on conflict do nothing;

insert into settings (key, value) values
  ('crm.timezone', '"Asia/Jakarta"'::jsonb),
  ('report.template', to_jsonb(E'Malam Pak, Ko and team\nUpdate cex tgl {{date}}:\n\n* Total Chat: {{total_chats}} (Telegram)\n* pindah ib : {{tag:pindah ib}}\n* potensial nda : {{tag:Interest}}\n* iseng : {{tag:iseng}}\n\n* NDA: {{tag:NDA}} NDA (pindah ib {{tag:NDA+pindah ib}})'::text))
on conflict (key) do nothing;

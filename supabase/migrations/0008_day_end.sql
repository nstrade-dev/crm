-- When the team's day ends. With "22:00", a customer who writes at 22:30 counts for the next day;
-- with "02:00", a message at 01:30 still counts for the day before. "00:00" (the default) is plain midnight.
-- Setting: settings.crm.day_end = "HH:MM". Used by the Calendar, the day view and the Daily report.

-- How far a local clock time is moved to find its day: +2 hours for "22:00", -2 hours for "02:00".
create function crm_day_shift() returns interval language sql stable security definer set search_path = public as $$
  select case when m = 0 then interval '0' when m >= 720 then make_interval(mins => 1440 - m) else make_interval(mins => -m) end
  from (
    select coalesce((
      select (split_part(value #>> '{}', ':', 1)::int * 60 + split_part(value #>> '{}', ':', 2)::int) % 1440
      from settings where key = 'crm.day_end' and value #>> '{}' ~ '^\d{1,2}:\d{2}$'
    ), 0) as m
  ) x;
$$;

create or replace function chat_days(p_from date, p_to date)
returns table (
  day date, conversation_id uuid, contact_id uuid, messages_in int, messages_out int, first_at timestamptz, last_at timestamptz,
  new_topic boolean, closed boolean, agents uuid[], tags uuid[], marks jsonb
)
language sql stable security definer set search_path = public as $$
  with b0 as (select crm_tz() as z, crm_day_shift() as sh),
  b as (
    select z, sh, ((p_from::timestamp - sh) at time zone z) as t0, (((p_to + 1)::timestamp - sh) at time zone z) as t1 from b0
  ),
  msgs as (
    select m.id, m.conversation_id, m.direction, m.sender_type, m.sender_id, m.created_at, ((m.created_at at time zone b.z) + b.sh)::date as day
    from messages m, b
    where m.created_at >= b.t0 and m.created_at < b.t1 and m.sender_type <> 'system'
  ),
  marks as (
    select k.*, km.created_at as at, ((km.created_at at time zone b.z) + b.sh)::date as day
    from chat_marks k join messages km on km.id = k.message_id, b
    where km.created_at >= b.t0 and km.created_at < b.t1
  ),
  cd as (
    select day, conversation_id from msgs where direction = 'in'
    union
    select day, conversation_id from marks
  ),
  starts as (
    select distinct ((s.at at time zone b.z) + b.sh)::date as day, s.conversation_id from topic_starts((select t0 from b), (select t1 from b)) s, b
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
        and ct.created_at < (((cd.day + 1)::timestamp - b.sh) at time zone b.z)
      union
      select k.tag_id from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id and k.kind = 'tag'
      union
      select ct.tag_id from contact_tags ct join tags t on t.id = ct.tag_id join tag_groups g on g.id = t.group_id and g.on_messages
      where ct.contact_id = c.contact_id and ct.message_id is null and ((ct.created_at at time zone b.z) + b.sh)::date = cd.day
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object('kind', k.kind, 'tag_id', k.tag_id, 'message_id', k.message_id, 'at', k.at, 'by', k.created_by) order by k.at)
      from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id
    ), '[]'::jsonb)
  from cd join conversations c on c.id = cd.conversation_id, b
  where is_crm() or auth.uid() is null;
$$;

create or replace function calendar_stats(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with rows as (select * from chat_days(p_from, p_to)),
  days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d),
  b as (select crm_tz() as z, crm_day_shift() as sh),
  tickets as (
    select ((t.created_at at time zone b.z) + b.sh)::date as day, count(*) as n from tickets t, b
    where t.created_at >= ((p_from::timestamp - b.sh) at time zone b.z) and t.created_at < (((p_to + 1)::timestamp - b.sh) at time zone b.z)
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

create or replace function day_report(p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_crm() then '{}'::jsonb else jsonb_build_object(
    'day', p_day,
    'tickets', (
      select count(*) from tickets t, (select crm_tz() as z, crm_day_shift() as sh) b
      where t.created_at >= ((p_day::timestamp - b.sh) at time zone b.z) and t.created_at < (((p_day + 1)::timestamp - b.sh) at time zone b.z)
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

revoke execute on function crm_day_shift() from public, anon;
grant execute on function crm_day_shift() to authenticated, service_role;

insert into settings (key, value) values ('crm.day_end', '"00:00"'::jsonb) on conflict (key) do nothing;

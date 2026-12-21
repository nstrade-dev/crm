-- Tags that count by message, one by one: any tag (a plain one like "New Leads" too) can be marked on a message
-- and then counts on the day that message came in, instead of on every day the customer chats.
-- A group's "Mark on messages" still turns it on for all its tags (Stage: NDA, Interest).
-- Also: every CRM teammate can edit the Daily report template, not only admins.

alter table tags add column on_messages boolean not null default false;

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
      where ct.contact_id = c.contact_id and not (t.on_messages or coalesce(g.on_messages, false))
        and ct.created_at < (((cd.day + 1)::timestamp - b.sh) at time zone b.z)
      union
      select k.tag_id from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id and k.kind = 'tag'
      union
      -- Given from the customer's profile rather than on a message: it counts on the day of the customer's
      -- last message before it was given (tagged at 00:30 for a 21:50 message: the 21:50 day).
      select ct.tag_id from contact_tags ct join tags t on t.id = ct.tag_id left join tag_groups g on g.id = t.group_id
      where ct.contact_id = c.contact_id and ct.message_id is null and (t.on_messages or coalesce(g.on_messages, false))
        and ((coalesce((
          select max(m.created_at) from messages m join conversations cv on cv.id = m.conversation_id
          where cv.contact_id = ct.contact_id and m.direction = 'in' and m.created_at <= ct.created_at
        ), ct.created_at) at time zone b.z) + b.sh)::date = cd.day
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object('kind', k.kind, 'tag_id', k.tag_id, 'message_id', k.message_id, 'at', k.at, 'by', k.created_by) order by k.at)
      from marks k where k.day = cd.day and k.conversation_id = cd.conversation_id
    ), '[]'::jsonb)
  from cd join conversations c on c.id = cd.conversation_id, b
  where is_crm() or auth.uid() is null;
$$;

-- The Daily report template: the whole CRM team can edit it.
create policy settings_report_template on settings for all to authenticated
  using (key = 'report.template' and is_crm()) with check (key = 'report.template' and is_crm());

-- Tracking: short links for website buttons, ads and bios that open a Telegram chat,
-- count every click, report it to Meta (Pixel + Conversions API) and remember which chat each link started.

create table links (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),   -- the part after /l/
  name text not null,
  target text not null default 'business' check (target in ('business', 'bot')),
  bot_id uuid references bots on delete set null,       -- bot links: which bot (null = the first one)
  message text not null default '',                     -- business links: text waiting in the customer's message box
  screen_id text,                                       -- chatbot screen to open first (null = the first screen)
  meta_event text not null default 'Contact',           -- Meta event sent on each click ('' = none)
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table link_clicks (
  id uuid primary key,                                  -- made in the visitor's browser; doubles as Meta's event id
  link_id uuid not null references links on delete cascade,
  created_at timestamptz not null default now(),
  ip text,
  user_agent text,
  referrer text,
  page_url text,
  utm jsonb not null default '{}'::jsonb,
  fbc text,
  fbp text,
  conversation_id uuid references conversations on delete set null,
  capi_status text not null default 'none' check (capi_status in ('none', 'pending', 'sent', 'failed')),
  lead_status text not null default 'none' check (lead_status in ('none', 'pending', 'sent', 'failed')),
  capi_error text
);
create index link_clicks_link on link_clicks (link_id, created_at);
create index link_clicks_queue on link_clicks (created_at) where capi_status = 'pending' or lead_status = 'pending';

alter table conversations add column link_id uuid references links on delete set null;
create index conversations_link on conversations (link_id, created_at) where link_id is not null;

insert into settings (key, value) values
  ('tracking.business_username', '""'::jsonb),        -- the Telegram Business account customers are sent to
  ('tracking.pixel_id', '""'::jsonb),
  ('tracking.test_code', '""'::jsonb)                 -- Meta "Test events" code while checking the setup
on conflict (key) do nothing;
-- The Conversions API token lives in secrets under 'meta.capi_token'.

-- Called by the public /l/<slug> page (no sign-in). Records the click and says where to send the visitor.
create function open_link(p_click uuid, p_slug text, p_page text, p_referrer text, p_fbc text, p_fbp text, p_utm jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l links;
  h json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip text := trim(split_part(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip', h ->> 'x-forwarded-for', ''), ',', 1));
  pixel text := (select value #>> '{}' from settings where key = 'tracking.pixel_id');
  meta boolean;
  bot_name text;
begin
  select * into l from links where slug = lower(p_slug) and enabled;
  if not found then return null; end if;

  meta := l.meta_event <> '' and coalesce(pixel, '') <> '' and exists (select 1 from secrets where key = 'meta.capi_token');
  insert into link_clicks (id, link_id, ip, user_agent, referrer, page_url, utm, fbc, fbp, capi_status)
  values (p_click, l.id, nullif(ip, ''), left(h ->> 'user-agent', 500), left(p_referrer, 500), left(p_page, 500),
          coalesce(p_utm, '{}'::jsonb), left(p_fbc, 300), left(p_fbp, 300), case when meta then 'pending' else 'none' end)
  on conflict (id) do nothing;   -- a reload of the same page is one click

  if l.target = 'bot' then
    select username into bot_name from bots where (l.bot_id is null or id = l.bot_id) and username is not null order by created_at limit 1;
  end if;

  return jsonb_build_object(
    'target', l.target,
    'username', case when l.target = 'bot' then bot_name else (select value #>> '{}' from settings where key = 'tracking.business_username') end,
    'message', l.message,
    'pixel_id', coalesce(pixel, ''),
    'event', l.meta_event
  );
end $$;

-- Numbers for the Tracking pages: per link and per day.
create function link_stats(days int default 30) returns jsonb
language sql stable security definer set search_path = public as $$
  with range as (select (current_date - (days - 1))::timestamptz as since),
  clicks as (select c.* from link_clicks c, range r where c.created_at >= r.since),
  chats as (select v.* from conversations v, range r where v.link_id is not null and v.created_at >= r.since),
  per_day as (
    select d::date as day,
      (select count(*) from clicks where created_at::date = d::date) as clicks,
      (select count(*) from chats where created_at::date = d::date) as chats
    from generate_series((select since from range), current_date, interval '1 day') d
  ),
  per_link as (
    select l.id,
      (select count(*) from clicks where link_id = l.id) as clicks,
      (select count(distinct coalesce(ip, '') || coalesce(user_agent, '')) from clicks where link_id = l.id) as people,
      (select count(*) from chats where link_id = l.id) as chats,
      (select count(*) from clicks where link_id = l.id and capi_status = 'failed') as failed
    from links l
  ),
  sources as (
    select coalesce(nullif(utm ->> 'utm_source', ''), nullif(split_part(split_part(referrer, '://', 2), '/', 1), ''), 'Direct') as source, count(*) as clicks
    from clicks group by 1 order by 2 desc limit 8
  )
  select case when not is_crm() then '{}'::jsonb else jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'clicks', clicks, 'chats', chats) order by day), '[]'::jsonb) from per_day),
    'links', (select coalesce(jsonb_object_agg(id, jsonb_build_object('clicks', clicks, 'people', people, 'chats', chats, 'failed', failed)), '{}'::jsonb) from per_link),
    'sources', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'clicks', clicks)), '[]'::jsonb) from sources),
    'clicks', (select count(*) from clicks),
    'chats', (select count(*) from chats),
    'meta_sent', (select count(*) from clicks where capi_status = 'sent') + (select count(*) from clicks where lead_status = 'sent'),
    'meta_failed', (select count(*) from clicks where capi_status = 'failed' or lead_status = 'failed'),
    'meta_error', (select capi_error from clicks where capi_error is not null order by created_at desc limit 1)
  ) end;
$$;

alter table links enable row level security;
alter table link_clicks enable row level security;
create policy links_crm on links for all to authenticated using (is_crm()) with check (is_crm());
create policy link_clicks_read on link_clicks for select to authenticated using (is_crm());

grant select, insert, update, delete on links to authenticated;
grant select on link_clicks to authenticated;
grant all on links, link_clicks to service_role;
revoke all on links, link_clicks from anon;

revoke execute on function open_link(uuid, text, text, text, text, text, jsonb) from public;
grant execute on function open_link(uuid, text, text, text, text, text, jsonb) to anon, authenticated, service_role;
revoke execute on function link_stats(int) from public, anon;
grant execute on function link_stats(int) to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table links, link_clicks;
  end if;
end $$;

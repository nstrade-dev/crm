-- Each link can report to its own Meta pixel instead of the default one in Tracking → Setup.
-- The link's Conversions API token is a secret like the others: secrets key 'meta.capi_token:<link id>'.

alter table links add column pixel_id text;      -- null = use the default pixel
alter table links add column test_code text;     -- Meta "Test events" code for this link's own pixel

create or replace function open_link(p_click uuid, p_slug text, p_page text, p_referrer text, p_fbc text, p_fbp text, p_utm jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l links;
  h json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip text := trim(split_part(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip', h ->> 'x-forwarded-for', ''), ',', 1));
  pixel text;
  token_key text;
  meta boolean;
  bot_name text;
begin
  select * into l from links where slug = lower(p_slug) and enabled;
  if not found then return null; end if;

  if coalesce(l.pixel_id, '') <> '' then
    pixel := l.pixel_id;
    token_key := 'meta.capi_token:' || l.id;
  else
    pixel := (select value #>> '{}' from settings where key = 'tracking.pixel_id');
    token_key := 'meta.capi_token';
  end if;

  meta := l.meta_event <> '' and coalesce(pixel, '') <> '' and exists (select 1 from secrets where key = token_key);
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

-- A deleted link takes its own token with it.
create function drop_link_secret() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from secrets where key = 'meta.capi_token:' || old.id;
  return old;
end $$;
create trigger links_drop_secret after delete on links for each row execute function drop_link_secret();
revoke execute on function drop_link_secret() from public, anon, authenticated;

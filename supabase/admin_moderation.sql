
alter table public.galaxy_moderation_reports add column if not exists details text not null default '' check (char_length(details)<=1000);
alter table public.galaxy_moderation_reports enable row level security;
revoke all on public.galaxy_moderation_reports from anon, authenticated;
grant select,insert,update,delete on public.galaxy_moderation_reports to service_role;
create table if not exists public.galaxy_admin_bans (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now()+interval '30 days')
);
create table if not exists public.galaxy_support (
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
  kind text not null check(kind in ('support','bug')),
  message text not null check(char_length(message) between 1 and 2000),
  reply text check(char_length(reply)<=2000),
  status text not null default 'open' check(status in ('open','reviewing','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '90 days')
);
alter table public.galaxy_admin_bans enable row level security;
alter table public.galaxy_support enable row level security;
revoke all on public.galaxy_admin_bans, public.galaxy_support from anon,authenticated;
grant select,insert,update,delete on public.galaxy_admin_bans,public.galaxy_support to service_role;
create index if not exists galaxy_support_owner_idx on public.galaxy_support(owner_hash,created_at desc);
alter table public.galaxy_moderation_reports
 add column if not exists reporter_name text not null default '' check(char_length(reporter_name)<=40),
 add column if not exists target_name text not null default '' check(char_length(target_name)<=40),
 add column if not exists name_source text not null default '' check(name_source in ('','server','reported')),
 add column if not exists description text not null default '' check(char_length(description)<=500),
 add column if not exists evidence jsonb not null default '[]'::jsonb check(jsonb_typeof(evidence)='array' and jsonb_array_length(evidence)<=6 and octet_length(evidence::text)<=12000);
create or replace function public.galaxy_admin_store(p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb; tid uuid; h text; st text; affected int;
begin
 if p_action='report' then
   insert into public.galaxy_moderation_reports(id,channel,reason,details,reported_hmac,expires_at,reporter_name,target_name,name_source,description,evidence)
   values((p_data->>'id')::uuid,p_data->>'channel',p_data->>'reason',coalesce(p_data->>'details',''),p_data->>'hash',now()+interval '30 days',coalesce(p_data->>'reporterName',''),coalesce(p_data->>'targetName',''),coalesce(p_data->>'nameSource',''),coalesce(p_data->>'description',''),coalesce(p_data->'evidence','[]'::jsonb)) on conflict(id) do nothing;
 elsif p_action='overview' then
   delete from public.galaxy_moderation_reports where expires_at<=now();
   delete from public.galaxy_admin_bans where expires_at<=now();
   delete from public.galaxy_support where expires_at<=now();
   return jsonb_build_object(
    'reports',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select * from public.galaxy_moderation_reports order by (status='open') desc, created_at desc limit 200) r),'[]'::jsonb),
    'reportCount',(select count(*) from public.galaxy_moderation_reports where status='open'),
    'accountReports',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select id,reason,details,status,created_at from public.reports order by (status='open') desc, created_at desc limit 200) r),'[]'::jsonb),
    'accountReportCount',(select count(*) from public.reports where status='open'),
    'bans',coalesce((select jsonb_agg(to_jsonb(b)) from public.galaxy_admin_bans b),'[]'::jsonb),
    'support',coalesce((select jsonb_agg(to_jsonb(s)-'owner_hash' order by s.created_at desc) from (select * from public.galaxy_support order by (status='open') desc, created_at desc limit 200) s),'[]'::jsonb),
    'supportCount',(select count(*) from public.galaxy_support where status='open'),
    'accountMessages',(select count(*) from public.admin_messages),
    'accountStats',jsonb_build_object('registered_total',(select count(*) from public.profiles),'registered_male',(select count(*) from public.profiles where gender='male'),'registered_female',(select count(*) from public.profiles where gender='female'),'online_male',(select count(*) from public.user_presence u join public.profiles p on p.id=u.user_id where u.is_online and u.last_seen_at>now()-interval '2 minutes' and p.gender='male'),'online_female',(select count(*) from public.user_presence u join public.profiles p on p.id=u.user_id where u.is_online and u.last_seen_at>now()-interval '2 minutes' and p.gender='female')),
    'profiles',coalesce((select jsonb_agg(to_jsonb(p)) from (select p.id,p.username,p.display_name,p.gender,p.country,p.location_label,p.is_admin,p.created_at,coalesce(u.is_online and u.last_seen_at>now()-interval '2 minutes',false) as is_online from public.profiles p left join public.user_presence u on u.user_id=p.id order by p.created_at desc limit 500) p),'[]'::jsonb));
 elsif p_action='bans' then
   delete from public.galaxy_moderation_reports where expires_at<=now();
   delete from public.galaxy_admin_bans where expires_at<=now();
   delete from public.galaxy_support where expires_at<=now();
   return coalesce((select jsonb_agg(to_jsonb(b)) from public.galaxy_admin_bans b where expires_at>now()),'[]'::jsonb);
 elsif p_action='ban' then
   insert into public.galaxy_admin_bans(address_hash) values(p_data->>'hash') on conflict(address_hash) do update set expires_at=now()+interval '30 days';
 elsif p_action='unban' then
   delete from public.galaxy_admin_bans where address_hash=p_data->>'hash';
 elsif p_action='reportStatus' then
   update public.galaxy_moderation_reports set status=p_data->>'status' where id=(p_data->>'id')::uuid and expires_at>now();
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 elsif p_action='accountReportStatus' then
   update public.reports set status=p_data->>'status',reviewed_at=now() where id=(p_data->>'id')::uuid;
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 elsif p_action='accountMessage' then
   if char_length(coalesce(p_data->>'message','')) not between 1 and 2000 then raise exception 'invalid message'; end if;
   insert into public.admin_messages(recipient_id,message) values((p_data->>'id')::uuid,p_data->>'message');
 elsif p_action='supportNew' then
   h=p_data->>'hash';
   perform pg_advisory_xact_lock(hashtextextended(h,0));
   if (select count(*) from public.galaxy_support where owner_hash=h and created_at>now()-interval '1 hour')>=5 then raise exception 'rate limit'; end if;
   insert into public.galaxy_support(id,owner_hash,kind,message) values((p_data->>'id')::uuid,h,p_data->>'kind',p_data->>'message') on conflict(id) do nothing;
 elsif p_action='supportMine' then
   return coalesce((select jsonb_agg(to_jsonb(s)-'owner_hash' order by s.created_at desc) from (select * from public.galaxy_support where owner_hash=p_data->>'hash' and expires_at>now() order by created_at desc limit 50) s),'[]'::jsonb);
 elsif p_action='supportUpdate' then
   update public.galaxy_support set status=p_data->>'status',reply=case when p_data ? 'reply' then p_data->>'reply' else reply end,updated_at=now() where id=(p_data->>'id')::uuid and expires_at>now();
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 else raise exception 'invalid action';
 end if;
 return '{"ok":true}'::jsonb;
end;
$$;
revoke all on function public.galaxy_admin_store(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_admin_store(text,jsonb) to service_role;

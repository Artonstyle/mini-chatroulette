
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
alter table public.galaxy_moderation_reports
 add column if not exists case_owner_hash text check(case_owner_hash is null or case_owner_hash ~ '^[0-9a-f]{64}$'),
 add column if not exists reporter_ref text check(reporter_ref is null or char_length(reporter_ref)<=64),
 add column if not exists target_ref text check(target_ref is null or char_length(target_ref)<=64),
 add column if not exists target_resolved boolean not null default false,
 add column if not exists case_priority text not null default 'normal' check(case_priority in ('normal','high','urgent')),
 add column if not exists case_note text not null default '' check(char_length(case_note)<=1000),
 add column if not exists case_messages jsonb not null default '[]'::jsonb check(jsonb_typeof(case_messages)='array' and jsonb_array_length(case_messages)<=30 and octet_length(case_messages::text)<=140000),
 add column if not exists case_admin_unread boolean not null default false,
 add column if not exists case_reporter_seen_at timestamptz,
 add column if not exists case_updated_at timestamptz not null default now();
create index if not exists galaxy_case_owner_idx on public.galaxy_moderation_reports(case_owner_hash,created_at desc) where case_owner_hash is not null;
create index if not exists galaxy_case_target_idx on public.galaxy_moderation_reports(channel,target_ref) where target_ref is not null;
alter table public.galaxy_moderation_reports add column if not exists target_snapshot jsonb not null default '{}'::jsonb, add column if not exists case_actions jsonb not null default '[]'::jsonb;
create table if not exists public.galaxy_guest_suspensions (
 guest_id text primary key check(guest_id ~ '^[a-f0-9]{40}$'), expires_at timestamptz not null, reason text not null, target_name text not null, case_id uuid not null);
alter table public.galaxy_guest_suspensions enable row level security;
revoke all on public.galaxy_guest_suspensions from public,anon,authenticated;
grant select,insert,update,delete on public.galaxy_guest_suspensions to service_role;
create table if not exists public.galaxy_guest_warnings (
 id uuid primary key default gen_random_uuid(), guest_id text not null check(guest_id ~ '^[a-f0-9]{40}$'), message text not null, created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '30 days');
alter table public.galaxy_guest_warnings enable row level security;
revoke all on public.galaxy_guest_warnings from public,anon,authenticated;
grant select,insert,update,delete on public.galaxy_guest_warnings to service_role;
create index if not exists galaxy_guest_warnings_id_idx on public.galaxy_guest_warnings(guest_id);
alter table public.galaxy_moderation_reports add column if not exists reporter_snapshot jsonb not null default '{}'::jsonb;
create index if not exists galaxy_case_reporter_idx on public.galaxy_moderation_reports(reporter_ref,case_updated_at desc) where channel='text' and reporter_ref is not null;
CREATE OR REPLACE FUNCTION public.galaxy_admin_store(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result jsonb; tid uuid; h text; st text; affected int; rc public.galaxy_moderation_reports%rowtype; expiry timestamptz; scope text; ref text; act text; why text; mins int;
begin
 if p_action='report' then
   insert into public.galaxy_moderation_reports(id,channel,reason,details,reported_hmac,expires_at,reporter_name,target_name,name_source,description,evidence,case_owner_hash,reporter_ref,target_ref,target_resolved,target_snapshot,reporter_snapshot)
   values((p_data->>'id')::uuid,p_data->>'channel',p_data->>'reason',coalesce(p_data->>'details',''),p_data->>'hash',now()+interval '30 days',coalesce(p_data->>'reporterName',''),coalesce(p_data->>'targetName',''),coalesce(p_data->>'nameSource',''),coalesce(p_data->>'description',''),coalesce(p_data->'evidence','[]'::jsonb),p_data->>'caseOwnerHash',p_data->>'reporterRef',p_data->>'targetRef',coalesce((p_data->>'targetResolved')::boolean,false),coalesce(p_data->'targetSnapshot','{}'::jsonb),coalesce(p_data->'reporterSnapshot','{}'::jsonb)) on conflict(id) do nothing;
 elsif p_action='overview' then
   delete from public.galaxy_moderation_reports where expires_at<=now();
   delete from public.galaxy_admin_bans where expires_at<=now();
   delete from public.galaxy_support where expires_at<=now();
   return jsonb_build_object(
    'reports',coalesce((select jsonb_agg((to_jsonb(r)-'case_owner_hash'-'case_messages'-'case_note')||jsonb_build_object('case_has_mailbox',r.case_owner_hash is not null,'evidence_count',jsonb_array_length(r.evidence),'case_message_count',jsonb_array_length(r.case_messages)) order by r.created_at desc) from (select * from public.galaxy_moderation_reports order by (status='open') desc, created_at desc limit 200) r),'[]'::jsonb),
    'reportCount',(select count(*) from public.galaxy_moderation_reports where status in ('open','reviewed')),
    'accountReports',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select q.id,q.reason,q.details,q.status,q.created_at,coalesce(nullif(a.display_name,''),a.username,'Unbekannt') as reporter_name,coalesce(nullif(b.display_name,''),b.username,'Unbekannt') as target_name from public.reports q left join public.profiles a on a.id=q.reporter_id left join public.profiles b on b.id=q.target_id order by (q.status='open') desc,q.created_at desc limit 200) r),'[]'::jsonb),
    'accountReportCount',(select count(*) from public.reports where status in ('open','reviewing')),
    'guestBans',coalesce((select jsonb_agg(to_jsonb(g)) from public.galaxy_guest_suspensions g where expires_at>now()),'[]'::jsonb),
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
 
 elsif p_action='guestBans' then
   delete from public.galaxy_guest_suspensions where expires_at<=now();
   delete from public.galaxy_guest_warnings where expires_at<=now();
   return coalesce((select jsonb_agg(to_jsonb(g)) from public.galaxy_guest_suspensions g where expires_at>now()),'[]'::jsonb);
 elsif p_action='guestWarnings' then
   return coalesce((select jsonb_agg(to_jsonb(w)) from (select id,message,created_at from public.galaxy_guest_warnings where guest_id=p_data->>'ref' and expires_at>now() order by created_at limit 10) w),'[]'::jsonb);
 elsif p_action='guestWarningAck' then
   delete from public.galaxy_guest_warnings where guest_id=p_data->>'ref' and id=(p_data->>'id')::uuid;
 elsif p_action='guestLift' then
   delete from public.galaxy_guest_suspensions where guest_id=p_data->>'ref';
   update public.galaxy_moderation_reports set case_actions=case_actions||jsonb_build_array(jsonb_build_object('action','lift','at',now(),'scope','text')),case_updated_at=now() where target_ref=p_data->>'ref' and channel='text' and target_resolved and expires_at>now() and jsonb_array_length(case_actions)<50;
 elsif p_action='caseSanction' then
   select * into rc from public.galaxy_moderation_reports where id=(p_data->>'id')::uuid and expires_at>now() for update;
   if not found or not rc.target_resolved then raise exception 'unverified target'; end if;
   if rc.channel='text' and rc.target_ref ~ '^[a-f0-9]{40}$' then scope='text'; ref=rc.target_ref;
   elsif rc.channel='video' and rc.reported_hmac ~ '^[a-f0-9]{64}$' then scope='address'; ref=rc.reported_hmac;
   else raise exception 'no verified target'; end if;
   act=p_data->>'action'; why=trim(coalesce(p_data->>'reason',''));
   if jsonb_array_length(rc.case_actions)>=50 then raise exception 'action limit'; end if;
   if act='suspend' then
     mins=(p_data->>'minutes')::int;
     if mins is null or mins not in (60,1440,10080,43200,129600) or char_length(why) not between 1 and 500 then raise exception 'invalid suspension'; end if;
     expiry=now()+make_interval(mins=>mins);
     if scope='text' then insert into public.galaxy_guest_suspensions values(ref,expiry,why,rc.target_name,rc.id) on conflict(guest_id) do update set expires_at=excluded.expires_at,reason=excluded.reason,target_name=excluded.target_name,case_id=excluded.case_id;
     else insert into public.galaxy_admin_bans(address_hash,expires_at) values(ref,expiry) on conflict(address_hash) do update set expires_at=excluded.expires_at; end if;
   elsif act='lift' then
     if scope='text' then delete from public.galaxy_guest_suspensions where guest_id=ref; else delete from public.galaxy_admin_bans where address_hash=ref; end if;
   elsif act='warn' and scope='text' then
     if char_length(why) not between 1 and 500 or (select count(*) from public.galaxy_guest_warnings where guest_id=ref and expires_at>now())>=10 then raise exception 'invalid warning'; end if;
     insert into public.galaxy_guest_warnings(guest_id,message) values(ref,why);
   else raise exception 'invalid action'; end if;
   update public.galaxy_moderation_reports set case_actions=case_actions||jsonb_build_array(jsonb_build_object('action',act,'at',now(),'scope',scope,'until',expiry,'reason',why)),case_updated_at=now() where id=rc.id;
   return jsonb_build_object('scope',scope,'ref',ref,'expires_at',expiry);
 elsif p_action='caseGet' then
   select (to_jsonb(r)-'case_owner_hash') || jsonb_build_object('case_has_mailbox',r.case_owner_hash is not null,'suspended_until',case when r.channel='text' then (select expires_at from public.galaxy_guest_suspensions where guest_id=r.target_ref and expires_at>now()) else (select expires_at from public.galaxy_admin_bans where address_hash=r.reported_hmac and expires_at>now()) end,'related_count',case when r.target_ref is not null and r.target_resolved then (select count(*) from public.galaxy_moderation_reports x where x.channel=r.channel and x.target_ref=r.target_ref and x.target_resolved and x.id<>r.id and x.expires_at>now()) else 0 end) into result from public.galaxy_moderation_reports r where r.id=(p_data->>'id')::uuid and r.expires_at>now();
   if result is null then raise exception 'not found'; end if;
   return result;
 elsif p_action='accountCaseGet' then
   select jsonb_build_object('id',r.id,'reason',r.reason,'details',r.details,'status',r.status,'created_at',r.created_at,'reporter_ref',r.reporter_id,'target_ref',r.target_id,'reporter_name',coalesce(nullif(a.display_name,''),a.username,'Unbekannt'),'target_name',coalesce(nullif(b.display_name,''),b.username,'Unbekannt'),'reporter_online',coalesce(u.is_online and u.last_seen_at>now()-interval '2 minutes',false),'target_profile',jsonb_build_object('name',coalesce(nullif(b.display_name,''),b.username),'gender',b.gender,'city',coalesce(b.city,b.location_label),'country',b.country,'age',b.age,'bio',b.bio,'username',b.username,'created_at',b.created_at),'target_online',coalesce(v.is_online and v.last_seen_at>now()-interval '2 minutes',false),'related_count',(select count(*) from public.reports x where x.target_id=r.target_id and x.id<>r.id))
   into result from public.reports r left join public.profiles a on a.id=r.reporter_id left join public.profiles b on b.id=r.target_id left join public.user_presence u on u.user_id=r.reporter_id left join public.user_presence v on v.user_id=r.target_id where r.id=(p_data->>'id')::uuid;
   if result is null then raise exception 'not found'; end if; return result;
 elsif p_action='caseMine' then
   return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select id,channel,reason,status,created_at,expires_at,description,target_name,case_messages,case_reporter_seen_at,case_updated_at from public.galaxy_moderation_reports where case_owner_hash=p_data->>'hash' and expires_at>now() order by created_at desc limit 50) r),'[]'::jsonb);
 elsif p_action='caseUnread' then
   return jsonb_build_object('count',(select count(*) from public.galaxy_moderation_reports r where case_owner_hash=p_data->>'hash' and expires_at>now() and exists(select 1 from jsonb_array_elements(r.case_messages) m where m->>'from'='admin' and (r.case_reporter_seen_at is null or (m->>'at')::timestamptz>r.case_reporter_seen_at))));
 elsif p_action='caseTextMine' then
   return coalesce((select jsonb_agg(to_jsonb(r) order by r.case_updated_at desc) from (select id,reason,status,created_at,expires_at,case_messages,case_reporter_seen_at,case_updated_at from public.galaxy_moderation_reports where channel='text' and reporter_ref=p_data->>'ref' and expires_at>now() order by case_updated_at desc limit 50) r),'[]'::jsonb);
 elsif p_action='caseTextSeen' then
   update public.galaxy_moderation_reports set case_reporter_seen_at=greatest(case_reporter_seen_at,least(now(),(p_data->>'seenAt')::timestamptz)) where id=(p_data->>'id')::uuid and channel='text' and reporter_ref=p_data->>'ref' and expires_at>now();
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 elsif p_action in ('caseReplyAdmin','caseReplyGuest','caseTextReply') then
   if char_length(coalesce(p_data->>'message','')) not between 1 and 1000 then raise exception 'invalid message'; end if;
   update public.galaxy_moderation_reports set
     case_messages=case_messages||jsonb_build_array(jsonb_build_object('from',case when p_action='caseReplyAdmin' then 'admin' else 'reporter' end,'text',p_data->>'message','at',now(),'id',gen_random_uuid())),
     case_admin_unread=case when p_action in ('caseReplyGuest','caseTextReply') then true else case_admin_unread end,
     status=case when p_action in ('caseReplyGuest','caseTextReply') and status in ('dismissed','actioned') then 'open' else status end,
     case_updated_at=now()
   where id=(p_data->>'id')::uuid and expires_at>now() and ((p_action='caseReplyAdmin' and (case_owner_hash is not null or (channel='text' and reporter_ref ~ '^[a-f0-9]{40}$'))) or (p_action='caseReplyGuest' and case_owner_hash is not null and case_owner_hash=p_data->>'hash') or (p_action='caseTextReply' and channel='text' and reporter_ref=p_data->>'ref')) and jsonb_array_length(case_messages)<30
   returning reporter_ref,channel into h,st;
   get diagnostics affected=row_count; if affected=0 then raise exception 'case unavailable or conversation full'; end if;
   if p_action='caseReplyAdmin' then return jsonb_build_object('ok',true,'reporter_ref',h,'channel',st); end if;
 elsif p_action='caseGuestSeen' then
   update public.galaxy_moderation_reports set case_reporter_seen_at=greatest(case_reporter_seen_at,least(now(),(p_data->>'seenAt')::timestamptz)) where id=(p_data->>'id')::uuid and case_owner_hash=p_data->>'hash' and expires_at>now();
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 elsif p_action='caseAdminSeen' then
   update public.galaxy_moderation_reports set case_admin_unread=false where id=(p_data->>'id')::uuid and expires_at>now() and case_updated_at<=(p_data->>'seenAt')::timestamptz;
 elsif p_action='caseNote' then
   update public.galaxy_moderation_reports set case_note=coalesce(p_data->>'note',''),case_priority=p_data->>'priority',case_updated_at=now() where id=(p_data->>'id')::uuid and expires_at>now();
   get diagnostics affected=row_count; if affected=0 then raise exception 'not found'; end if;
 elsif p_action='reportStatus' then
   update public.galaxy_moderation_reports set status=p_data->>'status',case_updated_at=now() where id=(p_data->>'id')::uuid and expires_at>now();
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
$function$
;
revoke execute on function public.galaxy_admin_store(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_admin_store(text,jsonb) to service_role;

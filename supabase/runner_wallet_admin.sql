-- Additive migration: the existing wallet/claim functions and shop remain unchanged.
begin;
create table if not exists public.galaxy_runner_wallet_admin_log (
  request_id uuid primary key,
  player_hash text not null references public.galaxy_runner_wallets(player_hash),
  mode text not null check (mode in ('add','subtract','set')),
  amount integer not null check (amount between 0 and 1000000),
  before_balance bigint not null check(before_balance>=0),
  after_balance bigint not null check(after_balance>=0),
  reason text not null check(char_length(reason) between 2 and 200),
  created_at timestamptz not null default now()
);
create index if not exists galaxy_runner_wallet_admin_log_player_idx on public.galaxy_runner_wallet_admin_log(player_hash,created_at desc);
alter table public.galaxy_runner_wallet_admin_log enable row level security;
revoke all on public.galaxy_runner_wallet_admin_log from public,anon,authenticated;
grant select,insert on public.galaxy_runner_wallet_admin_log to service_role;
create or replace function public.galaxy_runner_wallet_admin(p_action text,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h text:=coalesce(p_data->>'player','');
 q text:=coalesce(p_data->>'q','');
 today date:=(now() at time zone 'Europe/Berlin')::date;
 off integer:=coalesce((p_data->>'offset')::integer,0);
 w public.galaxy_runner_wallets%rowtype;
 previous public.galaxy_runner_wallet_admin_log%rowtype;
 rid uuid;
 op text:=p_data->>'mode';
 n integer;
 expected_balance bigint;
 next_balance bigint;
 why text:=trim(coalesce(p_data->>'reason',''));
 result jsonb;
begin
 if p_action='list' then
   if q !~ '^[0-9a-f]{0,64}$' or off<0 or off>100000 then raise exception 'invalid filter';end if;
   select jsonb_build_object('count',count(*),'totalBalance',coalesce(sum(balance),0),
     'earnedToday',coalesce(sum(case when reward_day=today then earned_today else 0 end),0))
     into result from public.galaxy_runner_wallets;
   return result || jsonb_build_object(
      'matched',(select count(*) from public.galaxy_runner_wallets where player_hash like q||'%'),
      'rows',coalesce((select jsonb_agg(to_jsonb(t) order by t.player_hash) from
          (select player_hash,balance,case when reward_day=today then earned_today else 0 end as earned_today
             from public.galaxy_runner_wallets where player_hash like q||'%' order by player_hash offset off limit 50)t),'[]'::jsonb));
 elsif p_action='history' then
   if h !~ '^[0-9a-f]{64}$' then raise exception 'invalid player';end if;
   return jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from
     (select mode,amount,before_balance,after_balance,reason,created_at from public.galaxy_runner_wallet_admin_log
       where player_hash=h order by created_at desc limit 30)t),'[]'::jsonb));
 elsif p_action='adjust' then
   if h !~ '^[0-9a-f]{64}$' or coalesce(op,'') not in ('add','subtract','set') or
       char_length(why) not between 2 and 200 or coalesce(p_data->>'amount','') !~ '^[0-9]{1,7}$' or
       coalesce(p_data->>'expectedBalance','') !~ '^[0-9]{1,16}$' then raise exception 'invalid adjustment'; end if;
   n:=(p_data->>'amount')::integer;
   expected_balance:=(p_data->>'expectedBalance')::bigint;
   rid:=(p_data->>'requestId')::uuid;
   if rid is null or n>1000000 or (n=0 and op<>'set') then raise exception 'invalid adjustment';end if;
   -- Serialize identical requests and lock the wallet, as the reward and shop RPCs do.
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(rid::text,0));
   select * into previous from public.galaxy_runner_wallet_admin_log where request_id=rid;
   if found then
     if previous.player_hash<>h or previous.mode<>op or previous.amount<>n or previous.before_balance<>expected_balance or previous.reason<>why then raise exception 'request mismatch';end if;
     return jsonb_build_object('ok',true,'balance',previous.after_balance,'repeated',true);
   end if;
   insert into public.galaxy_runner_wallets(player_hash) values(h) on conflict do nothing;
   select * into w from public.galaxy_runner_wallets where player_hash=h for update;
   if w.balance<>expected_balance then return jsonb_build_object('ok',false,'error','balance_changed','balance',w.balance);end if;
   next_balance:=case op when 'add' then w.balance+n when 'subtract' then w.balance-n else n end;
   if next_balance<0 then return jsonb_build_object('ok',false,'error','negative_balance','balance',w.balance);end if;
   if next_balance>9007199254740991 then raise exception 'balance limit';end if;
   update public.galaxy_runner_wallets set balance=next_balance where player_hash=h;
   insert into public.galaxy_runner_wallet_admin_log(request_id,player_hash,mode,amount,before_balance,after_balance,reason)
     values(rid,h,op,n,w.balance,next_balance,why);
   return jsonb_build_object('ok',true,'balance',next_balance);
 end if;
 raise exception 'invalid action';
end
$$;
revoke all on function public.galaxy_runner_wallet_admin(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_runner_wallet_admin(text,jsonb) to service_role;
commit;

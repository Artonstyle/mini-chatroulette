create table public.galaxy_runner_wallets (
 player_hash text primary key check(player_hash ~ '^[0-9a-f]{64}$'),
 balance bigint not null default 0 check(balance>=0),
 reward_day date not null default ((now() at time zone 'Europe/Berlin')::date),
 earned_today integer not null default 0 check(earned_today between 0 and 100)
);
create table public.galaxy_runner_wallet_claims (
 run_id text primary key check(run_id ~ '^[0-9a-f]{48}$'),
 player_hash text not null references public.galaxy_runner_wallets(player_hash) on delete cascade,
 credited integer not null check(credited between 0 and 100),
 claimed_at timestamptz not null default now()
);
create index galaxy_runner_wallet_claims_player_idx on public.galaxy_runner_wallet_claims(player_hash);
alter table public.galaxy_runner_wallets enable row level security;
alter table public.galaxy_runner_wallet_claims enable row level security;
revoke all on public.galaxy_runner_wallets,public.galaxy_runner_wallet_claims from public,anon,authenticated;
grant select,insert,update on public.galaxy_runner_wallets,public.galaxy_runner_wallet_claims to service_role;
create function public.galaxy_runner_wallet(p_action text,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h text:=p_data->>'player';
 rid text:=p_data->>'run';
 today date:=(now() at time zone 'Europe/Berlin')::date;
 wallet public.galaxy_runner_wallets%rowtype;
 existing public.galaxy_runner_wallet_claims%rowtype;
 reward integer; raw integer; credit integer;
begin
 if coalesce(h,'') !~ '^[0-9a-f]{64}$' then raise exception 'invalid player'; end if;
 if p_action='balance' then
   select * into wallet from public.galaxy_runner_wallets where player_hash=h;
   return jsonb_build_object('balance',coalesce(wallet.balance,0),'today',case when wallet.reward_day=today then wallet.earned_today else 0 end);
 elsif p_action='claim' then
   reward:=(p_data->>'reward')::integer;raw:=(p_data->>'crystals')::integer;
   if coalesce(rid,'') !~ '^[0-9a-f]{48}$' or raw is null or raw<20 or reward is null or reward<>least(100,raw/5) then raise exception 'invalid claim';end if;
   insert into public.galaxy_runner_wallets(player_hash) values(h) on conflict do nothing;
   select * into wallet from public.galaxy_runner_wallets where player_hash=h for update;
   select * into existing from public.galaxy_runner_wallet_claims where run_id=rid;
   if found then
    if existing.player_hash<>h then raise exception 'invalid owner';end if;
    return jsonb_build_object('balance',wallet.balance,'today',case when wallet.reward_day=today then wallet.earned_today else 0 end,'credited',existing.credited);
   end if;
   if wallet.reward_day<>today then wallet.earned_today:=0;end if;
   credit:=least(reward,100-wallet.earned_today);
   insert into public.galaxy_runner_wallet_claims(run_id,player_hash,credited) values(rid,h,credit);
   update public.galaxy_runner_wallets set balance=wallet.balance+credit,reward_day=today,earned_today=wallet.earned_today+credit where player_hash=h
    returning * into wallet;
   return jsonb_build_object('balance',wallet.balance,'today',wallet.earned_today,'credited',credit);
 end if;
 raise exception 'invalid action';
end
$$;
revoke all on function public.galaxy_runner_wallet(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_runner_wallet(text,jsonb) to service_role;

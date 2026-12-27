alter table public.galaxy_runner_wallets drop constraint galaxy_runner_wallets_earned_today_check;
alter table public.galaxy_runner_wallets add constraint galaxy_runner_wallets_earned_today_check check (earned_today between 0 and 250);
create or replace function public.galaxy_runner_wallet(p_action text,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h text:=p_data->>'player';
 rid text:=p_data->>'run';
 today date:=(now() at time zone 'Europe/Berlin')::date;
 wallet public.galaxy_runner_wallets%rowtype;
 existing public.galaxy_runner_wallet_claims%rowtype;
 reward integer; raw integer; credit integer; delta integer; cumulative integer; live boolean:=coalesce(p_data->>'live','false')='true';
begin
 if coalesce(h,'') !~ '^[0-9a-f]{64}$' then raise exception 'invalid player'; end if;
 if p_action='balance' then
   select * into wallet from public.galaxy_runner_wallets where player_hash=h;
   return jsonb_build_object('balance',coalesce(wallet.balance,0),'daily_limit',250,'today',case when wallet.reward_day=today then wallet.earned_today else 0 end);
 elsif p_action='claim' then
   raw:=(p_data->>'crystals')::integer;
   reward:=least(100,raw/50);
   if coalesce(rid,'') !~ '^[0-9a-f]{48}$' or raw is null or raw<20 then raise exception 'invalid claim';end if;
   insert into public.galaxy_runner_wallets(player_hash) values(h) on conflict do nothing;
   select * into wallet from public.galaxy_runner_wallets where player_hash=h for update;
   select * into existing from public.galaxy_runner_wallet_claims where run_id=rid;
   if found then
    if existing.player_hash<>h then raise exception 'invalid owner';end if;
    if not live or existing.claimed_units is null or reward<=existing.claimed_units then
     return jsonb_build_object('balance',wallet.balance,'daily_limit',250,'today',case when wallet.reward_day=today then wallet.earned_today else 0 end,'credited',existing.credited,'processed',coalesce(existing.claimed_units,reward));
    end if;
   end if;
   delta:=reward-coalesce(existing.claimed_units,0);
   if wallet.reward_day<>today then wallet.earned_today:=0;end if;
   credit:=least(delta,250-wallet.earned_today);
   cumulative:=coalesce(existing.credited,0)+credit;
   insert into public.galaxy_runner_wallet_claims(run_id,player_hash,credited,claimed_units) values(rid,h,cumulative,case when live then reward else null end)
     on conflict(run_id) do update set credited=excluded.credited,claimed_units=excluded.claimed_units where public.galaxy_runner_wallet_claims.player_hash=h;
   if not found then raise exception 'invalid owner';end if;
   update public.galaxy_runner_wallets set balance=wallet.balance+credit,reward_day=today,earned_today=wallet.earned_today+credit where player_hash=h
    returning * into wallet;
   return jsonb_build_object('balance',wallet.balance,'daily_limit',250,'today',wallet.earned_today,'credited',cumulative,'processed',reward);
 end if;
 raise exception 'invalid action';
end
$$;
revoke all on function public.galaxy_runner_wallet(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_runner_wallet(text,jsonb) to service_role;

create table public.galaxy_runner_records (
  period text not null check (period in ('day','week','all')),
  period_start date not null,
  player_hash text not null check (player_hash ~ '^[0-9a-f]{64}$'),
  nickname text not null check (char_length(nickname) between 2 and 24),
  score integer not null check (score between 1 and 2000000),
  crystals integer not null check (crystals between 0 and 50000),
  achieved_at timestamptz not null default now(),
  primary key (period,period_start,player_hash)
);
alter table public.galaxy_runner_records enable row level security;
revoke all on public.galaxy_runner_records from public, anon, authenticated;
grant select,insert,update,delete on public.galaxy_runner_records to service_role;
create index galaxy_runner_records_rank_idx on public.galaxy_runner_records(period,period_start,score desc,crystals desc,achieved_at,player_hash);

create function public.galaxy_runner_rank(p_action text,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Berlin')::date;
  monday date := date_trunc('week',today::timestamp)::date;
  p text := p_data->>'period';
  h text := p_data->>'player';
  nick text := p_data->>'nickname';
  d date;
  sc integer;
  cr integer;
  out_data jsonb;
begin
  if coalesce(h,'') !~ '^[0-9a-f]{64}$' then raise exception 'invalid player'; end if;
  if p_action = 'submit' then
    sc := (p_data->>'score')::integer; cr := (p_data->>'crystals')::integer;
    if nick is null or char_length(nick) not between 2 and 24 or sc is null or cr is null
       or sc not between 1 and 2000000 or cr not between 0 and 50000 or sc < cr*25
    then raise exception 'invalid result'; end if;
    insert into public.galaxy_runner_records as old(period,period_start,player_hash,nickname,score,crystals)
    values ('day',today,h,nick,sc,cr),('week',monday,h,nick,sc,cr),('all','2000-01-01',h,nick,sc,cr)
    on conflict (period,period_start,player_hash) do update set
       nickname=excluded.nickname,score=excluded.score,crystals=excluded.crystals,achieved_at=excluded.achieved_at
       where (excluded.score,excluded.crystals) > (old.score,old.crystals);
    update public.galaxy_runner_records set nickname=nick where player_hash=h and nickname<>nick;
    return jsonb_build_object('ok',true);
  elsif p_action = 'delete' then
    delete from public.galaxy_runner_records where player_hash=h;
    return jsonb_build_object('ok',true);
  elsif p_action = 'list' then
    d := case p when 'day' then today when 'week' then monday when 'all' then '2000-01-01'::date else null end;
    if d is null then raise exception 'invalid period'; end if;
    with ranked as (
      select row_number() over(order by score desc,crystals desc,achieved_at,player_hash) as rank,
        nickname,score,crystals, player_hash=h as mine
      from public.galaxy_runner_records
      where period=p and period_start=d
    )
    select jsonb_build_object('top',coalesce(jsonb_agg(to_jsonb(ranked) order by rank) filter(where rank<=100),'[]'::jsonb),
       'me',(jsonb_agg(to_jsonb(ranked)) filter(where mine))->0)
      into out_data from ranked;
    return out_data;
  end if;
  raise exception 'invalid action';
end
$$;
revoke all on function public.galaxy_runner_rank(text,jsonb) from public, anon, authenticated;
grant execute on function public.galaxy_runner_rank(text,jsonb) to service_role;
create index galaxy_runner_records_player_idx on public.galaxy_runner_records(player_hash);

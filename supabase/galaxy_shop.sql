create table public.galaxy_shop_catalog (
 item_id text primary key,
 category text not null check(category in ('frame','theme')),
 title text not null,
 price integer not null check(price>0),
 sort integer not null
);
insert into public.galaxy_shop_catalog values
 ('frame-neon','frame','Neon Orbit',25,1),('frame-solar','frame','Solar Flare',60,2),('frame-eclipse','frame','Eclipse',120,3),
 ('theme-nebula','theme','Violet Nebula',50,4),('theme-emerald','theme','Emerald Horizon',85,5),('theme-royal','theme','Royal Aurora',150,6);
create table public.galaxy_shop_inventory (
 player_hash text not null references public.galaxy_runner_wallets(player_hash) on delete cascade,
 item_id text not null references public.galaxy_shop_catalog(item_id),
 purchased_at timestamptz not null default now(),
 primary key(player_hash,item_id)
);
create table public.galaxy_shop_equipped (
 player_hash text not null references public.galaxy_runner_wallets(player_hash) on delete cascade,
 category text not null check(category in ('frame','theme')),
 item_id text not null,
 primary key(player_hash,category),
 foreign key(player_hash,item_id) references public.galaxy_shop_inventory(player_hash,item_id) on delete cascade
);
alter table public.galaxy_shop_catalog enable row level security;
alter table public.galaxy_shop_inventory enable row level security;
alter table public.galaxy_shop_equipped enable row level security;
revoke all on public.galaxy_shop_catalog,public.galaxy_shop_inventory,public.galaxy_shop_equipped from public,anon,authenticated;
grant select on public.galaxy_shop_catalog to service_role;
grant select,insert,update,delete on public.galaxy_shop_inventory,public.galaxy_shop_equipped to service_role;
create function public.galaxy_shop(p_action text,p_data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h text:=p_data->>'player'; item text:=p_data->>'item'; cat text:=p_data->>'category';
 product public.galaxy_shop_catalog%rowtype;
 funds bigint; outcome text:='ok'; result jsonb;
begin
 if coalesce(h,'') !~ '^[0-9a-f]{64}$' then raise exception 'invalid player'; end if;
 if p_action not in ('state','buy','equip','unequip') then raise exception 'invalid action';end if;
 if p_action in ('buy','equip','unequip') then
   -- All modifications of a wallet serialize on its row.
   select balance into funds from public.galaxy_runner_wallets where player_hash=h for update;
   if funds is null then outcome:='insufficient';
   elsif p_action='unequip' then
     if cat not in ('frame','theme') or cat is null then raise exception 'invalid category';end if;
     delete from public.galaxy_shop_equipped where player_hash=h and category=cat;
   else
     select * into product from public.galaxy_shop_catalog where item_id=item;
     if not found then raise exception 'unknown item';end if;
     if p_action='buy' then
       if exists(select 1 from public.galaxy_shop_inventory where player_hash=h and item_id=item) then outcome:='owned';
       elsif funds<product.price then outcome:='insufficient';
       else
         update public.galaxy_runner_wallets set balance=balance-product.price where player_hash=h;
         insert into public.galaxy_shop_inventory(player_hash,item_id) values(h,item);
         outcome:='purchased';
       end if;
     elsif p_action='equip' then
       if not exists(select 1 from public.galaxy_shop_inventory where player_hash=h and item_id=item) then outcome:='not_owned';
       else insert into public.galaxy_shop_equipped(player_hash,category,item_id) values(h,product.category,item)
            on conflict(player_hash,category) do update set item_id=excluded.item_id;
       end if;
     end if;
   end if;
 end if;
 select jsonb_build_object('outcome',outcome,
 'balance',coalesce((select balance from public.galaxy_runner_wallets where player_hash=h),0),
 'items',coalesce((select jsonb_agg(jsonb_build_object('id',c.item_id,'category',c.category,'title',c.title,'price',c.price,
 'owned',exists(select 1 from public.galaxy_shop_inventory i where i.player_hash=h and i.item_id=c.item_id),
 'equipped',exists(select 1 from public.galaxy_shop_equipped e where e.player_hash=h and e.item_id=c.item_id)) order by c.sort) from public.galaxy_shop_catalog c),'[]'::jsonb),
 'frame',coalesce((select item_id from public.galaxy_shop_equipped where player_hash=h and category='frame'),''),
 'theme',coalesce((select item_id from public.galaxy_shop_equipped where player_hash=h and category='theme'),'')
 ) into result;
 return result;
end
$$;
revoke all on function public.galaxy_shop(text,jsonb) from public,anon,authenticated;
grant execute on function public.galaxy_shop(text,jsonb) to service_role;

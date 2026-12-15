-- L'assistant peut aussi montrer ou masquer le cycle, pour ses points de vente (Régis, 15/12).
create or replace function public.set_week_cycle(p_site smallint, p_monday date, p_show boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_gerant() or (private.is_assistant() and p_site = any (private.my_sites()))) then
    raise exception 'Vous ne pouvez pas choisir l''affichage du cycle pour ce point de vente' using errcode = '42501';
  end if;
  if extract(isodow from p_monday) <> 1 then
    raise exception 'La date doit être un lundi' using errcode = 'P0001';
  end if;
  insert into public.weeks (site_id, monday, hide_cycle) values (p_site, p_monday, not p_show)
  on conflict (site_id, monday) do update set hide_cycle = excluded.hide_cycle;
end $$;

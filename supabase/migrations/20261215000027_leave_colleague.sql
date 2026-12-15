-- Demande hors délai : l'employé nomme le collègue avec qui il s'est arrangé (Régis, 15/12).
alter table public.leave_requests add column colleague_id uuid references public.people (id) on delete set null;

-- Collègues proposés : personnes actives (hors gérant) d'un même point de vente.
create function public.list_colleagues()
returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.people p, public.people me
  where me.id = private.my_person_id() and p.active and p.id <> me.id and p.role <> 'gerant'
    and (p.home_site in (me.home_site, me.second_site) or p.second_site in (me.home_site, me.second_site)
         or p.home_site = any (me.managed_sites) or me.home_site = any (p.managed_sites))
  order by p.full_name
$$;
revoke all on function public.list_colleagues() from public, anon;
grant execute on function public.list_colleagues() to authenticated;

drop function public.request_leave(date, date, text);
create function public.request_leave(p_start date, p_end date, p_comment text, p_colleague uuid default null)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_person_id();
  today date := (now() at time zone 'Europe/Paris')::date;
  r public.leave_requests;
  who text;
begin
  if me is null or private.is_gerant() then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'Dates invalides' using errcode = 'P0001';
  end if;
  if p_start <= today then
    raise exception 'La demande doit porter sur des jours à venir' using errcode = 'P0001';
  end if;
  if p_end - p_start > 62 then
    raise exception 'Deux mois maximum par demande' using errcode = 'P0001';
  end if;
  if p_start < today + 15 then
    if p_colleague is null or not exists (select 1 from public.list_colleagues() c where c.id = p_colleague) then
      raise exception 'Demande hors délai : indiquez le collègue avec qui vous vous êtes arrangé' using errcode = 'P0001';
    end if;
  end if;
  if exists (select 1 from public.leave_requests l where l.person_id = me and l.status in ('en_attente', 'acceptee')
             and l.start_day <= p_end and l.end_day >= p_start) then
    raise exception 'Une demande existe déjà sur ces dates' using errcode = 'P0001';
  end if;
  insert into public.leave_requests (person_id, start_day, end_day, comment, late, colleague_id)
  values (me, p_start, p_end, nullif(btrim(p_comment), ''), p_start < today + 15,
          case when p_start < today + 15 then p_colleague end)
  returning * into r;
  select full_name into who from public.people where id = me;
  perform private.notify_leave(private.leave_deciders(me), me, private.week_of(p_start),
    'Demande de congé',
    who || ' demande un congé ' || private.fr_period(p_start, p_end) || '.'
      || case when r.late then ' Demande hors délai, arrangement avec '
           || coalesce((select full_name from public.people where id = r.colleague_id), 'un collègue') || '.' else '' end
      || coalesce(' Commentaire : ' || r.comment, ''));
  return r;
end $$;
revoke all on function public.request_leave(date, date, text, uuid) from public, anon;
grant execute on function public.request_leave(date, date, text, uuid) to authenticated;

drop function public.list_leaves();
create function public.list_leaves()
returns table (id uuid, person_id uuid, full_name text, start_day date, end_day date, comment text, late boolean,
               status text, colleague_name text, decided_by_name text, decided_at timestamptz, decision_note text, created_at timestamptz,
               mine boolean, can_decide boolean, published boolean)
language sql stable security definer set search_path = '' as $$
  select l.id, l.person_id, p.full_name, l.start_day, l.end_day, l.comment, l.late, l.status,
         c.full_name, d.full_name, l.decided_at, l.decision_note, l.created_at,
         l.person_id = private.my_person_id(),
         l.status = 'en_attente' and private.can_decide_leave(l.person_id),
         exists (select 1 from public.weeks w
                 where w.monday between private.week_of(l.start_day) and private.week_of(l.end_day)
                   and (w.published_at is not null or w.status = 'publiee')
                   and private.attached(l.person_id, w.site_id))
  from public.leave_requests l
  join public.people p on p.id = l.person_id
  left join public.people d on d.id = l.decided_by
  left join public.people c on c.id = l.colleague_id
  where l.person_id = private.my_person_id()
     or private.is_gerant()
     or (cardinality(private.my_sites()) > 0 and private.attached_any(l.person_id, private.my_sites())
         and p.role = 'employe')
  order by (l.status = 'en_attente') desc, l.start_day desc
  limit 300
$$;
revoke all on function public.list_leaves() from public, anon;
grant execute on function public.list_leaves() to authenticated;

-- Congés d'une personne qui travaille sur deux points de vente : seuls le gérant et un
-- assistant qui gère ses deux points de vente peuvent décider. Le responsable d'un seul
-- des deux points de vente ne le peut plus (Régis, 17/12/2026).

-- Tous les points de vente de la personne sont dans cette liste ?
create function private.covers_all(p_person uuid, p_sites smallint[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p
                 where p.id = p_person and p.home_site = any (p_sites)
                   and (p.second_site is null or p.second_site = any (p_sites)))
$$;
revoke all on function private.covers_all(uuid, smallint[]) from public;
grant execute on function private.covers_all(uuid, smallint[]) to authenticated;

create or replace function private.can_decide_leave(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_person <> coalesce(private.my_person_id(), '00000000-0000-0000-0000-000000000000'::uuid) and (
    private.is_gerant()
    or (private.resp_can_write()
        and private.covers_all(p_person, private.my_sites())
        and exists (select 1 from public.people p where p.id = p_person and p.role = 'employe'))
  )
$$;

-- Ceux qui peuvent décider (prévenus de la demande).
create or replace function private.leave_deciders(p_person uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(r.id), '{}') from public.people r
  where r.active and r.id <> p_person and (
    r.role = 'gerant'
    or (r.role = 'responsable' and r.manager_level = 'modification' and private.covers_all(p_person, array[r.home_site]))
    or (r.role = 'assistant' and private.covers_all(p_person, r.managed_sites)))
$$;

-- Tous les responsables et assistants concernés (prévenus du remplacement à prévoir).
create function private.leave_managers(p_person uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(r.id), '{}') from public.people r
  where r.active and r.id <> p_person and (
    r.role = 'gerant'
    or (r.role = 'responsable' and r.manager_level = 'modification' and private.attached(p_person, r.home_site))
    or (r.role = 'assistant' and private.attached_any(p_person, r.managed_sites)))
$$;

create or replace function public.decide_leave(p_id uuid, p_accept boolean, p_note text)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  r public.leave_requests;
  d date;
  who text;
  me_name text;
  note text := nullif(btrim(p_note), '');
  gerants uuid[];
begin
  select * into r from public.leave_requests where id = p_id for update;
  if r is null or not private.can_decide_leave(r.person_id) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if r.status <> 'en_attente' then
    raise exception 'Cette demande a déjà été traitée' using errcode = 'P0001';
  end if;
  if not p_accept and not private.is_gerant() and note is null then
    raise exception 'Indiquez le motif du refus : il sera transmis au gérant' using errcode = 'P0001';
  end if;

  if p_accept then
    -- Congé posé sur chaque jour demandé, à la place des services prévus.
    for d in select generate_series(r.start_day, r.end_day, interval '1 day')::date loop
      delete from public.shifts where person_id = r.person_id and day = d;
      insert into public.shifts (person_id, day, slot, kind) values (r.person_id, d, 1, 'conge');
    end loop;
  end if;

  update public.leave_requests
     set status = case when p_accept then 'acceptee' else 'refusee' end,
         decided_by = private.my_person_id(), decided_at = now(), decision_note = note
   where id = p_id
  returning * into r;

  select full_name into who from public.people where id = r.person_id;
  select full_name into me_name from public.people where id = private.my_person_id();
  -- L'employé.
  perform private.notify_leave(array[r.person_id], r.person_id, private.week_of(r.start_day),
    case when p_accept then 'Congé accepté' else 'Congé refusé' end,
    'Votre demande de congé ' || private.fr_period(r.start_day, r.end_day)
      || case when p_accept then ' est acceptée.' else ' est refusée.' end
      || coalesce(' Message : ' || note, ''));
  -- Le gérant, quand la décision vient du responsable ou de l'assistant.
  if not private.is_gerant() then
    select coalesce(array_agg(id), '{}') into gerants from public.people where role = 'gerant' and active;
    perform private.notify_leave(gerants, r.person_id, private.week_of(r.start_day),
      case when p_accept then 'Congé accepté' else 'Congé refusé' end,
      coalesce(me_name, 'Un responsable') || case when p_accept then ' a accepté' else ' a refusé' end
        || ' le congé de ' || who || ' ' || private.fr_period(r.start_day, r.end_day) || '.'
        || coalesce(' Motif : ' || note, ''));
  end if;
  -- Les responsables et l'assistant concernés : remplacement à prévoir.
  if p_accept then
    perform private.notify_leave(array(select x from unnest(private.leave_managers(r.person_id)) x
                                       join public.people p on p.id = x and p.role <> 'gerant'),
      r.person_id, private.week_of(r.start_day), 'Congé accepté',
      'Congé de ' || who || ' ' || private.fr_period(r.start_day, r.end_day) || ' accepté : pensez au remplacement.');
  end if;
  return r;
end $$;


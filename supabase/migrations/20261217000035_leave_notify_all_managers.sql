-- La demande de congé est aussi signalée au responsable d'un seul des deux points de vente,
-- pour qu'il s'organise avec l'assistant, même s'il ne peut pas décider (Régis, 17/12/2026).
create or replace function public.request_leave(p_start date, p_end date, p_comment text, p_colleague uuid default null)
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
  -- Un collègue du même point de vente a déjà demandé un de ces jours (en attente ou accepté).
  if exists (select 1 from public.leave_requests l join public.people p on p.id = l.person_id, public.people mine
             where mine.id = me and l.person_id <> me and l.status in ('en_attente', 'acceptee')
               and l.start_day <= p_end and l.end_day >= p_start
               and (p.home_site in (mine.home_site, mine.second_site) or p.second_site in (mine.home_site, mine.second_site))) then
    raise exception 'Dates déjà demandées par un collègue. Rapprochez-vous directement de votre responsable.' using errcode = 'P0001';
  end if;
  insert into public.leave_requests (person_id, start_day, end_day, comment, late, colleague_id)
  values (me, p_start, p_end, nullif(btrim(p_comment), ''), p_start < today + 15,
          case when p_start < today + 15 then p_colleague end)
  returning * into r;
  select full_name into who from public.people where id = me;
  perform private.notify_leave(private.leave_managers(me), me, private.week_of(p_start),
    'Demande de congé',
    who || ' demande un congé ' || private.fr_period(p_start, p_end) || '.'
      || case when r.late then ' Demande hors délai, arrangement avec '
           || coalesce((select full_name from public.people where id = r.colleague_id), 'un collègue') || '.' else '' end
      || coalesce(' Commentaire : ' || r.comment, ''));
  return r;
end $$;

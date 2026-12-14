-- Refus par le gérant des modifications en attente (semaine publiée puis modifiée par
-- un responsable ou l'assistant) : le planning revient à la version publiée.
create function public.reject_changes(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
  snap jsonb;
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut refuser des modifications' using errcode = '42501';
  end if;
  select * into w from public.weeks
   where site_id = p_site and monday = p_monday and status = 'soumise' and published_at is not null;
  if w is null then
    raise exception 'Aucune modification à refuser pour cette semaine' using errcode = 'P0001';
  end if;

  -- Copie publiée gardée de côté : effacer les services la modifie (synchronisation du gérant).
  select coalesce(jsonb_agg(to_jsonb(s)), '[]') into snap
    from public.published_shifts s where s.pub_site = p_site and s.day between p_monday and p_monday + 6;

  delete from public.shifts s
   using public.people p
   where p.id = s.person_id and s.day between p_monday and p_monday + 6
     and coalesce(s.site_id, p.home_site) = p_site;

  insert into public.shifts (id, person_id, day, slot, kind, start_time, end_time, site_id)
  select x.id, x.person_id, x.day, x.slot, x.kind, x.start_time, x.end_time, x.site_id
  from jsonb_populate_recordset(null::public.published_shifts, snap) x
  on conflict (id) do update set person_id = excluded.person_id, day = excluded.day, slot = excluded.slot,
    kind = excluded.kind, start_time = excluded.start_time, end_time = excluded.end_time, site_id = excluded.site_id;

  -- Copie publiée remise à l'identique.
  delete from public.published_shifts where pub_site = p_site and day between p_monday and p_monday + 6;
  insert into public.published_shifts
  select * from jsonb_populate_recordset(null::public.published_shifts, snap)
  on conflict (id) do update set person_id = excluded.person_id, day = excluded.day, slot = excluded.slot,
    kind = excluded.kind, start_time = excluded.start_time, end_time = excluded.end_time,
    site_id = excluded.site_id, pub_site = excluded.pub_site;

  -- Rien n'a changé pour les employés : aucun avis.
  update public.notification_events set processed_at = now()
   where processed_at is null and kind = 'modification' and monday = p_monday and p_site = any (site_ids);

  update public.weeks set status = 'publiee', submitted_by = null, submitted_at = null
   where site_id = p_site and monday = p_monday
  returning * into w;
  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'reject', p_site, p_monday);
  return w;
end $$;
revoke all on function public.reject_changes(smallint, date) from public, anon;
grant execute on function public.reject_changes(smallint, date) to authenticated;

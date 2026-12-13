-- Le gérant peut annuler la publication d'une semaine (publiée par erreur) :
-- elle repasse en brouillon, les employés ne la voient plus, et les avis de
-- publication pas encore partis sont retirés.
create function public.unpublish_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut annuler une publication' using errcode = '42501';
  end if;
  update public.weeks
     set status = 'brouillon', published_by = null, published_at = null,
         submitted_by = null, submitted_at = null
   where site_id = p_site and monday = p_monday and status = 'publiee'
  returning * into w;
  if w is null then
    raise exception 'Cette semaine n''est pas publiée' using errcode = 'P0001';
  end if;
  delete from public.outbox o
   using public.notification_events e
   where o.event_id = e.id and o.sent_at is null
     and e.kind = 'publication' and e.monday = p_monday and p_site = any (e.site_ids);
  update public.notification_events set processed_at = now()
   where processed_at is null and kind = 'publication' and monday = p_monday and p_site = any (site_ids);
  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'unpublish', p_site, p_monday);
  return w;
end $$;

revoke all on function public.unpublish_week(smallint, date) from public, anon;
grant execute on function public.unpublish_week(smallint, date) to authenticated;

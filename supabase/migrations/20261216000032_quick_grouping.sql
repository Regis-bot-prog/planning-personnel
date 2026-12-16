-- Regroupement des avis « immédiats » (publication, congés, agenda, soumission) : ils partent
-- 5 minutes après la dernière action pour ce destinataire, en un seul message
-- (Régis, 16/12 : valider 3 semaines ou programmer 4 activités = une seule notification).
-- Les autres (modifications) gardent le délai normal (p_delay, 10 minutes).
drop function public.ready_recipients(interval);
create function public.ready_recipients(p_delay interval, p_quick interval default '5 minutes')
returns table (recipient_id uuid)
language sql stable security definer set search_path = '' as $$
  select o.recipient_id
  from public.outbox o
  where o.sent_at is null
  group by o.recipient_id
  having max(o.created_at) <= now() - case when bool_or(o.immediate) then least(p_quick, p_delay) else p_delay end
$$;
revoke all on function public.ready_recipients(interval, interval) from public, anon, authenticated;
grant execute on function public.ready_recipients(interval, interval) to service_role;

-- Tâche planifiée : chaque minute, la base appelle la fonction « envoi-avis »
-- (uniquement sur Supabase, où pg_cron et pg_net sont disponibles).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;
    perform cron.schedule(
      'envoi-avis',
      '* * * * *',
      $job$ select net.http_post(
              url := 'https://qsisjehcfaeggitrlcgm.supabase.co/functions/v1/envoi-avis',
              headers := '{"Content-Type": "application/json"}'::jsonb,
              body := '{}'::jsonb) $job$
    );
  end if;
end $$;

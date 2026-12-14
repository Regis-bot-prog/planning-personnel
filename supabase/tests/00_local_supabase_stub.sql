-- Simule le minimum de Supabase pour tester en local (rôles et auth.uid()).
-- Ne pas exécuter sur Supabase : ces objets y existent déjà.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- Rôle de connexion utilisé par PostgREST pour l'essai local (scripts/local-stack).
create role authenticator login noinherit;
grant anon, authenticated to authenticator;
-- Table des comptes de connexion (seulement les colonnes utilisées par l'application).
create table auth.users (
  id uuid primary key,
  email text,
  phone text,
  email_confirmed_at timestamptz,
  phone_confirmed_at timestamptz,
  last_sign_in_at timestamptz
);

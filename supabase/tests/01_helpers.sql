-- Petites fonctions d'assertion. Chaque résultat sort en NOTICE "PASS:" ou "FAIL:".
create schema t;
grant usage on schema t to authenticated;

create function t.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond then raise notice 'PASS: %', label; else raise notice 'FAIL: %', label; end if;
end $$;

create function t.eq(got bigint, expected bigint, label text) returns void language plpgsql as $$
begin
  if got is not distinct from expected then raise notice 'PASS: %', label;
  else raise notice 'FAIL: % (obtenu %, attendu %)', label, got, expected; end if;
end $$;

-- Exécute une requête et vérifie qu'elle échoue.
create function t.throws(q text, label text) returns void language plpgsql as $$
begin
  execute q;
  raise notice 'FAIL: % (aucune erreur)', label;
exception when others then
  raise notice 'PASS: % [%]', label, sqlerrm;
end $$;

-- Exécute une requête et vérifie qu'elle réussit.
create function t.lives(q text, label text) returns void language plpgsql as $$
begin
  execute q;
  raise notice 'PASS: %', label;
exception when others then
  raise notice 'FAIL: % [%]', label, sqlerrm;
end $$;

-- Nombre de lignes touchées par un UPDATE/DELETE.
create function t.affected(q text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute q; get diagnostics n = row_count; return n;
end $$;

create function t.count(q text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || q || ') x' into n; return n;
end $$;

-- Se connecter comme un compte (dans la transaction en cours).
create function t.login(auth_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', auth_id::text, true);
  execute 'set local role authenticated';
end $$;

grant execute on all functions in schema t to authenticated;

-- Compte en tant qu'administrateur (pour vérifier des tables non exposées).
create function t.sys_count(q text) returns bigint language plpgsql security definer as $$
declare n bigint;
begin
  execute 'select count(*) from (' || q || ') x' into n; return n;
end $$;
grant execute on function t.sys_count(text) to authenticated;
grant usage on schema t to anon;
grant execute on function t.throws(text, text) to anon;

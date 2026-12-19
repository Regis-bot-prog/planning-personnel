-- Jours de CP comptés pour une semaine complète de congé, choisis par le gérant pour
-- chaque employé (Régis, 19/12/2026). Vide = règle par défaut (≤ 12 h : 3, ≤ 15 h : 4, sinon 5).
alter table public.people add column cp_days smallint check (cp_days between 1 and 6);
grant select (cp_days) on public.people to authenticated;

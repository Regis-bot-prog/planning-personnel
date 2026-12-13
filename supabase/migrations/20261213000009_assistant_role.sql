-- Nouveau rôle « assistant de direction » (dans sa propre migration : une valeur
-- d'énumération ne peut pas être utilisée dans la transaction qui l'ajoute).
alter type public.app_role add value if not exists 'assistant';

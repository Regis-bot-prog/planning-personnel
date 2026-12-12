-- La fonction serveur « equipe » (clé de service) relie le compte de connexion créé
-- à la fiche de la personne : elle doit pouvoir écrire cette seule colonne.
grant update (auth_user_id) on public.people to service_role;

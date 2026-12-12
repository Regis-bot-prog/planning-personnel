# Planning du personnel

Application web de planning pour 3 points de vente : chaque employé consulte son planning sur son téléphone, le gérant et les responsables autorisés le préparent et le publient.

Plan de réalisation : https://claude.ai/artifact/YPEiUMiwbynNqSoEyNoobr
Prototype d'origine : `docs/prototype-planning.html`

## État

| Étape | État |
|---|---|
| Base de données et règles d'accès | Fait, testé en local (70 tests) |
| Comptes (connexion par lien e-mail / code SMS, écran Équipe et droits) | À faire |
| Planning (écrans, brouillon / soumission / publication, PDF, PWA) | À faire |
| Notifications (push, e-mail, SMS de secours) | À faire |

## Base de données (`supabase/migrations`)

PostgreSQL (Supabase, région UE). Toutes les règles de droits sont appliquées par la base (Row Level Security), pas par l'interface.

- `sites` : les 3 points de vente (noms modifiables par le gérant).
- `people` : employés, responsables et gérant ; point de vente de rattachement, base hebdomadaire, niveau d'accès des responsables (`lecture` / `modification`), actif ou non. E-mail et téléphone ne sont lisibles que par le gérant (fonction `admin_people()`).
- `weeks` : statut d'une semaine par point de vente (`brouillon`, `soumise`, `publiee`).
- `shifts` : services (2 maximum par jour, congé seul dans la journée, pas de chevauchement, passage de minuit accepté).
- `audit_log` : historique automatique de chaque changement (qui, rôle, quand, avant / après), lisible par le gérant.
- `notification_events` : file des avis à envoyer (publication, modification d'une semaine publiée, soumission).

Actions : `save_day(personne, jour, services)`, `submit_week(point, lundi)`, `publish_week(point, lundi)` (gérant seul), `remove_person(personne)` (gérant seul).

Choix par défaut appliqués (questions ouvertes du cahier des charges) : un responsable ne peut pas placer un employé d'un autre point de vente un jour de congé ; la publication se fait par semaine et par point de vente ; un employé voit un service dès que la semaine du point de vente de ce service est publiée (un congé suit son point de rattachement).

Remarque pour l'application : la table `people` a des droits par colonne, il faut donc lister les colonnes voulues (pas de `select *`).

## Tests

```
scripts/test-db.sh
```

Lance un PostgreSQL 16 temporaire, applique les migrations et vérifie les critères d'accès de la section 9 du cahier des charges (employé, responsable en modification, responsable en lecture seule, retrait des droits, gérant, publication, notifications, historique, contrôles d'une journée).

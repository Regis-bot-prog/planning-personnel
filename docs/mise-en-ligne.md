# Mise en ligne

La mise en ligne est automatique : à chaque envoi sur la branche `main`, GitHub Actions
(`.github/workflows/deploy.yml`) teste le code, installe la base et les fonctions sur Supabase,
puis dépose l'application sur l'hébergement OVH. Chaque partie s'exécute seulement si ses
secrets sont renseignés (GitHub > Settings > Secrets and variables > Actions).

| Partie | Secrets (onglet Secrets) | Variables (onglet Variables) |
|---|---|---|
| Base et fonctions Supabase | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | `SUPABASE_PROJECT_REF` (facultatif, projet Paris par défaut) |
| Notifications sur le téléphone | `VAPID_SEED` (longue phrase au hasard) | |
| E-mails (connexion et avis) | `BREVO_API_KEY`, `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY` | `SENDER_EMAIL` (expéditeur validé dans Brevo), `SITE_URL` |
| Application sur OVH | `OVH_FTP_USER`, `OVH_FTP_PASSWORD` | `OVH_FTP_HOST`, `OVH_FTP_DIR` |

Réglages facultatifs : `GROUPING_DELAY_MINUTES` (10 par défaut), `SMS_MONTHLY_LIMIT` (200 par défaut).

Après la première installation : créer la fiche du gérant dans Supabase (Table Editor > people,
rôle `gerant`) puis l'inviter ; ensuite tout se fait depuis l'écran « Équipe et droits ».

# Boucle

App perso de suivi quotidien (web app installable sur iPhone + Safari Mac).

- Front : `index.html`, `app.js`, `style.css`, `sw.js` (statique, GitHub Pages)
- Back : Supabase projet `daily-app` (roydmzpaflqocaaeppmi) — fonction `api` + tables `trackers`, `logs`, `days`, `workouts`, `push_subs`, `config`
- Rappels : pg_cron toutes les heures → la fonction envoie les notifs à 9 h et 21 h (heure de Paris)
- Apple Santé : Raccourci iOS (voir `RACCOURCI_SANTE.md`)
- La clé d'accès est dans `secrets.local.json` (jamais commité)

# Instructions permanentes — Bliss Hôtel

## Toujours déployer avec la CLI Hostinger

Après **chaque instruction** qui modifie l'application, terminer par un déploiement, sans redemander :

1. `npx tsc --noEmit` dans `web/` (ne pas déployer si cela échoue).
2. Commit, puis push sur GitHub.
3. Déploiement avec la CLI Hostinger, et elle seule, depuis `web/` :

```powershell
& "$HOME\hostinger-cli\hostinger.exe" up . --domain blisshotel.io --source upload --message "<résumé>" --yes
```

4. Vérifier que le build est terminé et que https://blisshotel.io répond (le Hostinger Connector peut servir au suivi).

La CLI envoie le dossier `web/` tel qu'il est : vérifier qu'il ne contient pas de travail inachevé d'une autre session avant de déployer.

Ne pas lancer ni prévisualiser l'application en local.

## Exception : données de production

Le build exécute `prisma migrate deploy`. Si une migration ou un script supprime ou réécrit des données de production, le signaler et attendre l'accord avant de déployer.

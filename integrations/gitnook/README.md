# Connexion de Nooki à une instance GitNook

GitNook est exclusivement auto-hébergé. Chaque administrateur déploie cette évolution sur son propre serveur HTTPS. Nooki ne fournit aucune instance et ne connaît aucune adresse par défaut.

## Installer la prise en charge du navigateur

Le fichier [nooki-device-flow.patch](nooki-device-flow.patch) cible le [code source GitNook d69edab](https://github.com/JessicaMalle/gitnook/tree/d69edab5e416489c710889ec291e07a4249a0d3c). Le serveur et son interface doivent être reconstruits ensemble.

Dans une copie de travail propre de GitNook, copie le correctif à la racine, puis exécute les commandes suivantes.

```sh
git apply --check nooki-device-flow.patch
git apply nooki-device-flow.patch
npm --prefix web ci
npm --prefix web run build
cargo test --locked
cargo build --release --locked
```

Si le contrôle échoue, vérifie la version et les changements locaux avant d'intégrer le correctif. Déploie le binaire selon la procédure habituelle de ton instance. Conserve le domaine HTTPS de confiance, les données et la configuration existants. Vérifie que le proxy transmet les routes /api/device/ et ne journalise pas les corps des requêtes ni les en-têtes d'autorisation.

## Vérifier le parcours

1. Vérifie que `GET /api/health` renvoie `service = gitnook` et `device_flow = true`. Sans cette capacité, Nooki recommande une mise à jour et propose un jeton personnel.
2. Dans Nooki, choisis GitNook et indique uniquement l'origine HTTPS. Le navigateur ouvre `/#device` sur ce serveur. Connecte-toi avec ton compte habituel et valide le second facteur si nécessaire.
3. Vérifie l'hôte et le compte, puis saisis le code affiché sur ton propre poste. Refuse les codes envoyés par des tiers. Le code expire au bout de dix minutes et ne peut servir qu'une fois.
4. Utilise deux comptes de test dont un seul a accès à un dépôt privé. Vérifie la liste et le clonage par URL directe pour les deux comptes. Un visiteur anonyme et le compte sans accès doivent être refusés. Les dépôts publics restent publics.
5. Révoque « Nooki Desktop » dans les paramètres de GitNook. Une nouvelle opération sur le dépôt privé doit demander une reconnexion. Les copies déjà clonées restent sur le disque.

## Portée et exploitation

Le serveur émet un jeton personnel révocable de 90 jours avec les droits du compte qui a donné son accord, y compris les opérations d'écriture autorisées par GitNook. Une déconnexion locale supprime l'accès enregistré dans Nooki. Pour invalider le jeton côté serveur, il faut aussi le révoquer dans GitNook.

Les demandes en cours sont conservées en mémoire dans un processus GitNook, avec un plafond de 256 demandes et un délai de cinq secondes entre consultations. Un redémarrage annule les demandes en attente. En cas de déploiement multiprocessus, prévoir un stockage partagé des demandes avant d'activer le parcours. La base et le format des jetons existants sont inchangés.

---
title: Démarrage rapide
icon: 🚀
status: done
order: 1
tags:
  - setup
  - dev
---

## Prérequis

- **Node.js** 20+ et `npm`
- **Rust** toolchain (`cargo`, `rustc`)
- **Git** CLI installé sur la machine

## Lancer en développement

```bash
npm install
npm run tauri dev
```

## Construire l'application macOS

```bash
npm run tauri build -- --bundles app
```

> [!IMPORTANT]
> Pour connecter ton serveur **GitNook** dans DocNook, génère un **HTTP Access Token** (`gnp_...`) depuis les paramètres de GitNook puis renseigne l'URL et le token dans **Réglages → GitNook**.

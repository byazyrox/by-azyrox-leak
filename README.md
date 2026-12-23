# By Azyrox Leak

Hub de ressources FiveM 100 % gratuites : packs graphiques, replaces, citizens, sons, scripts et véhicules.

Site statique sombre, responsive et entièrement en français, sans framework ni étape de build.

## Fonctionnalités

- Catalogue public dynamique avec catégories, filtres, tri et recherche instantanée.
- Cartes de ressources avec visuel, catégorie, compteur de téléchargements et téléchargement direct.
- Espace d’administration protégé par mot de passe : statistiques, catégories, publication par fichier local ou lien, image de présentation, suppressions.
- Persistance dans le navigateur via IndexedDB, avec repli localStorage.
- Design adapté aux écrans mobiles et aux ordinateurs.

## Structure

- `index.html` — application publique et interface d’administration.
- `admin.html` — redirection vers l’espace d’administration.
- `css/styles.css` — thème et mise en page responsive.
- `js/store.js` — données, persistance et visuels générés.
- `js/app.js` — interface, routage, recherche, téléchargements et administration.
- `assets/` — favicon, bannières de catégories et fichiers de démonstration.

## Utilisation

Le site est directement exploitable depuis un hébergement statique. Pour le lancer localement, servir le dossier avec n’importe quel serveur de fichiers statiques, puis ouvrir `index.html`.

L’espace d’administration est accessible depuis le bouton « Admin » du site ou depuis `admin.html`.

## Données

Les catégories, ressources, compteurs et fichiers ajoutés depuis l’administration sont enregistrés dans le navigateur du visiteur (IndexedDB ou localStorage). Pour partager un catalogue entre tous les visiteurs et tous les appareils, brancher une base de données distante.

## Déploiement

Le site est prêt pour GitHub Pages, sans étape de build. Dans les réglages du dépôt, ouvrir **Settings → Pages**, choisir **Deploy from a branch**, puis la branche **main** et le dossier **/ (root)**, et enregistrer. Le site est ensuite publié à l’adresse `https://byazyrox.github.io/by-azyrox-leak/`.

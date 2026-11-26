# Hypertube

Application web de streaming : recherche de vidéos **libres de droits** (Internet Archive + PeerTube),
téléchargement **BitTorrent côté serveur** et lecture **pendant** le téléchargement, avec conversion
à la volée (mkv, avi…), sous-titres, commentaires et API REST OAuth2.

## Lancement

```sh
make            # crée .env (secrets aléatoires) puis docker compose up --build
```

- Application : http://localhost:8080
- Mailpit (emails de réinitialisation de mot de passe) : http://localhost:8025

Compléter `.env` (jamais commité, cf. `.gitignore`) :

| Variable | Rôle |
|---|---|
| `TMDB_API_KEY` | notes, affiches, casting, genres ([clé gratuite](https://www.themoviedb.org/settings/api)) — **fortement recommandé** |
| `FORTYTWO_CLIENT_ID/SECRET` | connexion 42 (callback : `http://localhost:8080/web/auth/oauth/42/callback`) |
| `GITHUB_…`, `GOOGLE_…`, `DISCORD_…`, `GITLAB_…` | autres stratégies OAuth (même forme de callback) |
| `OPENSUBTITLES_API_KEY` (+ `USERNAME`/`PASSWORD`) | sous-titres OpenSubtitles.com |

Autres commandes : `make down`, `make logs`, `make re`, `make clean` (supprime aussi les volumes),
`make check` (clés du `.env`), `make urls` (adresses réseau), `make doctor` (diagnostic si le site ne répond pas).

### Stockage des films

Les films téléchargés peuvent peser plusieurs Go. À 42, `make` les range automatiquement sur le grand
partage réseau **`/sgoinfre/goinfre/Perso/<login>/hypertube-media`** (au lieu du petit `/goinfre`) :
films, sous-titres, affiches en cache et avatars. La base de données reste dans un volume Docker.
Sans `/sgoinfre`, un volume Docker est utilisé. Autre dossier : `make MEDIA_DIR=/chemin`.

⚠️ Toujours lancer le projet avec `make` (et non `docker compose` directement), sinon ce dossier n'est pas utilisé.

### Utilisation à plusieurs (réseau de l'école)

Le site est accessible depuis les autres postes du réseau : `make urls` affiche les adresses
(ex. `http://c1r4p12.42lehavre.fr:8080`). Tout le monde partage alors le même serveur : mêmes films,
mêmes commentaires, mêmes Hypertube Awards, et les films ajoutés par un membre (magnet / `.torrent`)
apparaissent pour tous dans « Ajoutés par la communauté ».

- Connexion OAuth depuis une adresse réseau : déclarer aussi
  `http://<nom-du-poste>:8080/web/auth/oauth/<provider>/callback` chez chaque fournisseur (42, GitHub…).
  Le serveur n'accepte que les adresses connues de la machine (pas d'empoisonnement des liens de reset).
- Mailpit (emails de réinitialisation) n'est consultable que depuis la machine qui héberge le site.
- Les limites anti-abus comptent les tentatives par compte (tous les clients passent par la même IP Docker).

## Architecture

```
nginx (frontend, :8080) ──┬── /            SPA React (Vite)
                          ├── /web/*       API de l'application (session cookie httpOnly)
                          ├── /api/*       API REST publique (OAuth2 Bearer)
                          └── /media/*     avatars + proxy d'images
backend Node.js/Express ── PostgreSQL
   └── moteur BitTorrent maison + ffmpeg/ffprobe
```

### Moteur BitTorrent (`backend/src/torrent/`) — écrit à la main

Aucune librairie « torrent → flux vidéo » (webtorrent, peerflix, torrent-stream… interdites) :

| Fichier | Contenu |
|---|---|
| `bencode.js` | encodage/décodage bencode (BEP 3) |
| `metainfo.js` | `.torrent`, liens magnet (hex et base32), info-hash |
| `tracker.js` | trackers HTTP (compact) et UDP (BEP 15) |
| `peer.js` | protocole peer wire (handshake, choke/unchoke, have, bitfield, request/piece), extension protocol (BEP 10), `ut_metadata` (BEP 9) pour récupérer les métadonnées d'un magnet |
| `webseed.js` | web seeds HTTP (BEP 19, utilisés par archive.org et PeerTube) |
| `storage.js` | écriture des seuls fichiers sélectionnés (fichiers creux) |
| `torrent.js` | sélection de pièces orientée streaming (pièces sous la tête de lecture + fenêtre de lecture anticipée, puis début/fin du fichier pour les en-têtes, puis séquentiel), vérification SHA-1 de chaque pièce, endgame, reprise après redémarrage |
| `engine.js` | gestion des téléchargements + nœud DHT partagé (`bittorrent-dht`, découverte de pairs uniquement) |

Le téléchargement tourne en tâche de fond (non bloquant), continue si l'utilisateur quitte la page
et reprend après un redémarrage du serveur.

### Streaming (`backend/src/stream/`)

- `ffprobe` analyse la vidéo dès que les premières pièces sont là.
- **Lecture directe** (mp4/webm en H.264/VP8/VP9/AV1) : requêtes HTTP `Range` servies depuis le torrent,
  qui attendent les pièces nécessaires (le seek fait remonter ces pièces en priorité).
- **Conversion à la volée** (mkv, avi, HEVC…) : `ffmpeg` → MP4 fragmenté H.264/AAC, envoyé en continu.
  Le seek relance ffmpeg à la nouvelle position (`?start=`) ; la piste vidéo est copiée sans réencodage
  quand c'est possible.
- La lecture démarre quand ~45 s de vidéo (selon le débit) sont disponibles sans trou.
- Film entièrement téléchargé → conservé sur le serveur et relu depuis le disque ;
  supprimé s'il n'a pas été regardé depuis un mois (tâche horaire).
- **Bonus résolutions** : 1080p / 720p / 480p / 360p (redimensionnement ffmpeg) depuis le lecteur.

### Sous-titres

Par ordre de priorité : sous-titres **intégrés au fichier vidéo** (pistes texte d'un `.mkv`, extraites avec ffmpeg),
fichiers `.srt/.vtt` présents dans le torrent, sous-titres PeerTube, puis OpenSubtitles.com
(seulement pour les langues absentes du fichier).
L'anglais est toujours récupéré, ainsi que la langue préférée de l'utilisateur si elle diffère
de la langue du film. Tout est converti en WebVTT et sélectionnable dans le lecteur.

- Les autres langues (de, it, pt, ru, ja…) peuvent être demandées depuis le menu du lecteur.
- OpenSubtitles est interrogé avec l'empreinte du fichier (*moviehash*) : les sous-titres réalisés pour
  ce fichier précis, donc synchronisés, sont choisis en priorité.
- Après un seek dans une vidéo convertie, le serveur calcule l'image clé exacte où ffmpeg reprend
  (`/web/stream/:id/seekpoint`) pour que le temps affiché et les sous-titres restent alignés.
- Un réglage ±0,5 s dans le lecteur corrige un éventuel décalage restant.

### Sources (légales uniquement)

1. **Internet Archive** — collection *Feature Films* (domaine public / librement diffusable).
2. **PeerTube** (index Sepia Search) — catégorie *Films*, **licences Creative Commons et domaine public uniquement**.

On peut aussi ajouter un **lien magnet** (bouton « Ajouter un lien magnet » dans la bibliothèque),
par exemple celui de la feuille de correction (*TPB AFK*, sous licence Creative Commons, fichier .mkv).

## Sécurité

- Mots de passe hachés avec **bcrypt** (coût 12) ; politique : 8+ caractères, majuscule, minuscule,
  chiffre, symbole, **aucun mot courant** (même décoré : `Bonjour2024!` est refusé), ni le nom/pseudo.
- **Requêtes SQL paramétrées** partout (`$1, $2…`), aucune concaténation d'entrée utilisateur.
- **XSS** : React échappe tout, aucun `dangerouslySetInnerHTML` ; CSP stricte (`script-src 'self'`).
- **Uploads** : type MIME + taille (5 Mo) + image **décodée et réencodée** par sharp → seul un vrai
  JPEG/PNG/WebP/GIF devient un avatar WebP au nom aléatoire.
- Validation de tous les formulaires côté client **et** serveur (zod).
- Session JWT dans un cookie `httpOnly`, `SameSite=Lax` ; invalidée au changement de mot de passe.
- OAuth : paramètre `state` anti-CSRF ; un compte existant n'est lié qu'à un email **vérifié** par le fournisseur.
- Reset de mot de passe : jeton aléatoire stocké haché, usage unique, 1 h ; réponse identique
  que l'email existe ou non (pas d'énumération).
- Rate limiting sur login / inscription / reset / API ; protection SSRF sur les URLs d'images.
- Secrets uniquement dans `.env` (exclu de git).

Console du navigateur : l'API interne de la SPA (`/web`) répond en HTTP 200 avec `{ ok: false, error }`
pour les erreurs « métier » (mauvais mot de passe, formulaire invalide…), pour qu'aucune erreur réseau
n'apparaisse dans la console. L'API REST publique (`/api`) utilise, elle, les vrais codes HTTP.

## API REST

Documentation interactive : http://localhost:8080/api-docs — spécification OpenAPI : `/api/openapi.json`.

1. Profil → *Accès API* → créer un client (client_id / client_secret).
2. Obtenir un jeton :

```sh
curl -X POST http://localhost:8080/api/oauth/token \
  -d grant_type=client_credentials -d client_id=ID -d client_secret=SECRET
# {"access_token":"…","token_type":"Bearer","expires_in":3600}
```

3. Appeler l'API avec `Authorization: Bearer <token>` :

| Méthode | Route | |
|---|---|---|
| POST | `/api/oauth/token` | client + secret → jeton |
| GET | `/api/users` | id + username de tous les utilisateurs |
| GET | `/api/users/:id` | profil (email seulement pour soi-même) |
| PATCH | `/api/users/:id` | username, email, password, profile_picture_url… (**403** si ce n'est pas soi) |
| GET | `/api/movies` | films de la page d'accueil (public) |
| GET | `/api/movies/:id` | nom, note, année, durée, sous-titres disponibles, nombre de commentaires… (public) |
| GET/POST | `/api/movies/:id/comments` | commentaires d'un film / en poster un |
| GET/POST | `/api/comments` | derniers commentaires / en poster un (`comment`, `movie_id`) |
| GET/PATCH/DELETE | `/api/comments/:id` | lire / modifier / supprimer (auteur seulement) |
| POST | `/api/movies` | *bonus* : ajouter un film par lien magnet |
| DELETE | `/api/movies/:id` | *bonus* : supprimer un film qu'on a ajouté |

Preuves du caractère RESTful : ressources nommées et imbriquées, verbes HTTP, `201 Created` + `Location`,
`204 No Content`, `401` + `WWW-Authenticate`, `403`, `404`, `405` + en-tête `Allow`, `415`, `422`,
représentations JSON avec liens (`links.self`…), API sans état (jeton Bearer), spécification OpenAPI.

## Bonus implémentés

- Stratégies OAuth supplémentaires : GitHub, Google, Discord, GitLab (en plus de 42).
- Choix de la résolution vidéo (conversion ffmpeg).
- Routes API supplémentaires (ajout/suppression de films) + documentation OpenAPI.
- Choix de la **langue audio** quand le fichier a plusieurs pistes (langue préférée de l'utilisateur par défaut).
- Ajout de films par **lien magnet ou fichier `.torrent`**, partagés avec tous les membres.
- Lien magnet libre, reprise de lecture là où on s'était arrêté, page des membres, 3 langues (en/fr/es).
- Casting cliquable : lien vers la page **Wikipédia** de chaque acteur qui en a une (via TMDB + Wikidata).
- Deux directions artistiques : « Obsidian Inferno » (par défaut) et un **mode rétro** film noir
  (bouton « Rétro » : logo bobine, affiches et film en noir et blanc, polices Art déco / machine à écrire, grain de pellicule).
- **Hypertube Awards** (page « Hypertube Awards ») : comme aux César, chaque membre élit un film par catégorie
  (meilleur film, épouvante, comédie, science-fiction, classique, affiche, plaisir coupable) ; palmarès en direct,
  vote aussi depuis la fiche d'un film, choix visibles sur les profils publics.

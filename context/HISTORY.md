# Historique — Prof de guitare perso

> Journal chronologique des sessions et décisions. Le plus récent en haut.

---

## 2026-12-10 — Refonte v2 : "le morceau, c'est le jeu"

### Pourquoi
- Arnaud ne se motivait pas : l'appli était une boîte à outils (routine de 7 blocs séparée du morceau,
  morceau verrouillé derrière les exos, aucun gain dès la 1re séance, auto-validation sans retour).
- Étude web (JustinGuitar, Rocksmith, Guitar Pro, Yousician, recherche sur les adultes) : structure +
  morceaux qu'on aime + sentiment de progresser ; routines rigides et retours négatifs font décrocher.

### Ce qui a été construit (nouveau fichier app/prof.js, onglets Jouer / Morceaux / Progrès)
- **Jouer** : séance guidée ~15 min, un seul bouton. Échauffement 3 min choisi selon la technique de la
  section du jour (bends, legato, accords…), section du jour 8 min, récompense 4 min (jouer d'une traite
  tout ce qu'on sait, avec le groupe, guitare du disque coupée), écran de fin (XP, niveau, semaine).
- **Morceaux** : import de n'importe quel fichier Guitar Pro (stocké en IndexedDB sur l'appareil),
  choix de la piste, découpe automatique en PHRASES musicales (coupées aux silences, aux repères de
  section, max 4 mesures, 2 si très dense). Sections identiques détectées et apprises une seule fois.
  Parcours en carte de niveaux, bouton "Travailler" sur n'importe quelle section.
- **6 paliers par section** (façon riff repeater) : Écoute (100 %, guitare seule) → Décortiquer (50 %,
  40 % en solo) → Propre (70 %) → Presque (85 %, groupe) → À tempo (100 %, sans ta guitare) → Enchaîné
  (avec la section d'avant). Étoiles ★ à 3, ★★ à 5, ★★★ à 6.
- Lecteur de section : boucle, compteur de boucles, décompte, vitesse ±, **accélérateur** (+3 % toutes les
  2 boucles jusqu'à la cible), son Guitare seule / Tout le groupe / Sans ta guitare, clic optionnel.
- Boutons "Je la tiens" / "Pas encore" (baisse de 10 %, message bienveillant, au 3e raté : laisse reposer)
  / "Trop facile" (saute 2 paliers).
- **Progrès** : XP, 10 niveaux (Gratteur du dimanche → Légende du manche), semaine L-D avec objectif
  5/7 (pas de streak punitive), **enregistrements micro** par section avec comparaison avant/après.
- Voix du prof : accueil selon l'historique (1re fois, retour après pause, jour suivant…).
- Anciens onglets gardés : Exercices (ex-Aujourd'hui), Méthode, Partition, Métro. L'ancien onglet
  Morceau (plan écrit à la main) est retiré de la navigation. L'ancienne partition importée est
  reprise automatiquement comme 1er morceau.
- `genererPlan(piste, score, decoupe)` accepte maintenant un score et une découpe imposée.

### Audit de la v1 (fait le jour même, corrigé)
- Découpe fixe 2/4 mesures → 47 sections sur I Need You Tonight, toutes différentes (le jeu de Gibbons
  est fait de fills). Passage à la découpe par phrases : 35 sections plus musicales. Version de plan
  (PLAN_V) pour re-découper les morceaux déjà importés.
- En-tête de partition (titre, accordage) masqué dans la vue section : gain de place sur iPhone.
- Sections nommées "Phrase N" (ou repère du fichier) au lieu de "Riff 7".
- Bouton de lecture remonté au-dessus de la partition (accessible au pouce).
- Conseil de section : tempo d'origine retiré (contredisait la vitesse du palier).
- Étape "Échauffement" n'apparaît cochée que si elle a été faite.
- Sélecteur de fichier sans filtre d'extension (iOS grise souvent les .gpx sinon).
- `navigator.storage.persist()` pour éviter l'effacement des morceaux/enregistrements.

### Refonte visuelle "jeu vidéo coloré" (même jour, choix d'Arnaud : l'interface sombre était triste)
- Thème clair lavande, en-tête dégradé violet/rose/orange, police arrondie (ui-rounded), cartes et
  boutons en relief 3D (style Duolingo), couleurs vives par rôle (vert = valider, bleu = écouter,
  jaune = palier en cours/XP, violet = navigation, orange = jours joués).
- Mascotte **Médi** (un médiator orange en SVG) qui parle dans des bulles et fait la fête en fin de séance.
- Accueil : anneau de progression du morceau + "Ta route" (chemin de niveaux en zigzag, nœud du jour
  "C'EST ICI !", étoiles, chapitres). Le parcours de l'onglet Morceaux utilise le même chemin.
- Confettis + petit jingle à chaque palier validé (plus gros quand une section est acquise et en fin de séance).
- Anciens onglets (Exercices, Méthode, Partition, Métro) adaptés au thème par surcharge CSS en fin de style.css.

### Publication (même jour)
- Publié sur https://arnaudktz.github.io/prof-guitare/ (commits 776abce, puis 2 correctifs).
- **Piège de cache rencontré** : le navigateur a servi la nouvelle page avec l'ancien style.css et
  l'ancien app.js (cache HTTP de GitHub Pages ~10 min). Résultat : mascotte géante, et l'ancienne
  partition reprise avec 0 section, affichée « terminée à 100 % ». Corrigé : fichiers appelés avec
  `?v=N` dans index.html (N = numéro du cache du service worker, à monter ENSEMBLE à chaque
  publication), service worker en `cache: 'no-cache'`, et réanalyse automatique de tout plan vide.
- Vérifié dans Chrome après publication : ta partition de juillet reprise, 35 phrases, aucune erreur.

### Limites connues / pistes suivantes
- Validation déclarative (pas de détection des notes au micro, peu fiable sur guitare saturée).
- Pas encore de version "squelette" d'une section (moins de notes) : seulement la vitesse et le découpage.
- Échauffement puisé dans les 10 blocs de routine ; la Méthode (120 exos) n'est pas encore branchée
  dans la séance.
- Testé dans le navigateur (desktop + gabarit iPhone) avec le vrai fichier I Need You Tonight, pas
  encore sur l'iPhone d'Arnaud (micro, import depuis Fichiers, son).
- Pour publier : commit sur main, monter `?v=` dans index.html ET `CACHE` dans sw.js, puis
  `git subtree push --prefix app origin gh-pages`.

---

## 2026-07-02 (après-midi) — Phase 0 : évaluation

### Bilan de niveau (questionnaire)
- Profil : **lead player orienté riffs/pentatonique**, pas gratteur d'accords.
- Atouts : pentatonique mineure sur plusieurs positions, sens du tempo (batteur).
- Chantiers priorisés : (1) coordination mains/métronome, (2) justesse des bends, (3) vibrato (inexistant),
  (4) alternate picking non chiffré, (5) accords/changements (temps mort net, secondaire).

### Décisions calées
- **Pratique :** 15-20 min/jour, quotidien. Routine compacte, tout au métronome.
- **Guitare quotidienne :** électro-acoustique. Morceau + bends/vibrato sur la Strat.
- **Morceau n°1 :** ZZ Top — I Need You Tonight (slow blues, *Eliminator* 1983). Choisi par Arnaud,
  validé : tempo lent idéal pour installer coordination + bends justes, grille de blues carrée parfaite
  pour roder le moteur chanson. Ne pas viser le photocopiage du solo improvisé de Gibbons ; découpage
  prévu : riff/intro → thème → grille d'accompagnement → chorus de solo simplifié → groove complet.

### Suite
- Phase 1 : MVP PWA (routine du jour + I Need You Tonight décomposé + validation des steps + métronome).

### Phase 1 réalisée dans la foulée (MVP PWA)
- Contenu écrit à la main : `content/routine-quotidienne.md` (routine 5 blocs chiffrée) et
  `content/morceaux/i-need-you-tonight.md` (5 étapes validables). Tonalité alignée : ré mineur.
- PWA construite dans `app/` : `index.html`, `style.css`, `app.js`, `data.js` (contenu embarqué),
  `manifest.webmanifest`, `sw.js` (offline cache-first), `icon.svg`.
- 3 vues : Aujourd'hui (routine + validation blocs + streak), Morceau (5 étapes + barre de progression),
  Métro (Web Audio, accent tous les 4 temps, presets 50-110). Progression en localStorage.
- Serveur de dev : `node app/server.js` (port 8123), config preview dans `.claude/launch.json`.
  Note : python http.server bloqué par le sandbox, d'où le mini serveur Node.
- Vérifié visuellement dans le preview : les 3 vues et la validation fonctionnent.

### Itérations post-MVP (même jour)
- Bande son par exo : bouton « Écouter » qui joue les notes de la tab en Web Audio (synthé, hauteur +
  rythme, bends en glissando, accords en arpège). Service worker passé en network-first (cache v2).
- Retour d'Arnaud : routine de départ trop simple. → Routine v2 : chaque bloc devient une échelle de
  NIVEAUX (paliers, navigation ◀▶, niveau mémorisé en localStorage). 3-4 niveaux par bloc, séquences
  plus longues. Nouveau bloc SHUFFLE blues (feel ternaire → riff boogie → grille 12 mesures) pour enfin
  exploiter l'atout batteur. 6 blocs au total. Audio par niveau.
- Prochain réglage possible : ajouter des niveaux 4-5 sur les blocs où il plafonne, selon son retour.
- Métronome permanent : barre fixe en bas visible sur tous les onglets (play/stop, tempo ±5), + bouton
  "Métro {tempo}" sur chaque exo/étape qui lance le clic au bon tempo sans quitter la tablature. Réglait
  le pb : avant, aller sur l'onglet Métro cachait la séquence à jouer.
- Mode parcours (choix d'Arnaud : déblocage strict, mode jeu) : chaque étape du morceau a des prérequis
  (blocs de routine) et se verrouille tant qu'ils ne sont pas faits + étape précédente validée. Étape
  finale = les 6 blocs. Exos faits mémorisés durablement (localStorage 'routine-acquis', distinct du
  'routine-faits-<date>' quotidien). Chaque étape a aussi une échelle de tempo (lent → à tempo).
  Si le strict le gêne à l'usage, repli prévu vers un guidage souple (non bloquant).

### Mise en ligne (GitHub Pages)
- Repo GitHub public créé : https://github.com/ArnaudKTZ/prof-guitare (compte ArnaudKTZ).
- URL de l'appli : **https://arnaudktz.github.io/prof-guitare/** (https, installable iPhone).
- Méthode de déploiement : **branche `gh-pages`** servie à la racine par Pages (build classique).
  La branche est alimentée depuis le sous-dossier `app/` de `main` via :
  `git subtree push --prefix app origin gh-pages`.
  Donc pour publier une mise à jour : commit sur main, puis rejouer ce subtree push.
- Écarté : le déploiement par GitHub Actions (workflow supprimé) car `actions/deploy-pages`
  restait en timeout (blocage au provisioning du 1er site Pages du compte). La méthode branche est
  plus fiable. `docs/` n'a pas pu servir (déjà pris par PLAN.md).
- Premier build Pages long (provisioning initial du sous-domaine github.io, 10-20 min).

---

## 2026-07-02

### Création du projet
- Projet lancé : un prof de guitare perso pour se remettre à la guitare.
- Profil capté : Arnaud est batteur (fort en rythme/timing), a déjà pris des cours, connaît les
  pentatoniques mineures. Matériel : acoustique, électro-acoustique, Strat. Styles : rock, hard rock,
  blues rock (ZZ Top).
- Concept validé : hybride coach + page. Deux moteurs (exercices quotidiens progressifs +
  décomposition de morceaux en étapes validables jusqu'à 100%), suivi dans une PWA iPhone.
- Dossier scaffoldé sur le bureau (~/Desktop/prof-guitare) : CLAUDE.md, context/, docs/PLAN.md, git init.
- Prochaine étape : ouvrir une session Claude Code dans ce dossier et attaquer la Phase 0 (évaluation
  du niveau réel + choix du premier morceau).

## 2026-12-11 · v13 « La Tournée » (lots 1 et 2)

- **Guidage (lot 1)** : 3 onglets (Aujourd'hui, Morceau, Tournée) + 🧰 boîte à outils (Exercices, Méthode, Partition, Métro). L'accueil devient « Ta leçon du jour » : Médi annonce le programme, 3 étapes chronométrées, un seul gros bouton. « Pas le temps ou envie d'autre chose ? » : mission express 2 min (compte comme jour joué), juste jouer, bosser une partie précise, changer de morceau. Section : une consigne à la fois (coach + bouton qui clignote, bascule sur « Je la tiens » après 2-3 boucles), réglages repliés. Visite guidée en 4 écrans au premier lancement (rejouable depuis Tournée).
- **La Tournée (lot 2)** : le morceau est découpé en chapitres (repères du fichier, sinon 6 sections). Fin de chapitre = **boss** (tout enchaîner à 100 %, guitare coupée). Chapitre suivant débloqué après le boss. Tous les boss battus = **concert final** (morceau entier, sans boucle, applaudissements, affiche PNG téléchargeable). Salles : garage → bar (50 %) → salle de concert (1 morceau fini) → festival (3) → stade (5 + 100 jours). Missions du jour (leçon, palier, enregistrement semaine) +50 XP, série avec 2 jokers/semaine, XP ×2 après 3 jours d'absence.
- Code : nouveau `app/jeu.js` (chargé avant prof.js). ProfAT expose `hooks.boucle` / `hooks.fin` et l'option `boucle:false`.
- Testé dans l'aperçu iPhone (parcours complet section → boss → concert → affiche). Reste à tester sur le vrai iPhone : son, micro, téléchargement de l'affiche.

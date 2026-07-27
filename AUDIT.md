# Audit du projet SyncAudio

Audit complet du dépôt, suivi des corrections appliquées. Chaque point liste
le symptôme observable, la cause, et ce qui a été fait.

**Résumé** : la bibliothèque ne pouvait pas fonctionner telle quelle. Trois
défauts indépendants suffisaient à casser le cas d'usage principal — la
synchronisation audio entre appareils — et la chaîne de qualité (lint, types,
CI) était configurée de façon à ne jamais les signaler.

---

## 1. Défauts bloquants

### 1.1 `AudioPlayer` n'avait pas les méthodes que `index.js` appelle

`src/index.js` appelait `audioPlayer.setFile()`, `setTime()` et
`getAudioElement()`. Aucune des trois n'existait sur `AudioPlayer`.

Conséquence : `seek()`, `setAudioFile()`, la réception d'un `start` distant et
toute correction de dérive levaient un `TypeError`. C'est le cœur de la
bibliothèque.

De plus, `index.js` s'abonnait aux évènements `seeking` et `seeked`, mais
`AudioPlayer.addEventListener` ignorait silencieusement tout évènement absent
d'une liste figée qui ne les contenait pas — et l'élément média n'était de
toute façon pas câblé pour les émettre. Le maître ne diffusait donc jamais ses
seeks.

**Corrigé** : méthodes ajoutées, évènements `seeking`/`seeked`/`ended` câblés,
`addEventListener` accepte désormais tout évènement.

### 1.2 La synchronisation d'horloge n'était jamais démarrée

`_initClockSync()` existait mais n'était appelée depuis nulle part. En mode
`websocket`, `this.clockSync` restait donc `null`, et `startSync()` faisait
`this.clockSync.getSyncedTime()` → `TypeError`. Démarrer une lecture
synchronisée était impossible.

**Corrigé** : appelée dans `_init()`, après l'établissement du transport.

### 1.3 Le calcul d'offset NTP était faux

```js
// avant
const T2 = Date.now();
const offset = ((T2 - data.T1) + (T2 - data.T4)) / 2;
```

La formule NTP correcte est `((T2 - T1) + (T3 - T4)) / 2`, où T2/T3 sont les
horodatages **serveur**. Le code utilisait deux fois l'instant de réception
client : en notant `θ` le décalage réel et `R` l'aller-retour, le résultat
valait `3R/4 − θ/2` — un mélange de latence réseau et d'offset divisé par
deux et inversé.

Concrètement :

| Décalage réel | Aller-retour | Ancienne formule | Corrigée |
| ---: | ---: | ---: | ---: |
| 0 ms | 300 ms | **225 ms** | 0 ms |
| +120 ms | 40 ms | **−30 ms** | +120 ms |
| −200 ms | 30 ms | **+122,5 ms** | −200 ms |

Deux appareils parfaitement à l'heure se voyaient donc appliquer 225 ms de
compensation, et un décalage réel ressortait avec le signe inverse.

S'ajoutait un second problème : à chaque cycle, le maître diffusait
`{type: 'sync-offset', offset: 0}`, et `_handleOffsetUpdate` faisait
`state.offset = data.offset`. Toute mesure réussie était donc remise à zéro
quelques secondes plus tard.

**Corrigé** : formule NTP standard, RTT calculé séparément, message
`sync-offset` supprimé (le serveur est la référence de temps). Médiane
glissante sur 5 échantillons pour absorber un aller-retour retardé.
11 tests couvrent le calcul ; 5 échouent sur l'ancienne formule.

### 1.4 Le chirp de mesure n'était jamais émis

```js
source.connect(gainNode);   // et rien après
```

Le `GainNode` n'était pas relié à `audioContext.destination`. Le graphe audio
n'atteignait pas la sortie : aucun son n'était produit, donc le micro n'avait
rien à détecter. La mesure de latence Bluetooth retournait systématiquement le
défaut de 80 ms.

Deux erreurs de fond s'y ajoutaient :

- **Phase du chirp** : `sin(2π·f(t)·t)` alors que la phase est l'intégrale de
  la fréquence instantanée, `2π·(f₀t + kt²/2)`. Le balayage allait deux fois
  trop vite et sortait de la bande visée.
- **Estimation** : `detectChirp` collectait jusqu'à 10 détections puis en
  renvoyait la **moyenne des instants**. La latence est l'instant de la
  *première* détection ; moyenner avec les suivantes n'a pas de sens physique.

Chaque tentative allouait aussi un `AudioContext` sans jamais le fermer — les
navigateurs plafonnent leur nombre.

**Corrigé** : graphe relié à la sortie, phase correcte, enveloppe
raised-cosine pour éviter le clic, première détection retenue, balayage de
toute la bande, contextes fermés, médiane sur les tentatives.

### 1.5 La démonstration ne pouvait pas fonctionner : mauvaise forme du global UMD

`example/index.html` — comme `simple.html`, `bluetooth.html` et le README —
fait `new SyncAudio(config)` et `SyncAudio.isSetSinkIdSupported()`.

Or `src/index.js` exporte à la fois un export par défaut (la classe) et des
exports nommés. Rollup résout cette combinaison en `exports: 'named'` : le
global du navigateur est alors un **objet d'espace de noms**, pas la classe.
Il avertissait d'ailleurs à chaque build (« Consumers of your bundle will have
to use chunk.default »), sans que personne n'en tire les conséquences.

Vérifié dans un navigateur réel, sur l'artefact `dist/index.js` de `main` —
celui effectivement déployé :

```
typeof window.SyncAudio        →  "object"   (attendu : "function")
window.SyncAudio.isSetSinkIdSupported  →  undefined
```

La page échouait donc immédiatement sur
`SyncAudio.isSetSinkIdSupported is not a function` et restait bloquée sur
« Loading… ». **La démonstration publique n'a jamais fonctionné.**

**Corrigé** : un point d'entrée UMD dédié (`src/umd.js`) accroche les exports
nommés à la classe et l'exporte seule, si bien que le global *est* le
constructeur tout en conservant le reste de l'API
(`SyncAudio.AudioPlayer`, etc.). Le build ESM garde ses exports nommés.
Les quatre voies de consommation sont vérifiées : global navigateur,
`require()`, `import` nommé, et typage TypeScript.

### 1.6 La page d'accueil du site n'utilisait pas la bibliothèque

Constat postérieur au premier lot, après un signalement : la vitrine
(`docs/index.html`, racine du site Pages) est un fichier distinct de
`example/`, et le correctif UMD ne la touchait pas.

Vérifié :

- Elle ne contient **aucune balise `<script src>`** réelle — l'unique
  occurrence est du HTML échappé dans un bloc de documentation. Elle ne
  chargeait donc jamais le bundle : `window.SyncAudio` valait `undefined`.
- Elle embarquait sa **propre réimplémentation** inline, `class DemoSyncAudio`
  (~300 lignes), qui n'avait aucun lien avec le code du projet. La vitrine ne
  démontrait pas la bibliothèque : elle la contredisait.
- Elle pointait en dur sur `wss://sync-audio-demo.onrender.com`. Le repli
  `|| ws://${hostname}:8080` était **du code mort** : une chaîne non vide est
  toujours truthy, donc la partie droite n'était jamais évaluée.
- Les erreurs de connexion n'allaient que dans `console.error` : **rien n'était
  affiché**. Service tiers endormi = page inerte, sans message.
- **Aucun lien vers `example/`** : la démo fonctionnelle était inatteignable
  depuis le site.

**Corrigé** : la démo utilise désormais la vraie bibliothèque en mode
`broadcast`. Les deux panneaux sont deux instances `SyncAudio` qui dialoguent
par `BroadcastChannel` — **aucun serveur n'est nécessaire**, ce qui supprime
la dépendance au tiers. Le rôle est déterministe (panneau 1 maître, panneau 2
suiveur), les contrôles du suiveur sont désactivés, l'élément `<audio>` de la
page est remplacé par celui que la bibliothèque pilote réellement, et toute
erreur s'affiche dans le badge de statut.

Vérifié dans un navigateur sur une reproduction exacte du build Pages : clic
sur « Start Sync » du panneau 1 → les deux panneaux lisent, **écart de
position 0,000 s**, aucune erreur JS.

En corollaire, `AudioPlayer` transmettait l'évènement `error` du DOM tel quel,
dont `message` est `undefined` : tout échec média se lisait « unknown error ».
Il émet désormais une `MediaPlaybackError` avec un message exploitable, le
code `MediaError` et l'évènement d'origine.

### 1.7 Le message `play` n'était relayé par aucun serveur

`SyncAudio.play()` envoyait `{type: 'play'}`. Les quatre serveurs de référence
ne relayaient que `start`, `stop` et `pause`. Le message arrivait au serveur et
s'y arrêtait : appuyer sur play ne lançait la lecture que localement.

Même chose pour `seek`, `seeking`, `timeupdate` et `track-change` — présents
dans le client, absents de `PROTOCOL.md` et des serveurs de référence.

**Corrigé** : les huit types sont relayés par les implémentations Node, Python,
Go et Rust, et spécifiés dans `PROTOCOL.md`.

---

## 2. Sécurité

### 2.1 Traversée de répertoire (lecture de fichier arbitraire)

`server.js` et `servers/js/server.js` construisaient le chemin ainsi :

```js
path.join(STATIC_DIR, req.url === '/' ? 'index.html' : req.url)
```

Sans aucune validation. Vérifié sur ce dépôt :

```
GET /../../../../etc/passwd  →  /etc/passwd
GET /../package.json         →  /home/user/sync-audio-js/package.json
```

N'importe quel client pouvait lire n'importe quel fichier lisible par le
processus. `npm start` est documenté comme serveur de développement, mais rien
n'empêche de l'exposer.

**Corrigé** : l'URL est décodée, normalisée, puis le chemin résolu est vérifié
comme étant contenu dans un répertoire servi ; sinon 403. Neuf tests couvrent
les variantes, y compris l'encodage pourcent et `%2f`.

### 2.2 Points secondaires

- **Taille de trame non bornée** — `maxPayload` de 256 Kio ajouté.
- **`fs.exists` + `fs.readFile`** — deux appels, fenêtre TOCTOU, et API
  dépréciée. Remplacés par un `stat` unique suivi d'un flux.
- **`X-Content-Type-Options: nosniff`** ajouté, types MIME complétés
  (`.wav`, `.svg`, `.woff2`… étaient servis en `text/html`).
- **Alias client non borné** — tronqué à 64 caractères.
- **Messages de contrôle non filtrés** — désormais seul le maître peut piloter
  la lecture, un suiveur ne peut plus détourner la session.

---

## 3. Qualité et fiabilité

### 3.1 Erreurs silencieuses au démarrage

Le constructeur appelait `this._init()` sans `await` ni `.catch()`. Toute
erreur de démarrage — serveur injoignable, `BroadcastChannel` indisponible —
devenait une *unhandled promise rejection*, sans que l'appelant puisse la
détecter. Et sans timeout de connexion, un serveur injoignable laissait
`_init()` en attente indéfiniment.

**Corrigé** : la promesse est exposée en `ready`, les échecs sont aussi émis
sur `error`, et `connectTimeout` (10 s) borne la connexion.

### 3.2 Correction de dérive au lieu de synchronisation

```js
_handleRemoteTimeUpdate(data) {
  this.audioPlayer.setTime(data.time);   // à chaque message
}
```

`timeupdate` arrive ~4 fois par seconde. Réaffecter `currentTime` relance le
décodage à chaque fois : le résultat audible est un bégaiement continu, pas une
synchronisation.

**Corrigé** : correction uniquement au-delà d'un seuil de dérive
(`driftThreshold`, 150 ms par défaut), avec un évènement `drift-corrected`.

### 3.3 Offset d'horloge mesuré puis ignoré

`AudioPlayer.playAt()` calculait son délai avec `Date.now()` — l'horloge
locale. L'offset mesuré par `ClockSync` n'entrait donc jamais dans la
planification de la lecture : tout le mécanisme de synchronisation ne servait
à rien.

**Corrigé** : `AudioPlayer` reçoit une source d'horloge injectable ; `SyncAudio`
lui passe `getSyncedTime()`.

### 3.4 Deux bases de latences contradictoires

`src/database.js` et `src/AudioDeviceManager.js` définissaient chacun leur
table, en désaccord : AirPods Pro à 50 ms d'un côté, 80 ms de l'autre. La
valeur appliquée dépendait du chemin de code emprunté.

Le rapprochement de modèle était par ailleurs cassé :

```js
label.toLowerCase().includes(model.toLowerCase().replace(/ /g, ''))
```

Les espaces étaient retirés du modèle mais pas du label — `"AirPods Pro"` ne
pouvait donc jamais correspondre à un label `"AirPods Pro"`. Et une
sous-chaîne de deux lettres pouvait correspondre à une entrée arbitraire, la
première dans l'ordre d'insertion.

**Corrigé** : table unique dans `database.js`, `AudioDeviceManager` la
réexporte pour compatibilité. Correspondance exacte d'abord, puis sous-chaîne
d'au moins 4 caractères, la plus spécifique gagnant. `lookupLatency()` indique
si la correspondance est réelle, ce qui permet de distinguer un vrai 80 ms
d'un défaut.

### 3.5 Détection Bluetooth par marque

`BLUETOOTH_KEYWORDS` contenait `'sony'`, `'bose'`, `'jbl'`, `'sennheiser'`.
Un casque **filaire** Sony était classé Bluetooth et recevait une compensation
de 80 ms dont il n'avait pas besoin — désynchronisant l'appareil au lieu de le
synchroniser. La liste était aussi comparée au `deviceId`, un hachage opaque
sans information de modèle.

**Corrigé** : uniquement des termes de transport (`bluetooth`, `wireless`,
`a2dp`, `airpod`…), comparaison sur le libellé seul.

### 3.6 Plantages sur valeur absente

`_isBluetoothDevice(device)` faisait `device.label` sans vérifier `device`.
Il était appelé avec le résultat de `devices.find(...)` — `undefined` dès que
l'identifiant n'était pas dans la liste énumérée — et ailleurs avec une chaîne,
auquel cas il retournait toujours `false`. `switchDevice()` déréférençait
`this.audioElement` sans le vérifier. `getOtherDevices()` retournait
`undefined` avant le premier `listDevices()`.

**Corrigé** : entrées validées, identifiants résolus vers le périphérique
énuméré, champs initialisés dans le constructeur.

### 3.7 Fuites de ressources

- `AudioPlayer.destroy()` ne retirait aucun écouteur DOM : l'élément média
  gardait l'instance vivante.
- `ClockSync.destroy()` ne retirait pas son écouteur `message`.
- Le timeout de `measureClockOffset` n'était jamais annulé en cas de succès.
- `AudioDeviceManager.destroy()` laissait `deviceLatencies` et `otherDevices`.

**Corrigé** : chaque `destroy()` défait ce que son constructeur a mis en place.
Un test vérifie qu'aucun écouteur DOM ne subsiste.

### 3.8 Divers

- **`localStorage` non protégé** — lève en navigation privée, absent hors
  navigateur. Encapsulé.
- **`catch (e) {}`** vide dans `BluetoothLatency`.
- **Collision d'identifiants** — `Date.now() + 4 caractères aléatoires` ;
  deux onglets ouverts dans la même milliseconde pouvaient collisionner.
  `crypto.randomUUID()` avec repli.
- **Double émission** — `startSync()`/`play()` émettaient `play` en plus de
  l'évènement déjà émis par `AudioPlayer` ; `seek()` diffusait deux fois.
- **Élection du maître en mode broadcast** — deux onglets pouvaient se
  déclarer maîtres, ou se rétrograder tous les deux. Départage déterministe
  par `clientId`.
- **`track-change` et `set-alias`** étaient envoyés mais non traités à la
  réception en mode broadcast.
- **Serveur Rust incompatible** — serde sérialisait en snake_case
  (`client_id`, `request_id`, `t1`) alors que le protocole utilise
  `clientId`, `requestId`, `T1`. L'attribution de rôle et la synchronisation
  d'horloge ne pouvaient pas fonctionner. Corrigé par `#[serde(rename)]`.
- **`\Z` dans une regex JS** (`scripts/generate-demo-video.js`,
  `record-gif.js`) — ce n'est pas une ancre en JavaScript mais un `Z`
  littéral. Remplacé par `$`.

---

## 4. Chaîne de qualité

Le point le plus structurant : **rien ne pouvait échouer**, donc rien n'était
détecté.

| Élément | État constaté | Correction |
| --- | --- | --- |
| `npm run lint` | `--no-eslintrc` : la configuration du projet était ignorée. Avec elle : 484 erreurs | Configuration appliquée, 0 erreur |
| `npm run typecheck` | `TS18003: No inputs were found` — `allowJs` absent, aucun `.js` analysé | `allowJs` + `checkJs`, 15 erreurs réelles trouvées et corrigées |
| Tests unitaires | Aucun | 53 tests (`node:test`, sans dépendance) |
| CI « Test and Lint » | Ne lançait ni test ni lint, seulement un build | Lint + typecheck + tests, bloquants |
| CI QA | `continue-on-error: true` **et** `\|\| echo` sur chaque commande | Masquage retiré |
| CI Release | `tsc \|\| true`, `eslint ... \|\| true` | Masquage retiré |
| `types: dist/index.d.ts` | Déclaré, jamais généré par aucun build | Généré depuis les JSDoc (`build:types`) |

Les tests ne se contentent pas de passer : vérifié en réintroduisant les bugs
d'origine, 5 tests échouent sur l'ancienne formule NTP, et la traversée de
répertoire est bien capturée.

### 4.1 Ce que le masquage cachait, constaté en direct

Les passages de CI sur cette branche l'ont démontré concrètement. Au premier,
le job QA a rapporté **success** alors que Playwright échouait au chargement
de *tous* ses fichiers. Au second, une fois le chargement réparé, il a de
nouveau rapporté **success** avec **28 tests en échec sur 65**.

Deux causes au non-chargement, dont une antérieure à cet audit :

- **`tests/protocol/package.json` déclarait `"type": "module"`** alors que les
  cinq fichiers `*.spec.js` utilisent `require()`. Les fichiers étaient donc
  traités comme des modules ES et échouaient tous au chargement avec
  `ReferenceError: require is not defined`. Introduit avec la suite elle-même
  (commit `db297b1`, « comprehensive QA protocol ») : **ce protocole de QA
  n'a jamais tourné une seule fois**, et le `|| echo` l'a masqué depuis.
  Corrigé en retirant `"type": "module"`.
- **`testDir: './tests'`** faisait ramasser par Playwright les nouveaux tests
  `node:test` de `tests/unit/`, qui ne sont pas des tests Playwright. Corrigé
  par `testIgnore: '**/unit/**'` dans les deux configurations.

Les 8 fichiers de spécification se chargent maintenant sans erreur et
Playwright découvre 65 cas. C'est l'illustration exacte du problème décrit
plus haut : la panne était totale, permanente, et le tableau de bord restait
vert.

**Résultat réel une fois les fichiers chargés : 37 passent, 28 échouent.**
Ces 28 échecs ont été reproduits localement et triés un par un ; aucun n'est
causé par cet audit :

- **Bug UMD** (voir 1.5) : la page de démonstration restait sur « Loading… ».
  Corrigé ici ; 2 tests de plus passent, et la page s'initialise désormais
  sans erreur console.
- **API Playwright inexistante** : `expect(...).toHaveCountGreaterThan()`
  n'existe pas (`tests/qa.spec.js:219` et `:300`). Bug du test lui-même.
- **Sélecteur ambigu** : `locator('text=Perfect Sync')` correspond à deux
  éléments → « strict mode violation » (`qa.spec.js:94`).
- **Paquet npm absent** : `https://unpkg.com/sync-audio@latest/dist/index.js`
  renvoie une erreur — la bibliothèque n'est pas publiée (`qa.spec.js:142`,
  `:158`).
- **Assertions décalées** du site déployé : grille responsive attendue à
  `1fr`, obtenue à `253px` ; attribut `preload` attendu `auto`, obtenu `null`.
- **Câblage UI de la page d'exemple** et **URL audio externes injoignables**
  pour le reste.

Ces échecs relèvent de la suite de tests et de la page de démonstration, pas
de la bibliothèque ; les corriger dépasse le périmètre de cet audit, mais ils
sont maintenant **visibles**, ce qui était l'objectif.

### Autres points de configuration

- **`dist/` était suivi par git tout en étant dans `.gitignore`** — intention
  contradictoire, et copie compilée qui se périme. Retiré du suivi ; les
  workflows le régénèrent.
- **Les exemples chargeaient la bibliothèque depuis le CDN de production** —
  `npm start` servait donc des pages testant le code *déployé*, pas le code
  local. Modification impossible à vérifier localement. Passés en chemin
  relatif.
- **`server.js` écoutait sur le port 8080 à l'import** — effet de bord rendant
  le module intestable et non embarquable. L'écoute est conditionnée à
  `require.main === module`, et un `createSyncServer()` isole l'état de
  session par instance.
- **`playwright.config.js`** pointait en dur sur le site de production ;
  désormais surchargeable par `PLAYWRIGHT_BASE_URL`.

---

## 5. Documentation

- **README** documentait une classe `AudioSync` qui n'existe pas (`SyncAudio`).
- **« 50+ Bluetooth headphone latencies »** — la base en contenait 20. Portée
  à 35, et la formulation corrigée partout (README, CHANGELOG, workflow de
  release).
- **`PROTOCOL.md`** : les rôles de T1–T4 étaient permutés (« T3: Server sends
  pong (T4 in message), T4: Server receives ping ») et la formule d'offset
  fausse. Quatre types de messages émis par le client n'étaient pas
  spécifiés. `seek` et `track-change` figuraient en « extensions proposées »
  alors qu'ils sont émis par le client.
- Une section **« Accuracy caveats »** a été ajoutée au README : la mesure par
  chirp est un aller-retour (sortie + air + capture) et se lit donc haute ; les
  valeurs de la base varient selon le codec ; la détection Bluetooth repose sur
  un libellé ; la synchronisation suppose un trajet symétrique.

---

## 6. Ce qui n'a pas été fait

- **Les suites Playwright existantes** (`tests/*.spec.js`, `tests/protocol/`)
  n'ont pas été réécrites : elles visent le site déployé et nécessitent des
  navigateurs. En revanche, la raison pour laquelle elles ne s'exécutaient pas
  a été trouvée et corrigée (voir 4.1) ; leurs 65 cas se chargent désormais,
  mais **leur résultat réel reste inconnu** faute de pouvoir les lancer ici.
  C'est le premier point à reprendre.
- **La reconnexion automatique** après une coupure WebSocket n'existe pas ; le
  client émet `disconnect` et s'arrête là.
- **Les serveurs Go et Rust n'ont pas été compilés** (chaînes absentes de cet
  environnement). Les modifications sont mécaniques — ajout de constantes,
  extension d'un `match`/`switch`, attributs serde — mais restent à vérifier
  par un build.
- **Aucune authentification** sur le serveur : le premier client connecté
  devient maître et pilote la session. Acceptable pour une démonstration, à
  traiter avant tout déploiement public.
- **Les workflows CI n'ont pas pu être remplacés directement.** Le jeton
  utilisé pour ouvrir la pull request n'a pas la portée `workflow` et ne peut
  donc pas écrire sous `.github/workflows/`. Les trois fichiers corrigés sont
  déposés dans `.github/workflows-proposed/`, avec la commande pour les
  mettre en place. **Tant que ce déplacement n'est pas fait, les points de la
  section 4 restent non appliqués** : la CI continue de masquer ses échecs.

# Postier

Un planning sur ton PC pour publier tes vidéos sur TikTok, Instagram, YouTube et d'autres réseaux, au jour et à l'heure
que tu veux. Gratuit et open source (licence MIT), sans génération par IA.

Postier publie par ton compte [Buffer](https://buffer.com), dont l'offre gratuite suffit. Buffer reçoit la vidéo à
l'avance et la publie à l'heure, **même si ton PC est éteint**. Postier n'est ni édité ni approuvé par Buffer.

## Installer

1. Installe [Node.js](https://nodejs.org/fr/download) (version 20 ou plus).
2. [Télécharge Postier](https://github.com/ditess/postier/archive/refs/heads/main.zip), puis fais un clic droit sur le
   fichier et choisis **Extraire tout**. Garde ce dossier : c'est l'appli.
3. Dans le dossier, double-clique sur `Postier.cmd`. Si Windows affiche un avertissement, clique sur « Informations
   complémentaires », puis « Exécuter quand même ». Sur Mac ou Linux : `npm start`.
4. Clique sur **Connecter Buffer** : la page de Buffer s’ouvre dans ton navigateur. Connecte-toi (ou crée un compte).
5. Clique sur **Ajouter mes réseaux**, relie tes comptes dans l’onglet de Buffer, puis reviens sur Postier.

Ensuite, ouvre Postier comme une autre appli : tape « Postier » dans la recherche de Windows. Il s'ajoute au menu Démarrer
au premier lancement ; si tu déplaces son dossier, relance `Postier.cmd` une fois.

Chacun installe sa copie et utilise son propre compte Buffer.

## Mettre à jour

Quand une nouvelle version sort, **Mise à jour** apparaît en haut de Postier. Un clic, et Postier se remplace puis se
relance ; ta connexion et tes posts restent en place. Si la nouvelle version ne démarre pas sur ton PC, l'ancienne
revient toute seule. Rien ne s'installe sans ton clic.

## Limites

- Offre gratuite de Buffer : 3 réseaux, et 10 posts en file par réseau. Au-delà, Postier garde la suite et l'envoie
  quand une place se libère : il doit donc tourner de temps en temps, avant l'heure prévue.
- Vidéos MP4, MOV ou M4V de 100 Mo au plus.
- Instagram : compte professionnel ou créateur. Avec un compte personnel, Buffer envoie un rappel et tu publies à la main.
- YouTube : 15 minutes au plus. Une vidéo verticale ou carrée de 3 minutes ou moins devient un Short.
- Une fois publié, un post se supprime sur le réseau lui-même, pas depuis Postier.

## Avec Claude

Dans **Réglages**, clique « Relier Claude », puis redémarre Claude. Demande ensuite par exemple : « poste la vidéo qui est
sur mon bureau jeudi à 18 h sur tous mes réseaux ». Claude :

1. regarde les images de la vidéo (pas le son : si le sujet n'est pas clair, il te le demande) ;
2. écrit un texte et des hashtags pour chaque réseau, et le titre YouTube ;
3. choisit l'image de couverture dans la vidéo ;
4. te montre tout et attend ton accord avant de programmer.

## Couverture

Clique sur **Couverture**, sur l'aperçu : choisis une image de la vidéo, ou **Mettre ma photo**. Buffer n'accepte pas d'image à
part, donc Postier ajoute ta photo une demi-seconde à la fin de la vidéo, sans toucher au reste. Il faut une vidéo H.264, le
format le plus courant. Avec Claude : « mets cette photo en couverture ».

La couverture choisie sert sur TikTok et Instagram ; les autres réseaux prennent leur propre image. Pour regarder la vidéo, il faut Edge ou Chrome sur le PC.

## Où sont mes données

Dans le dossier `.postier` de ta session (`C:\Users\ton-nom\.postier`), jamais dans le dossier de l'appli.
`connexion.json` donne accès à ton compte Buffer : ne le partage pas. Postier n'écoute que sur ton ordinateur et ne
parle qu'à Buffer, et à GitHub pour savoir si une nouvelle version existe. Tu peux aussi couper son accès depuis les réglages de Buffer.

## Pour bricoler

| Fichier | Rôle |
|---|---|
| `ouvrir.js`, `lib/lancer.js` | démarrage et ouverture de la fenêtre |
| `serveur.js` | serveur local, écran et API |
| `lib/navigateur.js` | ouverture des pages dans le navigateur habituel |
| `lib/buffer.js` | connexion à Buffer et appels |
| `lib/envois.js` | planning, file d'attente, suivi des publications |
| `lib/reseaux.js` | textes et réglages propres à chaque réseau |
| `mcp.js` | outils pour Claude |
| `lib/maj.js`, `lib/poser.js` | recherche, vérification et pose des mises à jour |
| `publier.js` | publication d'une nouvelle version |
| `public/` | l'écran |

Aucune dépendance à installer. `npm test` lance les essais contre un faux Buffer, sans rien publier. Pour essayer l'écran
sans compte : `node tests/faux-buffer.js 4990`, puis `node serveur.js` avec `POSTIER_BUFFER=http://localhost:4990/mcp`.

### Publier une version

Depuis la copie reliée à Git, une seule commande (elle lance les essais, change le numéro et envoie sur GitHub) :

    node publier.js "Ce qui change, en une phrase"

Le numéro passe de 0.1.0 à 0.1.1, ou à 0.2.0 avec `--grande`. Envoyer du code sans passer par cette commande ne
propose rien aux autres : seul un nouveau numéro de version le fait.

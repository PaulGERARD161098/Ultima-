# ZOH SHIA : Devis express (plan neutre de réimplantation)

Plan écrit le 12/12/2026, au moment où Devis express est retiré de RénoDevis (décision de Paul, 11/12/2026 : RénoDevis se recentre sur la relance automatique et le suivi des dossiers). Il décrit ce que le code FAISAIT réellement, lu dans le dépôt RénoDevis à l'état du commit d'archive `34e8d860ae97bf844c30fe09c80a437479db1f0c` (tête de `main` avant le retrait). Il ne porte aucune valeur, aucun secret, aucun nom propre. Les chemins dont le nom contient un nom propre s'écrivent `[nom propre]`.

Source de vérité : le code du commit d'archive. Ce plan est une carte, pas une copie. Aucun code n'est recopié ici.

## 1. Ce que fait la techno (le parcours du pro)

Un professionnel décrit un chantier en quelques lignes, tapées ou dictées. Il obtient un devis chiffré, en PDF, prêt à partir.

1. Le pro ouvre l'écran de saisie, réservé aux comptes qui servent un artisan équipé d'une bibliothèque de prix.
2. Le texte part au serveur. Les coordonnées du client en sont retirées avant tout appel à un modèle.
3. Un modèle de compréhension lit le texte face au catalogue de l'artisan : il choisit des RÉFÉRENCES, des quantités, une marque, une puissance. Il ne donne jamais de prix.
4. Le chiffrage est mécanique : le prix d'achat vient des devis distributeurs de la bibliothèque, puis du tarif net du distributeur en second rang ; la marge, la main-d'œuvre et la TVA viennent des règles de l'artisan. Une action donne un résultat.
5. Le serveur contrôle le résultat : postes manquants, fiche technique incomplète, cohérence de l'installation. Un poste manquant bloque le PDF.
6. La préparation est longue : elle s'écrit dans une table de préparations, que l'écran relit. Une veille de l'appareil ne la perd pas.
7. Le pro relit, corrige par une phrase (« ajoute une unité », « remplace »), puis enregistre le devis sous le numéro qu'il saisit. Le devis rejoint la boucle d'envoi et de relance.
8. Il peut retrouver un devis déjà enregistré par le nom du client, le titre ou le numéro, et le reprendre.

## 2. Les mécanismes, par fonction

Tous les chemins sont relatifs à la racine du dépôt RénoDevis, au commit d'archive. Chaque module a, en général, un test voisin `*.test.ts`.

### 2.1 Écran et accès
- `app/vocal/page.tsx`, `app/vocal/actions.ts` : l'écran et ses actions serveur (enregistrer, reprendre).
- `components/VocalDevis.tsx`, `components/AssistantExpress.tsx`, `components/RetrouverDevisExpress.tsx`, `components/ApercuPdfPages.tsx` : saisie, assistant de correction, recherche, aperçu du PDF page par page.
- `lib/accesDevisExpress.ts` : une règle d'accès pour deux écrans, lue sous la session du compte ; toute erreur ferme.
- `lib/vocalEcran.ts` : ce que l'écran affiche à chaque état.

### 2.2 Routes
- `app/api/vocal/preparer/route.ts` : lance une préparation.
- `app/api/vocal/analyser/route.ts` : analyse directe d'un texte.
- `app/api/vocal/retrouver/route.ts` : recherche d'un devis enregistré, en lecture seule.
- `app/api/vocal/anomalie/route.ts` : signalement d'une anomalie par le pro.

### 2.3 Compréhension
- `lib/vocalDevis.ts` : module pur. Prépare la demande au modèle, relit sa réponse, la transforme en demande de travaux. Une seule étape de compréhension.
- `lib/analyseDirecteExpress.ts`, `lib/coordonneesExpress.ts` : analyse directe ; retrait et remise des coordonnées du client.
- `lib/referencesExpress.ts`, `lib/referencesVoisines.ts` : rapprochement d'une référence dictée avec le catalogue (ponctuation, voisines).

### 2.4 Chiffrage
- `lib/vocalChiffrage.ts` : le prix d'achat mécanique. Un produit est un GROUPE (la référence, ses jumeaux de ponctuation, ses équivalences confirmées) ; tout le groupe porte le même prix ; plusieurs prix pour une référence : le plus élevé ; un document sans fournisseur déclaré ne donne aucun prix ; le tarif net du distributeur ne joue qu'en l'absence de prix au premier rang.
- `lib/gamme[nom propre].ts`, `lib/lectureValeursFiche.ts`, `lib/montantsLettresExpress.ts` : gamme, valeurs lues sur les fiches techniques, montants en lettres.
- `lib/syntheseDevisExpress.ts` : synthèse affichée sous le devis.
- Restés dans RénoDevis parce que PARTAGÉS avec l'import et l'envoi : le générateur de PDF, les règles de TVA, la cohérence d'installation, la bibliothèque de produits.

### 2.5 Préparation longue et reprise
- `lib/preparationsDevisExpress.ts` : table des préparations ; une préparation terminée et non expirée (2 h) est lisible par son seul compte ; l'échec s'écrit une seule fois.
- `lib/relancePreparation.ts` : relance automatique d'une préparation après une panne passagère.
- `lib/repriseDevisExpress.ts`, `lib/repriseDevisEnregistre.ts`, `lib/reprisesHistoriques.ts` : reprise après veille, reprise d'un devis enregistré, historique.

### 2.6 Enregistrement vers l'envoi
- `lib/enregistrementDevisExpress.ts` (pur) et `lib/enregistrementDevisExpressServeur.ts` : le devis enregistré est le DERNIER événement de la préparation, calculé par le serveur ; le navigateur n'est jamais cru. L'identifiant se dérive de la préparation : deux appuis visent la même ligne. Un numéro déjà pris monte seul.
- Une preuve signée par le serveur accompagne le devis (`extra.devis_express`). ⚠️ Sa VÉRIFICATION reste dans RénoDevis (`lib/preuveDevisExpress.ts`) : les devis déjà enregistrés doivent rester envoyables.

### 2.7 Recherche
- `lib/rechercheDevisExpress.ts` : pure. Sans accents ni majuscules, un début de mot suffit, une lettre fausse tolérée sur un mot de quatre lettres ou plus ; tous les mots tapés doivent trouver quelque chose.

### 2.8 Pilotage en back-office
- `lib/observationsDevisExpress.ts` : une ligne par devis préparé (ce que le serveur a contrôlé, corrigé ou laissé ouvert), lisible par l'administration seule ; les fragments de coordonnées sont masqués avant écriture.
- `lib/anomaliesExpress.ts` : anomalies signalées.
- `lib/sentinelleDevisExpress.ts` et son cron quotidien : chaque référence de la bibliothèque rejouée dans le vrai chemin de chiffrage ; quatre invariants (écran = devis, total = somme, ordre sans effet, un seul prix).
- `lib/sentinelle[nom propre].ts`, `lib/sentinelle[nom propre]Serveur.ts`, `app/sentinelle-[nom propre]/` et ses deux crons : trois messages au superviseur (a commencé, blocage resté sans suite, bilan du soir).
- `lib/propositionsFiches.ts`, `lib/propositionsFichesServeur.ts`, `lib/propositionsFichesProduction.ts` : une valeur de fiche n'est proposée que si l'extrait figure mot pour mot sur la page citée ; rien n'est écrit sans le clic du superviseur.

### 2.9 Recettes et simulations
- `scripts/recette-vocal.mjs`, `scripts/simulation-devis-express.mts`, `scripts/simulation-combinaisons-express.mts`, `scripts/fixtures/vocal.tsx`.
- Listes de sabotage : `tests/sabotage/devis-express*.json`, `assistant-express.json`, `reprise-express.json`, `retrouver-express.json`.

## 3. Ce que la base porte

- Table des préparations (`rd_preparations_devis_express`) : lisible par le serveur seul, sécurité au niveau des lignes active.
- Table des observations (`rd_observations_devis_express`) : écrite par le serveur, lue par l'administration.
- Bibliothèque de l'artisan (documents distributeurs, catalogues, équivalences) : PARTAGÉE, elle reste en place.
- Clés de battement des sentinelles dans la table d'état.

⚠️ Le retrait du 12/12/2026 ne touche PAS la base : les tables restent, vides de lecteurs. Les supprimer est un lot séparé, sur accord du propriétaire, après contrôle des autres briques qui partagent la base.

## 4. Pour réimplanter

1. Extraire les fichiers du commit d'archive (`git show <commit>:<chemin>`), jamais d'une copie.
2. Rejouer la suite de tests voisine avant toute adaptation.
3. Obtenir du pro : sa bibliothèque de prix (devis distributeurs avec fournisseur déclaré, tarif net daté), ses règles de marge et de main-d'œuvre, ses fiches techniques.
4. Poser le pilotage avant l'ouverture : journal des observations, sentinelle quotidienne, moyen d'arrêt.
5. Clés et modèles : nommer les variables d'environnement à la mise en service ; aucune valeur ici.

## 5. Défauts connus au moment de l'archive

- Une marque écrite pour UNE ligne s'applique à tout le devis (reporté le 12/11/2026).
- Certaines références sans prix d'achat en bibliothèque : le prix est dicté par le pro.
- Le chiffrage dépend de la complétude des fiches techniques : une fiche incomplète bloque le PDF.

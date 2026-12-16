# Relier Apple Santé à Boucle (Raccourci iOS)

Le Raccourci lit tes données du jour dans Santé et les envoie à Boucle. On le crée une fois, puis une automatisation le lance tous les soirs.

L'adresse et la clé se copient depuis l'app : **Réglages → Apple Santé → Voir comment le configurer**.

## 1. Créer le Raccourci « Boucle → Santé »

App **Raccourcis** → **+** → ajoute ces actions dans l'ordre :

**Pas**
1. *Rechercher des échantillons de santé* → Type : **Nombre de pas**, Date de début : **est aujourd'hui**
2. *Calculer des statistiques* → **Somme** des échantillons → renomme la variable `Pas`

**Minutes d'exercice**
3. *Rechercher des échantillons de santé* → Type : **Minutes d'exercice**, Date de début : **est aujourd'hui**
4. *Calculer des statistiques* → **Somme** → `Exercice`

**Énergie active**
5. *Rechercher des échantillons de santé* → Type : **Énergie active**, Date de début : **est aujourd'hui**
6. *Calculer des statistiques* → **Somme** → `Kcal`

**Sommeil (la nuit dernière)**
7. *Rechercher des échantillons de santé* → Type : **Analyse du sommeil**, Date de début : **dans les dernières 18 heures**, Valeur : **n'est pas Au lit** et **n'est pas Éveillé**
8. *Calculer des statistiques* → **Somme** de la **Durée** → règle l'unité sur **minutes** → `Sommeil`

**Poids (facultatif)**
9. *Rechercher des échantillons de santé* → Type : **Poids**, trier par Date de début, **le plus récent d'abord**, Limite : **1**
10. *Obtenir les détails des échantillons de santé* → **Valeur** → `Poids`

**Envoi**
11. *Obtenir le contenu de l'URL*
    - URL : l'adresse copiée depuis l'app
    - Méthode : **POST**
    - En-têtes : `x-key` = la clé copiée depuis l'app
    - Corps de la requête : **JSON**, avec ces champs :
      - `action` (texte) = `health`
      - `steps` (nombre) = `Pas`
      - `exercise_min` (nombre) = `Exercice`
      - `active_kcal` (nombre) = `Kcal`
      - `sleep_min` (nombre) = `Sommeil`
      - `weight` (nombre) = `Poids`
12. *Afficher le résultat* (pour le premier test ; tu peux l'enlever ensuite). Tu dois voir `{"days":1,"workouts":0}`.

Nomme-le **Boucle → Santé** et lance-le une fois à la main : iOS te demande l'autorisation de lire chaque donnée Santé, accepte tout.

## 2. L'automatiser

Raccourcis → onglet **Automatisation** → **+** → **Heure de la journée** → **22:30**, chaque jour → **Exécuter immédiatement** → choisis **Boucle → Santé**.

- Relancer le Raccourci plusieurs fois dans la journée ne crée pas de doublon : il met à jour le jour en cours.
- Santé est verrouillée quand l'iPhone est verrouillé : si l'envoi de 22 h 30 échoue, ajoute une 2ᵉ automatisation à une heure où tu as le téléphone en main, ou lance-le depuis un widget.

## Séances de sport (Apple Watch, Strong)

Le Raccourci envoie les **minutes d'exercice** du jour (Apple Watch). Pour avoir le **détail des séances** (type, durée), l'option la plus fiable est l'app **Health Auto Export** (version payante, export « REST API ») :

- URL : la même adresse
- En-tête : `x-key` = ta clé
- Format : JSON, avec les métriques *Step Count, Sleep Analysis, Weight & Body Mass, Apple Exercise Time, Active Energy* + **Workouts**
- Boucle reconnaît son format tout seul, rien d'autre à régler.

Sinon, le bouton **+ Séance** de l'app ajoute une séance en 2 tapes.

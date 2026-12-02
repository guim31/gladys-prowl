# Prowl

Recevez les messages de Gladys sur votre iPhone avec [Prowl](https://www.prowlapp.com),
l'appli de notifications push pour iOS : les messages de vos scènes, les
réponses de Gladys et ses messages système, ainsi que des notifications avec
titre, priorité et lien depuis vos scènes.

> **Développée sans le matériel : vos retours sont les bienvenus.** Cette
> intégration a été testée contre la vraie API de Prowl (clés refusées, erreurs
> de validation, en-tête de quota), mais sans compte Prowl, sans iPhone ni
> installation réelle de Gladys : l'envoi réussi a été testé contre une API
> simulée d'après la description officielle de Prowl. Si quelque chose ne
> fonctionne pas comme décrit, dites-le sur le
> [forum de Gladys](https://community.gladysassistant.com) ou dans les
> [issues](https://github.com/guim31/gladys-prowl/issues).

## Ce qu'il vous faut

- Gladys Assistant 5.1.0 ou plus récent, avec un accès à Internet.
- L'appli **Prowl** sur chaque iPhone (ou iPad) qui reçoit les notifications,
  depuis l'App Store, connectée à un compte Prowl.
- Une **clé API** de chaque compte Prowl : sur [prowlapp.com](https://www.prowlapp.com),
  connectez-vous, puis **Settings → API keys**, et générez-en une. Une clé fait
  40 caractères (chiffres et lettres de a à f). Créez une clé par usage : vous
  pourrez la révoquer sans toucher aux autres.

## Configuration

Installez l'intégration depuis **Intégrations → Installer depuis GitHub** avec
l'adresse `https://github.com/guim31/gladys-prowl`, puis remplissez son écran
Configuration :

- **Clés API pour les scènes** : les clés des personnes qui reçoivent les
  notifications des scènes et le test. Plusieurs personnes : séparez leurs clés
  par des virgules. Vide : seules les clés personnelles de « Mon compte »
  servent.
- **Nom de l'application** : affiché au-dessus de chaque notification ; Prowl
  regroupe les notifications sous ce nom (Gladys par défaut).
- **Priorité par défaut** : la priorité des notifications quand rien d'autre
  n'est choisi (voir plus bas).
- **Clé fournisseur (facultative)** : seulement si vous en avez enregistré une
  sur prowlapp.com ; elle relève le quota de 1 000 appels par heure. Sinon,
  laissez vide.
- **Seuil d'alerte du quota** : le déclencheur « Quota Prowl bas » se déclenche
  quand les appels restants de l'heure tombent à ce nombre (100 par défaut, 0 :
  jamais).
- **Langue des textes de l'intégration** : les erreurs de l'action de scène, la
  notification de test et la mention ajoutée à un message dont l'image n'a pas
  pu suivre.

À l'enregistrement, l'intégration vérifie chaque clé auprès de Prowl : le statut
de connexion de la page dit si elles sont acceptées. Cliquez ensuite sur
**Envoyer une notification de test** : une notification part vers les clés API
pour les scènes, et la réponse indique combien d'appels restent cette heure-ci.

**Mon compte** : chaque utilisateur de Gladys décide, dans le bloc « Mon
compte » de la page de l'intégration, s'il reçoit les messages que Gladys lui
envoie :

- **Votre clé API** : une clé de VOTRE compte Prowl. Laissez vide pour ne rien
  recevoir.
- **Priorité de vos messages** : « Par défaut de l'intégration » ou une
  priorité à vous.

Les messages que Gladys envoie à un utilisateur partent vers sa seule clé,
jamais vers les clés API pour les scènes.

**Priorités** : Prowl en a cinq, de Très basse à Urgence. L'effet de chacune
(son, vibration, Ne pas déranger) se règle dans l'appli Prowl ; Urgence peut y
être autorisée à passer les heures calmes.

## Ce que Gladys envoie

- **Messages à un utilisateur** : une action de scène « Envoyer un message »,
  les réponses de Gladys, ses messages système. La première ligne devient le
  titre de la notification, le reste son texte.
- **Images** : Prowl n'affiche pas d'image. Quand Gladys envoie une image de
  caméra, le texte part avec une mention indiquant que l'image n'a pas été
  transmise.
- **Longueurs** : Prowl accepte un titre de 1 024 octets et un texte de 10 000
  octets ; un texte plus long est coupé avec « … ».

## Tableau de bord

Le widget **Prowl** affiche :

- si l'API de Prowl répond ;
- les appels restants du quota horaire de Prowl, en orange une fois le seuil
  d'alerte atteint, en rouge à zéro ;
- l'heure de la dernière notification envoyée ;
- les notifications envoyées et en échec aujourd'hui, et la raison du dernier
  échec ;
- les dernières notifications envoyées par les scènes (les messages que Gladys
  envoie à un utilisateur sont comptés, jamais listés : le widget est vu par
  toute la maison) ;
- un bouton **Envoyer un test**.

Les réglages du widget masquent la liste et le bouton.

## Scènes

### Déclencheurs

- **Notification Prowl non envoyée** : un message n'a pas pu être envoyé.
  Filtre sur la raison (Prowl injoignable, clé API absente ou refusée, quota
  horaire atteint, clé fournisseur refusée, message refusé) et sur l'origine
  (un message de Gladys ou l'action de scène Prowl). Variables : raison,
  origine, erreur. Au plus une fois par raison toutes les 15 minutes.
- **Quota Prowl bas** : les appels restants de l'heure sont tombés au seuil de
  la configuration. Il se déclenche une fois, puis seulement après que le quota
  est remonté. Variables : appels restants, limite horaire, minutes avant la
  remise à zéro.

### Actions

- **Envoyer une notification Prowl** : un titre, un message, une priorité et un
  lien ouvert d'un toucher (`https://…`, ou `tel:`, `mailto:`, `sms:`, `maps:`,
  `shortcuts:`), vers les clés API pour les scènes, en un seul appel. La scène
  peut ensuite tester ses sorties : notification envoyée, clés atteintes,
  erreur. Sans titre, la première ligne du message sert de titre.

### Idées de scènes

- Porte ouverte en votre absence : une notification de priorité Urgence avec un
  lien vers la caméra.
- Machine à laver terminée : une notification de priorité Modérée.
- « Notification Prowl non envoyée » avec la raison « Prowl injoignable » :
  envoyer le message par un autre canal (Telegram, e-mail).
- « Quota Prowl bas » : prévenir par un autre canal qu'une scène envoie trop de
  notifications.

## Dépannage

- **« clé API refusée par Prowl »** : la clé a été révoquée ou mal recopiée.
  Recopiez-la depuis prowlapp.com (Settings → API keys).
- **« une clé API ne fait pas 40 caractères hexadécimaux »** : une clé est
  coupée ou contient un autre caractère ; espaces et virgules ne servent qu'à
  séparer les clés.
- **« quota Prowl atteint »** : plus de 1 000 appels dans la dernière heure
  depuis l'adresse de votre connexion Internet, autres programmes utilisant
  Prowl compris. Attendez, ou enregistrez une clé fournisseur.
- **« Prowl ne répond pas »** : vérifiez l'accès à Internet de Gladys.
  L'intégration réessaie 30 secondes plus tard, puis toutes les 15 minutes, et
  la prochaine notification envoyée rétablit le statut.
- **Aucune notification sur l'iPhone alors que le test réussit** : vérifiez les
  réglages de notifications de l'appli Prowl et d'iOS, et les filtres de
  priorité de l'appli.

## Limites

- Envoi seulement : Prowl ne peut pas renvoyer de réponse à Gladys.
- Ni image, ni son choisi par notification : l'appli Prowl décide.
- Prowl autorise 1 000 appels par heure et par adresse Internet ; chaque
  notification compte pour un appel (quel que soit le nombre de clés), chaque
  vérification de clé aussi. Une fois les clés vérifiées, l'intégration ne
  rappelle Prowl d'elle-même que si Prowl n'a pas répondu ou que le quota était
  épuisé.
- L'intégration utilise l'API actuelle de Prowl (version 2, `api.prowl.app`).
- Sans lien avec Prowl.

# Boîtes

Extension Chrome qui range tes onglets dans des boîtes, garde tes lectures pour plus tard et tient ton journal. Elle se branche, si tu le veux, sur Claude et sur GitHub.

*A Chrome extension that sorts your tabs into boxes, keeps a read-later list and a journal. Optional Claude and GitHub integrations. Interface in French.*

## Ce qu'elle fait

- **Des boîtes pour tes onglets.** Tu ranges les onglets ouverts dans des boîtes (et des sous-boîtes), puis tu les fermes sans rien perdre.
- **Lire plus tard.** La page en cours part dans ta liste de lecture, avec une vue de lecture épurée.
- **Un journal.** Tes notes du jour, que Claude peut t'aider à résumer si tu ajoutes ta clé.
- **Sauvegarde sur GitHub, si tu veux.** Tes boîtes, favoris et notes sont copiés dans un dépôt à toi : tu réinstalles l'extension ailleurs et tout revient.

Raccourcis : `Alt+Shift+B` ouvre tes boîtes, `Alt+Shift+L` met la page actuelle de côté.

## Installer

1. Télécharge ce dépôt (bouton *Code*, puis *Download ZIP*) et décompresse-le.
2. Ouvre `chrome://extensions` et active le **mode développeur**.
3. Clique sur **Charger l'extension non empaquetée** et choisis le dossier.

Fonctionne aussi dans les navigateurs basés sur Chromium (Dia, Arc, Brave, Edge).

## Tes données

Tout reste dans ton navigateur (`chrome.storage.local`). Rien n'est envoyé ailleurs, sauf si tu branches toi-même :
- **Claude** : ta clé API Anthropic, utilisée seulement pour appeler `api.anthropic.com` ;
- **GitHub** : un jeton *fine-grained* limité à ton dépôt de sauvegarde, utilisé seulement pour appeler `api.github.com`.

Les clés sont stockées localement dans l'extension. Aucun serveur intermédiaire.

## Licence

MIT. Fait par [Johan Bocquet](https://johanbocquet.com), avec Claude.

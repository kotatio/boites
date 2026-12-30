# Boîtes

**A Chrome extension that turns your open tabs into tidy boxes, keeps a read-later list, and writes your work journal for you.**

Too many tabs, too many projects. Boîtes ("boxes" in French) gives each project a box, parks the tabs you forgot about, and tells you at the end of the day where your time actually went. Claude and GitHub are optional: everything works locally without them.

![Your tabs sorted into boxes](docs/boxes.png)

> The interface is in French. Screenshots show the built-in demo data.

## Features

- **Boxes and sub-boxes.** Drag open tabs into a box per project, nest boxes, close the tabs without losing anything. Each stored tab shows whether it is still open.
- **Sort with Claude.** One click and Claude files your open tabs into the right boxes.
- **Automatic parking.** Tabs you have not touched for 3 days are parked in their own box. After 7 days, Boîtes suggests what to keep, archive or delete.
- **Read later.** Save the current page or any link (right click or `Alt+Shift+L`), then read it in a clean reader view.
- **Favorites**, search across all boxes, and a share menu (WhatsApp, email, Slack, Discord, GitHub, copy).
- **Work journal.** Boîtes measures the time you actively spend on each page and groups it by project. Write the day's summary yourself, or let Claude draft it.
- **GitHub backup.** Your boxes, favorites and notes are saved to a repository you own. Reinstall the extension anywhere, point it to the same repository, and everything comes back.
- Light, dark and system themes. Export and import as JSON.

![Time per project, day by day](docs/journal.png)

## Install

Boîtes is not on the Chrome Web Store. Install it in developer mode:

1. Download this repository (*Code* → *Download ZIP*) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

Press `Alt+Shift+B` to open your boxes. Works in Chromium-based browsers: Chrome, Dia, Arc, Brave, Edge.

## Optional integrations

Open the settings (gear icon, bottom left).

| Integration | What you need | What it enables |
|---|---|---|
| Claude | An Anthropic API key from [console.anthropic.com](https://console.anthropic.com) | Sorting tabs into boxes, drafting the journal |
| GitHub | A fine-grained token with *Contents: read and write* on your backup repository | Continuous backup and sync, sending items to other repositories |

![Settings](docs/settings.png)

## Privacy

- Everything is stored in your browser (`chrome.storage.local`). There is no server.
- Activity tracking for the journal stays on your machine, and you can turn it off or clear it at any time.
- Data leaves your browser only through the integrations you turn on:
  - **Claude**: tab titles and URLs (and, for the journal, the pages you visited with the time spent) are sent to `api.anthropic.com` when you ask for sorting or a summary.
  - **GitHub**: your boxes, favorites and notes are written to the repository you chose, through `api.github.com`.
- Your API key and token stay in the extension's local storage.

## Permissions

| Permission | Why |
|---|---|
| `tabs`, `favicon` | List your open tabs and show their icons |
| `storage`, `unlimitedStorage` | Keep your boxes and journal locally |
| `idle`, `alarms` | Count only active time, run the daily parking and cleanup |
| `contextMenus`, `notifications`, `activeTab` | Right-click actions, cleanup reminders |
| `api.anthropic.com`, `api.github.com` | The optional Claude and GitHub integrations |
| `<all_urls>` (optional, asked when needed) | Reader view on any page |

## License

[MIT](LICENSE). Built by [Johan Bocquet](https://johanbocquet.com) with Claude.

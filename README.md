<p align="center">
  <img src="extension/public/icons/128.png" width="96" height="96" alt="Usage Monitor for Claude icon">
</p>

<h1 align="center">Usage Monitor for Claude</h1>

<p align="center"><b>Unofficial extension. Not affiliated with, endorsed by or sponsored by Anthropic.</b> « Claude » is a trademark of Anthropic, used here only to say what the extension works with.</p>

<p align="center">
  Browser extension that measures your own claude.ai usage: activity, models, estimated tokens, API-equivalent cost and usage rate.<br>
  Everything is computed in your browser. Message text is never stored or sent anywhere.
</p>

<p align="center">
  <a href="../../actions/workflows/build.yml"><img src="../../actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="../../releases/latest"><img src="https://img.shields.io/badge/release-latest-4c8dff" alt="Latest release"></a>
</p>

## Screenshots

*Made with generated sample data: no real account or conversation.*

| Usage | Usage over time |
|---|---|
| ![Usage tab: today's numbers, usage over time and estimated tokens per model](docs/extension-overview.png) | ![Usage over time: weekly and 5-hour session usage, drawn from the extension's own readings](docs/extension-rate-chart.png) |
| **Accounts** | **Settings** |
| ![Accounts tab: organizations of the same claude.ai account, detected plan and models used](docs/extension-accounts.png) | ![Settings tab: what is collected, update and diagnostic](docs/extension-settings.png) |

## No extension? Use the website

You can also view statistics from your official claude.ai data export, entirely in your browser (nothing uploaded or stored): **[Usage Monitor for Claude · Web](https://thomaspixelsof.github.io/Usage-Monitor-for-Claude-Web/)**. The extension measures more (models, effort level, usage rate, API-equivalent cost).

## Download

<table align="center">
  <tr>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-chromium.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/chrome/chrome_64x64.png" width="48" height="48" alt="Chrome"><br>Chrome</a></td>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-chromium.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/edge/edge_64x64.png" width="48" height="48" alt="Edge"><br>Edge</a></td>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-chromium.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/brave/brave_64x64.png" width="48" height="48" alt="Brave"><br>Brave</a></td>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-chromium.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/opera/opera_64x64.png" width="48" height="48" alt="Opera"><br>Opera</a></td>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-chromium.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/vivaldi/vivaldi_64x64.png" width="48" height="48" alt="Vivaldi"><br>Vivaldi</a></td>
    <td align="center" width="110"><a href="../../releases/latest/download/claude-web-monitor-firefox.zip"><img src="https://cdn.jsdelivr.net/gh/alrra/browser-logos@main/src/firefox/firefox_64x64.png" width="48" height="48" alt="Firefox"><br>Firefox</a></td>
  </tr>
</table>

<p align="center"><a href="../../releases">All versions</a></p>

## Install

Browsers block one-click installs from outside their stores, so you load the unzipped folder once.

**Chrome, Edge, Brave, Opera, Vivaldi**: unzip `claude-web-monitor-chromium.zip`, open the extensions page (`chrome://extensions`, `edge://extensions`, ...), turn on **Developer mode**, click **Load unpacked** and select the folder.

**Firefox 128+**: unzip `claude-web-monitor-firefox.zip`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and select `manifest.json`. Unsigned add-ons are removed when Firefox restarts (use Firefox Developer Edition, or sign it on addons.mozilla.org).

Then open claude.ai: collection starts by itself.

Nothing else is installed unless you add the optional local harvest below. The extension reads claude.ai in your browser and keeps its numbers on your device.

## Local harvest (Claude Code) — optional, Windows

Shows your **Claude Code** usage (exact tokens and API-equivalent cost per model, read on your PC by [ccusage](https://github.com/ryoppippi/ccusage)) in the extension, next to Claude web. It is collection only: **nothing is sent anywhere**, the numbers stay in the extension.

1. Install the extension (above).
2. Run once in PowerShell (no admin rights):

   ```powershell
   iwr https://raw.githubusercontent.com/ThomasPixelsOf/Claude-Web-Extension-Monitor/main/host/install.ps1 -OutFile "$env:TEMP\usage-monitor-install.ps1"
   powershell -NoProfile -ExecutionPolicy RemoteSigned -File "$env:TEMP\usage-monitor-install.ps1"
   ```

   It checks each step and only does what is missing: uses Bun or Node.js if one is installed (installs Bun with winget if neither is), prepares ccusage, installs a small host program in `%LOCALAPPDATA%\UsageMonitorForClaude` and declares it only for the browsers where the extension is installed. (Downloaded to a file then run: the `irm | iex` form is avoided because antivirus software flags it.)
3. In the extension: **Restart**, then **Settings → Local harvest → Collect now**, and pick **Source: Claude Code** in the Usage tab. It then refreshes every 30 minutes while the browser is open.

Remove it (only what the installer added; Bun / Node.js and ccusage that were already there are kept):

```powershell
iwr https://raw.githubusercontent.com/ThomasPixelsOf/Claude-Web-Extension-Monitor/main/host/install.ps1 -OutFile "$env:TEMP\usage-monitor-install.ps1"
powershell -NoProfile -ExecutionPolicy RemoteSigned -File "$env:TEMP\usage-monitor-install.ps1" -Remove
```

## Uninstall

Open the extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`, ...) and click **Remove** on *Usage Monitor for Claude* (Firefox: `about:addons` → **Remove**).
This also erases everything it collected on this device. Want to keep it? Use **Log → Back up the capture** first. Then delete the unzipped folder.

## What it measures

- **Activity**: the time and side (you or Claude) of every message, in every organization of your account (for example a Team space and a Personal space), archived conversations included.
- **Models** and **effort level** of each conversation.
- **Estimated tokens** (about 4 characters per token): your messages, Claude's replies, thinking, tool calls and attachments, plus the **context re-sent with each reply** (counted as cache reads).
- **Exact counts**: regenerated replies, edited messages, thinking blocks, tool calls by family (web search, browser, file creation, connectors), files sent and their size, artifacts, conversations deleted on claude.ai (their figures are kept).
- **Usage rate** (5-hour session and weekly), read from claude.ai's own usage data.

It never stores message text, conversation titles, names or email addresses. Account and conversation ids are turned into irreversible SHA-256 fingerprints.

## How it works

- It reads the data claude.ai already uses for your session, in the background, at a gentle pace (pauses while you type, slows down if claude.ai asks). Already-read conversations are never read again unless they changed.
- Everything is first saved in the browser. The popup shows charts, totals and an activity calendar from this local data.

## Popup

- **Taux**: today's and all-time cards, estimated tokens per model over your whole history, activity calendar.
- **Comptes**: accounts grouped by claude.ai login, plan detected automatically (paid / free), turn off or delete an account.
- **Exporter**: export the open conversation (Claude, ChatGPT, Gemini, other sites) to Markdown, text, PDF, Word, JSON, Mermaid or HTML, or copy it. For Claude it uses the full conversation data.
- **Journal**: everything the extension does, with copy and export.
- **Settings**: update, diagnostic, wiping local data.

## Development

Repository layout: `extension/` (all extension code), `host/` (optional Windows local harvest), `docs/` (screenshots).

```sh
cd extension
bun install
bun run check   # TypeScript
bun test
bun run build   # dist/chromium, dist/firefox and their zips
```

Pushing a tag `vX.Y.Z` (same as `extension/package.json`) builds and publishes the release.

## Limits

- Tokens are estimates: claude.ai does not show real token counts.
- Only browsers where the extension is installed are measured; the mobile and desktop apps are not.
- If claude.ai changes its data format, the extension has to be updated.
- The Usage page text is only read in French (the usage data itself is language-independent).

Released under the [MIT License](LICENSE). Not affiliated with Anthropic. Browser logos from [alrra/browser-logos](https://github.com/alrra/browser-logos); they belong to their owners.

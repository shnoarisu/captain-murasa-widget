# Captain Murasa for Codex

Captain Murasa naps on her anchor between turns, takes the helm while Codex works, and raises a question mark when she needs your attention.

![Captain Murasa napping, working, waiting, reviewing, and celebrating](docs/murasa-preview.gif)

## Choose a download

| [Release v2712](https://github.com/shnoarisu/captain-murasa-widget/releases/tag/v2712) | What you get |
| --- | --- |
| [Codex pet](https://github.com/shnoarisu/captain-murasa-widget/releases/download/v2712/Captain-Murasa-v2712-codex-pet.zip) | Nine animations in the Codex desktop pet picker. No separate app or hooks needed. |
| [Windows x64 portable widget](https://github.com/shnoarisu/captain-murasa-widget/releases/download/v2712/Captain-Murasa-v2712-win-x64.exe) | A floating desktop companion with English notifications, an optional chime, and a tray menu. The executable is unsigned. |

You can use either version independently. Running both shows two captains.

## Install the Codex pet

1. Extract the ZIP. Copy the entire `captain-murasa` folder into `%USERPROFILE%\.codex\pets\` on Windows or `~/.codex/pets/` on macOS. If you use a custom `CODEX_HOME`, place the folder in its `pets` directory.
2. Check that `captain-murasa/pet.json` and `captain-murasa/spritesheet.webp` are side by side.
3. Select **Captain Murasa** in the Codex pet picker. Restart Codex if the name has not refreshed.

To update an older pet, replace the files in the same folder. To remove it, select another pet and move the folder out of `pets`.

## Set up the standalone widget

Launch the Windows portable executable, or run `npm ci` and `npm start` in this repository with Node.js 22 or 24. Drag Murasa to move her. Click a speech bubble to dismiss it. Right-click the tray icon to change the size, toggle **Always on Top** or **Notification Chime**, or quit.

### Connect Codex

1. Make sure `node` is on your PATH and is version 18 or later. Open **Codex Notifications → Install or Update Notifications** in the tray menu. From the source directory you can also run `npm run install-codex`.
2. Review the commands that point to `hooks/captain-murasa/notify.cjs` in **Settings → Hooks** or the Codex CLI's `/hooks` view. Trust the commands you want to enable and start a new local chat.
3. Use **Codex Notifications → Test Completion Alert** to preview the bubble and chime. This checks the widget without sending a prompt.

**Upgrading from an earlier widget?** Quit the old process first. Run **Install or Update Notifications** again to replace the previously installed notification script with the English version.

To disconnect the widget, use **Codex Notifications → Remove Notifications** or run `npm run uninstall-codex`, then restart Codex. This leaves the built-in pet in place.

| Event | Widget behavior |
| --- | --- |
| `UserPromptSubmit` | Wakes up with “Setting sail…” |
| `PermissionRequest` | Shows “Approval needed” while you review the request in Codex |
| `PreToolUse` | Shows “Quick question!” for supported input tools. Asynchronous questions get a timed alert. |
| `PostToolUse` | Clears a matching tool's pending alert |
| `PostModelRequest` | Reports a failed request and returns to work after a successful retry |
| `Stop` | Shows “Turn complete!” and then goes back to sleep |
| `Interrupt`, `SessionEnd` | Pauses or clears the current session |

The widget only receives events supported by the local client. For example, Codex CLI 0.144.5 recognizes the first four events above and `Stop`. Plain questions in a text reply do not trigger an input alert. A completed turn means the reply ended. The widget does not verify the result. Working and waiting states expire after 20 minutes without a new event.

### Local data

Setup merges commands into `$CODEX_HOME/hooks.json` and saves a timestamped backup before changing an existing file. It preserves `config.toml`, existing `notify` settings, and hook trust decisions.

Each matching event starts a short-lived Node.js process. It reads the event from standard input and writes a small status record under `~/.gemini/murasa-widget/sources/codex-*.json`. Records contain fixed notification text, timestamps, status flags, and hashed identifiers. The notifier never saves prompts, replies, command text, or working directories. It makes no network requests or approval decisions.

### Other integrations

The [Antigravity notifier](antigravity-plugin/captain-murasa-notifier) and [DeepSeek Harness notifier](dsh-plugin/dsh-murasa-notifier) can share the widget with Codex. Run `npm run install-plugin` for Antigravity or `npm run install-dsh` for the DeepSeek Harness desktop profile. You can also install them from the tray menu. Pending approval and input requests take priority over routine updates from other sessions.

## Development

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the locked dependencies |
| `npm start` | Run the Electron widget |
| `npm test` | Run the Codex and DeepSeek Harness tests in isolated directories |
| `npm run build:pet` | Rebuild the [pet files](codex-pet/captain-murasa) and validate 57 poses and 15 transparent cells in the 1536 × 1872 WebP |
| `npm run dist:win` | Build the Windows x64 installer and portable app |
| `npm run dist:mac` | Build macOS disk images and ZIPs for Apple silicon and Intel |

The pet build writes only to the repository. The [GitHub Actions workflow](.github/workflows/build.yml) builds desktop packages on Windows and macOS. For this release, the Git tag is `v2712` and the npm package version is `2712.0.0`.

See [Codex hooks](https://learn.chatgpt.com/docs/hooks), the [pet file format](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/references/codex-pet-contract.md), and the [animation layout](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/references/animation-rows.md).

## Credits

The character layers, original animation, and desktop widget come from Captain Murasa Widget 1.1.0, featuring Minamitsu Murasa from Touhou 17.5. This adaptation adds the Codex pet and notification integration. The original artwork belongs to its respective rights holders.

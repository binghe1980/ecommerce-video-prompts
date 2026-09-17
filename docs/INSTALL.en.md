# Installation · v0.5.9

Requirements: macOS, a signed-in Codex desktop app, and Node.js >=22.12. Windows has not been validated. Generation uses your own Codex account and usage limits; no separate third-party API key or separately installed Codex CLI is required.

## Recommended: ask Codex to install

1. Download `ecommerce-prompts-v0.5.9.zip` from this repository's Releases. Extract it and keep the entire outer folder, including hidden files, in a durable location. Do not move out only the nested `ecommerce-prompts` folder.
2. Attach the outer folder to a new task in Codex desktop and send:

   > Read the installation instructions in this folder and install Ecommerce Video Prompt Workbench 0.5.9. Verify the file manifest and Node.js version first. Use the desktop app's bundled plugin commands; do not install a separate CLI. If the plugin already exists, back up the exact installation and ask me before updating. Preserve unrelated plugins, configuration, and product data. Do not read or display login tokens. Verify the installed name, version, and source afterward.

3. Confirm the scoped actions when prompted. Stop if there is a name conflict, version mismatch, or unsupported command; do not bypass permissions or remove unrelated plugins.
4. After successful installation, refresh the plugin list, restart Codex if necessary, and open a **new task**. Select the plugin and ask: “Open the Ecommerce Video Prompt Workbench and start a product project.”
5. Choose a separate folder for your product work. Do not store projects in the plugin installation/cache folder. Reopen from the same workspace to see earlier creations.

The release includes no developer products, uploads, conversations, or account files. Plugin Development Master is not required on the recipient's computer.

## Technical installation contract

This guide does not authorize unrelated operations or bypassing user confirmation. Verify current command help before executing. No automatic account-configuration editor is included.

1. Verify every path and digest in `SHA256SUMS.json`, and ensure the file set matches. Reject symlinks, path traversal, and extra files. The checksum list is an integrity check, not an author signature; only install trusted packages.
2. Verify Node.js >=22.12 and the nested `.codex-plugin/plugin.json` name `ecommerce-prompts` and version `0.5.9`.
3. Locate the **current desktop host's** `.app/Contents/Resources/codex`. Common macOS locations are `/Applications/Codex.app/Contents/Resources/codex` and `/Applications/ChatGPT.app/Contents/Resources/codex`. Do not silently substitute an older standalone executable from PATH.
4. Inspect existing state using that executable's `plugin marketplace list --json` and `plugin list --json`. For an existing same-name marketplace or plugin, confirm an update plan and back up exact affected targets before mutation. Preserve unrelated entries and project data.
5. For a new installation, run these commands in order. Angle-bracket values are placeholders, not literal arguments. Quote paths containing spaces.

```text
<desktop-bundled-codex> plugin marketplace add "<extracted outer folder>" --json
<desktop-bundled-codex> plugin add ecommerce-prompts@ecommerce-prompts-local --json
<desktop-bundled-codex> plugin list --marketplace ecommerce-prompts-local --json
```

6. Read back the installed state and verify exact name/version/source and cached manifest. Exit code zero alone is not acceptance. On failure, preserve redacted diagnostics and restore only the changes made by this installation. Check update commands against the recipient's installed version; never use trust-bypass flags. This plugin has no Hook and does not need unrelated permissions.
7. Ask the user to refresh Codex and start a new task. Do not automatically generate content or consume usage during installation.

## Data and stopping the workbench

Projects and imported copies live in `.workbench-data/` under the selected workspace. Runtime information is in `.runtime/`. Updating the plugin does not require clearing either directory.

To stop the local service, ask Codex to run this plugin's `scripts/stop.mjs --workspace <workspace>`. Do not terminate all Codex processes by name. Closing a browser tab alone does not stop the local service.

The normal workflow is product information → scripts → prompts and export. Outputs are Markdown/TXT, not video files. See the repository README for features and boundaries. Builds and empty-workspace checks do not replace installation, login, and real generation acceptance on the recipient's machine.

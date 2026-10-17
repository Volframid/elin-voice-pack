# Elin Voice Pack

Japanese **JP Elin Voice 18** for Elin characters in TERA Toolbox. Integration maintained by **CEM**; the supplied voice pack is credited to **Vaewy**. CEM maintains the integration, not the recordings.

## Install

1. Download the [latest release](https://github.com/Volframid/elin-voice-pack/releases/latest), extract `elin-voice-pack` into Toolbox's `mods` folder, and keep only one copy.
2. Start Toolbox before launching TERA. Toolbox supplies the game path automatically; no manual path selection or setup command is needed.
3. Launch TERA. A compatible fresh client is installed during Toolbox’s startup installation stage, before the game is resumed.

Remembered compatible clients are also installed automatically at Toolbox startup while TERA is closed. No in-game command is needed. An existing verified installation can be recognized while TERA runs; a new installation requires either a fully closed game or Toolbox’s verified fresh-client stage. An already running/attached game is never newly patched; setup is deferred to a safe startup. Restoration requires TERA to be closed. Unsupported client mappings stop installation without replacing them.

On Elin login, the module selects voice group 04 locally. Your saved server-side selection and other appearance fields remain unchanged. Other races are not switched. Other characters sharing the replaced voice resources can sound different on your client; other players do not hear your replacement audio.

## Status and restore

```cmd
voice-pack.cmd status
voice-pack.cmd restore
```

Close TERA before restoring. The helper uses Toolbox's bundled runtime; no separate Node installation is needed. Close the game first and then Toolbox for automatic restoration on unload. Closing Toolbox while TERA runs defers restoration; use the helper after closing the game.

Keep the module's private `data` folder until restoration is complete. Restore active installations before removing the module. Each detected game folder keeps separate private installation state and backups.

## Compatibility and behavior

- The JP18 audio and original mapping method were verified in game on the reviewed GF 100.2 / protocol 376012 client. Other client builds are not universally supported; all 44 voice routes must match.
- Copies the original, unmodified composite voice container and redirects only its 44 reviewed records, with verified private backups. Original voice packages, `PkgMapper.dat` and `ObjectRedirectorMapper.dat` are untouched.
- Selective restoration preserves unrelated mappings and merges records into their existing package groups. Duplicate package-group names are refused; unrelated duplicate targets are preserved.
- No appearance, skill or movement packets are sent to the server. The local Elin voice-selection byte is the only login appearance change.
- The current code includes the corrected shared-mapper restoration. Offline checks cover lifecycle, mapping structure, failure recovery and login serialization; these are not a claim of live playback verification on every server.

The integration uses the composite mapping format documented by [Tera Mod Manager](https://github.com/VenoMKO/TMM).

## Updates and private files

Automatic updates use this repository's `main` branch. Your game path, installation state, backups and diagnostics stay under `data/` and are not distributed. Diagnostic files contain no character/account names. Keep `data/` when updating.

The release contains the module and its JP18 voice asset. For source downloads, rename GitHub's extracted branch folder to `elin-voice-pack` before placing it in `mods`.

Automatic fresh-client installation is covered by the actual Toolbox loader and PowerShell checks with simulated process inventories. Its first fresh live-client installation has not yet been independently confirmed.

# Elin Voice Pack

Choose an Elin character voice from an in-game panel. Selection is saved locally and applied at the next safe game launch. Integration maintained by **CEM**.

## Available voices

| Choice | Behavior |
| --- | --- |
| Voice 05 - Original | Restores the game's original Elin voice routes. |
| Voice 06 | Uses the supplied Voice 06 recordings. |
| Voice 10 | Default selection. Uses the supplied Voice 10 recordings. |
| Voice 16 | Uses the supplied Voice 16 recordings. |
| Voice 18 | Uses the supplied Voice 18 recordings. |
| Voice 19 | Uses the supplied Voice 19 recordings. |
| Voice 22 | Uses the supplied Voice 22 recordings. |

Numbers match the supplied **Elin Character Creation GPKs** archive. Voice 18 here is a different source from the previous **JP Elin Voice 18** mod. The previous Japanese mod is no longer a selectable option.

## Use

1. Keep one copy of the module in Toolbox's mods folder. When updating from the old version, close TERA and restart Toolbox before launching TERA.
2. Start Toolbox before TERA. The compatible client path is detected automatically; no path configuration or separate asset download is required.
3. Enter `/8 voice` to open the modern voice library window. Use **Preview** to hear a short sample without changing your selection. Click a voice card to save your choice.
4. Close and relaunch TERA to apply a changed selection. Starting Toolbox before the game also permits installation while TERA is fully closed.

The panel shows **Active** and **Selected** separately. Selecting a voice while playing changes only the local preference. Loaded sounds stay unchanged until a safe startup; an already running or attached client is never newly patched.

The dark custom frame matches Toolbox's companion windows. **Playing now** shows the current voice; **Next launch** shows your saved selection. A restart badge appears when they differ. All seven previews are included locally; no extra download or player is needed. Preview playback does not change the voice used by your current game session.

![Voice library with local audio previews](docs/voice-library.png)

On Asura patch 100, the module also sets the local Elin slot at character selection and keeps it on later appearance updates. No standalone voice change is sent on spawn. This does not load a different pack mid-session. The server selection stays unchanged.

`/8 voice status` reports the installed files, pending selection and last mapping source. Audio playback cannot be verified from these values. `/8 elinvoice` opens the same panel. Advanced selection syntax: `/8 voice select voice-10`. If the desktop interface is unavailable, the native in-game menu opens automatically; `/8 voice game` also opens that menu directly.

## Native Asura voices

On supported Asura clients, the module verifies the selected built-in package and routes the local Elin to its own voice slot. Voice 10 uses slot 09 and Voice 22 uses slot 21. No separate voice package is loaded for these choices. For the first migration, close TERA and start Toolbox first so it can safely restore the old mapping. A failed verification stops setup. The selected voice stays fixed for the session.

## Installation and restoration for older clients

The module verifies all 44 reviewed Elin combat, movement and social cue routes before installing a custom composite container. Only the selected container is installed in the client. All six custom choices are included with the module; Original uses native game resources.

Custom choices preserve the validated native cue structure and replace every reachable recording slot. The original variation-slot layout is retained, so a source pack with extra alternate takes may not use every alternate recording. Audio remains in its original Ogg format.

Original package files, PkgMapper.dat and ObjectRedirector.dat are not replaced. Changes to CompositePackageMapper.dat are backed up and restored selectively so unrelated compatible mods can remain installed. Unknown or conflicting mappings, altered assets and foreign container names stop installation with an English diagnostic.

Updating an existing JP18 installation automatically restores its old routes and removes its verified JP18 container from the game before installing your selected voice (Voice 10 by default). Close TERA and restart Toolbox to complete this migration. Keep the existing module's `data` folder when updating: it contains the verified restoration backup and installation record. Files belonging to other mods are preserved.

If the old installation record is missing, the module can recover an unchanged JP18 container with the complete known route set. It records a verified restoration baseline before removing the old package. Other current mappings are preserved; mixed routes, altered files and conflicting backups stop setup without being overwritten.

On a verified Elin login, supported character voices are mapped locally to the chosen native slot or to slot 04 on older clients. Unknown and muted voice IDs are left unchanged. Your saved server selection and other appearance fields remain unchanged. Other races are not switched. Characters sharing the same voice resources can sound different on your client. Other players do not hear the replacement audio.

When Toolbox unloads the module with TERA closed, its active custom routes are restored. If TERA is still running, restoration is deferred. For maintenance, close TERA and Toolbox, then run `voice-pack.cmd status` or `voice-pack.cmd restore`. Keep the module's private data folder until restoration is complete; it holds verified backups and transaction metadata.

The native cue templates are derived from Vaewy's previously tested **JP Elin Voice 18** package. All reachable recording slots are replaced by the selected voice; the old Japanese voice is not offered in the panel. Its original asset and route specification also support verified migration/restoration of existing installations. New recordings come from the supplied character-voice GPK archive; CEM maintains integration and does not claim authorship of the recordings.

## Compatibility and validation

Installation requires the reviewed client route layout. Unknown builds are rejected instead of overwriting mismatched resources. This is a client-side resource change, not an appearance, skill or movement request to the server.

Validation covers native graph preservation, byte-identical no-op and inverse audio reconstruction, all nine platform bulk descriptors per wave, package targets, numbered object names, source audio hashes, Ogg checksums, profile switching, interrupted restore recovery and local-only login serialization. Structurally incomplete sound payloads are rejected before installation. These checks do not establish live playback compatibility on every client; verify combat, movement and social sounds in the game after the first install.

## Temporary file locks

If Windows blocks replacement of the local installation record during setup or recovery, the module retries after 50, 100, 200 and 400 ms. Each retry rechecks the transaction. If the file stays locked, close TERA and restart Toolbox. Keep the data folder intact.

## Privacy

Selection, detected client paths, installation ledgers, backups and diagnostics remain local in data. LOCAL_UPDATES.md, private configuration, logs and working files are excluded from update manifests and public packages. No account credentials are needed.

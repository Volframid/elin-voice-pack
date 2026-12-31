# Elin Voice Pack

Choose an Elin voice, preview its recordings and save your preference in TERA Toolbox. The change is local to your game client. Other players hear your character as usual.

## Getting started

1. Close TERA and let the launcher finish updating the game.
2. Install one copy of the module in the Toolbox mods folder. When updating manually, keep the `data` folder and its restoration records.
3. Start Toolbox, then launch TERA and log in with an Elin character.
4. Enter `/8 voice` and click **Preview** to listen. Select a card to save your choice.
5. To apply a new choice, close TERA, restart Toolbox and launch the game again.

![Voice library with local previews](docs/voice-library.png)

**Voice 10** is the default. Custom recordings are also available for voices 06, 16, 18, 19 and 22. **Voice 05 – Original** restores the original game resources for slot 04. The numbers follow the Elin Character Creation GPK archive.

## Commands

| Command | Purpose |
| --- | --- |
| `/8 voice` or `/8 elinvoice` | Open the voice library. |
| `/8 voice game` | Open the in-game menu. |
| `/8 voice status` | Check the active and selected voices and the number of local corrections since login. |
| `/8 voice select voice-10` | Save Voice 10 for the next launch. Replace the number with another available choice. |

**Active** shows the verified installation. **Selected** shows your saved preference. If the panel reports **Not verified**, close TERA, finish any launcher updates and restart Toolbox. The module checks the voice files before reporting a custom pack as active.

## How it works

The module verifies 44 combat, movement and social sound routes. It installs the selected audio container and updates the corresponding entries in `CompositePackageMapper.dat`. Recordings retain their original Ogg format. The game’s available sound slots determine how many variations can play.

On compatible Elin logins, slots 00 through 22 map locally to slot 04. On Asura, the module reapplies the mapping when a matching character appearance update carries a different supported voice. The correction count can increase during normal gameplay. Muted and unknown voice values are preserved. Other characters using the same sound resources may sound different on your client.

## Maintenance and privacy

Toolbox restores the managed routes when it unloads the module with TERA closed. If a file is temporarily locked, the module retries saving its installation record. For manual maintenance, close both TERA and Toolbox. Run `voice-pack.cmd status` to inspect the installation or `voice-pack.cmd restore` to restore the original mappings before removing the module.

### Switching Toolbox folders or updating TERA

Let the launcher finish updating, then start Toolbox before pressing **Play**. On startup the module checks the selected pack, its backup and all 44 voice routes. When a patch restores the original routes and leaves the verified sound file in place, the module reconnects it without copying the audio again. It preserves unrelated patch changes and uses the updated mapper as the new restore point.

If Toolbox was already running, it checks once after five seconds without further writes in the game package folder following a mapper change. This check stops at the first client connection. If you press Play before the check finishes, close TERA and restart Toolbox after the update. Check `/8 voice status` before switching packs. An unknown sound file, a partial route change or a conflicting mapping stops automatic repair. Keep the `data` folder and check the warning.

Close TERA and stop the previous Toolbox before switching folders. Each copy keeps its own voice preference. When another copy has installed a verified matching voice, the module can use it read-only. To switch or remove a shared pack, first restore it from the copy that installed it with TERA closed.

Keep the private `data` folder until restoration completes. It contains local preferences, client paths, diagnostics and recovery files. Conflicting mappings and altered packages stop setup to protect the installation.

## Credits

Integration by **CEM**. Voice cue templates derive from Vaewy's JP Elin Voice 18 package. Recordings come from the Elin Character Creation GPK archive and belong to their respective owners.

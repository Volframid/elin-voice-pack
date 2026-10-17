'use strict';
function voiceOf(customize) {
  if (customize && Number.isInteger(customize.voice) && customize.voice >= 0 && customize.voice <= 255) return customize.voice;
  if (typeof customize === 'bigint') return Number(customize >> 48n & 255n);
  return null;
}
module.exports = function NetworkMod(mod) {
  const handle = mod.hook('S_LOGIN', mod.majorPatchVersion >= 114 ? 15 : 14, { filter: { fake: false }, order: 1000 }, event => {
    // S_LOGIN.14 calls its Customize field appearance (not customize).
    const voice = voiceOf(event.appearance);
    const elin = Number.isInteger(event.templateId) && Math.floor(event.templateId / 100) === 110;
    let client;
    try { client = mod.clientMod; } catch (_) {}
    const ready = client ? Boolean(client.installed) : Boolean(mod.globalMod && mod.globalMod.installed);
    const override = ready && elin && voice !== null && voice >= 0 && voice <= 4 && voice !== 4;
    if (override) {
      if (typeof event.appearance === 'bigint') event.appearance = event.appearance & ~(255n << 48n) | 4n << 48n;
      else event.appearance.voice = 4;
    }
    const state = { characterVoice: voice, clientVoice: override ? 4 : voice, templateId: event.templateId, voiceMatchesPack: voice === 4 || override, localVoiceOverride: override, elin };
    state.compositeInstalled = ready;
    try { mod.globalMod.reportPlayer(state); } catch (error) { mod.warn('Could not save character voice diagnostics: ' + error.message); }
    if (voice === null) mod.command.message('Voice selection could not be read; diagnostics saved.');
    else if (elin && ready) mod.command.message('Japanese voice 04 selected locally. Your saved character voice is unchanged.');
    // This incoming login packet goes only to the client. Never send an appearance change to the server.
    if (override) return true;
  });
  this.destructor = () => mod.unhook(handle);
};
module.exports.voiceOf = voiceOf;

/* BioCell-AR: shared audio and bilingual guidance */
(() => {
  'use strict';
  const KEY = 'biocellSoundEnabled';
  const base = new URL('sounds/', document.currentScript.src);
  const files = new Set(['click','correct','wrong','warning','complete','victory','badge']);
  let active = null, utterance = null, guide = null, fallbackEnabled = false;
  const synth = window.speechSynthesis;
  const enabled = () => {
    try { return ['true','on','1'].includes(localStorage.getItem(KEY)); }
    catch (_) { return fallbackEnabled; }
  };
  function stopEffect() {
    if (active) { active.pause(); active = null; }
  }
  function setEnabled(value) {
    fallbackEnabled = !!value;
    try { localStorage.setItem(KEY, String(fallbackEnabled)); } catch (_) {}
    if (!value) stopEffect();
  }
  async function play(name) {
    if (name === 'success') name = 'victory';
    if (!enabled() || !files.has(name) || guide || utterance || synth?.speaking) return false;
    // Don't interrupt a victory fanfare with a button click.
    if (active && !active.paused && active.dataset.cue === 'victory' && name === 'click') return false;
    stopEffect();
    const a = new Audio(new URL(name + '.mp3', base).href);
    a.dataset.cue = name;
    a.volume = name === 'click' ? .45 : .8;
    active = a;
    try { await a.play(); return true; }
    catch (_) { if (active === a) active = null; return false; }
  }
  function chooseVoice(voices, language) {
    const lang = language === 'en' ? 'en' : 'ms';
    const preferred = language === 'en' ? 'en-us' : 'ms-my';
    const female = /\b(female|woman|yasmin|amira|zariyah|zira|aria|jenny|samantha|susan|hazel|sonia|serena|ava|emma|michelle|jane|karen|moira|victoria|allison|joanna|salli)\b/i;
    const male = /\b(male|man|osman|david|mark|guy|ryan|daniel|alex|fred|tom|james)\b/i;
    return voices.filter(v => v.lang.toLowerCase().split(/[-_]/)[0] === lang)
      .sort((a,b) => score(b)-score(a))[0] || null;
    function score(v) {
      const name = v.name || '';
      return (female.test(name) ? 100 : male.test(name) ? -40 : 0)
        + (/natural|neural|premium|enhanced/i.test(name) ? 20 : 0)
        + (v.lang.toLowerCase().replace('_','-') === preferred ? 4 : 0);
    }
  }
  // Narration is independent of the optional sound-effects switch.
  function stopGuide() {
    const old = guide;
    if (old) old.finish(false, 'stopped');
  }
  function playGuide(name, language = 'ms', onFinish = () => {}) {
    stopSpeech();
    stopEffect();
    if (!/^[a-z0-9-]+$/.test(name)) {
      onFinish(false, 'error');
      return false;
    }
    const suffix = language === 'en' ? 'en' : 'bm';
    const a = new Audio(new URL('guides/' + name + '-' + suffix + '.mp3', base).href);
    a.preload = 'auto';
    a.volume = 1;
    let finished = false;
    const state = { finish(ok, reason) {
      if (finished) return;
      finished = true;
      if (guide === state) guide = null;
      a.onended = null;
      a.onerror = null;
      a.pause();
      onFinish(ok, reason);
    }};
    guide = state;
    a.onended = () => state.finish(true, 'ended');
    a.onerror = () => state.finish(false, 'error');
    try {
      Promise.resolve(a.play()).catch(() => state.finish(false, 'error'));
      return true;
    } catch (_) {
      state.finish(false, 'error');
      return false;
    }
  }
  function stopSpeech() {
    stopGuide();
    const old = utterance;
    utterance = null;
    synth?.cancel();
    if (old) old.finish(false);
  }
  function speak(text, language = 'ms', onFinish = () => {}) {
    stopSpeech();
    stopEffect();
    if (!synth || !window.SpeechSynthesisUtterance) { onFinish(false); return false; }
    const u = new SpeechSynthesisUtterance(String(text));
    const en = language === 'en';
    u.lang = en ? 'en-US' : 'ms-MY';
    u.rate = en ? .82 : .92;
    u.pitch = 1;
    const voice = chooseVoice(synth.getVoices(), en ? 'en' : 'ms');
    if (voice) u.voice = voice;
    let finished = false;
    const state = { finish(ok) {
      if (finished) return;
      finished = true;
      if (utterance === state) utterance = null;
      onFinish(ok);
    }};
    utterance = state;
    u.onend = () => state.finish(true);
    u.onerror = () => state.finish(false);
    try { synth.speak(u); return true; }
    catch (_) { state.finish(false); return false; }
  }
  synth?.getVoices();
  window.addEventListener('storage', e => { if (e.key === KEY && !enabled()) stopEffect(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopGuide(); });
  window.addEventListener('pagehide', () => { stopEffect(); stopSpeech(); });
  window.BioCellAudio = Object.freeze({enabled,setEnabled,play,stopEffect,speak,stopSpeech,chooseVoice,playGuide});
})();

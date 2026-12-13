/* ---------------------------------------------------------------------------
   Background music — "After the Storm"
   ---------------------------------------------------------------------------
   · One looped track at a gentle volume, auto-starts with the scene.
   · Browsers block autoplay with sound until the first user gesture, so we try
     to play immediately and, if blocked, silently start on the first
     pointerdown/keydown.
   · A small mute button under the minimap toggles sound; when muted the volume
     icon is crossed out.
   --------------------------------------------------------------------------- */

const TRACK_URL = "./After the Storm.mp3";
const TARGET_VOLUME = 0.4;
const FADE_MS = 1200;

export function createBackgroundMusic() {
  const button = document.getElementById("btn-mute");

  const audio = new Audio(encodeURI(TRACK_URL));
  audio.loop = true;
  audio.preload = "none";
  audio.volume = 0;

  let fading = 0;
  let muted = false;

  function fadeTo(target, done) {
    if (fading) cancelAnimationFrame(fading);
    const start = audio.volume;
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / FADE_MS);
      audio.volume = Math.max(0, Math.min(1, start + (target - start) * k));
      if (k < 1) {
        fading = requestAnimationFrame(step);
      } else {
        fading = 0;
        if (done) done();
      }
    };
    fading = requestAnimationFrame(step);
  }

  function applyButton() {
    if (!button) return;
    button.classList.toggle("is-muted", muted);
    button.setAttribute("aria-pressed", muted ? "true" : "false");
    button.setAttribute("aria-label", muted ? "Unmute music" : "Mute music");
    button.title = muted ? "Unmute music" : "Mute music";
  }

  // The track is 5 MB. Starting it while the 3D models are still downloading
  // makes them compete for bandwidth, so playback waits until the world has
  // finished loading (main.js dispatches "plotos:world-ready").
  let worldReady = false;

  async function play() {
    if (muted || !worldReady) return;
    try {
      if (audio.paused) audio.volume = 0;
      await audio.play();
      fadeTo(TARGET_VOLUME);
    } catch (_) {
      // Autoplay blocked — the gesture listener below will retry once.
    }
  }

  function setMuted(next) {
    muted = next;
    if (muted) {
      fadeTo(0, () => {
        if (muted) audio.pause();
      });
    } else {
      play();
    }
    applyButton();
  }

  // Try as soon as the world is ready (works when the browser allows autoplay).
  window.addEventListener(
    "plotos:world-ready",
    () => {
      worldReady = true;
      play();
    },
    { once: true },
  );

  // Fallback: the first real interaction after load unlocks playback, then we
  // stop trying. Interactions during loading do not start the download.
  function unlock(e) {
    if (!worldReady) return;
    // Let the mute button's own click handler decide when it is the target.
    const onMuteButton =
      e && e.target && e.target.closest && e.target.closest("#btn-mute");
    if (!onMuteButton) play();
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  }
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);

  if (button) {
    button.addEventListener("click", () => setMuted(!muted));
  }

  applyButton();

  return {
    play,
    get muted() {
      return muted;
    },
    setMuted,
    dispose() {
      if (fading) cancelAnimationFrame(fading);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    },
  };
}

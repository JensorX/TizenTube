import { configRead } from '../config.js';
import { notePlaybackSample } from './performanceDiagnostics.js';

const STORE = 'tt-playback-positions-v1';
const MAX_ENTRIES = 200;
let positions = new Map(), dirty = false, flushTimer = null;
let video = null, videoId = null, restored = false, lastPosition = 0;
let lastBeat = Date.now(), frozenBeats = 0, attempts = 0, hiddenAt = 0;
let lastSample = 0, lastRecovery = 0;

try {
  const saved = JSON.parse(localStorage.getItem(STORE) || '[]');
  if (Array.isArray(saved)) positions = new Map(saved.filter(e => Array.isArray(e) && typeof e[0] === 'string').slice(-MAX_ENTRIES));
} catch (_) {}

function flush() {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (!dirty) return;
  try {
    while (positions.size > MAX_ENTRIES) positions.delete(positions.keys().next().value);
    localStorage.setItem(STORE, JSON.stringify(Array.from(positions)));
    dirty = false;
  } catch (_) {}
}
function remember() {
  if (!configRead('enableRememberPosition') || !video || !videoId || !restored) return;
  const at = Number(video.currentTime), duration = Number(video.duration);
  const current = getPlayer();
  if (current && current.id !== videoId) return;
  if (!Number.isFinite(at) || !Number.isFinite(duration) || duration <= 0 || at < 1) return;
  positions.delete(videoId);
  if (at >= 10 && at < duration - 20 && at < duration * 0.95) positions.set(videoId, at);
  dirty = true;
  if (!flushTimer) flushTimer = setTimeout(flush, 5000);
}
function getPlayer() {
  try {
    const player = document.querySelector('.html5-video-player');
    const id = player?.getVideoData?.()?.video_id;
    const media = player?.querySelector('video');
    return id && media ? { id, media } : null;
  } catch (_) { return null; }
}
function attach() {
  const current = getPlayer();
  if (!current) {
    if (video) remember();
    video = null; videoId = null; restored = false; frozenBeats = 0;
    return;
  }
  if (current.media !== video || current.id !== videoId) {
    remember();
    video = current.media; videoId = current.id;
    restored = false; frozenBeats = 0; attempts = 0;
    lastPosition = Number(video.currentTime) || 0;
  }
  if (!restored && Number.isFinite(video.duration) && video.duration > 0) {
    const saved = Number(positions.get(videoId));
    if (configRead('enableRememberPosition') && saved > 10 && saved < video.duration - 20 &&
        saved < video.duration * 0.95 && video.currentTime < saved - 2) {
      try { video.currentTime = saved; } catch (_) { return; }
    }
    restored = true;
  }
}
function bufferedAhead(media) {
  try {
    for (let i = 0; i < media.buffered.length; i++) {
      if (media.currentTime >= media.buffered.start(i) - 0.25 && media.currentTime <= media.buffered.end(i))
        return media.buffered.end(i) - media.currentTime;
    }
  } catch (_) {}
  return 0;
}
function recover(now) {
  if (!configRead('enablePlaybackRecovery') || !video || video.paused || video.seeking || video.ended ||
      video.playbackRate <= 0 || bufferedAhead(video) < 1) { frozenBeats = 0; return; }
  const position = Number(video.currentTime);
  frozenBeats = Math.abs(position - lastPosition) < 0.05 ? frozenBeats + 1 : 0;
  lastPosition = position;
  if (frozenBeats < 2 || attempts >= 2 || now - lastRecovery < 10000) return;
  if (configRead('enablePerformanceDiagnostics')) console.info('[TizenTube performance] stalled playback', {
    position, bufferedSeconds: bufferedAhead(video), readyState: video.readyState, attempts
  });
  attempts++; lastRecovery = now; frozenBeats = 0;
  try {
    if (attempts === 2) video.currentTime = Math.min(position + 1, video.duration - 0.2);
    const playing = video.play();
    if (playing && typeof playing.catch === 'function') playing.catch(() => {});
  } catch (_) {}
}
function resumeAfterGap(gap) {
  if (!configRead('enableResumeAfterStandby') || gap < 60000) return;
  const media = getPlayer()?.media;
  const frozen = media && !media.paused && bufferedAhead(media) > 1 && media.readyState < 3;
  if (gap < 300000 && !frozen) return;
  remember(); flush();
  let retries = 0;
  const page = location.href;
  const reload = () => {
    if (location.href !== page) return;
    if (navigator.onLine === false) {
      if (++retries < 30) setTimeout(reload, 2000);
      return;
    }
    location.reload();
  };
  setTimeout(reload, 1000);
}
setInterval(() => {
  const now = Date.now(), gap = now - lastBeat;
  lastBeat = now;
  if (document.hidden) return;
  if (gap > 60000) resumeAfterGap(gap);
  attach();
  notePlaybackSample(video);
  if (now - lastSample >= 5000) { remember(); lastSample = now; }
  if (gap < 30000) recover(now);
}, 10000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); remember(); flush(); }
  else if (hiddenAt) { const gap = Date.now() - hiddenAt; hiddenAt = 0; lastBeat = Date.now(); resumeAfterGap(gap); attach(); }
});
window.addEventListener('pagehide', () => { remember(); flush(); });
window.addEventListener('hashchange', () => { remember(); attach(); });
document.addEventListener('loadedmetadata', attach, true);

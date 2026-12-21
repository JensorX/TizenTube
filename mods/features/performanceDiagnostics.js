import { configRead } from '../config.js';
let count = 0, total = 0, worst = 0, slowLines = 0;
let lastMedia = null, lastTime = 0, lastAt = 0, stallLines = 0;
const now = () => typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
export function beginParse() {
  return configRead('enablePerformanceDiagnostics') ? now() : null;
}
export function endParse(start) {
  if (start === null) return;
  const ms = now() - start;
  count++; total += ms; worst = Math.max(worst, ms);
  if (ms > 120 && slowLines++ < 20) console.info('[TizenTube performance] slow response processing', Math.round(ms), 'ms');
  if (count >= 100) {
    console.info('[TizenTube performance] responses', count, 'average ms', Math.round(total / count), 'max ms', Math.round(worst));
    count = 0; total = 0; worst = 0;
  }
}
export function timeSection(name, fn) {
  if (!configRead('enablePerformanceDiagnostics')) return fn();
  const start = now();
  try { return fn(); } finally {
    const elapsed = now() - start;
    if (elapsed > 120 && slowLines++ < 20) console.info('[TizenTube performance]', name, Math.round(elapsed), 'ms');
  }
}

export function notePlaybackSample(media) {
  if (!configRead('enablePerformanceDiagnostics') || !media || media.paused || media.seeking) {
    lastMedia = null;
    return;
  }
  const at = now(), position = Number(media.currentTime);
  if (lastMedia === media && lastAt && at - lastAt < 30000) {
    const expected = (at - lastAt) / 1000 * (media.playbackRate || 1);
    const moved = position - lastTime;
    if (expected > 0 && moved >= 0 && moved < expected * 0.6 && stallLines++ < 25) {
      let buffered = 0;
      try {
        for (let i = 0; i < media.buffered.length; i++) {
          if (position >= media.buffered.start(i) && position <= media.buffered.end(i)) {
            buffered = media.buffered.end(i) - position;
            break;
          }
        }
      } catch (_) {}
      console.info('[TizenTube performance] playback slowdown', {
        movedSeconds: Math.round(moved * 10) / 10,
        expectedSeconds: Math.round(expected * 10) / 10,
        bufferedSeconds: Math.round(buffered * 10) / 10,
        readyState: media.readyState
      });
    }
  }
  lastMedia = media; lastTime = position; lastAt = at;
}

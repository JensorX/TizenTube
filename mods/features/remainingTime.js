import { configRead, configChangeEmitter } from '../config.js';

/**
 * remainingTime.js — what is left of the video, and when it will end.
 *
 * Ported from siriusvoid's fork. That version replaces the total with a
 * countdown; this one appends to the total, so the length of the video is
 * still there, and it can also say the clock time the video will finish at.
 *
 * The layout marks each value rather than bracketing it, because three times
 * in a row with nothing to tell them apart cannot be read — "42:17 / 12:04 /
 * 14:35" says nothing about which is which:
 *
 *   42:17                    nothing switched on: the app's own text, untouched
 *   42:17 · -12:04           time left, marked by the minus every player uses
 *   42:17 · →14:35           when it ends, marked by an arrow reading "until"
 *   42:17 · -12:04 · →14:35  both
 *
 * The separator is the middle dot the app itself puts between the parts of a
 * tile's metadata, so the row looks like it belongs there.
 *
 * The finish time follows the playback rate — at 1.5x, twelve minutes of video
 * is eight minutes of waiting — and uses the 12/24 hour setting the on-screen
 * clock already has, rather than asking the same question twice.
 *
 * Their two hard-won findings are kept, because both were established against
 * a real device and neither is guessable:
 *
 *  1. The app rewrites the same element's text back to the total about once a
 *     second during ordinary playback.
 *  2. Seeking tears the duration element down entirely and recreates it as a
 *     new node holding the plain total.
 *
 * So a guard bound to one captured element survives (1) but not (2). What
 * survives both is observing the progress-bar container — which is not torn
 * down — and re-querying the duration element fresh on every check instead of
 * trusting a reference.
 *
 * Only the player's own duration readout is touched. The visually similar
 * duration on a recommendation tile is a different element entirely (a
 * yt-formatted-string with no idomkey) and is never matched by these
 * selectors.
 */

const DURATION_SELECTOR = 'ytlr-progress-bar [idomkey="duration"], [idomkey="time-label"] [idomkey="duration"]';
// The whole progress bar can also be replaced without navigation or a new
// loadedmetadata event. Check its identity periodically, even after attaching.
const CHECK_INTERVAL_MS = 1000;

const pad2 = value => value < 10 ? '0' + value : String(value);
const SEPARATOR = ' · ';
const MINUS = '-';
const UNTIL = '→';

// Everything this feature appended, so the app's own total can be recovered
// from the text on screen. The second alternative is the bracketed layout this
// replaced, so upgrading does not strand a "(-12:04)" that nothing matches.
const OURS = new RegExp(
    '(\\s*·\\s*[' + MINUS + UNTIL + '][^·]*)+$'
    + '|\\s*\\(' + MINUS + '[^)]*\\)\\s*$'
);

// How far the total on screen may sit from the video's own duration before it
// is treated as a leftover from a previous video rather than a deliberate
// wording. Rounding alone accounts for a second.
const TOTAL_TOLERANCE_S = 2;

let video = null;
let desiredText = null;
let guardObserver = null;
let guardContainer = null;
let checkTimer = null;

function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.round(totalSeconds));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;
    const mm = hours > 0 ? pad2(minutes) : String(minutes);
    const ss = pad2(rest);
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * The seconds in an "m:ss" or "h:mm:ss" readout, or null when the text is not
 * one — "LIVE", a chapter name, anything the app words its own way.
 */
function parseTime(text) {
    // No null guard: the one caller hands this the element's text after a
    // replace and a trim, so it is always a string. CodeQL was right to call
    // that branch unreachable (js/unneeded-defensive-code). The conversion
    // stays, since it is what makes the contract explicit rather than a test
    // that can never fire.
    const parts = String(text).trim().split(':');
    if (parts.length < 2 || parts.length > 3) return null;
    let seconds = 0;
    for (let i = 0; i < parts.length; i++) {
        // The leading field carries the hours and may be a single digit; the
        // rest are always padded, so anything else is not a time.
        const pattern = i === 0 ? /^\d{1,3}$/ : /^\d{2}$/;
        if (!pattern.test(parts[i])) return null;
        seconds = (seconds * 60) + Number(parts[i]);
    }
    return seconds;
}

/**
 * The video element the readout should follow.
 *
 * Reported: the remaining time stopped counting down while the length beside
 * it stayed correct. Reproduced: the app rebuilds the player without a
 * hashchange, so a new <video> appears, and this module kept the one it bound
 * at attach time. Its currentTime never moves again, so the countdown freezes
 * on the old video's remainder while the app's own writes keep the new total
 * fresh — exactly the half-updating readout that was described.
 *
 * The duration element is already re-queried on every check for the same
 * class of reason (it is torn down on a seek); the video element was not.
 *
 * Which one, when there are several: a watch page can carry an inline-preview
 * element besides the player, and querySelector returns whichever comes first
 * in the document. The one that is playing and has a real duration is the one
 * the readout is about.
 */
function pickVideo() {
    try {
        const players = document.querySelectorAll('.html5-video-player video');
        const all = players.length ? players : document.querySelectorAll('video');
        let fallback = null;
        for (let i = 0; i < all.length; i++) {
            const el = all[i];
            if (!el) continue;
            const usable = isFinite(el.duration) && el.duration > 0;
            if (usable && !el.paused && el.readyState > 0) return el;
            if (usable && (!fallback || !isFinite(fallback.duration) || fallback.duration <= 0)) fallback = el;
            if (!fallback) fallback = el;
        }
        return fallback;
    } catch (e) { }
    return null;
}

function findDurationEl() {
    const matches = document.querySelectorAll(DURATION_SELECTOR);
    if (matches.length < 2) return matches[0] || null;
    // The TV UI can retain an old, hidden progress bar while mounting the
    // replacement. Prefer the visible readout when more than one exists.
    for (let i = 0; i < matches.length; i++) {
        const el = matches[i];
        if (el.getClientRects().length &&
            (typeof window.getComputedStyle !== 'function' ||
             window.getComputedStyle(el).visibility !== 'hidden')) return el;
    }
    return matches[0];
}

function findGuardContainer(el) {
    return el && (el.closest('ytlr-progress-bar') || el.parentElement);
}

function wantRemaining() {
    try {
        return configRead('enableRemainingTime') === true;
    } catch (e) {
        return false;
    }
}

function wantFinishTime() {
    try {
        return configRead('enableFinishTime') === true;
    } catch (e) {
        return false;
    }
}

function enabled() {
    return wantRemaining() || wantFinishTime();
}

/**
 * The clock time the video will reach its end, as hh:mm.
 *
 * Rounded to the nearest minute: a readout that says 14:35 while the video
 * ends at 14:35:50 is worse than one that says 14:36.
 */
export function finishTimeText(secondsLeft, now) {
    // At 1.5x the remainder passes half again as fast. A rate of zero means
    // nothing is moving, so there is no wall-clock answer to give.
    const reported = video ? video.playbackRate : undefined;
    const rate = (reported === undefined || reported === null || reported === '') ? 1 : Number(reported);
    if (!(rate > 0)) return null;
    const at = new Date((now === undefined ? Date.now() : now) + Math.round(secondsLeft / rate) * 1000);
    // Round to the nearest minute by looking at the seconds we are dropping.
    const end = new Date(at.getTime() + (at.getSeconds() >= 30 ? 60000 : 0));

    let hours = end.getHours();
    let suffix = '';
    try {
        if (configRead('isClock12HourFormat') === true) {
            suffix = hours >= 12 ? ' PM' : ' AM';
            hours = hours % 12 || 12;
        }
    } catch (e) { }
    return pad2(hours) + ':' + pad2(end.getMinutes()) + suffix;
}

/**
 * The text the readout should hold.
 *
 * The total is taken from what the app wrote rather than formatted from
 * video.duration, so a live stream, a chaptered video or any other case where
 * the app shows something other than a plain duration keeps showing it.
 */
function computeDesiredText(el) {
    if (!video || !video.duration || !isFinite(video.duration) || !isFinite(video.currentTime)) return null;
    const raw = el.textContent || '';
    // Whether what is on screen is this feature's own earlier output.
    const leftover = OURS.test(raw);
    let total = raw.replace(OURS, '').trim();
    if (!total) return null;

    // Reported: with the remaining time on, the length of the video stayed at
    // the first video's 34:18 for every video after it, and switching the
    // setting off showed the right length again.
    //
    // The total is read back from the very element this writes to, and the
    // guard below used to write the cached string back over anything the app
    // put there — so the app's new total for the next video was discarded
    // before it could be read, and the old one was re-derived from our own
    // text forever. Two things stop that: the guard now recomputes from what
    // the app wrote (see attach), and a total that is our own leftover is
    // checked against the video actually playing before it is trusted again.
    //
    // Only a leftover is checked. Text the app has just written is taken as
    // it stands, whatever it says: the duration may not have settled for a
    // video that is still loading, and the app's wording is the authority for
    // a live stream or anything else that is not a plain time.
    if (leftover) {
        const shown = parseTime(total);
        if (shown !== null && Math.abs(shown - video.duration) > TOTAL_TOLERANCE_S) {
            total = formatTime(video.duration);
        }
    }
    const secondsLeft = Math.max(0, video.duration - video.currentTime);
    const parts = [total];
    if (wantRemaining()) parts.push(MINUS + formatTime(secondsLeft));
    if (wantFinishTime()) {
        const finish = finishTimeText(secondsLeft);
        if (finish) parts.push(UNTIL + finish);
    }
    // Nothing of ours to add means nothing to write: leave the app's text be.
    if (parts.length === 1) return null;
    return parts.join(SEPARATOR);
}

function apply() {
    if (!enabled()) return;
    if (!video) return;
    const el = findDurationEl();
    if (!el || !guardContainer || !guardContainer.contains(el)) return;
    const next = computeDesiredText(el);
    if (next === null) return;
    desiredText = next;
    if (el.textContent !== desiredText) el.textContent = desiredText;
}

/** Put the app's own total back, for when both settings are switched off. */
function restoreNative() {
    desiredText = null;
    const el = findDurationEl();
    if (!el) return;
    const stripped = (el.textContent || '').replace(OURS, '').trim();
    if (stripped && el.textContent !== stripped) el.textContent = stripped;
}

// The events that move the readout. Listed once, because they are added and
// removed in three places now and a list that drifts leaks listeners.
const VIDEO_EVENTS = ['timeupdate', 'durationchange', 'seeking', 'seeked', 'ratechange'];

function listen(el) {
    if (!el) return;
    for (const name of VIDEO_EVENTS) el.addEventListener(name, apply);
}

function unlisten(el) {
    if (!el) return;
    // A replacement player must not leave listeners on the old video.
    for (const name of VIDEO_EVENTS) el.removeEventListener(name, apply);
}

// Rebind only when the player or its progress bar changes. A full player
// replacement need not emit hashchange or a new loadedmetadata event.
function detach() {
    if (guardObserver) guardObserver.disconnect();
    guardObserver = null;
    guardContainer = null;
    unlisten(video);
    video = null;
    desiredText = null;
}

function reconcile() {
    if (!enabled()) return;

    const nextDuration = findDurationEl();
    const nextContainer = findGuardContainer(nextDuration);
    const nextVideo = nextContainer ? pickVideo() : null;
    if (!nextVideo || !nextContainer) {
        if (video || guardObserver) detach();
        return;
    }

    if (nextVideo !== video || nextContainer !== guardContainer) {
        detach();
        video = nextVideo;
        guardContainer = nextContainer;
        listen(video);
        if (typeof MutationObserver !== 'undefined') {
            guardObserver = new MutationObserver(() => {
                // A seek can replace the duration node. A player rebuild can
                // replace the entire observed container.
                reconcile();
            });
            guardObserver.observe(guardContainer, { characterData: true, childList: true, subtree: true });
        }
    }

    apply();
}

function start() {
    if (!enabled()) return;
    if (checkTimer === null) {
        checkTimer = setInterval(reconcile, CHECK_INTERVAL_MS);
    }
    reconcile();
}

function stop() {
    if (checkTimer !== null) clearInterval(checkTimer);
    checkTimer = null;
    detach();
    restoreNative();
}

// The observer covers text resets within the current progress bar. The
// periodic check also recovers when the whole bar is replaced or appears
// after a slow load, even if no media/navigation event is delivered.
configChangeEmitter.addEventListener('configChange', (ev) => {
    const key = ev?.detail?.key;
    if (key !== 'enableRemainingTime' && key !== 'enableFinishTime') return;
    if (enabled()) start();
    else stop();
});

window.addEventListener('hashchange', reconcile);
document.addEventListener('loadedmetadata', reconcile, true);
document.addEventListener('durationchange', reconcile, true);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reconcile();
});
start();

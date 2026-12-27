import { configRead, configChangeEmitter } from '../config.js';

const BADGE_ID = 'tt-remaining-time';
const CHECK_INTERVAL_MS = 1000;
// The progress bar defines the right edge of the player timeline.
const ANCHORS = [
    { selector: 'ytlr-progress-bar, [idomkey="progress-bar"], .ytp-progress-bar-container', mode: 'bar' },
    { selector: '[idomkey="time-label"], .ytp-time-display', mode: 'label' }
];
const TIME_LABELS = '[idomkey="time-label"], .ytp-time-display';
const TIME_VALUES = '[idomkey="duration"], [idomkey="current-time"], .ytp-time-duration, .ytp-time-current';

let timer = null;
let badge = null;
let anchor = null;
let anchorMode = null;
let media = null;
let observer = null;
let observedParent = null;
let positionedHost = null;

const pad2 = n => n < 10 ? '0' + n : String(n);

function formatTime(seconds) {
    const total = Math.max(0, Math.round(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    return (hours ? hours + ':' + pad2(minutes) : String(minutes)) + ':' + pad2(rest);
}

function enabled(key) {
    return configRead(key) === true;
}

function isEnabled() {
    return enabled('enableRemainingTime') || enabled('enableFinishTime');
}

export function finishTimeText(secondsLeft, now, playbackRate = media?.playbackRate) {
    const rate = playbackRate == null ? 1 : Number(playbackRate);
    if (!isFinite(secondsLeft) || secondsLeft < 0 || !isFinite(rate) || rate <= 0) return null;
    const at = new Date((now === undefined ? Date.now() : now) + secondsLeft / rate * 1000);
    // Round to the nearest minute, as in the original readout.
    const end = new Date(at.getTime() + (at.getSeconds() >= 30 ? 60000 : 0));
    let hours = end.getHours();
    let suffix = '';
    if (enabled('isClock12HourFormat')) {
        suffix = hours >= 12 ? ' PM' : ' AM';
        hours = hours % 12 || 12;
    }
    return pad2(hours) + ':' + pad2(end.getMinutes()) + suffix;
}

function visible(el) {
    if (!el || !el.getClientRects().length) return false;
    return typeof window.getComputedStyle !== 'function' ||
        window.getComputedStyle(el).visibility !== 'hidden';
}

function findAnchor() {
    let fallback = null;
    for (let i = 0; i < ANCHORS.length; i++) {
        const rule = ANCHORS[i];
        const matches = document.querySelectorAll(rule.selector);
        for (let j = 0; j < matches.length; j++) {
            const el = matches[j];
            if (!el.parentElement || el.id === BADGE_ID) continue;
            const candidate = { el, mode: rule.mode };
            if (!fallback) fallback = candidate;
            if (visible(el)) return candidate;
        }
    }
    return fallback;
}

function findHost(next) {
    let host = next.el.parentElement;
    // A time label may live in a narrow flex item. Use a wider ancestor
    // when the progress bar is unavailable.
    if (next.mode === 'label') {
        for (let i = 0; host && host.parentElement && i < 4; i++) {
            if (host.getBoundingClientRect().width >= 240) break;
            host = host.parentElement;
        }
    }
    return host;
}

function nearbyTimeLabel(barRect) {
    const labels = document.querySelectorAll(TIME_LABELS);
    let best = null, distance = Infinity;
    for (let i = 0; i < labels.length; i++) {
        const el = labels[i];
        if (!visible(el)) continue;
        const rect = el.getBoundingClientRect();
        const dy = Math.abs((rect.top + rect.bottom) / 2 - (barRect.top + barRect.bottom) / 2);
        if (rect.right < barRect.left || rect.left > barRect.right || dy > 120 || dy >= distance) continue;
        best = el;
        distance = dy;
    }
    return best;
}

function positionBadge() {
    if (!badge || !observedParent || !anchor) return;
    const hostRect = observedParent.getBoundingClientRect();
    const barRect = anchor.getBoundingClientRect();
    const scaleX = observedParent.offsetWidth ? hostRect.width / observedParent.offsetWidth : 1;
    const scaleY = observedParent.offsetHeight ? hostRect.height / observedParent.offsetHeight : 1;
    const sx = scaleX || 1, sy = scaleY || 1;
    const label = anchorMode === 'bar' ? nearbyTimeLabel(barRect) : anchor;
    const labelRect = label && label.getBoundingClientRect();
    if (label && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(label);
        if (style.font) badge.style.font = style.font;
        if (style.color) badge.style.color = style.color;
        if (style.textShadow) badge.style.textShadow = style.textShadow;
    }
    const center = labelRect ? (labelRect.top + labelRect.bottom) / 2 : barRect.top;
    const right = anchorMode === 'bar' ? (hostRect.right - barRect.right) / sx : 0;
    const top = (center - hostRect.top) / sy - (observedParent.clientTop || 0);
    badge.style.right = Math.max(0, right) + 'px';
    badge.style.top = top + 'px';
    badge.style.transform = labelRect ? 'translateY(-50%)' : 'translateY(-100%)';

    // If the native end timestamp already occupies the right edge, keep
    // the badge above it instead of covering either timestamp.
    let badgeRect = badge.getBoundingClientRect();
    const values = document.querySelectorAll(TIME_VALUES);
    for (let i = 0; i < values.length; i++) {
        if (!visible(values[i])) continue;
        const rect = values[i].getBoundingClientRect();
        if (badgeRect.left < rect.right + 4 && badgeRect.right > rect.left - 4 &&
            badgeRect.top < rect.bottom && badgeRect.bottom > rect.top) {
            const rightEdge = rect.right + 4 + badgeRect.width;
            if (rightEdge <= hostRect.right) {
                badge.style.right = (hostRect.right - rightEdge) / sx + 'px';
                badgeRect = badge.getBoundingClientRect();
                continue;
            }
            badge.style.top = (rect.top - hostRect.top) / sy - (observedParent.clientTop || 0) - 4 + 'px';
            badge.style.transform = 'translateY(-100%)';
            break;
        }
    }
}

function findMedia() {
    const main = document.querySelectorAll('.html5-video-player video, ytlr-player video');
    const videos = main.length ? main : document.querySelectorAll('video');
    let fallback = null;
    for (let i = 0; i < videos.length; i++) {
        const el = videos[i];
        if (el.duration === Infinity && !el.paused && el.readyState > 0) return el;
        if (!isFinite(el.duration) || el.duration <= 0 || !isFinite(el.currentTime)) continue;
        if (!el.paused && el.readyState > 0) return el;
        if (!fallback || visible(el)) fallback = el;
    }
    return fallback;
}

function playbackTimes() {
    media = findMedia();
    if (media) return { duration: media.duration, current: media.currentTime, rate: media.playbackRate };
    // Some builds expose timing on the player before the video element is ready.
    const player = document.querySelector('.html5-video-player');
    if (!player || typeof player.getDuration !== 'function' || typeof player.getCurrentTime !== 'function') return null;
    try {
        const data = typeof player.getVideoData === 'function' ? player.getVideoData() : null;
        if (data?.isLive || data?.isLiveContent) return null;
        return {
            duration: player.getDuration(),
            current: player.getCurrentTime(),
            rate: typeof player.getPlaybackRate === 'function' ? player.getPlaybackRate() : 1
        };
    } catch (_) { return null; }
}

function clearBadge() {
    if (observer) observer.disconnect();
    observer = null;
    observedParent = null;
    if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
    if (positionedHost) {
        if (positionedHost.el.style.position === 'relative') positionedHost.el.style.position = positionedHost.previous;
        positionedHost = null;
    }
    badge = null;
    anchor = null;
    anchorMode = null;
}

function mount(next) {
    clearBadge();
    anchor = next.el;
    anchorMode = next.mode;
    observedParent = findHost(next);
    if (!observedParent) return;
    badge = document.createElement('span');
    badge.id = BADGE_ID;
    badge.style.cssText = 'position:absolute;white-space:nowrap;pointer-events:none;z-index:1;color:white;font:inherit;';
    if (typeof window.getComputedStyle === 'function' && window.getComputedStyle(observedParent).position === 'static') {
        positionedHost = { el: observedParent, previous: observedParent.style.position };
        observedParent.style.position = 'relative';
    }
    observedParent.appendChild(badge);
    if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(update);
        // Watch only the immediate parent for removal or replacement of the badge.
        observer.observe(observedParent, { childList: true });
    }
}

function update() {
    if (!isEnabled()) return;
    const times = playbackTimes();
    const next = findAnchor();
    if (!times || !isFinite(times.duration) || times.duration <= 0 || !isFinite(times.current) || !next) {
        clearBadge();
        return;
    }
    const parent = findHost(next);
    if (!badge || anchor !== next.el || anchorMode !== next.mode || badge.parentNode !== parent) mount(next);
    if (!badge) return;

    const left = Math.max(0, times.duration - times.current);
    const parts = [];
    if (enabled('enableRemainingTime')) parts.push('-' + formatTime(left));
    if (enabled('enableFinishTime')) {
        const end = finishTimeText(left, undefined, times.rate);
        if (end) parts.push('→' + end);
    }
    const text = parts.join(' · ');
    if (badge.textContent !== text) badge.textContent = text;
    if (!text) clearBadge();
    else positionBadge();
}

function start() {
    if (!isEnabled()) return;
    if (timer === null) timer = setInterval(update, CHECK_INTERVAL_MS);
    update();
}

function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    clearBadge();
    media = null;
}

configChangeEmitter.addEventListener('configChange', ev => {
    const key = ev?.detail?.key;
    if (key !== 'enableRemainingTime' && key !== 'enableFinishTime' && key !== 'isClock12HourFormat') return;
    if (isEnabled()) start();
    else stop();
});

window.addEventListener('hashchange', update);
document.addEventListener('loadedmetadata', update, true);
document.addEventListener('durationchange', update, true);
document.addEventListener('ratechange', update, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
start();

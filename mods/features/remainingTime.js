import { configRead, configChangeEmitter } from '../config.js';

const BADGE_ID = 'tt-remaining-time';
const CHECK_INTERVAL_MS = 1000;
// Prefer the native time readout. Some TV layouts only expose the progress bar.
const ANCHORS = [
    { selector: '[idomkey="time-label"] [idomkey="duration"], ytlr-progress-bar [idomkey="duration"], .ytp-time-duration', mode: 'after' },
    { selector: '[idomkey="time-label"], .ytp-time-display', mode: 'inside' },
    { selector: 'ytlr-progress-bar, [idomkey="progress-bar"]', mode: 'bar' }
];

let timer = null;
let badge = null;
let anchor = null;
let anchorMode = null;
let media = null;
let observer = null;
let observedParent = null;
let positionedBar = null;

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
    if (positionedBar) {
        positionedBar.el.style.position = positionedBar.previous;
        positionedBar = null;
    }
    badge = null;
    anchor = null;
    anchorMode = null;
}

function mount(next) {
    clearBadge();
    anchor = next.el;
    anchorMode = next.mode;
    badge = document.createElement('span');
    badge.id = BADGE_ID;
    badge.style.cssText = 'font:inherit;color:inherit;white-space:nowrap;pointer-events:none;';
    if (anchorMode === 'after') {
        anchor.parentNode.insertBefore(badge, anchor.nextSibling);
        observedParent = anchor.parentNode;
    } else {
        if (anchorMode === 'bar') {
            if (typeof window.getComputedStyle === 'function' && window.getComputedStyle(anchor).position === 'static') {
                positionedBar = { el: anchor, previous: anchor.style.position };
                anchor.style.position = 'relative';
            }
            badge.style.cssText += 'position:absolute;left:0;bottom:100%;z-index:1;';
        }
        anchor.appendChild(badge);
        observedParent = anchor;
    }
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
    const parent = next.mode === 'after' ? next.el.parentNode : next.el;
    if (!badge || anchor !== next.el || anchorMode !== next.mode || badge.parentNode !== parent) mount(next);

    const left = Math.max(0, times.duration - times.current);
    const parts = [];
    if (enabled('enableRemainingTime')) parts.push('-' + formatTime(left));
    if (enabled('enableFinishTime')) {
        const end = finishTimeText(left, undefined, times.rate);
        if (end) parts.push('→' + end);
    }
    const text = parts.join(' · ');
    const prefix = anchorMode === 'bar' ? '' : ' · ';
    if (badge.textContent !== (text ? prefix + text : '')) badge.textContent = text ? prefix + text : '';
    if (!text) clearBadge();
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

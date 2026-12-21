import { configRead } from '../config.js';
import { t } from 'i18next';
import { findVideoId, injectDislikes } from './returnYoutubeDislikeCore.js';

const dislikeCache = new Map();
const pendingRequests = new Map();
const injectableResponses = new Map();
let currentVideoId = null;
const MAX_CACHED_VIDEOS = 200;

function videoIdFromLocation() {
    try {
        const route = location.hash ? location.hash.substring(1) : location.href;
        return new URL(route, location.href).searchParams.get('v');
    } catch (error) {
        return null;
    }
}

function selectVideo(videoId) {
    if (!videoId) return;
    currentVideoId = videoId;
    fetchDislikes(videoId);
}

function isInjectableResponse(response) {
    return Boolean(response?.transportControls || response?.engagementPanels);
}

function rememberInjectableResponse(videoId, response) {
    // Only the most recent response is needed while a request is pending.
    if (videoId && isInjectableResponse(response)) injectableResponses.set(videoId, response);
}

function injectCachedDislikes(videoId) {
    const votes = dislikeCache.get(videoId);
    if (!votes) return;

    const label = t('general.dislikes') || 'Dislikes';
    const response = injectableResponses.get(videoId);
    if (response) {
        injectDislikes(response, votes, label);
        injectableResponses.delete(videoId);
    }
}

function fetchDislikes(videoId) {
    if (!videoId || dislikeCache.has(videoId) || pendingRequests.has(videoId)) return;

    const request = fetch(`https://returnyoutubedislikeapi.com/Votes?videoId=${videoId}`)
        .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        })
        .then(data => {
            if (dislikeCache.size >= MAX_CACHED_VIDEOS) dislikeCache.delete(dislikeCache.keys().next().value);
            dislikeCache.set(videoId, data);
            injectCachedDislikes(videoId);
        })
        .catch(error => {
            console.error(`[RYD] Fetching dislikes for ${videoId} failed`, error);
        })
        .then(() => {
            pendingRequests.delete(videoId);
            injectableResponses.delete(videoId);
        });

    pendingRequests.set(videoId, request);
}

// Initial check if we are already on a video page
function processParsedResponse(response) {
    if (!configRead('enableReturnYoutubeDislike')) return response;

    const responseVideoId = findVideoId(response);
    if (responseVideoId) selectVideo(responseVideoId);

    const videoId = responseVideoId || currentVideoId;
    if (!videoId) return response;

    if (pendingRequests.has(videoId)) rememberInjectableResponse(videoId, response);
    injectCachedDislikes(videoId);
    return response;
}

const origParse = JSON.parse;
const patchedParse = function () {
    return processParsedResponse(origParse.apply(this, arguments));
};

function installParserHooks() {
    window.JSON.parse = patchedParse;

    if (window._yttv) {
        for (const key in window._yttv) {
            if (window._yttv[key] && window._yttv[key].JSON && window._yttv[key].JSON.parse !== patchedParse) {
                window._yttv[key].JSON.parse = patchedParse;
            }
        }
    }
}

function handleNavigation() {
    if (!configRead('enableReturnYoutubeDislike')) return;
    selectVideo(videoIdFromLocation());
    installParserHooks();
}

selectVideo(videoIdFromLocation());
installParserHooks();

['hashchange', 'popstate', 'yt-navigate-finish', 'yt-page-data-updated'].forEach(eventName => {
    window.addEventListener(eventName, handleNavigation, false);
});

// YouTube TV may replace its JSON namespace during an in-player navigation.
let hookCheckCount = 0;
const hookCheck = setInterval(() => {
    installParserHooks();
    if (++hookCheckCount >= 15) clearInterval(hookCheck);
}, 1000);

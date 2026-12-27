import test from 'node:test';
import assert from 'node:assert/strict';

test('shows timing beside native controls and recovers after UI replacement', async () => {
    const savedInterval = globalThis.setInterval;
    const savedClearInterval = globalThis.clearInterval;
    const timers = new Map();
    const observers = [];
    let timerId = 0;
    let readouts = [], labels = [], bars = [], videos = [];
    let player = null;

    class Element extends EventTarget {
        constructor(text = '', shown = true) {
            super();
            this.textContent = text;
            this.shown = shown;
            this.children = [];
            this.parentNode = null;
            this.style = { cssText: '', position: '' };
            this.id = '';
        }
        get parentElement() { return this.parentNode; }
        get nextSibling() {
            if (!this.parentNode) return null;
            const siblings = this.parentNode.children;
            return siblings[siblings.indexOf(this) + 1] || null;
        }
        getClientRects() { return this.shown ? [1] : []; }
        appendChild(el) { return this.insertBefore(el, null); }
        insertBefore(el, before) {
            if (el.parentNode) el.parentNode.removeChild(el);
            const index = before ? this.children.indexOf(before) : this.children.length;
            assert.notEqual(index, -1);
            this.children.splice(index, 0, el);
            el.parentNode = this;
            return el;
        }
        removeChild(el) {
            const index = this.children.indexOf(el);
            assert.notEqual(index, -1);
            this.children.splice(index, 1);
            el.parentNode = null;
        }
    }

    globalThis.setInterval = (callback, delay) => {
        assert.equal(delay, 1000);
        timers.set(++timerId, callback);
        return timerId;
    };
    globalThis.clearInterval = id => timers.delete(id);
    globalThis.window = Object.assign(new EventTarget(), {
        localStorage: { 'ytaf-configuration': JSON.stringify({
            enableRemainingTime: true, enableFinishTime: true, isClock12HourFormat: false
        }) },
        getComputedStyle: el => ({ visibility: 'visible', position: el.style.position || 'static' })
    });
    globalThis.document = Object.assign(new EventTarget(), {
        createElement: () => new Element(),
        querySelectorAll: selector => {
            if (selector.includes('time-label"] [idomkey="duration"]')) return readouts;
            if (selector.includes('.ytp-time-display')) return labels;
            if (selector.includes('[idomkey="progress-bar"]')) return bars;
            if (selector.includes('video')) return videos;
            return [];
        },
        querySelector: () => player
    });
    globalThis.MutationObserver = class {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe(target) { this.target = target; }
        disconnect() { this.target = null; }
    };
    const tick = () => { for (const callback of [...timers.values()]) callback(); };
    const makeVideo = (duration, currentTime, playbackRate = 1) =>
        Object.assign(new Element(), { duration, currentTime, playbackRate, paused: false, readyState: 2 });

    try {
        const { configWrite } = await import('../config.js');
        const { finishTimeText } = await import('./remainingTime.js');
        assert.equal(timers.size, 1);
        for (let i = 0; i < 10; i++) tick();

        const parent = new Element();
        const duration = new Element('2:00');
        parent.appendChild(duration);
        readouts = [duration];
        videos = [makeVideo(120, 30, 2)];
        tick();
        const badge = parent.children[1];
        assert.equal(duration.textContent, '2:00');
        assert.match(badge.textContent, /^ · -1:30 · →\d\d:\d\d$/);
        assert.equal(finishTimeText(120, new Date(2026, 0, 1, 12, 0, 0).getTime(), 2), '12:01');

        // Native text updates leave the independent badge intact.
        duration.textContent = '2:00';
        videos[0].currentTime = 60;
        tick();
        assert.match(badge.textContent, /-1:00/);
        parent.removeChild(badge);
        observers.at(-1).callback();
        assert.equal(parent.children.length, 2);

        // A hidden old readout must not win over the new one.
        const newParent = new Element();
        const newDuration = new Element('4:00');
        newParent.appendChild(newDuration);
        duration.shown = false;
        readouts = [duration, newDuration];
        videos = [makeVideo(240, 60)];
        tick();
        assert.match(newParent.children[1].textContent, /-3:00/);
        assert.equal(parent.children.length, 1);

        // Layouts without a native duration can use the time label or bar.
        readouts = [];
        const root = new Element();
        const label = new Element();
        root.appendChild(label);
        labels = [label];
        tick();
        assert.match(label.children[0].textContent, /-3:00/);
        labels = [];
        const bar = new Element();
        root.appendChild(bar);
        bars = [bar];
        tick();
        assert.match(bar.children[0].textContent, /^-3:00 · →/);
        assert.equal(bar.style.position, 'relative');

        configWrite('enableRemainingTime', false);
        assert.match(bar.children[0].textContent, /^→/);
        configWrite('enableFinishTime', false);
        assert.equal(bar.children.length, 0);
        assert.equal(bar.style.position, '');
        assert.equal(timers.size, 0);

        // The player API can supply time before a video element is ready.
        videos = [];
        player = { getDuration: () => 180, getCurrentTime: () => 20, getPlaybackRate: () => 1 };
        configWrite('enableRemainingTime', true);
        assert.equal(bar.children[0].textContent, '-2:40');
        videos = [makeVideo(Infinity, 30)];
        tick();
        assert.equal(bar.children.length, 0);
        configWrite('enableRemainingTime', false);
    } finally {
        globalThis.setInterval = savedInterval;
        globalThis.clearInterval = savedClearInterval;
    }
});

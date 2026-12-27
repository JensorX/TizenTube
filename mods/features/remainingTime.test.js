import test from 'node:test';
import assert from 'node:assert/strict';

test('places timing at the right edge of the timeline without covering timestamps', async () => {
    const savedInterval = globalThis.setInterval;
    const savedClearInterval = globalThis.clearInterval;
    const timers = new Map(), observers = [];
    let timerId = 0, bars = [], labels = [], values = [], videos = [];
    let player = null;
    const rect = (left, top, width, height) => ({
        left, top, width, height, right: left + width, bottom: top + height
    });

    class Element extends EventTarget {
        constructor(bounds = rect(0, 0, 0, 0), text = '') {
            super();
            this.bounds = bounds;
            this.textContent = text;
            this.children = [];
            this.parentNode = null;
            this.style = { cssText: '', position: '' };
            this.id = '';
        }
        get parentElement() { return this.parentNode; }
        get offsetWidth() { return this.bounds.width; }
        get offsetHeight() { return this.bounds.height; }
        getClientRects() { return this.bounds.width && this.bounds.height ? [this.bounds] : []; }
        getBoundingClientRect() {
            if (this.id === 'tt-remaining-time' && this.parentNode) {
                const host = this.parentNode.bounds;
                const right = host.right - (parseFloat(this.style.right) || 0);
                const center = host.top + (parseFloat(this.style.top) || 0);
                const top = center - (this.style.transform === 'translateY(-100%)' ? 20 : 10);
                return rect(right - 120, top, 120, 20);
            }
            return this.bounds;
        }
        appendChild(el) {
            if (el.parentNode) el.parentNode.removeChild(el);
            this.children.push(el);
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
            if (selector.includes('ytlr-progress-bar')) return bars;
            if (selector.includes('ytp-time-duration')) return values;
            if (selector.includes('.ytp-time-display')) return labels;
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
        Object.assign(new Element(rect(0, 0, 800, 450)), { duration, currentTime, playbackRate, paused: false, readyState: 2 });

    try {
        const { configWrite } = await import('../config.js');
        const { finishTimeText } = await import('./remainingTime.js');
        for (let i = 0; i < 10; i++) tick();
        const host = new Element(rect(20, 40, 800, 100));
        const bar = new Element(rect(40, 105, 760, 8));
        const label = new Element(rect(40, 75, 100, 20), '0:30 / 2:00');
        host.appendChild(bar);
        host.appendChild(label);
        bars = [bar]; labels = [label]; values = [label];
        videos = [makeVideo(120, 30, 2)];
        tick();
        const badge = host.children[2];
        assert.equal(label.textContent, '0:30 / 2:00');
        assert.match(badge.textContent, /^-1:30 · →\d\d:\d\d$/);
        assert.equal(badge.style.right, '20px');
        assert.equal(badge.style.top, '45px');
        assert.equal(badge.style.transform, 'translateY(-50%)');
        assert.equal(finishTimeText(120, new Date(2026, 0, 1, 12, 0, 0).getTime(), 2), '12:01');

        videos[0].currentTime = 60;
        tick();
        assert.match(badge.textContent, /-1:00/);
        host.removeChild(badge);
        observers.at(-1).callback();
        assert.equal(host.children.length, 3);

        // A right-hand native timestamp must not be covered.
        values = [label, new Element(rect(740, 75, 60, 20), '2:00')];
        tick();
        assert.equal(host.children[2].style.transform, 'translateY(-100%)');
        assert.equal(host.children[2].style.top, '31px');

        // Replacing the whole timeline should move the badge to the new host.
        const newHost = new Element(rect(0, 0, 640, 100));
        const newBar = new Element(rect(10, 70, 620, 8));
        const newLabel = new Element(rect(10, 40, 100, 20), '4:00');
        newHost.appendChild(newBar); newHost.appendChild(newLabel);
        bars = [newBar]; labels = [newLabel]; values = [newLabel];
        videos = [makeVideo(240, 60)];
        tick();
        assert.equal(host.children.length, 2);
        assert.match(newHost.children[2].textContent, /-3:00/);
        assert.equal(newHost.children[2].style.right, '10px');

        bars = [];
        tick();
        assert.match(newHost.children[2].textContent, /-3:00/);
        configWrite('enableRemainingTime', false);
        assert.match(newHost.children[2].textContent, /^→/);
        configWrite('enableFinishTime', false);
        assert.equal(newHost.children.length, 2);
        assert.equal(newHost.style.position, '');
        assert.equal(timers.size, 0);

        videos = [];
        player = { getDuration: () => 180, getCurrentTime: () => 20, getPlaybackRate: () => 1 };
        configWrite('enableRemainingTime', true);
        assert.equal(newHost.children[2].textContent, '-2:40');
        videos = [makeVideo(Infinity, 30)];
        tick();
        assert.equal(newHost.children.length, 2);
        configWrite('enableRemainingTime', false);
    } finally {
        globalThis.setInterval = savedInterval;
        globalThis.clearInterval = savedClearInterval;
    }
});

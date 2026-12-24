import test from 'node:test';
import assert from 'node:assert/strict';

test('recovers late and replaced progress bars without navigation or media events', async () => {
    const savedInterval = globalThis.setInterval;
    const savedClearInterval = globalThis.clearInterval;
    const timers = new Map();
    const observers = [];
    let timerId = 0;
    let currentVideo = null;
    let currentLabel = null;
    let hiddenLabel = null;

    globalThis.setInterval = (callback, delay) => {
        assert.equal(delay, 1000);
        timers.set(++timerId, callback);
        return timerId;
    };
    globalThis.clearInterval = id => timers.delete(id);
    globalThis.window = Object.assign(new EventTarget(), {
        localStorage: { 'ytaf-configuration': JSON.stringify({
            enableRemainingTime: true, enableFinishTime: true, isClock12HourFormat: false
        }) }
    });
    globalThis.document = Object.assign(new EventTarget(), {
        querySelector: () => currentLabel,
        querySelectorAll: selector => selector.includes('duration')
            ? [hiddenLabel, currentLabel].filter(Boolean)
            : currentVideo ? [currentVideo] : []
    });
    globalThis.MutationObserver = class {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe(container) { this.container = container; }
        disconnect() { this.container = null; }
    };

    function makePlayer(duration, currentTime, text) {
        const video = Object.assign(new EventTarget(), {
            duration, currentTime, playbackRate: 1, paused: false, readyState: 2
        });
        const container = { contains: label => label === currentLabel && label.container === container };
        const label = { textContent: text, container, closest: () => container, getClientRects: () => [1] };
        return { video, label, container };
    }
    const tick = () => { for (const callback of [...timers.values()]) callback(); };

    try {
        const { configWrite } = await import('../config.js');
        await import('./remainingTime.js');
        assert.equal(timers.size, 1);
        for (let i = 0; i < 10; i++) tick();

        const first = makePlayer(120, 30, '2:00');
        currentVideo = first.video;
        currentLabel = first.label;
        tick();
        assert.match(first.label.textContent, /^2:00 · -1:30 · →\d\d:\d\d$/);
        assert.equal(observers.at(-1).container, first.container);

        first.label.textContent = '2:00';
        observers.at(-1).callback();
        assert.match(first.label.textContent, /-1:30/);

        const second = makePlayer(240, 60, '4:00');
        const oldObserver = observers.at(-1);
        hiddenLabel = { ...first.label, getClientRects: () => [] };
        currentVideo = second.video;
        currentLabel = second.label;
        tick();
        assert.equal(oldObserver.container, null);
        assert.equal(observers.at(-1).container, second.container);
        assert.match(second.label.textContent, /^4:00 · -3:00 · →/);

        second.video.currentTime = 120;
        second.video.playbackRate = 2;
        second.video.dispatchEvent(new Event('ratechange'));
        assert.match(second.label.textContent, /-2:00/);
        configWrite('enableRemainingTime', false);
        assert.match(second.label.textContent, /^4:00 · →/);
        configWrite('enableFinishTime', false);
        assert.equal(second.label.textContent, '4:00');
        assert.equal(timers.size, 0);
        assert.equal(observers.at(-1).container, null);

        configWrite('enableRemainingTime', true);
        assert.equal(timers.size, 1);
        assert.equal(second.label.textContent, '4:00 · -2:00');
        configWrite('enableRemainingTime', false);
    } finally {
        globalThis.setInterval = savedInterval;
        globalThis.clearInterval = savedClearInterval;
    }
});

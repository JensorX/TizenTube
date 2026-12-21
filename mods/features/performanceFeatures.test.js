import test from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: key => store[key] ?? null,
  setItem: (key, value) => { store[key] = value; }
};
globalThis.window = { localStorage: { 'ytaf-configuration': '{}' }, addEventListener() {} };
globalThis.location = { hash: '#/home' };
const { filterVideoItems, filterFeedShelves } = await import('./feedFilters.js');
const { classifyBadges } = await import('./videoBadges.js');
const { readBranding, writeBranding } = await import('./deArrowCache.js');

const tile = (id, style, label) => ({ tileRenderer: {
  contentId: id, onSelectCommand: { watchEndpoint: { videoId: id } },
  header: { badges: style || label ? [{ metadataBadgeRenderer: { style, label } }] : [] }
}});
test('detects members and paid badges without matching titles', () => {
  assert.equal(classifyBadges(tile('abcdefghijk', 'BADGE_STYLE_TYPE_MEMBERS_ONLY')).category, 'members');
  assert.equal(classifyBadges(tile('abcdefghijk', '', 'Kostenpflichtig')).category, 'paid');
  assert.equal(classifyBadges({ tileRenderer: { title: 'Kostenpflichtig' } }), null);
});
test('filters paid and members videos and preserves first duplicate', () => {
  const seen = new Set();
  const result = filterVideoItems([
    tile('abcdefghijk'), tile('abcdefghijk'), tile('12345678901', '', 'Nur für Kanalmitglieder'),
    tile('ABCDEFGHIJK', '', 'Kostenpflichtig'), tile('zyxwvutsrqp')
  ], seen);
  assert.deepEqual(result.map(x => x.tileRenderer.contentId), ['abcdefghijk', 'zyxwvutsrqp']);
});
test('removes premium and survey shelves while keeping ordinary shelves', () => {
  const shelves = [
    { shelfRenderer: { title: { simpleText: 'YouTube Premium' } } },
    { feedbackSurveyRenderer: {} },
    { shelfRenderer: { title: { simpleText: 'Recommended' }, content: { horizontalListRenderer: { items: [tile('abcdefghijk')] } } } }
  ];
  filterFeedShelves(shelves);
  assert.equal(shelves.length, 1);
  assert.equal(shelves[0].shelfRenderer.title.simpleText, 'Recommended');
});
test('branding cache remembers hits and misses', () => {
  writeBranding('abcdefghijk', 'Title', 12);
  writeBranding('12345678901', null, null);
  assert.deepEqual(readBranding('abcdefghijk'), { title: 'Title', thumbTimestamp: 12 });
  assert.deepEqual(readBranding('12345678901'), { title: null, thumbTimestamp: null });
  assert.equal(readBranding('not-a-video'), null);
});

import { configRead } from '../config.js';
import { classifyBadges } from './videoBadges.js';

export function videoIdOf(item) {
  const tile = item?.tileRenderer || item?.richItemRenderer?.content?.tileRenderer;
  const id = tile?.onSelectCommand?.watchEndpoint?.videoId || tile?.contentId
    || item?.lockupViewModel?.contentId
    || item?.compactVideoRenderer?.videoId || item?.videoRenderer?.videoId || null;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export function filterVideoItems(items, seen = null) {
  if (!Array.isArray(items)) return items;
  const members = configRead('hideMembersOnlyVideos');
  const paid = configRead('hidePaidVideos');
  const dedupe = !!seen && configRead('hideDuplicateVideos');
  if (!members && !paid && !dedupe) return items;
  return items.filter(item => {
    const id = videoIdOf(item);
    if (!id) return true;
    if (members || paid) {
      const category = classifyBadges(item)?.category;
      if ((members && category === 'members') || (paid && category === 'paid')) return false;
    }
    if (dedupe) {
      if (seen.has(id)) return false;
      seen.add(id);
    }
    return true;
  });
}
function titleText(entry) {
  const sr = entry?.shelfRenderer;
  const title = sr?.headerRenderer?.shelfHeaderRenderer?.avatarLockup?.avatarLockupRenderer?.title
    || sr?.headerRenderer?.shelfHeaderRenderer?.title || sr?.title;
  return String(title?.simpleText || title?.runs?.map(r => r?.text || '').join('') || '').toLowerCase();
}
let seen = new Set();
let seenPage = '';
export function filterFeedShelves(shelves, watchPage = false, continuation = false) {
  if (!Array.isArray(shelves)) return;
  const hash = typeof location !== 'undefined' ? location.hash : '';
  const page = hash.split('?')[0];
  const allowDedupe = !watchPage && !/\/(watch|playlist)(?:\/|$)/i.test(page);
  if (page !== seenPage || (!continuation && !watchPage)) { seenPage = page; seen = new Set(); }
  for (let i = shelves.length - 1; i >= 0; i--) {
    const entry = shelves[i];
    const keys = Object.keys(entry || {});
    const title = titleText(entry);
    const survey = keys.some(k => /survey|questionnaire/i.test(k))
      || /hilf uns.*(?:besser|verbessern)|help us improve|help us make youtube/i.test(title);
    const badges = entry?.shelfRenderer?.headerRenderer?.shelfHeaderRenderer?.avatarLockup?.avatarLockupRenderer?.badges;
    const premium = /youtube premium/.test(title) ||
      (title.includes('premium') && Array.isArray(badges) && badges.some(b => String(b?.metadataBadgeRenderer?.style || '').includes('YPC')));
    if ((configRead('hideSurveys') && survey)
      || (configRead('hidePremiumShelves') && entry?.shelfRenderer && premium)) {
      shelves.splice(i, 1);
    }
  }
  // Walk in display order so the first occurrence remains visible.
  for (const entry of shelves) {
    const base = entry?.richSectionRenderer?.content || entry;
    const holders = [base?.shelfRenderer?.content?.horizontalListRenderer,
      base?.shelfRenderer?.content?.verticalListRenderer,
      base?.shelfRenderer?.content?.gridRenderer];
    for (const holder of holders) {
      if (!Array.isArray(holder?.items)) continue;
      holder.items = filterVideoItems(holder.items, allowDedupe ? seen : null);
    }
  }
  for (let i = shelves.length - 1; i >= 0; i--) {
    const base = shelves[i]?.richSectionRenderer?.content || shelves[i];
    const list = base?.shelfRenderer?.content;
    const holder = list?.horizontalListRenderer || list?.verticalListRenderer || list?.gridRenderer;
    if (holder && Array.isArray(holder.items) && !holder.items.length) shelves.splice(i, 1);
  }
}
if (typeof window !== 'undefined') {
  const reset = () => { seen = new Set(); seenPage = ''; };
  window.addEventListener('hashchange', reset);
  window.addEventListener('popstate', reset);
}

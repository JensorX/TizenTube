import { readBranding, writeBranding } from './deArrowCache.js';
import { filterFeedShelves, filterVideoItems } from './feedFilters.js';
import { beginParse, endParse, timeSection } from './performanceDiagnostics.js';
import { configRead } from '../config.js';
import Chapters from '../ui/chapters.js';
import resolveCommand from '../resolveCommand.js';
import { timelyAction, longPressData, MenuServiceItemRenderer, ShelfRenderer, TileRenderer, ButtonRenderer } from '../ui/ytUI.js';
import { PatchSettings } from '../ui/customYTSettings.js';
import { t } from 'i18next';

/**
 * This is a minimal reimplementation of the following uBlock Origin rule:
 * https://github.com/uBlockOrigin/uAssets/blob/3497eebd440f4871830b9b45af0afc406c6eb593/filters/filters.txt#L116
 *
 * This in turn calls the following snippet:
 * https://github.com/gorhill/uBlock/blob/bfdc81e9e400f7b78b2abc97576c3d7bf3a11a0b/assets/resources/scriptlets.js#L365-L470
 *
 * Seems like for now dropping just the adPlacements is enough for YouTube TV
 */
const origParse = JSON.parse;
let parseDepth = 0;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  if (parseDepth) return r;
  parseDepth++;
  const timing = beginParse();
  try {
    const adBlockEnabled = configRead('enableAdBlock');
    const signinReminderEnabled = configRead('enableSigninReminder');


    // Video type detection for playback-speed overrides.
    if (r.videoDetails) {
      window.musicVideoType = r.videoDetails.musicVideoType || null;
      window.isLiveStream = r.videoDetails.isLiveContent === true || r.videoDetails.isLive === true;
    }

    if (r.adPlacements && adBlockEnabled) {
      r.adPlacements = [];
    }

    // Also set playerAds to false, just incase.
    if (r.playerAds && adBlockEnabled) {
      r.playerAds = false;
    }

    // Also set adSlots to an empty array, emptying only the adPlacements won't work.
    if (r.adSlots && adBlockEnabled) {
      r.adSlots = [];
    }

    if (r.paidContentOverlay && !configRead('enablePaidPromotionOverlay')) {
      r.paidContentOverlay = null;
    }

    if (r?.streamingData?.adaptiveFormats) {
      const disableAV1 = configRead('disableAV1');
      const disableVP9 = configRead('disableVP9');
      const disableAVC = configRead('disableAVC');
      const disableVP8 = configRead('disableVP8');
      const disableHEVC = configRead('disableHEVC');
      const disable60fps = configRead('disable60fps');
      const preferredCodec = configRead('videoPreferredCodec');

      r.streamingData.adaptiveFormats = r.streamingData.adaptiveFormats.filter(format => {
        if (format.mimeType.startsWith('audio/')) return true;

        const lowerMime = format.mimeType.toLowerCase();
        if (disableAV1 && (lowerMime.includes('av1') || lowerMime.includes('av01'))) return false;
        if (disableVP9 && (lowerMime.includes('vp9') || lowerMime.includes('vp09'))) return false;
        if (disableAVC && (lowerMime.includes('avc') || lowerMime.includes('avc1'))) return false;
        if (disableVP8 && (lowerMime.includes('vp8') || lowerMime.includes('vp08'))) return false;
        if (disableHEVC && (lowerMime.includes('hev') || lowerMime.includes('hvc'))) return false;
        if (disable60fps && format.fps > 30) return false;

        return true;
      });

      if (preferredCodec !== 'any') {
        const hasPreferredCodec = r.streamingData.adaptiveFormats.some(format => format.mimeType.includes(preferredCodec));
        if (hasPreferredCodec) {
          r.streamingData.adaptiveFormats = r.streamingData.adaptiveFormats.filter(format => {
            if (format.mimeType.startsWith('audio/')) return true;
            return format.mimeType.includes(preferredCodec);
          });
        }
      }
    }

    // Drop "masthead" ad from home screen
    if (
      r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content
        ?.sectionListRenderer?.contents
    ) {
      if (!signinReminderEnabled) {
        r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents =
          r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents.filter(
            (elm) => !elm.feedNudgeRenderer
          );
      }

      if (adBlockEnabled) {
        r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents =
          r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents.filter(
            (elm) => !elm.adSlotRenderer
          );

        for (const shelve of r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents) {
          if (shelve.shelfRenderer && shelve.shelfRenderer.content?.horizontalListRenderer?.items) {
            shelve.shelfRenderer.content.horizontalListRenderer.items =
              shelve.shelfRenderer.content.horizontalListRenderer.items.filter(
                (item) => !item.adSlotRenderer
              );
          }
        }
      }

      processShelves(r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents);
    }

    if (r.endscreen && configRead('enableHideEndScreenCards')) {
      r.endscreen = null;
    }

    if (r.messages && Array.isArray(r.messages) && !configRead('enableYouThereRenderer')) {
      r.messages = r.messages.filter(
        (msg) => !msg?.youThereRenderer
      );
    }

    // Remove shorts ads
    if (!Array.isArray(r) && r?.entries && adBlockEnabled) {
      r.entries = r.entries?.filter(
        (elm) => !elm?.command?.reelWatchEndpoint?.adClientParams?.isAd
      );
    }

    // Patch settings

    if (r?.title?.runs) {
      PatchSettings(r);
    }

    if (r?.videoDetails && r?.streamingData && !r.contents && !r.continuationContents &&
        !r.playerOverlays && !r.transportControls && !r.title) return r;

    // DeArrow Implementation. I think this is the best way to do it. (DOM manipulation would be a pain)

    if (r?.contents?.sectionListRenderer?.contents) {
      processShelves(r.contents.sectionListRenderer.contents);
    }

    if (r?.continuationContents?.sectionListContinuation?.contents) {
      processShelves(r.continuationContents.sectionListContinuation.contents, true, true);
    }

    if (r?.continuationContents?.horizontalListContinuation?.items) {
      r.continuationContents.horizontalListContinuation.items = filterVideoItems(r.continuationContents.horizontalListContinuation.items);
      deArrowify(r.continuationContents.horizontalListContinuation.items);
      hqify(r.continuationContents.horizontalListContinuation.items);
      addLongPress(r.continuationContents.horizontalListContinuation.items);
      r.continuationContents.horizontalListContinuation.items = hideVideo(r.continuationContents.horizontalListContinuation.items);
    }

    if (r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.content?.gridRenderer?.items) {
      const grid = r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.gridRenderer;
      grid.items = filterVideoItems(grid.items,
        /\/(watch|playlist)(?:[/?]|$)/i.test(location.hash) ? null : new Set());
      addLongPress(grid.items);
    }

    if (r?.continuationContents?.gridContinuation?.items) {
      const grid = r.continuationContents.gridContinuation;
      grid.items = filterVideoItems(grid.items,
        /\/(watch|playlist)(?:[/?]|$)/i.test(location.hash) ? null : new Set());
      addLongPress(grid.items);
    }

    if (r?.contents?.tvBrowseRenderer?.content?.tvSecondaryNavRenderer?.sections) {
      for (let i = 0; i < r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections.length; i++) {
        const section = r.contents.tvBrowseRenderer.content.tvSecondaryNavRenderer.sections[i].tvSecondaryNavSectionRenderer;
        if (!section || !section.tabs) continue;

        if (configRead('sortSubscriptionsByAlphabet')) {
          section.tabs.sort((a, b) => {
            if (a.tabRenderer.selected && !b.tabRenderer.selected) return -1;
            if (!a.tabRenderer.selected && b.tabRenderer.selected) return 1;
            return a.tabRenderer.title.localeCompare(b.tabRenderer.title);
          });
        }

        for (let j = 0; j < section.tabs.length; j++) {
          const tab = section.tabs[j];
          const content = tab.tabRenderer.content?.tvSurfaceContentRenderer?.content;
          if (content?.sectionListRenderer?.contents) {
            const index = section.tabs.indexOf(tab);
            const clone = content.sectionListRenderer.contents;
            processShelves(clone);
            section.tabs[index].tabRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents = clone;
          }
          if (content?.gridRenderer?.items) {
            addLongPress(content.gridRenderer.items);
          }
        }
      }
    }

    if (r?.contents?.singleColumnWatchNextResults?.pivot?.sectionListRenderer) {
      if (configRead('hideRelatedVideosPlayer')) {
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents = [{}];
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.continuations = [];
      }
      if (!signinReminderEnabled) {
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents =
          r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents.filter(
            (elm) => !elm.alertWithActionsRenderer
          );
      }
      processShelves(r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents, false);
      if (window.queuedVideos.videos.length > 0) {
        const queuedVideosClone = window.queuedVideos.videos.slice();
        queuedVideosClone.unshift(TileRenderer(
          'Clear Queue',
          {
            customAction: {
              action: 'CLEAR_QUEUE'
            }
          }));
        r.contents.singleColumnWatchNextResults.pivot.sectionListRenderer.contents.unshift(ShelfRenderer(
          'Queued Videos',
          queuedVideosClone,
          queuedVideosClone.findIndex(v => v.contentId === window.queuedVideos.lastVideoId) !== -1 ?
            queuedVideosClone.findIndex(v => v.contentId === window.queuedVideos.lastVideoId)
            : 0
        ));
      }
    }
    /*
   
    Chapters are disabled due to the API removing description data which was used to generate chapters
   
    if (r?.contents?.singleColumnWatchNextResults?.results?.results?.contents && configRead('enableChapters')) {
      const chapterData = Chapters(r);
      r.frameworkUpdates.entityBatchUpdate.mutations.push(chapterData);
      resolveCommand({
        "clickTrackingParams": "null",
        "loadMarkersCommand": {
          "visibleOnLoadKeys": [
            chapterData.entityKey
          ],
          "entityKeys": [
            chapterData.entityKey
          ]
        }
      });
    }*/

    // Manual SponsorBlock Skips

    if (r?.playerOverlays?.playerOverlayRenderer) {
      const playerOverlay = r.playerOverlays.playerOverlayRenderer;
      const existingTimelyActions = Array.isArray(playerOverlay.timelyActionRenderers)
        ? playerOverlay.timelyActionRenderers.filter(action =>
          action?.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_SHOPPING' &&
          action?.timelyActionRenderer?.type !== 'TIMELY_ACTION_TYPE_NFL_WATERMARK'
        )
        : [];
      playerOverlay.timelyActionRenderers = existingTimelyActions;

      if (configRead('sponsorBlockManualSkips').length > 0 && window?.sponsorblock?.segments) {
        const manualSkippedSegments = configRead('sponsorBlockManualSkips');
        for (const segment of window.sponsorblock.segments) {
          if (manualSkippedSegments.includes(segment.category)) {
            const timelyActionData = timelyAction(
              t('sponsorblock.toasts.skip', { segment: t(`sponsorblock.segments.${segment.category}`) }),
              'SKIP_NEXT',
              {
                clickTrackingParams: null,
                showEngagementPanelEndpoint: {
                  customAction: {
                    action: 'SKIP',
                    parameters: {
                      time: segment.segment[1]
                    }
                  }
                }
              },
              segment.segment[0] * 1000,
              segment.segment[1] * 1000 - segment.segment[0] * 1000
            );
            playerOverlay.timelyActionRenderers.push(timelyActionData);
          }
        }
      }
    }

    if (r?.transportControls?.transportControlsRenderer?.promotedActions && configRead('enableSponsorBlockHighlight')) {
      if (window?.sponsorblock?.segments) {
        const category = window.sponsorblock.segments.find(seg => seg.category === 'poi_highlight');
        if (category) {
          r.transportControls.transportControlsRenderer.promotedActions.push({
            type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_SPONSORBLOCK_HIGHLIGHT',
            button: {
              buttonRenderer: ButtonRenderer(
                false,
                t('sponsorblock.toasts.skipToHighlight'),
                'SKIP_NEXT',
                {
                  clickTrackingParams: null,
                  customAction: {
                    action: 'SKIP',
                    parameters: {
                      time: category.segment[0]
                    }
                  }
                })
            }
          });
        }
      }
    }

    if (r?.contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer?.header?.channelHeaderRenderer?.buttons) {
      const channelHeader = r.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.header.channelHeaderRenderer;
      let browseId = null;
      for (const service of r.responseContext?.serviceTrackingParams || []) {
        for (const param of service.params || []) {
          if (param.key === 'browse_id') {
            browseId = param.value;
            break;
          }
        }
        if (browseId) break;
      }
      const title = channelHeader.title?.simpleText;
      if (browseId && title) {
        const sidebarContentsOrder = configRead('sidebarContentsOrder');
        const inSidebar = Array.isArray(sidebarContentsOrder) && sidebarContentsOrder.some(orderItem =>
          (typeof orderItem === 'object' ? orderItem.browseId : orderItem) === browseId
        );
        channelHeader.buttons.push({
          buttonRenderer: ButtonRenderer(
            false,
            inSidebar ? t('settings.options.uiSettings.options.sortSidebarContents.removeFromSidebar') :
              t('settings.options.uiSettings.options.sortSidebarContents.addToSidebar'),
            inSidebar ? 'REMOVE' : 'ADD',
            {
              customAction: {
                action: 'ADD_OR_REMOVE_CHANNEL_TO_SIDEBAR',
                parameters: { browseId, title }
              }
            }
          )
        });
      }
    }
  } catch (e) {
    console.error('An error occured while processing the JSON:', e);
  } finally {
    parseDepth--;
    endParse(timing);
  }

  return r;
};

// Fix playback issues

const origStringify = JSON.stringify;
JSON.stringify = function (value, replacer, space) {
  if (value?.playbackContext?.contentPlaybackContext) {
    if (!value.playbackContext.contentPlaybackContext.isInlinePlaybackNoAd) {
      const copiedValue = { ...value, playbackContext: {
        ...value.playbackContext, contentPlaybackContext: {
          ...value.playbackContext.contentPlaybackContext, isInlinePlaybackNoAd: true
        }
      }};
      return origStringify.call(this, copiedValue, replacer, space);
    }
  }
  return origStringify.call(this, value, replacer, space);
};

window.JSON.stringify = JSON.stringify;

// Patch JSON.parse to use the custom one
window.JSON.parse = JSON.parse;
for (const key in window._yttv) {
  if (window._yttv[key] && window._yttv[key].JSON && window._yttv[key].JSON.parse) {
    window._yttv[key].JSON.parse = JSON.parse;
  }
}


function processShelves(shelves, shouldAddPreviews = true, continuation = false) {
  timeSection('feed filters', () => filterFeedShelves(shelves, !shouldAddPreviews, continuation));
  for (const shelve of shelves) {
    if (shelve.shelfRenderer) {
      if (!shelve.shelfRenderer.tvhtml5Style) shelve.shelfRenderer.tvhtml5Style = { effects: {} };
      if (configRead('disableEnlargingThumbnails')) shelve.shelfRenderer.tvhtml5Style.effects.enlarge = false;
      if (configRead('enableShrinkingThumbnails')) shelve.shelfRenderer.tvhtml5Style.effects.shrink = true;
      if (!shelve.shelfRenderer.content?.horizontalListRenderer?.items) continue;
      const list = shelve.shelfRenderer.content.horizontalListRenderer;
      deArrowify(list.items);
      hqify(shelve.shelfRenderer.content.horizontalListRenderer.items);
      addLongPress(shelve.shelfRenderer.content.horizontalListRenderer.items);
      if (shouldAddPreviews) {
        addPreviews(shelve.shelfRenderer.content.horizontalListRenderer.items);
      }
      shelve.shelfRenderer.content.horizontalListRenderer.items = hideVideo(shelve.shelfRenderer.content.horizontalListRenderer.items);
      if (!configRead('enableShorts')) {
        if (shelve.shelfRenderer.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS') {
          shelves.splice(shelves.indexOf(shelve), 1);
          continue;
        }
        shelve.shelfRenderer.content.horizontalListRenderer.items = shelve.shelfRenderer.content.horizontalListRenderer.items.filter(item => item.tileRenderer?.tvhtml5ShelfRendererType !== 'TVHTML5_TILE_RENDERER_TYPE_SHORTS');

        shelve.shelfRenderer.content.horizontalListRenderer.items = shelve.shelfRenderer.content.horizontalListRenderer.items.filter(item => !item.tileRenderer?.onSelectCommand?.reelWatchEndpoint);
      }
    }
  }
}

function addPreviews(items) {
  if (!configRead('enablePreviews')) return;
  for (const item of items) {
    if (item.tileRenderer) {
      const watchEndpoint = item.tileRenderer.onSelectCommand;
      const copiedEndpoint = JSON.parse(JSON.stringify(watchEndpoint));
      if (item.tileRenderer?.onFocusCommand?.playbackEndpoint) continue;
      if (item.tileRenderer?.onFocusCommand?.commandExecutorCommand) continue;
      item.tileRenderer.onFocusCommand = {
        startInlinePlaybackCommand: {
          blockAdoption: true,
          caption: false,
          delayMs: 3000,
          durationMs: 40000,
          muted: false,
          restartPlaybackBeforeSeconds: 10,
          resumeVideo: true,
          playbackEndpoint: copiedEndpoint
        }
      };
    }
  }
}

const brandingQueue = [];
const brandingPending = new Set();
let brandingActive = 0;
function runBrandingQueue() {
  while (brandingActive < 5 && brandingQueue.length) {
    const { id, item } = brandingQueue.shift();
    brandingActive++;
    fetch(`https://sponsor.ajay.app/api/branding?videoID=${id}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!data) return;
        const best = list => Array.isArray(list) && list.length
          ? list.reduce((a, b) => a.votes > b.votes ? a : b) : null;
        const title = best(data.titles)?.title || null;
        const timestamp = best(data.thumbnails)?.timestamp ?? null;
        writeBranding(id, title, timestamp);
        applyBranding(item, id, { title, thumbTimestamp: timestamp });
      }).catch(() => {}).then(() => {
        brandingPending.delete(id);
        brandingActive--;
        runBrandingQueue();
      });
  }
}
function applyBranding(item, id, branding) {
  if (!branding) return;
  const tile = item.tileRenderer;
  try {
    if (branding.title) tile.metadata.tileMetadataRenderer.title.simpleText = branding.title;
    if (branding.thumbTimestamp !== null && configRead('enableDeArrowThumbnails')) {
      tile.header.tileHeaderRenderer.thumbnail.thumbnails = [{
        url: `https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=${id}&time=${branding.thumbTimestamp}`,
        width: 1280, height: 640
      }];
    }
  } catch (_) {}
}
function deArrowify(items) {
  if (!configRead('enableDeArrow')) return;
  for (const item of items) {
    const id = item.tileRenderer?.contentId || item.tileRenderer?.onSelectCommand?.watchEndpoint?.videoId;
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) continue;
    const cached = readBranding(id);
    if (cached) {
      applyBranding(item, id, cached);
    } else if (!brandingPending.has(id)) {
      brandingPending.add(id);
      brandingQueue.push({ id, item });
    }
  }
  runBrandingQueue();
}

function hqify(items) {
  for (const item of items) {
    if (!item.tileRenderer) continue;
    if (item.tileRenderer.style !== 'TILE_STYLE_YTLR_DEFAULT') continue;
    if (configRead('enableHqThumbnails')) {
      if (!item.tileRenderer.onSelectCommand?.watchEndpoint?.videoId) continue;
      if (!item.tileRenderer.header?.tileHeaderRenderer?.thumbnail?.thumbnails?.[0]?.url) continue;
      const videoID = item.tileRenderer.onSelectCommand.watchEndpoint.videoId;
      const queryArgs = item.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails[0].url.split('?')[1];
      item.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails = [
        {
          url: `https://i.ytimg.com/vi/${videoID}/sddefault.jpg${queryArgs ? `?${queryArgs}` : ''}`,
          width: 640,
          height: 480
        }
      ];
    }
  }
}

function addLongPress(items) {
  for (const item of items) {
    if (!item.tileRenderer) continue;
    if (item.tileRenderer.style !== 'TILE_STYLE_YTLR_DEFAULT') continue;
    if (item.tileRenderer.onLongPressCommand?.showMenuCommand?.menu?.menuRenderer?.items) {
        const copiedItem = JSON.parse(JSON.stringify(item));
        item.tileRenderer.onLongPressCommand.showMenuCommand.menu.menuRenderer.items.push(MenuServiceItemRenderer('Add to Queue', {
          clickTrackingParams: null,
          playlistEditEndpoint: {
            customAction: {
              action: 'ADD_TO_QUEUE',
              parameters: copiedItem
            }
          }
        }));
      continue;
    }
    if (!configRead('enableLongPress')) continue;
    if (!item.tileRenderer?.metadata?.tileMetadataRenderer) continue;
    if (!item.tileRenderer?.header?.tileHeaderRenderer?.thumbnail?.thumbnails) continue;
    if (!item.tileRenderer.onSelectCommand?.watchEndpoint) continue;
    const copiedItem = JSON.parse(JSON.stringify(item));
    const subtitleNode = copiedItem.tileRenderer.metadata.tileMetadataRenderer.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text;
    if (!subtitleNode) continue;
    const subtitle = subtitleNode;
    const data = longPressData({
      videoId: copiedItem.tileRenderer.contentId,
      thumbnails: copiedItem.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails,
      title: copiedItem.tileRenderer.metadata.tileMetadataRenderer.title.simpleText,
      subtitle: subtitle.runs ? subtitle.runs[0].text : subtitle.simpleText,
      watchEndpointData: copiedItem.tileRenderer.onSelectCommand.watchEndpoint,
      item: copiedItem
    });
    item.tileRenderer.onLongPressCommand = data;
  }
}

function hideVideo(items) {
  return items.filter(item => {
    if (!item.tileRenderer) return true;
    const progressBar = item.tileRenderer.header?.tileHeaderRenderer?.thumbnailOverlays?.find(overlay => overlay.thumbnailOverlayResumePlaybackRenderer)?.thumbnailOverlayResumePlaybackRenderer;
    if (!progressBar) return true;
    const pages = configRead('hideWatchedVideosPages');
    if (!pages.length) return true;
    const hash = location.hash.substring(1);
    const pageName = hash === '/' ? 'home' : hash.startsWith('/search') ? 'search' : hash.split('?')[1]?.split('&')[0]?.split('=')[1]?.replace('FE', '')?.replace('topics_', '') ?? '';
    if (!pages.includes(pageName)) return true;

    const percentWatched = (progressBar.percentDurationWatched || 0);
    return percentWatched <= configRead('hideWatchedVideosThreshold');
  });
}

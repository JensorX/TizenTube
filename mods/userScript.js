import initPatches from "./features/standaloneUserscript.js";
if (window.location.hostname === 'localhost') {
    initPatches();
}
import "./features/userAgentSpoofing.js";
import "./features/highTierConfigSpoof.js";
import "./features/bixbyMicFix.js";
import "./features/remoteKeyBridge.js";
import "./features/voiceSearchInputGuard.js";
import "whatwg-fetch";
import "core-js/proposals/object-getownpropertydescriptors";

import './translations/index.js'
import "./domrect-polyfill";
import "./features/adblock.js";
import "./features/sponsorblock.js";
import "./features/remainingTime.js";
import "./features/playbackStability.js";
import "./ui/ui.js";
import "./ui/speedUI.js";
import "./ui/theme.js";
import "./ui/settings.js";
import "./ui/disableWhosWatching.js";
import "./features/moreSubtitles.js";
import "./features/forceDisableCaptions.js";
import "./features/updater.js";
import "./features/pictureInPicture.js";
import "./features/preferredVideoQuality.js";
import "./features/videoQueuing.js";
import "./features/enableFeatures.js";
import "./ui/customUI.js";
import "./ui/customGuideAction.js";
import "./features/autoFrameRate.js";
import "./ui/clock.js";
import "./features/returnYoutubeDislike.js";
import "./features/lowMemoryMode.js";
import "./features/youtubeTamers.js";

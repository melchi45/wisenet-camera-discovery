// src/shared-v2/window.ts -- entry point. See docs/window-ui/DESIGN.md for
// the module structure. Written fresh from docs/window-ui/SRS.md, not
// copied from src/shared/window.ts -- see docs/window-ui/MRD.md/PRD.md.

import { setupToolbar } from './modules/toolbar';
import { setupPlayerEvents } from './modules/playerEvents';
import { createPlayerListSelect, setupSession } from './modules/session';
import { setupDevice } from './modules/device';
import { setupVideoControl } from './modules/videoControl';
import { setupPlayback } from './modules/playback';
import { setupPlaybackBookmarks } from './modules/playbackBookmarks';
import { setupPlaybackCalendar, updatePlaybackSunapiUIVisibility } from './modules/playbackCalendar';
import { setupAudio } from './modules/audio';
import { setupFisheyeDewarp } from './modules/fisheyeDewarp';
import { setupBackup } from './modules/backup';
import { setupInstantPlayback } from './modules/instantPlayback';
import { setupScreen } from './modules/screen';
import { setupDebugPanels } from './modules/debugPanels';
import { setupOnvifEventToast } from './modules/onvifEventToast';
import { setupUpdateNotice } from './modules/updateNotice';
import { setupAgentPanel } from './modules/agent/agentPanel';
import { setupOnvifEventHistory } from './modules/onvifEventHistory';
import { setupShortcuts } from './modules/shortcuts';
import { setupLogDock } from './modules/logDock';
import { setupConnectionPanel } from './modules/connectionPanel';
import { setupStreamLoader } from './modules/streamLoader';
import { setupChannelGrid } from './modules/channelGrid';
import { setupDiscovery } from './modules/discovery';
import { setupSavedAccounts } from './modules/savedAccounts';
import { setupRecording } from './modules/recording/recordingControl';
import { setupVideoAnalysis } from './modules/analysis/analysisControl';
import { setupPixelDensity } from './modules/pixelDensityControl';
import { setupModals } from './modules/modals';
import { setupSplitLayout } from './modules/dynamicLayout';
import { setupStaticDemoBanner } from './modules/staticDemo';
import { isExtensionBridgeMode, startExtensionBridge } from './modules/extensionBridge';
import { initI18n, setLanguage } from '../component/i18n/i18n';
import { getUiLanguageSetting, onUiLanguageSettingChanged } from '../component/settings-dashboard/settings-dashboard';

document.addEventListener('DOMContentLoaded', () => {
  // docs/i18n-component/: first, so every module below builds its text in
  // the chosen language. A change in ⚙️ Settings applies it right away.
  initI18n(getUiLanguageSetting());
  onUiLanguageSettingChanged(setLanguage);

  setupToolbar();
  setupStaticDemoBanner();
  setupSplitLayout();

  // Must run before setupSession()/setupPlayerEvents(): both assume
  // #player_list already exists as a <select> (FR-3.1).
  createPlayerListSelect();

  // Must run before setupDiscovery(): it populates #player_list's
  // <option>s, and setupDiscovery() ends by calling onPlayerSelect() once
  // unconditionally (SRS FR-15.1 / docs/control-panel-data-binding.md §2,
  // corrected) -- that call needs a real option already selected.
  setupPlayerEvents();

  setupSession();
  setupDevice();
  setupVideoControl();
  setupPlayback();
  setupPlaybackBookmarks(); // FR-7.11
  setupPlaybackCalendar();
  // Initial state: Live mode, SUNAPI off -- both #playback_control and
  // #playback_control_calendar start hidden (FR-7.8). Live-mode's own
  // default doesn't otherwise call this, so set it explicitly once here.
  updatePlaybackSunapiUIVisibility();
  setupAudio();
  setupFisheyeDewarp();
  setupBackup();
  setupInstantPlayback();
  setupRecording(); // docs/recording/, extension only
  setupVideoAnalysis(); // docs/video-analysis/, extension only
  setupPixelDensity(); // FR-6.17
  setupScreen();
  setupDebugPanels();
  // FR-12.9: after setupDebugPanels(), which mounts #onvif_disclosure (a
  // popup click opens it).
  setupOnvifEventToast();
  setupOnvifEventHistory(); // FR-12.13
  setupUpdateNotice(); // FR-12.17, extension only
  setupAgentPanel(); // docs/ai-requests/, extension only
  setupShortcuts(); // FR-6.16
  // FR-2.8: after setupDebugPanels() (the four <details> it mounts are the
  // dock's tabs).
  setupLogDock();
  // FR-4.12: connection card, device summary, Control tabs, recent devices.
  // Before setupDiscovery(), whose initial onPlayerSelect() may already
  // start a SUNAPI chain that reports into the status line.
  setupConnectionPanel();
  // FR-6.15: page-owned "waiting for video" loader (after setupPlayerEvents(),
  // which set each element's loading = false).
  setupStreamLoader();
  setupChannelGrid(); // FR-5.5

  setupSavedAccounts(); // docs/saved-accounts/, extension only
  setupDiscovery();
  setupModals();

  // FR-1.6: GitHub Pages static demo only -- list the devices the installed
  // extension already knows, without starting a new discovery round.
  if (isExtensionBridgeMode()) {
    startExtensionBridge(false);
  }
});

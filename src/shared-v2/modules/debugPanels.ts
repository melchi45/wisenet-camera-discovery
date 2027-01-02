// Debug/Discovery/RTSP disclosure panels -- SRS FR-12. See
// docs/disclosure-component/ for the mountDisclosure() component itself,
// docs/textarea-search-component/ for the per-panel mountTextareaSearch()
// sticky-scroll + search bar wired in alongside each one below, and
// docs/log-archive-component/ for the mountLogArchive() "Save to file"
// button + rotation (whose settings live in
// docs/settings-dashboard-component/, mounted once at the bottom of
// setupDebugPanels() below since this function already owns everything
// about the four log panels).

import { mountDisclosure } from '../../component/disclosure/disclosure';
import { mountTextareaSearch } from '../../component/textarea-search/textarea-search';
import { mountLogArchive } from '../../component/log-archive/log-archive';
import { mountSettingsDashboardTrigger, mountSettingsForm } from '../../component/settings-dashboard/settings-dashboard';
import { mountSwitch } from '../../component/switch/switch';
import { mountLocalDiscoveryServerSettings } from './localDiscoveryServerSettings';
import { mountUpdateSettings } from './updateNotice';
import { mountStartupWindowSettings } from './startupWindowSettings';
import { mountOnvifDiscoverySettings, setupOnvifDevices } from './onvifDevices';
import { mountEngineSettings } from './analysis/analysisControl';
import { mountCheckSharingSettings } from './checkSharingSettings';
import { mountChangeNotificationSettings } from './changeNotificationSettings';
import { mountEventAlertSettings } from './eventAlertSettings';
import { mountWebhookSettings } from './webhookSettings';
import { mountCameraCertificateSettings } from './cameraCertificate';
import { state } from './state';
import {
  appendDiscoveryLogLine,
  appendDiscoveryLogText,
  scrollbottom,
  scrollbottomdiscovery,
  scrollbottomonvif,
  scrollbottomrtsp,
  scrollLogPanelToBottomNow,
  trimLogPanel,
} from './helpers';

// The classic `scripts/socket.js` (src/common/scripts/socket.ts) global.
declare var socket: any;

export function oncleardebug(): void {
  (document.getElementById('debug') as HTMLTextAreaElement).value = '';
  scrollbottom();
}

export function onchangeusedebug(): void {
  state.useDebug = (document.getElementById('use_debug') as HTMLInputElement).checked;
}

export function onclearonvif(): void {
  (document.getElementById('onvif_info') as HTMLTextAreaElement).value = '';
  scrollbottomonvif();
}

export function onchangeuseonvif(): void {
  state.useOnvif = (document.getElementById('use_onvif') as HTMLInputElement).checked;
}

export function onchangeonvifbeautify(): void {
  state.onvifBeautify = (document.getElementById('onvif_beautify') as HTMLInputElement).checked;
}

/** FR-12.10 */
export function oncleardiscovery(): void {
  (document.getElementById('result') as HTMLTextAreaElement).value = '';
  scrollbottomdiscovery();
}

/** FR-12.10 */
export function onchangeusediscovery(): void {
  state.useDiscovery = (document.getElementById('use_discovery') as HTMLInputElement).checked;
}

/** FR-12.10 */
export function onchangediscoverybeautify(): void {
  state.discoveryBeautify = (document.getElementById('discovery_beautify') as HTMLInputElement).checked;
}

/** FR-12.10 */
export function onclearrtsp(): void {
  (document.getElementById('rtsp') as HTMLTextAreaElement).value = '';
  scrollbottomrtsp();
}

/** FR-12.10: route socket.ts's own `#result` writes through
 *  appendDiscoveryLogText()/appendDiscoveryLogLine(), so the Discovery
 *  panel's Use/Beautify controls (and appendLogPanelLine()'s ceiling,
 *  archive and sticky-scroll) apply to them too. socket.ts is reused
 *  unmodified from src/shared/ (docs/window-ui/PRD.md's Non-Goals), so this
 *  wraps the page's own `socket` object instead of forking it:
 *   - logStatus() is replaced outright -- all it does is append a line.
 *   - displayResult() keeps running in full (knownDevices, the
 *     `wisenet-discover-result` broadcast), but with `#result`'s id taken
 *     away for the duration of the call, so its own `value +=` write and its
 *     `discover` dispatch both hit the "no #result" early return. The device
 *     object it built is read back from socket.knownDevices, written as one
 *     gated/beautified line, and the same `discover` event is dispatched here
 *     -- unconditionally, so the discovery table fills even with Use off.
 *  socket.onDevice() calls `socket.displayResult(...)` by property lookup,
 *  so replacing the property is enough. */
function installDiscoveryLogHooks(): void {
  if (typeof socket === 'undefined' || socket === null) {
    return;
  }
  socket.logStatus = (text: string) => {
    appendDiscoveryLogText(String(text));
  };

  const originalDisplayResult = socket.displayResult;
  if (typeof originalDisplayResult !== 'function') {
    return;
  }
  socket.displayResult = function (data: any) {
    const resultEl = document.getElementById('result');
    if (resultEl !== null) {
      resultEl.id = 'result-suppressed';
    }
    try {
      originalDisplayResult.call(socket, data);
    } finally {
      if (resultEl !== null) {
        resultEl.id = 'result';
      }
    }
    if (resultEl === null) {
      return; // socket.ts's own behavior: no #result, no event.
    }
    const result = data && socket.knownDevices ? socket.knownDevices[data.chIP] : undefined;
    if (result === undefined) {
      return;
    }
    appendDiscoveryLogLine(result);
    window.dispatchEvent(new CustomEvent('discover', { detail: { data: result } }));
  };
}

export function setupDebugPanels(): void {
  (document.getElementById('debug') as HTMLTextAreaElement).addEventListener('input', function (this: HTMLTextAreaElement) {
    if (this.value.length > this.maxLength) {
      this.value = this.value.substring(0, this.maxLength);
    }
  });

  document.getElementById('clear_debug')!.addEventListener('click', oncleardebug);
  (document.getElementById('use_debug') as HTMLInputElement).checked = true;
  document.getElementById('use_debug')!.addEventListener('change', onchangeusedebug);

  (document.getElementById('onvif_info') as HTMLTextAreaElement).addEventListener('input', function (this: HTMLTextAreaElement) {
    if (this.value.length > this.maxLength) {
      this.value = this.value.substring(0, this.maxLength);
    }
  });

  document.getElementById('clear_onvif')!.addEventListener('click', onclearonvif);
  (document.getElementById('use_onvif') as HTMLInputElement).checked = true;
  document.getElementById('use_onvif')!.addEventListener('change', onchangeuseonvif);

  (document.getElementById('onvif_beautify') as HTMLInputElement).checked = true;
  document.getElementById('onvif_beautify')!.addEventListener('change', onchangeonvifbeautify);
  mountSwitch({
    containerId: 'onvif_beautify_toggle',
    variant: 'segmented',
    options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }],
  });

  mountDisclosure({
    containerId: 'debug_disclosure',
    defaultOpen: false,
    headerCheckboxId: 'use_debug',
    headerButtonId: 'clear_debug',
  });
  const debugArchive = mountLogArchive({ containerId: 'debug_archive', targetId: 'debug' });
  mountTextareaSearch({ containerId: 'debug_search', targetId: 'debug', onSearchArchive: debugArchive.searchArchive });

  document.getElementById('clear_discovery')!.addEventListener('click', oncleardiscovery);
  (document.getElementById('use_discovery') as HTMLInputElement).checked = true;
  document.getElementById('use_discovery')!.addEventListener('change', onchangeusediscovery);

  (document.getElementById('discovery_beautify') as HTMLInputElement).checked = false;
  document.getElementById('discovery_beautify')!.addEventListener('change', onchangediscoverybeautify);
  mountSwitch({
    containerId: 'discovery_beautify_toggle',
    variant: 'segmented',
    options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }],
  });
  installDiscoveryLogHooks();

  mountDisclosure({
    containerId: 'discovery_disclosure',
    defaultOpen: false,
    headerCheckboxId: 'use_discovery',
    headerButtonId: 'clear_discovery',
  });
  const discoveryArchive = mountLogArchive({ containerId: 'discovery_archive', targetId: 'result' });
  mountTextareaSearch({ containerId: 'discovery_search', targetId: 'result', onSearchArchive: discoveryArchive.searchArchive });

  document.getElementById('clear_rtsp')!.addEventListener('click', onclearrtsp);
  mountDisclosure({ containerId: 'rtsp_disclosure', defaultOpen: false, headerButtonId: 'clear_rtsp' });
  const rtspArchive = mountLogArchive({ containerId: 'rtsp_archive', targetId: 'rtsp' });
  mountTextareaSearch({ containerId: 'rtsp_search', targetId: 'rtsp', onSearchArchive: rtspArchive.searchArchive });

  mountDisclosure({
    containerId: 'onvif_disclosure',
    defaultOpen: false,
    headerCheckboxId: 'use_onvif',
    headerButtonId: 'clear_onvif',
  });
  const onvifArchive = mountLogArchive({ containerId: 'onvif_archive', targetId: 'onvif_info' });
  mountTextareaSearch({ containerId: 'onvif_search', targetId: 'onvif_info', onSearchArchive: onvifArchive.searchArchive });

  // `#result` used to be the one log panel this codebase did NOT own the
  // append path for: `src/common/scripts/socket.ts`'s logStatus()/
  // displayResult() write `resultTextarea.value += ...` directly, so it had
  // no ceiling at all. Since FR-12.10, installDiscoveryLogHooks() above
  // reroutes both through appendLogPanelLine() (which trims itself); this
  // `discover`-event trim stays as a backstop for anything that still writes
  // `#result` directly (TC-37 pins it). helpers.ts's syncPanelTrimState()
  // re-derives the accounting from `textLength` whenever it finds it stale.
  // FR-12.8: scrollbottom*() skip collapsed panels entirely (helpers.ts's
  // scheduleScrollToBottom()), so catch each panel up once when it opens.
  (['debug', 'rtsp', 'onvif_info', 'result'] as const).forEach((targetId) => {
    const details = document.getElementById(targetId)?.closest('details');
    details?.addEventListener('toggle', () => {
      if (details.open) {
        scrollLogPanelToBottomNow(targetId);
      }
    });
  });

  window.addEventListener('discover', () => {
    const resultEl = document.getElementById('result') as HTMLTextAreaElement | null;
    if (resultEl !== null) {
      trimLogPanel(resultEl);
    }
  });

  mountSettingsDashboardTrigger({ buttonId: 'settings_button', modalId: 'settings_modal' });
  mountSettingsForm('settings_form');
  // FR-12.12 / FR-12.11: extension-only sections; no-ops on the nodejs page.
  mountStartupWindowSettings('settings_form');
  mountOnvifDiscoverySettings('settings_form');
  setupOnvifDevices();
  mountChangeNotificationSettings('settings_form');
  mountEventAlertSettings('settings_form');
  mountWebhookSettings('settings_form');
  mountEngineSettings('settings_form');
  mountCheckSharingSettings('settings_form');
  mountLocalDiscoveryServerSettings('settings_form');
  mountUpdateSettings('settings_form');
  // FR-4.12.6: every page (extension, nodejs, GitHub Pages).
  mountCameraCertificateSettings('settings_form');
}

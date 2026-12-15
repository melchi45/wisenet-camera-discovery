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
import { state } from './state';
import { scrollbottom, scrollbottomonvif, scrollLogPanelToBottomNow, trimLogPanel } from './helpers';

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

  mountDisclosure({ containerId: 'discovery_disclosure', defaultOpen: false });
  const discoveryArchive = mountLogArchive({ containerId: 'discovery_archive', targetId: 'result' });
  mountTextareaSearch({ containerId: 'discovery_search', targetId: 'result', onSearchArchive: discoveryArchive.searchArchive });

  mountDisclosure({ containerId: 'rtsp_disclosure', defaultOpen: false });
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

  // `#result` is the one log panel this codebase does NOT own the append
  // path for: `src/shared/scripts/socket.ts`'s logStatus()/displayResult()
  // write `resultTextarea.value += ...` directly and are reused unmodified
  // from `src/shared/` (docs/window-ui/PRD.md's Non-Goals), so it never went
  // through appendLogPanelLine() and had no ceiling at all -- it grew for the
  // life of the page. Hooking the `discover` event socket.ts already
  // dispatches on `window` (from displayResult(), i.e. once per discovered
  // device) applies the same limit as the other three panels without forking
  // socket.ts. logStatus()'s own status-line writes don't dispatch it, so
  // those are only accounted for at the next discover -- fine, since
  // helpers.ts's syncPanelTrimState() re-derives the accounting from
  // `textLength` whenever it finds it stale.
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
}

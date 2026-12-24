// English: the source table. Every other table is typed against these keys
// (ko.ts is Record<MessageKey, string>), so a key added here without a
// translation fails the build.
//
// Values must stay identical to the English text the page showed before
// translation existed: tests/window-ui-equivalence/ compares the page's
// English text against the legacy src/shared/ page.
//
// {name} is a placeholder filled by t(key, { name }).

export const en = {
  // Header and settings dialog frame
  'header.settings': 'Settings',

  // Toolbar
  'toolbar.startDiscovery': 'Start Discovery',
  'toolbar.stopDiscovery': 'Stop Discovery',
  'toolbar.showWebArea': 'Show Web Area',
  'toolbar.autoDiscovery': 'Run discovery automatically (minimized window)',
  'toolbar.darkMode': 'Dark Mode',
  'toolbar.lightMode': 'Light Mode',

  // Discovery result panel (title and collapse only; the table stays English)
  'discovery.title': 'Discovery result',
  'discovery.hideList': 'Hide list',
  'discovery.showList': 'Show list',
  'discovery.recent': 'Recent:',
  'discovery.recentConnectTo': 'Connect to {target}',

  // Control panel: connection card
  'control.title': 'Control',
  'connection.title': 'Connection',
  'connection.host': 'Hostname / IP',
  'connection.hostPlaceholder': 'e.g. 192.168.1.100',
  'connection.port': 'Port',
  'connection.protocol': 'Protocol',
  'connection.user': 'User',
  'connection.password': 'Password',
  'connection.showPassword': 'Show password',
  'connection.hidePassword': 'Hide password',
  'connection.nativeTlsProxy': 'Bypass Untrusted Certificate (Native Host)',
  'connection.connect': 'Connect',
  'connection.disconnect': 'Disconnect',
  'connection.acceptCertificate': 'Open camera to accept certificate',

  // Connection status line and hint
  'status.notConnected': 'Not connected',
  'status.connecting': 'Connecting to {target} …',
  'status.connected': 'Connected',
  'status.noHostname': '(no hostname)',
  'status.paused': 'Paused',
  'status.live': '● Live',
  'status.playback': '● Playback',
  'status.enterUser': 'Enter a user name to connect',
  'status.enterPassword': 'Enter the password to connect',
  'status.enterHost': 'Enter a hostname or IP address to connect',
  'status.enterPort': 'Enter a port number to connect',
  'status.fillIn': 'Fill in hostname, port, user and password to connect',
  'status.auth401': 'Authentication failed (401)',
  'status.auth401Hint': 'Check the user name and password.',
  'status.locked490': 'Account locked (490)',
  'status.locked490Hint': 'Too many failed logins. Wait a while, or unlock the account on the camera.',
  'status.timeout408': 'Timed out (408)',
  'status.timeout408Hint': 'The camera did not answer in time. Check the hostname, port and network.',
  'status.unreachable': 'Camera not reachable',
  'status.cantReach': "Can't reach {target}.",
  'status.certHintExtension': 'If the camera uses a self-signed certificate, turn on "Bypass Untrusted Certificate", or open the camera\'s address once in a tab and accept the certificate.',
  'status.certHintPage': 'If the camera uses a self-signed certificate, open the camera\'s address once in a tab and accept the certificate. If the browser asks to let this site access devices on your local network, allow it.',
  'status.checkNetwork': 'Check the hostname, port, and that the camera is on this network.',
  'status.sunapiError': 'SUNAPI error {code}',
  'status.failed': 'Connection failed',
  'status.unknownError': 'Unknown error',

  // Device summary card
  'device.title': 'Device',
  'device.model': 'Model',
  'device.name': 'Name',
  'device.firmware': 'Firmware',
  'device.serial': 'Serial',
  'device.address': 'Address',
  'device.channels': 'Channels',
  'device.timeZone': 'Time zone',
  'device.sipCall': 'SIP call',
  'device.fisheye': 'Fisheye',
  'device.motionDetection': 'Motion detection',
  'device.temperature': 'Temperature',
  'device.earlyFireDetection': 'Early fire detection',

  // Control tabs
  'tab.video': 'Video',
  'tab.audio': 'Audio',
  'tab.tools': 'Tools',
  'tab.advanced': 'Advanced',

  // Settings: Language
  'settings.language.heading': 'Language',
  'settings.language.label': 'Display language',
  'settings.language.auto': 'Auto (browser language)',
  'settings.language.hint': 'Applies right away. Log panels, camera responses and the playback controls stay in English for now.',

  // Settings: log archive and log panels
  'settings.rotateThreshold': 'Rotate log file at (MB)',
  'settings.maxRotatedFiles': 'Keep last N rotated files',
  'settings.archiveHint': 'Applies to the "💾 Save to file" log archive in Debug Information/Discovery/RTSP/ONVIF Information. Takes effect on the next rotation -- no reload needed.',
  'settings.livePanelMax': 'Keep in panel (characters)',
  'settings.pausedPanelMax': 'Keep while paused (characters)',
  'settings.panelHint': 'How much each log panel itself holds -- lower uses less memory, higher lets you scroll back further. The paused limit applies while a panel is scrolled up, searching, or has selected text, so incoming lines do not shift what you are reading. Anything past these limits still goes to the log archive above when a folder is connected.',

  // Settings: ONVIF event popups
  'settings.onvifToastEnabled': 'Pop up ONVIF events',
  'settings.onvifToastDuration': 'Popup duration (seconds)',
  'settings.onvifToastFilter': 'Only these events',
  'settings.onvifToastFilterPlaceholder': 'e.g. Motion, Relay (empty = all)',
  'settings.onvifToastHint': 'Shows a short popup over the video when an ONVIF event turns on (motion, relay, digital input, tampering, ...). Works even when the ONVIF Information panel\'s "Use" is off. Click a popup to open the ONVIF Information panel.',

  // Settings: browser startup (extension only)
  'settings.startup.heading': 'Browser startup',
  'settings.startup.enabled': 'Open this window when the browser starts',
  'settings.startup.minimized': 'Start minimized',
  'settings.startup.hint': 'Opens this window, as the toolbar icon does, each time the browser starts with this profile. Automatic discovery runs at startup either way; this only adds the window.',

  // Settings: local WebSocket discovery server (extension only)
  'settings.lds.heading': 'Local WebSocket discovery server',
  'settings.lds.enabled': 'Enable server',
  'settings.lds.port': 'Port',
  'settings.lds.allowedOrigins': 'Allowed origins',
  'settings.lds.allowedOriginsPlaceholder': 'One origin per line, e.g. https://example.com',
  'settings.lds.token': 'Token',
  'settings.lds.copy': 'Copy',
  'settings.lds.regenerate': 'Regenerate',
  'settings.lds.hint': 'Sends discovered devices to other programs over ws://127.0.0.1:<port>/discover, alongside the extension\'s own channels. Browser pages must be listed under Allowed origins; programs without an Origin header (desktop apps, scripts) connect with ?token=<token>. Runs only while automatic discovery is on.',
  'settings.lds.status': 'Status: {status}',
  'settings.lds.running': 'Running on ws://127.0.0.1:{port}/discover',
  'settings.lds.starting': 'Starting on port {port}...',
  'settings.lds.waitingForHost': 'Waiting for the native host (automatic discovery must be on)',
  'settings.lds.portInUse': 'Port already in use (another browser or program is using it)',
  'settings.lds.error': 'Error: {message}',
  'settings.lds.off': 'Off',

  // Settings: camera certificate
  'settings.cert.heading': 'Camera certificate',
  'settings.cert.address': 'Camera address',
  'settings.cert.hint': 'An https:// camera with a self-signed certificate is blocked by the browser before this page can reach it. Open the camera here, choose Advanced → Proceed on the warning page, then come back and Connect. The browser keeps the exception for a while; repeat this if the connection fails again later. On a page served from the internet (such as GitHub Pages) the browser also asks once whether this site may access devices on your local network: allow it, or the connection is held until the request times out.',
} as const;

export type MessageKey = keyof typeof en;

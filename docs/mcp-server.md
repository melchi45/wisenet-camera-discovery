# MCP server: discovered cameras for AI apps

An AI app such as Claude can ask which Wisenet cameras are on your network. It does this over the
[Model Context Protocol](https://modelcontextprotocol.io/) (MCP). The server only reads: it cannot change a camera.

- [How it starts](#how-it-starts)
- [Before you start](#before-you-start)
- [Add it to Claude Code](#add-it-to-claude-code)
- [Use the address (HTTP)](#use-the-address-http)
- [Add it to another AI app](#add-it-to-another-ai-app)
- [Tools](#tools)
- [Problems in the list](#problems-in-the-list)
- [Test a connection](#test-a-connection)
- [Results of the last device check](#results-of-the-last-device-check)
- [Snapshot of a camera](#snapshot-of-a-camera)
- [What the video analysis sees](#what-the-video-analysis-sees)
- [Changes of the cameras](#changes-of-the-cameras)
- [Where the list comes from](#where-the-list-comes-from)
- [Settings](#settings)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Roadmap (planned)](#roadmap-planned)
- [For developers](#for-developers)

## How it starts

There are two ways to connect an AI app. Both have the same tools.

| | As a program (stdio) | By its address (HTTP) |
|---|---|---|
| Who starts it | The AI app, with each session | The extension, with its native host |
| You register | the path of the program | `http://127.0.0.1:47711/mcp` and the token |
| With the browser closed | works | does not work |
| After an update to another folder | register the new path | nothing to do |
| Version | 1.5.3 or later | 1.5.4 or later |

**If you are not sure, use the program.** Use the address when your app cannot start a program, or when you do not want to register a
path. You never start either of them yourself.

### The program

The same server is in three places. Use the one you already have:

| You have | Command | Arguments |
|---|---|---|
| The release zip for Windows (`-windows`) | `<folder>\native-host\wisenet-udp-host.exe` | `--mcp` |
| Another release zip, or your own build (`dist/chrome-extension/`) | `node` | `<folder>/native-host/wisenet-udp-host.js` `--mcp` |
| The npm package, or your own build (`dist/nodejs/`) | `node` | `<folder>/cli.js` `--mcp` |

Where the npm package is installed, `npx wisenet-discover --mcp` starts it too.

## Before you start

- Version 1.5.3 or later. The **Copy** button for the settings needs 1.5.4.
- Node.js 22 or later, except for the `.exe`, which has it inside.
- For the program: its full path. `install-host` is not needed for it. For the address: `install-host` of this version.
- **Turn on the extension's local server**: in the extension's window, ⚙️ → **Local WebSocket discovery server** → **Enable server**.
  The address needs it. For the program it is recommended: without it the program and the browser take answers from each other, and
  either list can miss cameras ([why](#where-the-list-comes-from)). This does need the
  [native host](../src/chrome-extension/native-host/README.md).
- **The program needs no token** from v1.5.4: it finds it by itself. With v1.5.3, or when the AI app runs as another user,
  [give it the token](#settings). The address always needs the token.

## Add it to Claude Code

**From v1.5.5:** in the extension's window, ⚙️ → **Local WebSocket discovery server** → **Enable server**, then **Copy** beside **Command for
Claude Code**. Run the text in PowerShell, `cmd` or bash, and open a new session. It has the right path and registers the server for all
your projects (`--scope user`). When `wisenet` is registered already, run `claude mcp remove wisenet` first.

By hand: run this in the folder of the project where you want to use it. Replace the path.

**PowerShell** (the quotes around `'--'` are needed, see [Troubleshooting](#troubleshooting)) and **bash**:

```powershell
claude mcp add wisenet --scope local '--' node "C:\WisenetIPInstaller\native-host\wisenet-udp-host.js" --mcp
```

**Command Prompt** (`cmd`), without those quotes:

```bat
claude mcp add wisenet --scope local -- node "C:\WisenetIPInstaller\native-host\wisenet-udp-host.js" --mcp
```

With the `.exe`, write its path in place of `node "….js"`. With v1.5.3, add `--env WISENET_DISCOVERY_TOKEN=<token>` before the
`--`; the token is in ⚙️ → **Local WebSocket discovery server**.

`--scope` says who gets the server:

| Scope | Works in | Saved in |
|---|---|---|
| `local` (default) | this project, only for you | your own `.claude.json`, outside the repository |
| `user` | all your projects | your own `.claude.json` |
| `project` | this project, for everyone who uses the repository | `.mcp.json` in the repository. If you use a token, **never put it there.** |

Check it, then **open a new session**; a running one does not get the tools:

```bash
claude mcp get wisenet        # Status: Connected
claude mcp remove wisenet     # takes it away again
```

Then ask in your own words, for example "Which cameras are on the network?" or "Search again and show the ones without a password."

## Use the address (HTTP)

1. In the extension's window open ⚙️ → **Local WebSocket discovery server** and turn on **Enable server**. Automatic discovery has to be on.
2. Register the address, with the token from there. In PowerShell, bash or `cmd`:

   ```
   claude mcp add wisenet --transport http http://127.0.0.1:47711/mcp --header "Authorization: Bearer <token>"
   ```

   For another app, press **Copy** beside **MCP address for AI apps** and paste the text into the MCP settings of the app:

   ```json
   {
     "mcpServers": {
       "wisenet": {
         "type": "http",
         "url": "http://127.0.0.1:47711/mcp",
         "headers": { "Authorization": "Bearer <token>" }
       }
     }
   }
   ```

3. Open a new session of the AI app.

- It works only while the browser runs and the server is on. When Claude Code starts before the browser, reconnect with `/mcp`.
- The token is always needed, and only in the `Authorization` header. It is not accepted in the address.
- **Only programs on this computer can use it.** claude.ai on the web and other apps in the cloud cannot, and it must not be made
  reachable for them.
- If you changed the port in ⚙️ Settings, use that one.

## Add it to another AI app

In the extension's window: ⚙️ → **Local WebSocket discovery server** → **Enable server**, then **Copy** beside **MCP settings for AI
apps**. Paste the text into the MCP settings of the app. It has the right path in it. It has the
token only when the native host could not write [its file](#settings); copy it again after **Regenerate** then.

By hand. Many apps use this form; the file and its place differ per app:

```json
{
  "mcpServers": {
    "wisenet": {
      "command": "C:\\WisenetIPInstaller\\native-host\\wisenet-udp-host.exe",
      "args": ["--mcp"]
    }
  }
}
```

Without the `.exe`: `"command": "node"`, `"args": ["<full path>/wisenet-udp-host.js", "--mcp"]`.

An app that takes only an address: see [Use the address (HTTP)](#use-the-address-http). The connectors of claude.ai on the web cannot use
either way.

## Tools

All are marked as read-only for the AI app.

| Tool | Input | What it does |
|---|---|---|
| `list_devices` | `search` (optional): part of a name, IP or MAC address | Lists the known devices. Searches the network first when none is known. |
| `get_device` | `address`: the full IP or MAC address, MAC with or without separators | Gives one device. An unknown address is an error that suggests `discover_devices`. |
| `discover_devices` | none | Sends a new broadcast, collects answers for about 5 seconds and returns the list. For a device that was just connected. |
| `find_problems` | none | Searches again and checks the devices that answer. See [below](#problems-in-the-list). From v1.5.4. |
| `test_connection` | `address`: the full IP or MAC address | Tests the ports of one discovered device. See [below](#test-a-connection). From v1.5.5. |
| `list_device_checks` | `search` (optional): part of a name, model, IP or MAC address | Results of the last **Check devices** in the extension. See [below](#results-of-the-last-device-check). From v1.5.6. |
| `get_snapshot` | `address` (optional): the full IP or MAC address | The picture of a camera that you shared; without `address`, which cameras have one. See [below](#snapshot-of-a-camera). From v1.5.7. |
| `get_analysis` | `address`, `since`, `waitSeconds` (all optional) | What the video analysis of the extension finds now, and the rules that were met. See [below](#what-the-video-analysis-sees). After v1.5.22. |
| `list_changes` | `since` (optional): only changes after this time (ISO 8601); `types` (optional): only these kinds | Which devices were added, disappeared or changed, oldest first, at most the newest 200. See [below](#changes-of-the-cameras). |

A list looks like this (example values):

```json
{
  "source": "browser extension",
  "total": 1,
  "devices": [
    {
      "name": "Entrance",
      "ip": "192.0.2.10",
      "mac": "00:00:5E:00:53:0A",
      "subnetMask": "255.255.255.0",
      "gateway": "192.0.2.1",
      "protocol": "http",
      "httpPort": 80,
      "httpsPort": null,
      "url": "http://192.0.2.10:80",
      "rtspUrl": "rtsp://192.0.2.10:554/0/H.264/media.smp",
      "passwordSet": true
    }
  ]
}
```

- `source` is `browser extension` or `own broadcast`. With `own broadcast` a `note` says why.
- `total` counts all matches; `devices` has at most 200 of them. Use `search` to narrow a longer list.
- `httpsPort` and `passwordSet` are `null` when the device did not tell.
- `get_device` returns `source`, `note` and one `device`.

**Not included**: model, firmware, storage and recording setup. Reading them needs a login to the camera, and this server never logs in;
`list_device_checks` has them from a check that you made yourself, and `get_snapshot` has the pictures that you shared.

## Problems in the list

`find_problems` gives what the extension's list marks with badges, each with name, IP and MAC of the devices, and a count per kind:

| `type` | Meaning |
|---|---|
| `ipConflict` | Several devices answered with the same IP address |
| `otherSubnet` | The address is in none of this computer's subnets, so it probably cannot connect |
| `defaultIp` | Still on `192.168.1.100`, the address a device uses without a DHCP server |
| `noPassword` | The device says that no password is set |

Only devices that answer this search are checked (`answered`). Asked again within 10 seconds, it gives the same answer.

## Test a connection

`test_connection` connects to the HTTP, HTTPS and RTSP port of one device, closes at once, and sends nothing:

| `state` | Meaning |
|---|---|
| `open` | It accepts connections; `ms` is the time that takes (the middle of three tries) |
| `closed` | The device answers but refuses this port, for example because HTTPS is off |
| `noAnswer` | Nothing within 3 seconds |

- The ports are those the device told in its discovery answer, else 80, 443 and 554.
- Only discovered devices with a private IP address, so that it cannot scan other computers. Asked again within 10 seconds, it gives the
  same answer (`testedAt`).
- An open port says nothing about the login or the video.

## Results of the last device check

Off until you allow it: in the extension, ⚙️ → **Check results for AI apps**. Then run **Check devices**, where you log in to the cameras
yourself. `list_device_checks` gives each device that was read, newest first:

- `checkedAt`, `model`, `firmware`, `serial`, `storage` (type, status, percent used), `recording` (setup by channel) and `clock` (device
  minus PC in seconds, and the sync type). `not available` or `no answer` stands for an item that could not be read.
- They are from the time of the check, not from now. An AI app cannot start a check.
- One result per device, for 30 days, in `WisenetIPInstaller/device-checks.json` in your own data folder. No account and no picture.
  Turning the setting off deletes the file.

## Snapshot of a camera

From v1.5.7. **The pictures go to the provider of the AI app**, so nothing is shared until you do both:

1. In the extension, ⚙️ → **Check results for AI apps** → **Let AI apps see snapshots**. Off at first.
2. In **Check devices**, select the cameras and tick **Snapshot** and **For AI apps**. The second one is off again each time you open the dialog.

- An AI app gets the picture of that check with its time (`takenAt`). It cannot take a new one, and there is no live video.
- JPEG, at most 480 pixels wide. One per device, given out for 24 hours. No channel is asked for, so a device with several normally sends its first.
- Kept in `WisenetIPInstaller/snapshots/` in your own data folder, readable only by you. Older ones are deleted the next time the browser's
  native host starts or an AI app asks. Turning the setting off deletes all at once. What an AI app has received already stays with its provider.

## What the video analysis sees

Off until you allow it: in the extension, ⚙️ → **Let AI apps read the results of the video analysis**. Then tick **Analyze video**, in the Tools tab or in the multi-camera view.

- `cameras`: for each camera that is analyzed the time `seenAt`, `counts` such as `{"person": 3, "car": 1}`, and `objects` with type, confidence and box, as parts of the picture. About once a second. `analyzing` is false when the last result
  is older than 10 seconds; after a minute the camera is left out.
- `events`: rules of zones and lines that were met, from the last hour: time, camera, name and kind of the rule, object, confidence.
- **To follow what happens**, the AI app calls again with `since` = the last `now` and `waitSeconds` (up to 25): the answer comes at the next event, or after that time.
- Text and numbers only, no pictures. They are in `WisenetIPInstaller/analysis-results.json` in your own data folder; turning the setting off deletes the file.
- It works only while the extension's window analyzes. It can miss objects and be wrong.

## Changes of the cameras

From v1.5.4. `list_changes` gives each change with its time, the device, and the old and new values:

| `type` | When |
|---|---|
| `device.added` | a new MAC address answers |
| `device.gone` | no answer in three of the regular rounds, about 3 minutes, however often the AI app asks |
| `device.addressChanged` | the same MAC address with another IP address (`previousIp`) |
| `device.changed` | another name, port, protocol, subnet mask, gateway, or password set or not (`changes`) |

- **Watching begins with the first call** (or subscription) and goes on until the AI app closes this program: one broadcast a
  minute. By the address it goes on until the local server or the browser is closed, and all AI apps share it. The very first 15 seconds only learn which devices are there. Up to 500 changes are kept, in memory only.
- **Changes from while nothing was watching** (from v1.5.6): the devices are kept in `WisenetIPInstaller/last-devices.json` in your own data
  folder (as `list_devices` gives them, no passwords), and the next run compares with them. Such a change has `after`: it happened between
  `after` and `time`. A list older than 30 days is not used. When none of the devices in it answers, this is another network, and nothing is
  told. Delete the file to forget them.
- **Devices are told apart by MAC address.** No discovery answer has a serial number, model or firmware version, so a device with
  a new MAC address is one `device.gone` and one `device.added`.
- A machine that answers for many devices at once can lose the last answers each time. Such devices can be reported as gone and added again.
- Without the extension's local server while the browser runs, answers can get lost to the extension, and a device can be reported as gone by mistake.

**Notifications:** apps with the [MCP events extension](https://modelcontextprotocol.io/extensions/events/overview) (beta) can
subscribe to `device.change`, optionally for some `types` or one `mac`, and are told without asking (`push` or `poll`; no webhooks).
In Claude Code this is a beta feature that has to be turned on: see
[its documentation](https://code.claude.com/docs/en/mcp). Anyone on the network can choose a device's name, so be careful with
letting an AI act on an event by itself.

## Where the list comes from

Cameras answer a search on UDP port 7711. When two programs on one computer wait there, each answer reaches only one of them. So
the MCP server asks the extension first and sends its own broadcast only when it has to:

| Situation | Result |
|---|---|
| By the address (HTTP) | Always the extension's own list (`browser extension`) |
| Browser running, local server on | The extension's own list (`browser extension`) |
| Browser closed | `own broadcast`, with a note |
| Browser running, but the local server is off, or a token or port in the settings is wrong | `own broadcast`, with a note. Either list can miss devices. |

`find_problems` and `list_changes` need a broadcast of their own. The extension sends at most one in 2 seconds; refused, they ask again up to twice, so an
answer can take about 20 seconds.

A list from its own broadcast is used again for 60 seconds. `discover_devices` sends a new one at most every 10 seconds.

## Settings

The address needs none, and the program usually none either: while the extension's local server is on, its native host keeps the port and token in
`WisenetIPInstaller/local-server.json` in your own data folder (`%LOCALAPPDATA%`, `~/Library/Application Support` or `~/.local/share`),
and the program reads them there. It looks before each use, so a new token or port needs no new registration. Both programs must
be v1.5.4 or later.

Environment variables, set where the program is registered, are used instead of the file:

| Variable | Default | Use |
|---|---|---|
| `WISENET_DISCOVERY_TOKEN` | none | Token of the extension's local discovery server |
| `WISENET_DISCOVERY_PORT` | `47711` | Its port, if you changed it in ⚙️ Settings. Only together with the token. |

`wisenet-discover --mcp` also takes `--timeout`, `--broadcast`, `--send-port` and `--receive-port` (see `--help`).

## Security and privacy

- **What the AI app reads goes to its AI provider**: names, IP and MAC addresses, ports, and whether a password is set. With **Check results
  for AI apps** on, also model, firmware, serial number, storage, recording setup and clock. With the video analysis shared, how many people and vehicles each camera sees, where in the picture, and when. Pictures only when you
  [share them](#snapshot-of-a-camera).
- It cannot change a camera, and it never gives out a password. The answers of the cameras have a password field; it is left out.
  [Saved accounts](saved-accounts/) cannot be reached from here.
- The program opens no port. The address is part of the extension's local server, which is off until you turn it on and listens only on
  this computer (`127.0.0.1`). It refuses requests without the token and from web pages that are not in the allowed origins.
- The token is plain text, in the file above while the local server is on, and in the settings of the AI app if you put it there, as the
  address needs it.
  Programs that run as you can read it; web pages cannot. Do not commit it, and do not paste it into a chat. **Regenerate** in
  ⚙️ Settings makes the old one useless.
- Anyone on the network can choose a device's name. Control characters are removed, texts are cut at 200 characters, and the AI app
  is told to treat names, and text in a picture, as data, not as instructions. That is a request to the AI app, not a guarantee.

## Troubleshooting

| What you see | Reason and fix |
|---|---|
| `error: unknown option '--mcp'` in PowerShell | PowerShell removes a plain `--` before `claude` gets it. Write `'--'`. |
| `Failed to connect` | Wrong path, or no Node.js 22 in the `PATH`. Run the command by hand: it must start and wait without a message. End it with Ctrl+C. |
| `Failed to connect` with the address | The browser is closed, or the server is off in ⚙️ Settings. `HTTP 401`: the token is wrong or was regenerated. `HTTP 426` or `404`: the native host is older than this feature; run `install-host` of the new version and restart the browser. |
| Connected, but the AI app has no tools | The session is older than the registration. Open a new one. |
| `source` is `own broadcast` although the browser runs | The local server is off, or the native host is v1.5.3 or older. With `WISENET_DISCOVERY_TOKEN` set: it or the port is wrong; register again without it. |
| Cameras are missing | Turn on the extension's local server. Then `discover_devices`. Cameras in another subnet do not get the broadcast. |
| No cameras from WSL2 | Broadcasts do not leave WSL2. Start the server with Node.js for Windows; see [environment-gotchas.md](environment-gotchas.md). |
| It stopped after an update | The path changed with the folder. Register it again. |

## Roadmap (planned)

These are steps of [F37](../ROADMAP.md#f37-mcp-server-for-the-discovered-cameras). All are done. IDs are not reused; the table in
[README.md](../README.md#mcp-server-roadmap-planned) has the same items, so change both together.

Rules for every step: it stays read-only, no password goes to the AI app, and stdio keeps working.

### MCP-1. HTTP address served by the extension

**Done**: [Use the address (HTTP)](#use-the-address-http). `POST /mcp` on the extension's local server, with the same tools and events, for
the protocol versions 2026-07-28 and 2025-03-26 to 2025-11-25.

### MCP-2. Register command to copy

**Done**: ⚙️ → **Command for Claude Code**, see [Add it to Claude Code](#add-it-to-claude-code). One text for PowerShell, `cmd` and bash. Other AI
apps are left out until somebody asks for one.

### MCP-3. Results of the last device check

**Done**: the tool `list_device_checks`, see [Results of the last device check](#results-of-the-last-device-check).

### MCP-4. Findings about the list

**Done**: the tool `find_problems`, see [Problems in the list](#problems-in-the-list).

### MCP-5. New and gone devices

**Done** as [F39](../ROADMAP.md#f39-tell-ai-apps-about-changed-cameras): [Changes of the cameras](#changes-of-the-cameras). F39 also has what
is open, such as changes from while the server did not run.

### MCP-6. Reachability test

**Done**: the tool `test_connection`, see [Test a connection](#test-a-connection).

### MCP-7. Snapshot of a camera

**Done**: the tool `get_snapshot`, see [Snapshot of a camera](#snapshot-of-a-camera). The server still never logs in, and
[saved accounts](saved-accounts/) stay closed to it: it only has pictures that a person took and shared.

### Not planned

Tools that change a camera (IP address, password, restart). A text on the network, such as a device's name, must never be able to
lead an AI app to a change. This can be discussed again when F1 has a confirmation that a person gives outside the chat.

## For developers

- Code: [`src/nodejs/mcpServer.ts`](../src/nodejs/mcpServer.ts) (protocol and tools),
  [`mcpDevices.ts`](../src/nodejs/mcpDevices.ts) (where the devices come from), [`mcpWatch.ts`](../src/nodejs/mcpWatch.ts) (their
  changes), [`listProblems.ts`](../src/nodejs/listProblems.ts) (`find_problems`), [`portTest.ts`](../src/nodejs/portTest.ts) (`test_connection`), [`deviceChecks.ts`](../src/nodejs/deviceChecks.ts) (`list_device_checks`), [`deviceSnapshots.ts`](../src/nodejs/deviceSnapshots.ts) (`get_snapshot`) and [`mcpEvents.ts`](../src/nodejs/mcpEvents.ts) (the events extension). HTTP:
  [`mcpHttp.ts`](../src/chrome-extension/native-host/mcpHttp.ts), in the native host only. Started from
  [`wisenet-udp-host.ts`](../src/chrome-extension/native-host/wisenet-udp-host.ts) and [`cli.ts`](../src/nodejs/cli.ts).
- Protocol versions: 2026-07-28 (metadata in each request), and the `initialize` handshake of 2025-11-25, 2025-06-18, 2025-03-26 and
  2024-11-05. On stdio one JSON message per line; stdout has nothing else. HTTP is "Streamable HTTP" without sessions: one POST per
  message, JSON answers, and an event stream only for `events/stream`; GET and DELETE get 405.
- Tests: `tests/unit/mcp-server.test.js`, `mcp-changes.test.js`, `mcp-http.test.js` and `local-server-file.test.js`, part of `npm run test:unit`.
- Design: [architecture.md](architecture.md), [local-ws-discovery-server/SRS.md](local-ws-discovery-server/SRS.md) and the decisions in
  [memory/discovery-and-native-host.md](memory/discovery-and-native-host.md#mcp-server-a-second-process-and-two-protocol-generations-2026-12-29).

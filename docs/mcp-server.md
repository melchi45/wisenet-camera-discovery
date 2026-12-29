# MCP server: discovered cameras for AI apps

An AI app such as Claude can ask which Wisenet cameras are on your network. It does this over the
[Model Context Protocol](https://modelcontextprotocol.io/) (MCP). The server only reads: it cannot change a camera.

- [How it starts](#how-it-starts)
- [Before you start](#before-you-start)
- [Add it to Claude Code](#add-it-to-claude-code)
- [Add it to another AI app](#add-it-to-another-ai-app)
- [Tools](#tools)
- [Problems in the list](#problems-in-the-list)
- [Changes of the cameras](#changes-of-the-cameras)
- [Where the list comes from](#where-the-list-comes-from)
- [Settings](#settings)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Roadmap (planned)](#roadmap-planned)
- [For developers](#for-developers)

## How it starts

**There is no address (URL).** The server talks over stdin/stdout (stdio), so the AI app starts it as a program. You register the
command once. After that the app starts the server with each session and stops it at the end; you never run it yourself.

The extension cannot start it for the AI app: the program that starts a stdio server is the only one that can talk to it. The
native host that the browser runs is therefore a different process, even though it is the same file. An address that the extension
serves is planned: [MCP-1](#mcp-1-http-address-served-by-the-extension).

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
- The full path of the program. `install-host` is not needed for the MCP server itself.
- **Recommended: turn on the extension's local server**: in the extension's window, ⚙️ → **Local WebSocket discovery server** →
  **Enable server**. Without it the MCP server and the browser take answers from each other, and either list can miss cameras
  ([why](#where-the-list-comes-from)). This does need the [native host](../src/chrome-extension/native-host/README.md).
- **No token to copy** after v1.5.4: the MCP server finds it by itself. With v1.5.4 or older, or when the AI app runs as another user,
  [give it the token](#settings).

## Add it to Claude Code

Run this in the folder of the project where you want to use it. Replace the path.

**PowerShell** (the quotes around `'--'` are needed, see [Troubleshooting](#troubleshooting)) and **bash**:

```powershell
claude mcp add wisenet --scope local '--' node "C:\WisenetIPInstaller\native-host\wisenet-udp-host.js" --mcp
```

**Command Prompt** (`cmd`), without those quotes:

```bat
claude mcp add wisenet --scope local -- node "C:\WisenetIPInstaller\native-host\wisenet-udp-host.js" --mcp
```

With the `.exe`, write its path in place of `node "….js"`. With v1.5.4 or older, add `--env WISENET_DISCOVERY_TOKEN=<token>` before the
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

## Add it to another AI app

In the extension's window: ⚙️ → **Local WebSocket discovery server** → **Enable server**, then **Copy** beside **MCP settings for AI
apps**. Paste the text into the MCP settings of the app. It has the right path and the token in it.
The `env` part with the token can be left out after v1.5.4; then nothing has to be changed after **Regenerate**.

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

An app that only accepts an address, such as the connectors of claude.ai on the web, cannot use this server.

## Tools

All are marked as read-only for the AI app.

| Tool | Input | What it does |
|---|---|---|
| `list_devices` | `search` (optional): part of a name, IP or MAC address | Lists the known devices. Searches the network first when none is known. |
| `get_device` | `address`: the full IP or MAC address, MAC with or without separators | Gives one device. An unknown address is an error that suggests `discover_devices`. |
| `discover_devices` | none | Sends a new broadcast, collects answers for about 5 seconds and returns the list. For a device that was just connected. |
| `find_problems` | none | Searches again and checks the devices that answer. See [below](#problems-in-the-list). Not in v1.5.4 and older. |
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

**Not included**: model, firmware, storage, recording state and pictures. Reading them needs a login to the camera, and this server
never logs in.

## Problems in the list

`find_problems` gives what the extension's list marks with badges, each with name, IP and MAC of the devices, and a count per kind:

| `type` | Meaning |
|---|---|
| `ipConflict` | Several devices answered with the same IP address |
| `otherSubnet` | The address is in none of this computer's subnets, so it probably cannot connect |
| `defaultIp` | Still on `192.168.1.100`, the address a device uses without a DHCP server |
| `noPassword` | The device says that no password is set |

Only devices that answer this search are checked (`answered`). Asked again within 10 seconds, it gives the same answer.

## Changes of the cameras

Not in v1.5.4 and older. `list_changes` gives each change with its time, the device, and the old and new values:

| `type` | When |
|---|---|
| `device.added` | a new MAC address answers |
| `device.gone` | no answer in three rounds, about 3 minutes |
| `device.addressChanged` | the same MAC address with another IP address (`previousIp`) |
| `device.changed` | another name, port, protocol, subnet mask, gateway, or password set or not (`changes`) |

- **Watching begins with the first call** (or subscription) and goes on until the AI app closes this program: one broadcast a
  minute. The first 15 seconds only learn which devices are there. Up to 500 changes are kept, in memory only.
- **Devices are told apart by MAC address.** No discovery answer has a serial number, model or firmware version, so a device with
  a new MAC address is one `device.gone` and one `device.added`.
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
| Browser running, local server on | The extension's own list (`browser extension`) |
| Browser closed | `own broadcast`, with a note |
| Browser running, but the local server is off, or a token or port in the settings is wrong | `own broadcast`, with a note. Either list can miss devices. |

A list from its own broadcast is used again for 60 seconds. `discover_devices` sends a new one at most every 10 seconds.

## Settings

Usually none are needed: while the extension's local server is on, its native host keeps the port and token in
`WisenetIPInstaller/local-server.json` in your own data folder (`%LOCALAPPDATA%`, `~/Library/Application Support` or `~/.local/share`),
and the MCP server reads them there. It looks before each use, so a new token or port needs no new registration. Both programs must
be newer than v1.5.4.

Environment variables, set where the server is registered, are used instead of the file:

| Variable | Default | Use |
|---|---|---|
| `WISENET_DISCOVERY_TOKEN` | none | Token of the extension's local discovery server |
| `WISENET_DISCOVERY_PORT` | `47711` | Its port, if you changed it in ⚙️ Settings. Only together with the token. |

`wisenet-discover --mcp` also takes `--timeout`, `--broadcast`, `--send-port` and `--receive-port` (see `--help`).

## Security and privacy

- **What the AI app reads goes to its AI provider**: names, IP and MAC addresses, ports, and whether a password is set.
- It cannot change a camera, and it never gives out a password. The answers of the cameras have a password field; it is left out.
  [Saved accounts](saved-accounts/) cannot be reached from here.
- The server opens no port for the AI app. It connects to the extension only on this computer (`127.0.0.1`).
- The token is plain text, in the file above while the local server is on, and in the settings of the AI app if you put it there.
  Programs that run as you can read it; web pages cannot. Do not commit it, and do not paste it into a chat. **Regenerate** in
  ⚙️ Settings makes the old one useless.
- Anyone on the network can choose a device's name. Control characters are removed, texts are cut at 200 characters, and the AI app
  is told to treat names as data, not as instructions.

## Troubleshooting

| What you see | Reason and fix |
|---|---|
| `error: unknown option '--mcp'` in PowerShell | PowerShell removes a plain `--` before `claude` gets it. Write `'--'`. |
| `Failed to connect` | Wrong path, or no Node.js 22 in the `PATH`. Run the command by hand: it must start and wait without a message. End it with Ctrl+C. |
| Connected, but the AI app has no tools | The session is older than the registration. Open a new one. |
| `source` is `own broadcast` although the browser runs | The local server is off, or the native host is v1.5.4 or older. With `WISENET_DISCOVERY_TOKEN` set: it or the port is wrong; register again without it. |
| Cameras are missing | Turn on the extension's local server. Then `discover_devices`. Cameras in another subnet do not get the broadcast. |
| No cameras from WSL2 | Broadcasts do not leave WSL2. Start the server with Node.js for Windows; see [environment-gotchas.md](environment-gotchas.md). |
| It stopped after an update | The path changed with the folder. Register it again. |

## Roadmap (planned)

These are steps of [F37](../ROADMAP.md#f37-mcp-server-for-the-discovered-cameras). Except for MCP-4 and MCP-5, which are done, they are proposed, not scheduled: none is
started or has a release. The order is the suggested priority. IDs are not reused; the table in
[README.md](../README.md#mcp-server-roadmap-planned) has the same items, so change both together.

Rules for every step: it stays read-only, no password goes to the AI app, and stdio keeps working.

### MCP-1. HTTP address served by the extension

The extension already lets its native host serve `127.0.0.1:47711`. Add the path `/mcp` there, so an app can use a fixed address
instead of a program path:

- The same tools, for apps that cannot start a program. No new registration after an update to another folder.
- Works only while the browser runs and the local server is on. Stdio stays the way without a browser.
- The same checks as today: this computer only, `Host`, `Origin`, and the token, here in an `Authorization` header.
- ⚙️ Settings copies the address form too.

Undecided: whether there is demand beyond stdio; which protocol versions the HTTP form answers. Apps in the cloud still cannot
reach it, and it must not be opened to the network for them.

### MCP-2. Register command to copy

⚙️ Settings copies JSON. Add the ready `claude mcp add` command, in the form for the user's shell. Undecided: which other AI apps
have a command worth copying.

### MCP-3. Results of the last device check

Model, firmware, storage, recording setup and clock, from the last **Check devices** in the extension, with the time of the check.
The user logs in there, so no account goes through the AI chat. Undecided: how the page hands the results to the host, how long they
are kept, and whether the user allows it separately.

### MCP-4. Findings about the list

**Done**: the tool `find_problems`, see [Problems in the list](#problems-in-the-list).

### MCP-5. New and gone devices

**Done** as [F39](../ROADMAP.md#f39-tell-ai-apps-about-changed-cameras): [Changes of the cameras](#changes-of-the-cameras). F39 also has what
is open, such as changes from while the server did not run.

### MCP-6. Reachability test

Whether the HTTP, HTTPS and RTSP ports of a device answer, and how fast, as **Test network** does. Only for discovered devices, so
that it is no port scanner. Undecided: a limit on how often it runs.

### MCP-7. Snapshot of a camera

A small picture, so the AI app can say what a camera shows. It would send pictures of the site to the AI provider and needs a login,
so it must be off at first and allowed per device. Undecided: whether it should exist at all; [saved accounts](saved-accounts/) are
closed to the MCP server on purpose.

### Not planned

Tools that change a camera (IP address, password, restart). A text on the network, such as a device's name, must never be able to
lead an AI app to a change. This can be discussed again when F1 has a confirmation that a person gives outside the chat.

## For developers

- Code: [`src/nodejs/mcpServer.ts`](../src/nodejs/mcpServer.ts) (protocol and tools),
  [`mcpDevices.ts`](../src/nodejs/mcpDevices.ts) (where the devices come from), [`mcpWatch.ts`](../src/nodejs/mcpWatch.ts) (their
  changes), [`listProblems.ts`](../src/nodejs/listProblems.ts) (`find_problems`) and [`mcpEvents.ts`](../src/nodejs/mcpEvents.ts) (the events extension). Started from
  [`wisenet-udp-host.ts`](../src/chrome-extension/native-host/wisenet-udp-host.ts) and [`cli.ts`](../src/nodejs/cli.ts).
- Protocol versions: 2026-07-28 (metadata in each request), and the `initialize` handshake of 2025-11-25, 2025-06-18, 2025-03-26 and
  2024-11-05. One JSON message per line; stdout has nothing else.
- Tests: `tests/unit/mcp-server.test.js`, `mcp-changes.test.js` and `local-server-file.test.js`, part of `npm run test:unit`.
- Design: [architecture.md](architecture.md), [local-ws-discovery-server/SRS.md](local-ws-discovery-server/SRS.md) and the decisions in
  [memory/discovery-and-native-host.md](memory/discovery-and-native-host.md#mcp-server-a-second-process-and-two-protocol-generations-2026-12-29).

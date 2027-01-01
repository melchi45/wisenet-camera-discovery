# Ask about the cameras: design

Requirements: [SRS.md](SRS.md). The other side: [chapter 10 of NN_Analysis](https://github.com/melchi45/nn_analysis/blob/master/docs/10_video_analyst.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-01 | Youngho Kim | First version. |
| 1.1 | 2027-01-01 | Youngho Kim | `ask` after `analyze`. |

```mermaid
sequenceDiagram
    participant U as User
    participant P as Panel (agentPanel.ts)
    participant C as MCP client (mcpClient.ts)
    participant H as Native host (agentProgram.ts)
    participant N as nn_mcp
    U->>P: "somebody stays for more than 5 minutes?"
    P->>C: call analyze {request, cameras}
    C->>H: agentSend, one JSON-RPC line
    H->>N: stdin
    N-->>H: stdout
    H-->>C: agentMessage, in parts of 700 K characters
    C-->>P: {understood, session, cameras}
    loop every 2 s until Stop
        P->>C: call analyze {session, cameras}
        C-->>P: who is new
        P-->>U: panel, boxes, event history, popup
    end
```

## Files

In `src/shared-v2/modules/agent/`:

| File | Does | DOM |
|---|---|---|
| `agentPanel.ts` | The panel, requests that go on, where answers show | yes |
| `agentCameras.ts` | The cameras that are shown, their pictures and JPEGs | yes |
| `observations.ts` | What the video analysis found last, per camera; old after 3 s | no |
| `mcpClient.ts` | The client: `initialize`, `tools/list`, `tools/call`, answers `ping`, times out | no |
| `hostTransport.ts` | The way through the native host, with a connection of its own | no |
| `programAnswer.ts` | Checks an answer of the program before it is used | no |
| `services.ts` | The other services: two formats, addresses, errors | no |

`src/chrome-extension/native-host/agentProgram.ts` starts the program and passes lines on.

## Decisions

- **The client is the page, the host only a pipe.** The protocol is then written once, tested without a process, and another server needs no new host. The host does not read the lines.
- **A connection of its own to the native host.** A second host process runs beside the one for the discovery. A long answer or a crash holds up nothing else, and the end of the window ends the program.
- **No second registration in the browser** (ROADMAP F64): the present host starts the program.
- **Parts of 700 K characters**, as Chrome ends the connection at a message over 1 MB from a host. In the other direction 64 MiB are allowed: nine JPEGs of 1280 pixels are about 3 MB.
- **Objects instead of pictures** when the analysis runs. It finds more (parts, tracks), and the program then needs no time for pictures.
- **Answers are data.** They go into the page as text and numbers in a range, never as HTML. What they can cause is a line, a box, an entry and a popup.
- **`analyze` first, `ask` only when it understood nothing.** `analyze` gives boxes, pieces of the picture and requests that go on; a sentence has none of these. `ask` is called when `tools/list` has it. An error of it reads as "not understood".
- **The calculation stands below the sentence.** A small model words the result and may copy it wrong (`nn_mcp` checks that since 0.1.1); the line comes from the calculator.
- **Fetch without cookies and without redirects** for the services: a redirect could carry the key and the pictures elsewhere.

## Limits

- `same` compares tracks of this window. Two windows know nothing of each other.
- The window has to be open and visible: browsers hold back the video and the timers of a hidden one.

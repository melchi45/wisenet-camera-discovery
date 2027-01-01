# Ask about the cameras: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-01 | Youngho Kim | First version. |
| 1.1 | 2027-01-01 | Youngho Kim | AIR-4, TC-EXT-25 with `ask`. |
| 1.2 | 2027-01-02 | Youngho Kim | AIR-5; CI runs TC-EXT-25 with the published program too. |

| ID | For | Where | Checks |
|---|---|---|---|
| AIR-1 | FR-2 | `tests/unit/ai-requests.test.js` | The MCP client: start, older version, answers in another order, errors of a tool and of the protocol, ping, the end of the program |
| AIR-2 | FR-4 | same | Damaged answers; numbers out of range |
| AIR-4 | FR-4 | same | A sentence of `ask`: damaged ones, its cameras and calculations |
| AIR-3 | FR-6 | same | Both formats; no tracks or vectors; addresses that are refused |
| TC-EXT-25 | FR-1 to FR-5 | `tests/extension/extension.spec.ts`, with `fake-nn-mcp.js` in place of the program | Not installed; opens by itself; finds; an answer over 1 MB; goes on, event history, Stop; a program that ends and is started again; `ask` with and without `tools.ckpt`, its error, an answer with HTML is text |
| TC-EXT-25 | FR-2 | same, with `NN_MCP=<folder of a package of NN_Analysis>` and `ASK_PICTURE=<png or jpg with people>` | The real program with its language model and a detector. In CI with the release that `tests/native-host/get-nn-mcp.sh` names |
| AIR-5 | FR-2, FR-4 | `tests/native-host/agent.test.js`, same variables | The built native host and the published program without a browser, in CI on Linux and Windows: its tools, a calculation, a person found in a picture with the detector of the extension |
| TC-EXT-26 | FR-6 | same, a service on 127.0.0.1 | Nothing is sent before the permission; a refused address and key; the picture is a JPEG; an answer with HTML is text; no key in the storage; another window asks again |

Still open, by hand: each real service with a key of the owner; the panel in a browser on Windows; a graphics card with CUDA; real cameras; two cameras with the same person.

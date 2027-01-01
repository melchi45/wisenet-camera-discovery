# Ask about the cameras: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-01 | Youngho Kim | First version. |
| 1.1 | 2027-01-01 | Youngho Kim | AIR-4, TC-EXT-25 with `ask`. |

| ID | For | Where | Checks |
|---|---|---|---|
| AIR-1 | FR-2 | `tests/unit/ai-requests.test.js` | The MCP client: start, older version, answers in another order, errors of a tool and of the protocol, ping, the end of the program |
| AIR-2 | FR-4 | same | Damaged answers; numbers out of range |
| AIR-4 | FR-4 | same | A sentence of `ask`: damaged ones, its cameras and calculations |
| AIR-3 | FR-6 | same | Both formats; no tracks or vectors; addresses that are refused |
| TC-EXT-25 | FR-1 to FR-5 | `tests/extension/extension.spec.ts`, with `fake-nn-mcp.js` in place of the program | Not installed; opens by itself; finds; an answer over 1 MB; goes on, event history, Stop; a program that ends and is started again; `ask` with and without `tools.ckpt`, its error, an answer with HTML is text |
| TC-EXT-25 | FR-2 | same, with `NN_MCP=<folder of a package of NN_Analysis>` and `ASK_PICTURE=<png with people>` | The real program with its language model and detector |
| TC-EXT-26 | FR-6 | same, a service on 127.0.0.1 | Nothing is sent before the permission; a refused address and key; the picture is a JPEG; an answer with HTML is text; no key in the storage; another window asks again |

Still open, by hand: each real service with a key of the owner; Windows; a graphics card with CUDA; real cameras; two cameras with the same person.

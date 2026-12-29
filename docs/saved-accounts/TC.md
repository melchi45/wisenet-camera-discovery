# Saved device accounts: tests

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-29 | Youngho Kim | First version. |
| 1.1 | 2026-12-29 | Youngho Kim | Added TC-SA-8 and TC-SA-9. |
| 1.2 | 2026-12-29 | Youngho Kim | Added TC-SA-10 to TC-SA-13. |
| 1.3 | 2026-12-29 | Youngho Kim | Added TC-SA-14. |

| ID | Covers | Where | Checks |
|---|---|---|---|
| TC-SA-1 | FR-2 | `tests/unit/saved-accounts.test.js` | There and back; another MAC, another key and changed text refused; damaged key kept; one key for hosts that start together; nothing in the host's log |
| TC-SA-2 | FR-1, FR-5, FR-6 | `tests/unit/saved-accounts.test.js` | No MAC, refused, unreadable, forgotten; two windows writing at once; a web page has none |
| TC-SA-3 | FR-1, FR-3, FR-6 | `tests/window-ui-equivalence/saved-accounts.spec.ts` | Check with an empty password, with a snapshot; saving after OK; device without a MAC; forget for selected |
| TC-SA-4 | FR-4 | same | Three devices in turn; the typed account comes back; a typed address does not get a saved account |
| TC-SA-5 | FR-4, FR-5 | same | Connect with an empty password; a refused account is asked once |
| TC-SA-6 | FR-2 | same | No password in the CSV, `localStorage`, log panels or console |
| TC-SA-7 | FR-4 | same | 2×2 view with two accounts and a camera without one |
| TC-SA-8 | FR-1 | same | The setting in the card and the dialog, after a reload, turned off again |
| TC-SA-9 | FR-1, FR-4 | same | Connect with the setting off, a wrong password, the right one, a device with its own account, one without a MAC address |
| TC-SA-10 | FR-7 | same | Result line and tooltip; a saved device that did not answer is not asked; a new password for the refused one, hidden by the filter |
| TC-SA-11 | FR-7 | same | Off at first; not twice in a session; Check devices ends it |
| TC-SA-12 | FR-7 | `tests/unit/account-check.test.js` | One login each, second try after silence, stop after refusals in a row, unreadable accounts, ended by the user |
| TC-SA-13 | FR-5 | same | 490 keeps the account for the next session; 401 does not |
| TC-SA-14 | FR-1 | `tests/window-ui-equivalence/saved-accounts.spec.ts` | Warning without HTTPS: card with the setting, the switch and a selected device; dialog with the number of devices, without a password, with an HTTPS device only; the account is still saved |
| TC-EXT-11 | FR-1 to FR-6 | `tests/extension/extension.spec.ts` | The built extension, the real native host and a camera with Digest login |

Not tested automatically: the key file on Windows and macOS, and real devices.

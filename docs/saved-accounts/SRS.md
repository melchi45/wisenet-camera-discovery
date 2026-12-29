# Saved device accounts: requirements

ROADMAP F11. Extension only: a web page has no native host to encrypt with, so nothing of this shows there.
Design: [DESIGN.md](DESIGN.md). Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-29 | Youngho Kim | First version. |
| 1.1 | 2026-12-29 | Youngho Kim | FR-1: **Remember the account** is also in the connection card and stays as it was left. |

## FR-1: Saving

- The **Check devices** dialog (window-ui SRS FR-2.15) and the connection card have a checkbox
  **Remember the account**. It is one setting for both, off at first, and stays as it was left, also after a restart. The dialog's text
  and the card's tooltip say what is saved and where.
- **Check devices**: with it on, the typed account is saved for every device that answered **OK**; never for one that answered 401, 490 or not at all.
- One account per device, by **MAC address**, not by IP address: another device at that address must not get the login. Without
  a MAC address nothing is saved; the dialog says for how many.
- **Connect**, also a row's Connect and the camera tour: with it on, the typed account is saved when the device has given its
  information (`deviceinfo`), which needs a login. It is the account the login was started with, not what the card shows by then.
  The card says whether it was saved. An account that came from the saved ones is not saved again.
- Connect takes the MAC address the discovery list has for the device; for a device that is not in the list, the one it tells.
- The 2×2 view does not save an account.

## FR-2: Protection

- Encrypted by the native host with AES-256-GCM. The encrypted text is in `chrome.storage.local`; the 256-bit key is in a file
  that only the user can read, outside the extension's folder, so an update keeps it. The key never goes to the browser.
- The MAC address is part of the encryption: the text of one device cannot be used for another.
- A damaged key file is reported and not replaced. A missing one is made again; the accounts saved before can then not be read
  and count as not saved.
- **Not protected against** a program that runs as the same user: it can read both parts.
- No account is in the CSV files, the installation report, the exported device list, the logs, the local WebSocket server or
  the MCP server. The host's commands take messages of the extension only.

## FR-3: Check devices

- A typed password goes first, for all selected devices. With an empty password each device is checked with its saved account;
  one without gets **No saved account** and is not asked. The same account takes the optional snapshot.
- 🔑 beside the name: this device has a usable saved account.

## FR-4: Connect, camera tour, 2×2 view

- The saved account goes first here, because each device can have its own, and the card holds only one.
- A row's Connect and the tour put it into the connection card **for that device only**. Choosing another device, or typing
  another address, brings back what was typed. An account typed over it stays.
- The **Connect** button with an empty password uses the saved account of the selected row, if the address is still that row's.
- The 2×2 view uses each camera's own account, otherwise the card's. A camera with neither says "No account". The view opens
  without a typed password when at least one listed camera has a saved account.

## FR-5: Refused accounts

- A saved account that a device refuses (401 or 490) is tried **once**. It is then marked, no longer used and without 🔑, until
  a new one is saved for that device. Every attempt counts towards a lock of the device's account.

## FR-6: Removing

- **Forget for selected** and **Forget all** in the dialog, shown while there are saved accounts.
- Removing the extension deletes the encrypted accounts. The key file stays; alone it holds nothing about any device.

## Limits

- While a saved account is in the connection card, the eye button shows its password.
- Over HTTP the login itself is Digest and not encrypted, as with a typed account.

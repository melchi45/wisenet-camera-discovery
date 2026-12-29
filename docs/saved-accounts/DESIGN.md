# Saved device accounts: design

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-29 | Youngho Kim | First version. |

## Parts

| File | Does |
|---|---|
| `src/chrome-extension/native-host/accountVault.ts` | Key file, encrypt, decrypt. Knows nothing about messages. |
| `wisenet-udp-host.ts` `handleAccount()` | Commands `accountEncrypt` and `accountDecrypt`. Logs neither account nor text. |
| `src/shared-v2/modules/savedAccounts.ts` | The list in `chrome.storage.local['savedAccounts']`: `{ [MAC]: { data, refused? } }`. |
| `savedAccountLogin.ts` | The connection card: fill, bring back, mark as refused. |
| `deviceCheckDialog.ts`, `multiViewDialog.ts`, `cameraTourControl.ts` | Use both. |

## Key file

`WisenetIPInstaller/account-key`, 32 random bytes, mode 0600, in `%LOCALAPPDATA%`, `~/Library/Application Support`, or
`$XDG_DATA_HOME` (`~/.local/share`).

Several hosts can start at the same moment. Each writes a draft and calls `linkSync()`, which fails if the file is there; the
loser reads the winner's key. Writing the file directly could let one host read half a key.

## Encrypted text

`v1.` + base64(12-byte IV, 16-byte tag, text). The text is JSON `{username, password}`; the additional data is the MAC address.
Another way to encrypt gets another prefix.

## The connection card

The player and the SUNAPI login both read the card's fields, so a saved account has to be in them. `fill()` sets the fields and
the player **without** their `change` events: those reconnect a camera that is still connected, with the account of the next one.
`restoreTypedAccount()` runs before any other device is used, in the capture phase for a typed address, so that the field's own
handler already sees the typed account. A `turn` counter drops an account that was still being read when another device was chosen.

## Host process

Messages go through one native host process, closed 2 s after the last answer. One process per account would start 50 of them
for 50 cameras.

# Saved device accounts: design

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-29 | Youngho Kim | First version. |
| 1.1 | 2026-12-29 | Youngho Kim | "Saving after Connect". The setting is `localStorage['wisenet-remember-account']`. |
| 1.2 | 2026-12-29 | Youngho Kim | "Check at the start". Locked devices are in `chrome.storage.session['lockedAccounts']`. |
| 1.3 | 2026-12-29 | Youngho Kim | "Warning without HTTPS". |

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

## Saving after Connect

`device.ts` keeps the login of each SUNAPI chain and passes it through `fetchDeviceLanguage()` to `noteDeviceInfo()`, which tells
`savedAccountLogin.ts`. An answer that comes late, when the card already shows another device, therefore still brings its own account.

The device information is the trigger, not the end of the chain: the later steps can fail on a device where the login was right.
`macOf()` looks for the address the device tells in the list first, so that two devices with one IP address are not mixed up.

## Warning without HTTPS

A line of text and not a question: most cameras are listed with HTTP and the setting stays on, so a question would come at every check.

- Connection card: `#remember_account_warning` is shown and hidden by CSS (`:has()`) from the checkbox and `#http_radio`. Choosing a device
  and the player's `changeprotocol` set the radios without an event, so a listener would miss them.
- Check devices: `renderHttpWarning()` in `deviceCheckDialog.ts`. A protocol other than `https` counts, as in `deviceUrl()`.

## Check at the start

`accountCheck.ts` has the rules, `accountCheckControl.ts` the setting, the line and the timing.

- It uses `checkDevices()` and answers every request but `deviceinfo` itself, so a check costs a device one login.
- A refusal is noted when the answer comes, not from the result: after a stop `checkDevices()` reports the devices still in progress as
  stopped, and a refused account would be tried again next time.
- "Once per session" is `chrome.storage.session['accountCheckDone']`, set inside a Web Lock so that two windows cannot both start. It is
  set when the check begins: a window that is closed before leaves it to the next one.
- It is in the page and not in `background.ts`: the result needs a place to be seen, and the check itself is page code.

## Host process

Messages go through one native host process, closed 2 s after the last answer. One process per account would start 50 of them
for 50 cameras.

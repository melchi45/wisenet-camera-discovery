// Connecting a row of the discovery list with its saved account --
// docs/saved-accounts/SRS.md FR-4. The account goes into the connection card's
// fields for that device only: the next device gets back what was typed. Also
// saves a typed account after a login (FR-1).

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { connectCamera, subscribeConnectionFailure, subscribeLogin, type Login } from './connectionPanel';
import { isLoginRefused } from './multiView';
import { OldHostError } from './networkTest';
import { accountKey, bindRememberCheckbox, rememberAccount, savedAccounts, type Account } from './savedAccounts';
import { state } from './state';

declare var IS_EXTENSION: boolean;

type Row = string[];

/** What the user had typed when a saved account took its place. */
let typed: Account | null = null;
/** MAC address of the device whose saved account is in the card, or ''. */
let usedFor = '';
let turn = 0;

const field = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;

/** Without the fields' own change events: they would reconnect a camera that is
 *  still connected, with the account of another one. */
function fill({ username, password }: Account): void {
  field('username').value = username;
  field('password').value = password;
  const player = state.getSelectedPlayer();
  if (player !== null) {
    player.username = username;
    player.password = password;
  }
}

/** What happened to the typed account, in the current language. */
let outcome: () => string = () => '';

function showOutcome(next: () => string): void {
  outcome = next;
  document.getElementById('remember_account_message')!.textContent = outcome();
}

/** The MAC address the discovery list has for the device, because the saved
 *  account is looked up by it; otherwise the one the device tells. */
function macOf({ host, port }: Login, info: any): string {
  const told = accountKey(info.ConnectedMACAddress);
  if (told !== '' && state.dataSet.some((row: Row) => accountKey(row[2]) === told)) return told;
  const rows = state.dataSet.filter((row: Row) => row[1] === host);
  const row = rows.find((one: Row) => String(one[3]) === port) ?? rows[0];
  return accountKey(row?.[2]) || told;
}

/** FR-1: the device accepted the login. */
async function rememberLogin(login: Login, info: any): Promise<void> {
  if (!rememberAccount() || usedFor !== '') return; // in use: it is saved already
  const mine = turn;
  let next: () => string;
  try {
    const saved = await savedAccounts.save(macOf(login, info), { username: login.username, password: login.password });
    next = () => (saved ? t('account.saved') : t('account.saveFailed', { count: 1, message: t('account.noMac') }));
  } catch (error) {
    next = () => (error instanceof OldHostError ? t('network.oldHost')
      : t('account.saveFailed', { count: 1, message: error instanceof Error ? error.message : '' }));
  }
  if (mine === turn) showOutcome(next);
}

/** The card is about to be used for another device. */
export function restoreTypedAccount(): void {
  turn += 1; // an account that is still being read is not for that device
  showOutcome(() => '');
  if (usedFor === '') return;
  usedFor = '';
  fill(typed!);
}

/** Selects the row and connects, with its saved account if there is one. */
export async function connectRow(row: Row, select: (row: Row) => void): Promise<void> {
  select(row);
  restoreTypedAccount();
  const mine = turn;
  const account = await savedAccounts.get(row[2]);
  if (mine !== turn) return;
  if (account !== null) {
    typed = { username: field('username').value, password: field('password').value };
    usedFor = row[2];
    fill(account);
  }
  connectCamera();
}

/** `selected`: the row that is selected in the list. */
export function setupSavedAccountLogin(selected: () => Row | null, select: (row: Row) => void): void {
  ['username', 'password'].forEach((id) => field(id).addEventListener('input', () => { usedFor = ''; }));
  // Before the field's own handlers, which connect to the new address.
  document.addEventListener('change', (event) => {
    if ((event.target as Element | null)?.id === 'hostname') restoreTypedAccount();
  }, true);
  // Connect without a password: the selected device may have a saved account.
  document.addEventListener('click', (event) => {
    if ((event.target as Element | null)?.closest?.('#camera_connect') === null || field('password').value !== '') return;
    const row = selected();
    if (row === null || row[1] !== field('hostname').value.trim() || !savedAccounts.has(row[2])) return;
    event.stopPropagation();
    void connectRow(row, select);
  }, true);
  subscribeConnectionFailure((errorCode) => {
    showOutcome(() => '');
    if (usedFor !== '' && isLoginRefused(errorCode)) void savedAccounts.loginFailed(usedFor, errorCode);
  });
  if (!IS_EXTENSION) return; // nothing can be saved: the checkbox stays hidden
  field('remember_account_field').hidden = false;
  bindRememberCheckbox(field('remember_account_checkbox'));
  subscribeLogin((login, info) => void rememberLogin(login, info));
  onLocaleChanged(() => showOutcome(outcome));
}

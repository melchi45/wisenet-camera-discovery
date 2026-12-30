// Gives a player its SUNAPI client. The player asks the camera for this
// computer's address (`getclientip`) as soon as it has one, with a synchronous
// XMLHttpRequest: the whole page stands still until that camera answers, and
// Chrome can hang for good when the page is reloaded meanwhile (window-ui SRS
// FR-5.6). The player has no setting for it, so the client sends every request
// asynchronously, whatever the player asks for.

type Callback = (value: unknown) => void;
type Get = (uri: string, data: unknown, onSuccess: Callback, onError: Callback, fileName?: unknown, isAsync?: boolean, ...rest: unknown[]) => void;

const changed = new WeakSet<object>();

function neverBlocking<T extends { get: Get }>(client: T): T {
  if (changed.has(client)) return client;
  changed.add(client);
  const send = client.get.bind(client) as Get;
  /** Until `getclientip` is answered. The client counts refused logins for all
   *  its requests together, so with two at once a new nonce would look like a
   *  wrong password. */
  let first: Promise<void> | null = null;

  client.get = (uri, data, onSuccess, onError, fileName, _isAsync, ...rest) => {
    if (!uri.includes('msubmenu=getclientip')) {
      const next = () => send(uri, data, onSuccess, onError, fileName, true, ...rest);
      if (first === null) next();
      else void first.then(next);
      return;
    }
    let answered = () => {};
    const mine = new Promise<void>((resolve) => {
      answered = () => {
        if (first === mine) first = null;
        resolve();
      };
    });
    first = mine;
    const then = (callback: Callback): Callback => (value) => { answered(); callback(value); };
    try {
      send(uri, data, then(onSuccess), then(onError), fileName, true, ...rest);
    } catch (error) {
      answered();
      throw error;
    }
  };
  return client;
}

/** Use this, not `player.sunapiClient = client`. */
export function attachSunapiClient(player: any, client: any): void {
  player.sunapiClient = neverBlocking(client);
}

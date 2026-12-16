// Fan-out for <rtsp-over-websocket> element events (src/shared-v2/-only).
//
// The player package overrides addEventListener() with its legacy contract:
// ONE listener per event type per element -- a second addEventListener() for
// a type that already has one returns silently without registering anything
// (RTSPOverWebSocket.ts's addEventListener()). playerEvents.ts registers the
// page's primary handler for each type, so any other module that called
// element.addEventListener('statechange', ...) itself was silently ignored
// (FR-4.12.1's stream indicator was, until FR-6.15 found it). Modules that
// need these events subscribe here instead; playerEvents.ts registers one
// listener per type that runs the primary handler and then every subscriber.
//
// Note: the package's own dispatchEvent() sets `event.target` to the element
// but never `currentTarget`, so subscribers read `event.target`.

export type PlayerEventHandler = (event: any) => void;

const subscribers = new Map<string, PlayerEventHandler[]>();

/** Runs `handler` for every `type` event of every player element. */
export function subscribePlayerEvent(type: string, handler: PlayerEventHandler): void {
  const list = subscribers.get(type) ?? [];
  list.push(handler);
  subscribers.set(type, list);
}

/** The single listener playerEvents.ts registers for `type`: the primary
 *  handler first, then each subscriber (one throwing doesn't stop the rest). */
export function fanOut(type: string, primary: PlayerEventHandler): PlayerEventHandler {
  return function (this: unknown, event: any) {
    primary.call(this, event);
    (subscribers.get(type) ?? []).forEach((handler) => {
      try {
        handler(event);
      } catch (error) {
        console.error(`[playerEventHub] ${type} subscriber failed:`, error);
      }
    });
  };
}

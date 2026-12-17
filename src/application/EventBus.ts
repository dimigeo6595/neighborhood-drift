/**
 * Minimal typed publish/subscribe. The application publishes what happened
 * (checkpoint, finish, drift ended...) and presentation adapters (HUD, audio,
 * particles) subscribe. The game logic never calls the HUD directly.
 */
export class EventBus<Events extends Record<string, unknown>> {
  private readonly handlers = new Map<keyof Events, Set<(payload: never) => void>>();

  on<K extends keyof Events>(type: K, handler: (payload: Events[K]) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler as (payload: never) => void);
    return () => set.delete(handler as (payload: never) => void);
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    this.handlers.get(type)?.forEach((h) => {
      try {
        (h as (p: Events[K]) => void)(payload);
      } catch (err) {
        // Isolate subscribers: a broken sound effect must not stop the race.
        this.onError?.(err);
      }
    });
  }

  /** Optional sink for subscriber errors (e.g. an on-screen error report). */
  onError?: (err: unknown) => void;
}

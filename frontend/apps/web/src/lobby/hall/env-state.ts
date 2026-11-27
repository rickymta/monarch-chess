/**
 * Which look the hall has: waiting for the environment kit ("pending"), the kit ("kit"), or the
 * procedural fallback ("legacy"). The fallback is used when loading fails or takes longer than
 * `timeoutMs`; a kit that arrives after that upgrades the hall in place (`onKit(assets, true)`).
 * Kept free of three.js so the state machine can be tested with fake timers.
 */

export type EnvState = "pending" | "kit" | "legacy";

export interface EnvLoaderOptions<A> {
  load(): Promise<A>;
  timeoutMs: number;
  /** The kit is ready; `upgrade` is true when the hall was already showing the fallback. */
  onKit(assets: A, upgrade: boolean): void;
  onLegacy(): void;
  /** Frees assets nobody uses (arrived after `dispose`, or the build failed). */
  discard(assets: A): void;
}

export interface EnvLoader {
  state(): EnvState;
  dispose(): void;
}

export function createEnvLoader<A>(o: EnvLoaderOptions<A>): EnvLoader {
  let state: EnvState = "pending";
  let disposed = false;
  const toLegacy = () => {
    if (disposed || state !== "pending") return;
    state = "legacy";
    o.onLegacy();
  };
  const timer = setTimeout(toLegacy, o.timeoutMs);
  o.load().then(
    (assets) => {
      clearTimeout(timer);
      if (disposed || state === "kit") {
        o.discard(assets);
        return;
      }
      const upgrade = state === "legacy";
      try {
        o.onKit(assets, upgrade);
        state = "kit";
      } catch {
        o.discard(assets);
        toLegacy();
      }
    },
    () => {
      clearTimeout(timer);
      toLegacy();
    },
  );
  return {
    state: () => state,
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}

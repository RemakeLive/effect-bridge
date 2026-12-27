/** Structural subset of TikTokLive and Node's EventEmitter. */
export interface GiftEmitter {
  on(event: "gift", listener: (gift: unknown) => void): unknown;
  off(event: "gift", listener: (gift: unknown) => void): unknown;
}

export interface EditorOptions {
  /** Choose a free port by default. The server always binds to 127.0.0.1. */
  port?: number;
  /** A trusted directory containing a prepared Effect Bridge editor. */
  webRoot?: string | URL;
  /** Attach a gift listener for the lifetime of this editor. Disabled by default. */
  gifts?: GiftEmitter;
}

export interface Editor {
  /** Private local editor URL, including the current session's credential when gifts are enabled. */
  readonly url: string;
  /** Connected gift viewers, independent of the OBS video relay. */
  readonly viewers: number;
  /** Detach listeners and shut down all editor connections. Safe to await repeatedly. */
  close(): Promise<void>;
}

export function startEditor(options?: EditorOptions): Promise<Editor>;

import type { GiftEmitter } from "./index.ts";

declare global {
  interface Window {
    effectBridge: {
      readonly gifts: readonly {
        id: string;
        name: string;
        coins: number;
        giftType: number;
        effectIds: string[];
      }[];
      playSignerGift(
        payload: unknown,
        bindings?: Readonly<Record<string, string>>,
      ): Promise<boolean>;
      bindSigner(emitter: GiftEmitter): () => void;
      getHeadYaw(): number | null;
      playGift(input: unknown): Promise<boolean>;
      stopGift(): void;
    };
  }
}

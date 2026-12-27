import { createEffectBridge, type GiftEmitter, type FrameResult } from "@remakelive/effect-bridge";
import { startEditor } from "@remakelive/effect-bridge/node";

export async function useLibrary(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  gifts: GiftEmitter,
) {
  const fx = await createEffectBridge(canvas, { modelsBaseUrl: "/models/" });
  const editor = await startEditor({ gifts });
  try {
    await fx.apply([{ key: "saturation", value: 40 }]);
    const unbind = fx.bindSigner(gifts);
    await fx.playGift("7934", { duration: 3000 });
    const frame: FrameResult = fx.render(video, 0);
    unbind();
    return { frame, url: editor.url };
  } finally {
    await editor.close();
    fx.dispose();
  }
}

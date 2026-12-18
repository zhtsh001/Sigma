import * as tf from "@tensorflow/tfjs";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { load } from "nsfwjs/core";
import { MobileNetV2Model } from "nsfwjs/models/mobilenet_v2";

let model;
let queue = Promise.resolve();
const pending = new Map();

async function initialize() {
  tf.env().set("WASM_HAS_MULTITHREAD_SUPPORT", false);
  setWasmPaths(chrome.runtime.getURL("/"), true);
  if (!await tf.setBackend("wasm")) await tf.setBackend("cpu");
  await tf.ready();
  return load("MobileNetV2", { modelDefinitions: [MobileNetV2Model] });
}

async function predict(source) {
  const url = new URL(source);
  if (!["http:", "https:", "data:"].includes(url.protocol)) return null;
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || blob.size > 20 * 1024 * 1024) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 224;
  const context = canvas.getContext("2d");
  if (blob.type.startsWith("image/svg+xml")) {
    const image = new Image();
    image.src = URL.createObjectURL(blob);
    try {
      await image.decode();
      context.drawImage(image, 0, 0, 224, 224);
    } finally {
      URL.revokeObjectURL(image.src);
    }
  } else {
    const bitmap = await createImageBitmap(blob, { resizeWidth: 224, resizeHeight: 224 });
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
  }

  // Only serialize inference. A slow CDN must not stall other downloads.
  const task = queue.then(async () => {
    model ??= await initialize();
    const scores = await model.classify(canvas, 5);
    return Object.fromEntries(scores.map(item => [item.className, item.probability]));
  });
  queue = task.catch(() => {});
  return task;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type !== "predict" || sender.tab || sender.id !== chrome.runtime.id) return;
  const { source } = message;
  if (!pending.has(source)) {
    pending.set(source, predict(source).catch(error => {
      console.warn("Sigma image check failed", error.name);
      return null;
    }).finally(() => pending.delete(source)));
  }
  pending.get(source).then(respond);
  return true;
});

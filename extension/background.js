let starting;

async function startModelPage() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: "model.html",
    reasons: ["BLOBS"],
    justification: "在扩展内解码图片并共享本地分类模型"
  });
}

async function classify(message, sender) {
  const key = "site:" + new URL(sender.url).hostname;
  if ((await chrome.storage.local.get(key))[key] !== "filter") return null;
  starting ??= startModelPage().finally(() => { starting = null; });
  await starting;
  return chrome.runtime.sendMessage({ type: "predict", source: message.source });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type !== "classify" || !sender.tab || sender.frameId !== 0) return;
  classify(message, sender).then(respond).catch(() => respond(null));
  return true;
});

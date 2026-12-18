const siteKey = "site:" + location.hostname;
const tracked = new Map();
const cache = new Map();
const waiting = new Set();
const buttons = new Set();
const layout = new ResizeObserver(scheduleLayout);
let active = false;
let threshold = 0.55;
let running = 0;
let frame;

function sourceOf(element) {
  if (element instanceof HTMLImageElement) return element.currentSrc || element.src;
  const background = getComputedStyle(element).backgroundImage;
  return background.match(/^url\("([^"]+)"\)$/)?.[1] || "";
}

function removeButton(item) {
  layout.unobserve(item.element);
  item.button?.remove();
  buttons.delete(item);
  item.button = null;
}

function show(item) {
  removeButton(item);
  item.element.removeAttribute("data-sigma-covered");
  item.element.setAttribute("data-sigma-visible", "");
}

function scheduleLayout() {
  if (buttons.size && !frame) frame = requestAnimationFrame(positionButtons);
}

function positionButtons() {
  frame = null;
  for (const { element, button } of buttons) {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const top = document.elementFromPoint(x, y);
    const visible = rect.width > 0 && rect.height > 0 &&
      (top === button || element.contains(top) || top?.contains(element));
    button.style.setProperty("display", visible ? "block" : "none", "important");
    button.style.setProperty("left", x + "px", "important");
    button.style.setProperty("top", y + "px", "important");
    const label = rect.width < 110 ? "查看" : "显示这张图";
    if (button.textContent !== label) button.textContent = label;
  }
}

function render(item) {
  const { element, scores } = item;
  if (item.revealed || (scores && scores.Sexy + scores.Porn + scores.Hentai < threshold)) {
    show(item);
    return;
  }
  element.removeAttribute("data-sigma-visible");
  element.setAttribute("data-sigma-covered", "");
  if (item.button || scores === undefined) return;
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("data-sigma-reveal", "");
  button.title = scores ? "Sigma 已遮挡" : "图片检查失败，点击查看原图";
  button.addEventListener("click", event => {
    event.stopPropagation();
    if (!event.isTrusted || sourceOf(element) !== item.source) return;
    item.revealed = true;
    show(item);
  });
  item.button = button;
  buttons.add(item);
  document.documentElement.append(button);
  layout.observe(element);
  scheduleLayout();
}

function forget(element) {
  const item = tracked.get(element);
  if (!item) return;
  clearTimeout(item.loadTimeout);
  waiting.delete(item);
  removeButton(item);
  viewport.unobserve(element);
  tracked.delete(element);
  element.removeAttribute("data-sigma-visible");
  element.removeAttribute("data-sigma-covered");
}

function inspect(element, force = false) {
  if (!active || !element.isConnected || element.hasAttribute("data-sigma-reveal")) return;
  const image = element instanceof HTMLImageElement;
  const previous = tracked.get(element);
  const source = sourceOf(element);
  if (!force && previous?.source === source) return;
  forget(element);
  if (!source && !image) return;
  const item = { element, source };
  tracked.set(element, item);
  if (image && !element.complete) {
    item.loadTimeout = setTimeout(() => {
      item.scores = null;
      render(item);
    }, 10000);
    return;
  }
  if (image && (!element.naturalWidth || Math.min(element.naturalWidth, element.naturalHeight) < 32)) {
    show(item);
    return;
  }
  if (!image) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 90 || rect.height < 40) {
      forget(element);
      return;
    }
  }
  render(item);
  viewport.observe(element);
}

const viewport = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const item = tracked.get(entry.target);
    if (!item) continue;
    if (entry.isIntersecting) waiting.add(item);
    else waiting.delete(item);
  }
  drain();
}, { rootMargin: "400px" });

function pixels(item) {
  // Prefer the actual displayed image. Cross-origin canvases can be unreadable.
  if (item.element instanceof HTMLImageElement) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 224;
    try {
      canvas.getContext("2d").drawImage(item.element, 0, 0, 224, 224);
      return canvas.toDataURL();
    } catch {
      // The extension can request public CDN images without cookies.
    }
  }
  return item.source;
}

async function classify(item) {
  const { element, source } = item;
  const key = pixels(item);
  let scores = cache.get(key);
  if (!scores) {
    let timer;
    try {
      scores = await Promise.race([
        chrome.runtime.sendMessage({ type: "classify", source: key }),
        new Promise(resolve => { timer = setTimeout(resolve, 15000, null); })
      ]);
    } catch {
      scores = null;
    } finally {
      clearTimeout(timer);
    }
    if (scores && active && key.length < 500000) {
      if (cache.size >= 80) cache.delete(cache.keys().next().value);
      cache.set(key, scores);
    }
  }
  if (tracked.get(element) !== item || sourceOf(element) !== source) return;
  item.scores = scores ?? null;
  render(item);
}

function drain() {
  while (waiting.size && running < 3) {
    const item = waiting.values().next().value;
    waiting.delete(item);
    viewport.unobserve(item.element);
    running++;
    classify(item).finally(() => {
      running--;
      drain();
    });
  }
}

function scan(root) {
  inspect(root);
  root.querySelectorAll("img,div,a,span,section,aside,figure,header,li,article").forEach(el => inspect(el));
}

const changes = new MutationObserver(records => {
  const roots = new Set();
  let removed = false;
  for (const record of records) {
    const el = record.target;
    if (el.hasAttribute("data-sigma-reveal")) continue;
    scheduleLayout();
    if (record.type === "attributes") {
      if (el.tagName === "SOURCE") {
        const image = el.parentElement?.querySelector("img");
        if (image) inspect(image, true);
      } else {
        inspect(el, ["src", "srcset", "sizes"].includes(record.attributeName));
      }
    }
    for (const node of record.addedNodes) {
      if (node.nodeType === 1 && !node.hasAttribute("data-sigma-reveal")) roots.add(node);
    }
    if (record.removedNodes.length) removed = true;
  }
  if (removed) {
    for (const el of tracked.keys()) if (!el.isConnected) forget(el);
  }
  for (const root of roots) if (!roots.has(root.parentElement)) scan(root);
});

function loaded(event) {
  if (event.target instanceof HTMLImageElement) inspect(event.target, true);
  if (event.target instanceof HTMLLinkElement && event.target.rel === "stylesheet") scan(document.documentElement);
}

function configure(enabled, cutoff) {
  threshold = cutoff ?? 0.55;
  if (active === enabled) {
    for (const item of tracked.values()) if (item.scores) render(item);
    return;
  }
  active = enabled;
  document.documentElement.toggleAttribute("data-sigma-active", active);
  if (!active) {
    changes.disconnect();
    window.removeEventListener("scroll", scheduleLayout, true);
    window.removeEventListener("resize", scheduleLayout);
    document.removeEventListener("load", loaded, true);
    document.removeEventListener("error", loaded, true);
    for (const el of tracked.keys()) forget(el);
    cache.clear();
    return;
  }
  document.addEventListener("load", loaded, true);
  window.addEventListener("scroll", scheduleLayout, true);
  window.addEventListener("resize", scheduleLayout);
  document.addEventListener("error", loaded, true);
  changes.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ["src", "srcset", "sizes", "style", "class"]
  });
  scan(document.documentElement);
}

async function refresh() {
  const settings = await chrome.storage.local.get([siteKey, "threshold"]);
  configure(settings[siteKey] === "filter", settings.threshold);
}

chrome.storage.onChanged.addListener(values => {
  if (siteKey in values || "threshold" in values) refresh();
});
if (document.documentElement) refresh();
else document.addEventListener("readystatechange", refresh, { once: true });

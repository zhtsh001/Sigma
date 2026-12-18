const modes = document.querySelector("fieldset");
const strength = document.querySelector("select");
const note = document.querySelector("#note");

async function setup() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.match(/^https?:/)) {
    note.textContent = "请在普通网页中打开 Sigma。";
    strength.disabled = true;
    return;
  }
  const host = new URL(tab.url).hostname;
  document.querySelector("#site").textContent = host;
  const key = "site:" + host;
  const settings = await chrome.storage.local.get([key, "threshold"]);
  strength.value = String(settings.threshold ?? 0.55);
  for (const radio of modes.querySelectorAll("input")) {
    radio.checked = radio.value === (settings[key] ?? "off");
  }
  modes.disabled = false;
  modes.onchange = async event => {
    const mode = event.target.value;
    if (mode === "off") await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({ [key]: mode });
    note.textContent = mode === "filter" ? "已启用，点击遮挡层上的按钮可查看原图。" : "此站点的图片将正常显示。";
  };
  strength.onchange = () => chrome.storage.local.set({ threshold: Number(strength.value) });
}
setup();

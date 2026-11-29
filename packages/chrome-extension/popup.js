const statusPill = document.getElementById("status-pill");
const portInput = document.getElementById("port-input");
const tokenInput = document.getElementById("token-input");
const autoPairBtn = document.getElementById("autopair-btn");
const saveBtn = document.getElementById("save-btn");
const stopBtn = document.getElementById("stop-btn");
const pairCmd = document.getElementById("pair-cmd");
const errorBox = document.getElementById("error-box");
const tabCount = document.getElementById("tab-count");
const tabList = document.getElementById("tab-list");

async function refresh() {
  const state = await chrome.runtime.sendMessage({ type: "getState" });
  if (!state || !state.ok) return;

  portInput.value = String(state.port || 18792);
  if (state.hasToken && !tokenInput.value) {
    tokenInput.placeholder = "Token configured (enter new to replace)";
  }

  if (state.extensionId) {
    const code = document.createElement("code");
    code.textContent = `npm run pair:chrome -- --extension-id ${state.extensionId}`;
    const label = state.sessionName ? `Session "${state.sessionName}" · Host: ` : "Zero-copy host: ";
    pairCmd.replaceChildren(document.createTextNode(label), code);
  }

  statusPill.className = "pill";
  if (state.connectionState === "connected") {
    statusPill.textContent = "Connected";
    statusPill.classList.add("pill-on");
  } else if (state.connectionState === "connecting") {
    statusPill.textContent = "Connecting";
    statusPill.classList.add("pill-warn");
  } else if (state.connectionState === "missing_token") {
    statusPill.textContent = "Needs Token";
    statusPill.classList.add("pill-warn");
  } else {
    statusPill.textContent = "Disconnected";
    statusPill.classList.add("pill-off");
  }

  if (state.lastError) {
    errorBox.textContent = state.lastError;
    errorBox.classList.remove("hidden");
  } else {
    errorBox.classList.add("hidden");
  }

  const tabs = state.claimedTabs || [];
  tabCount.textContent = String(tabs.length);
  tabList.replaceChildren();
  if (tabs.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No tabs currently attached.";
    tabList.appendChild(li);
  } else {
    for (const tab of tabs) {
      const li = document.createElement("li");
      li.className = "tab-item";

      const meta = document.createElement("div");
      meta.className = "tab-meta";
      const title = document.createElement("div");
      title.className = "tab-title";
      title.textContent = tab.title || `Tab #${tab.tabId}`;
      const url = document.createElement("div");
      url.className = "tab-url";
      url.textContent = tab.url || "";
      meta.appendChild(title);
      meta.appendChild(url);

      const btn = document.createElement("button");
      btn.className = "detach-btn";
      btn.type = "button";
      btn.textContent = "Detach";
      btn.addEventListener("click", async () => {
        await chrome.runtime.sendMessage({ type: "releaseTab", tabId: tab.tabId });
        await refresh();
      });

      li.appendChild(meta);
      li.appendChild(btn);
      tabList.appendChild(li);
    }
  }
}

autoPairBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "autoPair" });
  setTimeout(() => void refresh(), 300);
});

saveBtn.addEventListener("click", async () => {
  const port = Number(portInput.value) || 18792;
  let token = tokenInput.value.trim();
  if (!token) {
    const stored = await chrome.storage.local.get({ token: "" });
    token = stored.token || "";
  }
  await chrome.runtime.sendMessage({ type: "saveConfig", port, token });
  setTimeout(() => void refresh(), 400);
});

stopBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "releaseAll" });
  await refresh();
});

void refresh();
setInterval(() => void refresh(), 2000);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "fetchJson") {
    return false;
  }

  fetchJson(message.url)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "bsr-keepalive") return;

  port.onMessage.addListener((message) => {
    if (message?.type === "ping") {
      port.postMessage({ type: "pong", at: Date.now() });
    }
  });
});

const FETCH_TIMEOUT_MS = 15000;

async function fetchJson(url) {
  if (!isAllowedUrl(url)) {
    throw new Error("Unsupported URL");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      credentials: "include",
      signal: controller.signal,
      headers: {
        accept: "application/json, text/plain, */*"
      }
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Extension fetch timed out");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

function isAllowedUrl(value) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      (url.hostname.endsWith(".bilibili.com") ||
        url.hostname === "bilibili.com" ||
        url.hostname.endsWith(".hdslb.com") ||
        url.hostname === "hdslb.com")
    );
  } catch (_error) {
    return false;
  }
}

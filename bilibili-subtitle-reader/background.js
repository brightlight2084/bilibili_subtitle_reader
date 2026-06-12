chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "fetchJson") {
    return false;
  }

  fetchJson(message.url)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

  return true;
});

async function fetchJson(url) {
  if (!isAllowedUrl(url)) {
    throw new Error("Unsupported URL");
  }

  const response = await fetch(url, {
    cache: "no-store",
    credentials: "include",
    headers: {
      accept: "application/json, text/plain, */*"
    }
  });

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

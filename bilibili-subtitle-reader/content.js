(() => {
  const ROOT_ID = "bsr-root";
  const LOAD_DELAYS = [0, 800, 1800, 3200, 5600];
  const REQUEST_ATTEMPTS = 3;
  const REQUEST_RETRY_DELAY_MS = 350;
  const REQUEST_TIMEOUT_MS = 18000;
  const KEEPALIVE_INTERVAL_MS = 20000;
  const STATE = {
    subtitles: [],
    selectedIndex: 0,
    searchText: "",
    viewMode: "paragraph",
    chineseOnly: true,
    followEnabled: false,
    suppressFollowScroll: false,
    activeKey: "",
    currentVideoKey: "",
    videoLabel: "",
    lastResolvedLabel: "",
    runtimeInfo: null,
    loadToken: 0
  };

  const TEST_HOOK = typeof globalThis !== "undefined" ? globalThis.__BSR_TEST__ : null;
  if (TEST_HOOK) {
    TEST_HOOK.helpers = {
      buildCidInfo,
      createStaleLoadError,
      isStaleLoadError,
      isTransientRuntimeError,
      isRuntimeForPage,
      isSubtitleUrlForCurrentVideo,
      makeVideoKey,
      normalizeSubtitleList,
      selectPage,
      findPageByCid
    };
    return;
  }

  boot();

  function boot() {
    if (window.__bilibiliSubtitleReaderLoaded) return;
    window.__bilibiliSubtitleReaderLoaded = true;

    createPanel();
    startRuntimeKeepAlive();
    listenForRuntimeInfo();
    injectPageBridge();
    loadForCurrentPage();
    observeUrlChanges(() => loadForCurrentPage(true));
    setInterval(syncActiveItem, 1000);
  }

  function createPanel() {
    document.getElementById(ROOT_ID)?.remove();

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <section class="bsr-panel" aria-label="Bilibili subtitle reader">
        <header class="bsr-header" data-drag-handle="true">
          <div class="bsr-title" title="Bilibili Subtitle Reader">Bili Subtitles</div>
          <button class="bsr-button" type="button" data-action="follow" title="Follow current subtitle">F</button>
          <button class="bsr-button" type="button" data-action="reload" title="Reload subtitles">R</button>
          <button class="bsr-button" type="button" data-action="toggle" title="Collapse or expand">-</button>
        </header>
        <div class="bsr-meta"></div>
        <div class="bsr-toolbar">
          <select class="bsr-select bsr-language" aria-label="Subtitle source"></select>
          <select class="bsr-select bsr-mode" aria-label="Display mode">
            <option value="paragraph">Paragraph</option>
            <option value="line">Line</option>
          </select>
          <label class="bsr-check" title="Hide English-only subtitle fragments">
            <input class="bsr-cn-only" type="checkbox" checked>
            <span>CN</span>
          </label>
          <input class="bsr-search" type="search" placeholder="Search" aria-label="Search subtitles">
        </div>
        <main class="bsr-content"></main>
      </section>
    `;

    document.body.appendChild(root);
    restorePanelPosition(root);
    enableDragging(root);

    root.querySelector('[data-action="reload"]').addEventListener("click", () => loadForCurrentPage(true));
    root.querySelector('[data-action="toggle"]').addEventListener("click", togglePanel);
    root.querySelector('[data-action="follow"]').addEventListener("click", toggleFollow);
    root.querySelector(".bsr-language").addEventListener("change", (event) => {
      STATE.selectedIndex = Number(event.target.value) || 0;
      STATE.activeKey = "";
      renderSubtitles();
    });
    root.querySelector(".bsr-mode").addEventListener("change", (event) => {
      STATE.viewMode = event.target.value === "line" ? "line" : "paragraph";
      STATE.activeKey = "";
      rebuildDerivedSubtitles();
      renderSubtitles();
    });
    root.querySelector(".bsr-cn-only").addEventListener("change", (event) => {
      STATE.chineseOnly = event.target.checked;
      STATE.activeKey = "";
      rebuildDerivedSubtitles();
      renderSubtitles();
    });
    root.querySelector(".bsr-search").addEventListener("input", (event) => {
      STATE.searchText = event.target.value.trim().toLowerCase();
      renderSubtitles();
    });
    root.querySelector(".bsr-content").addEventListener("scroll", () => {
      if (STATE.suppressFollowScroll) return;
      if (STATE.followEnabled) setFollow(false);
    }, { passive: true });
  }

  async function loadForCurrentPage(force = false) {
    const pageInfo = readPageInfo();
    if (!pageInfo.bvid && !pageInfo.aid) {
      setStatus("No video id found.");
      return;
    }

    const videoKey = makeVideoKey(pageInfo);
    if (!force && STATE.currentVideoKey === videoKey) return;

    const token = ++STATE.loadToken;
    STATE.currentVideoKey = videoKey;
    STATE.subtitles = [];
    STATE.selectedIndex = 0;
    STATE.activeKey = "";
    STATE.lastResolvedLabel = "";
    setVideoMeta("");
    setStatus("Loading subtitles...");

    let lastError = null;
    for (const delay of LOAD_DELAYS) {
      if (delay) await sleep(delay);
      if (token !== STATE.loadToken) return;

      try {
        const freshPageInfo = readPageInfo();
        if (makeVideoKey(freshPageInfo) !== videoKey) return;

        const cidInfo = await resolveCid(freshPageInfo);
        if (!cidInfo.cid) throw new Error("No cid found for the current page.");

        STATE.lastResolvedLabel = formatVideoLabel(cidInfo);
        setVideoMeta(`${STATE.lastResolvedLabel} | loading sources`);
        const subtitles = await loadSubtitles(cidInfo, token, videoKey);
        if (!subtitles.length) {
          throw new Error("No subtitle sources returned for this cid.");
        }

        if (token !== STATE.loadToken || makeVideoKey(readPageInfo()) !== videoKey) return;

        STATE.videoLabel = STATE.lastResolvedLabel;
        STATE.subtitles = sortSubtitles(subtitles);
        STATE.selectedIndex = pickBestSubtitleIndex(STATE.subtitles);
        rebuildDerivedSubtitles();
        renderLanguageOptions();
        setVideoMeta(STATE.videoLabel);
        renderSubtitles();
        return;
      } catch (error) {
        if (isStaleLoadError(error)) return;
        lastError = error;
      }
    }

    if (token === STATE.loadToken) {
      if (STATE.lastResolvedLabel) {
        setVideoMeta(`${STATE.lastResolvedLabel} | subtitle sources:0`);
      }
      setStatus(`Subtitle load failed: ${lastError?.message || lastError || "unknown error"}`);
    }
  }

  function readPageInfo() {
    return readPageInfoFromHref(location.href);
  }

  function readPageInfoFromHref(href) {
    const url = new URL(href, location.origin);
    const bvid = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] || "";
    const aid = url.pathname.match(/\/video\/av(\d+)/i)?.[1] || "";
    const page = Math.max(Number(url.searchParams.get("p")) || 1, 1);
    return { bvid, aid, page };
  }

  function makeVideoKey(pageInfo) {
    return `${pageInfo.bvid || `av${pageInfo.aid}`}:p${pageInfo.page}`;
  }

  async function resolveCid(pageInfo) {
    const viewInfo = await fetchViewInfo(pageInfo);
    const runtime = await waitForRuntimeInfo(pageInfo, 2600);
    return buildCidInfo(pageInfo, viewInfo, runtime);
  }

  function buildCidInfo(pageInfo, viewInfo, runtime) {
    const data = viewInfo?.data || {};
    const pages = Array.isArray(data.pages) ? data.pages : [];
    const selected = selectPage(pages, pageInfo.page);

    if (!selected?.cid) throw new Error("Bilibili view API did not return cid.");

    const selectedCid = String(selected.cid);
    const runtimeAgrees =
      runtime?.cid && isRuntimeForPage(runtime, pageInfo) && String(runtime.cid) === selectedCid;

    return {
      bvid: data.bvid || pageInfo.bvid,
      aid: String(data.aid || pageInfo.aid || ""),
      page: pageInfo.page,
      cid: selectedCid,
      expectedCid: selectedCid,
      title: data.title || "",
      part: selected.part || selected.title || "",
      source: runtimeAgrees ? "view+runtime" : "view"
    };
  }

  function fetchViewInfo(pageInfo) {
    const query = pageInfo.bvid ? `bvid=${encodeURIComponent(pageInfo.bvid)}` : `aid=${encodeURIComponent(pageInfo.aid)}`;
    return requestJson(`https://api.bilibili.com/x/web-interface/view?${query}`);
  }

  function selectPage(pages, pageNumber) {
    return pages.find((item) => Number(item.page) === pageNumber) || pages[pageNumber - 1] || pages[0];
  }

  function findPageByCid(pages, cid) {
    return pages.find((item) => String(item.cid) === String(cid)) || null;
  }

  function listenForRuntimeInfo() {
    window.addEventListener("message", (event) => {
      if (event.source !== window || event.data?.type !== "BSR_RUNTIME_INFO") return;
      STATE.runtimeInfo = event.data.payload || null;
    });
  }

  function injectPageBridge() {
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("page-bridge.js");
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  }

  async function waitForRuntimeInfo(pageInfo, timeoutMs) {
    const started = Date.now();
    let lastCid = "";
    let stableCount = 0;

    while (Date.now() - started < timeoutMs) {
      const info = STATE.runtimeInfo;
      if (info && isRuntimeForPage(info, pageInfo) && info.cid) {
        if (String(info.cid) === lastCid) {
          stableCount += 1;
        } else {
          lastCid = String(info.cid);
          stableCount = 1;
        }
        if (stableCount >= 2) return info;
      }
      await sleep(150);
    }

    return isRuntimeForPage(STATE.runtimeInfo, pageInfo) ? STATE.runtimeInfo : null;
  }

  function isRuntimeForPage(info, pageInfo) {
    if (!info) return false;
    if (info.href) {
      const hrefInfo = readPageInfoFromHref(info.href);
      if (makeVideoKey(hrefInfo) !== makeVideoKey(pageInfo)) return false;
    }
    if (Number(info.page) !== Number(pageInfo.page)) return false;
    if (pageInfo.bvid && info.bvid !== pageInfo.bvid) return false;
    if (pageInfo.aid && info.aid && String(info.aid) !== String(pageInfo.aid)) return false;
    return true;
  }

  async function loadSubtitles(cidInfo, token, videoKey) {
    assertCurrentLoad(token, videoKey);
    const seenUrls = new Set();

    for (const url of buildSubtitleMetaUrls(cidInfo)) {
      const subtitleMeta = await requestJson(url);
      assertCurrentLoad(token, videoKey);
      const entries = normalizeSubtitleList(subtitleMeta, cidInfo).filter((subtitle) => {
        if (seenUrls.has(subtitle.url)) return false;
        seenUrls.add(subtitle.url);
        return true;
      });
      if (!entries.length) continue;

      const loaded = await Promise.all(
        entries.map(async (subtitle) => {
          assertCurrentLoad(token, videoKey);
          const rawLines = await fetchSubtitleLines(subtitle.url);
          assertCurrentLoad(token, videoKey);
          return { ...subtitle, rawLines };
        })
      );

      assertCurrentLoad(token, videoKey);
      const usable = loaded.filter((subtitle) => subtitle.rawLines.length);
      if (usable.length) return usable;
    }

    return [];
  }

  function buildSubtitleMetaUrls(cidInfo) {
    const variants = [
      ["cid", "bvid", "aid"],
      ["bvid", "aid", "cid"],
      ["aid", "cid", "bvid"],
      ["cid", "aid", "bvid"],
      ["aid", "cid"],
      ["bvid", "cid"]
    ];

    return variants
      .map((keys) => {
        const params = new URLSearchParams();
        for (const key of keys) {
          if (cidInfo[key]) params.set(key, cidInfo[key]);
        }
        return params.toString();
      })
      .filter(Boolean)
      .map((query) => `https://api.bilibili.com/x/player/v2?${query}`);
  }

  function assertCurrentLoad(token, videoKey) {
    if (token !== STATE.loadToken || makeVideoKey(readPageInfo()) !== videoKey) {
      throw createStaleLoadError();
    }
  }

  function createStaleLoadError() {
    const error = new Error("Stale subtitle load discarded.");
    error.name = "StaleLoadError";
    return error;
  }

  function isStaleLoadError(error) {
    return error?.name === "StaleLoadError";
  }

  function normalizeSubtitleList(meta, cidInfo = {}) {
    const list = meta?.data?.subtitle?.subtitles || [];
    return list
      .map((item, index) => {
        const label = item.lan_doc || item.lan || `Subtitle ${index + 1}`;
        const url = normalizeSubtitleUrl(item.subtitle_url || item.ai_subtitle_url || "");
        const isAi = Boolean(item.ai_type || item.ai_status || item.ai_subtitle_url || /ai|auto|智能|自动/i.test(label));
        return {
          id: item.id || index,
          label: decorateSubtitleLabel(label, item, isAi),
          lan: item.lan || "",
          lanDoc: item.lan_doc || "",
          isAi,
          url
        };
      })
      .filter((item) => item.url && isSubtitleUrlForCurrentVideo(item, cidInfo));
  }

  function decorateSubtitleLabel(label, item, isAi) {
    const tags = [];
    if (isAi) tags.push("AI");
    if (item.lan) tags.push(item.lan);
    return tags.length ? `${label} (${tags.join(", ")})` : label;
  }

  function normalizeSubtitleUrl(value) {
    if (!value) return "";
    if (value.startsWith("//")) return `https:${value}`;
    if (value.startsWith("/")) return `https://www.bilibili.com${value}`;
    return value;
  }

  function isSubtitleUrlForCurrentVideo(subtitle, cidInfo) {
    const url = subtitle.url || "";
    if (!/\/bfs\/(?:ai_)?subtitle\//.test(url)) return true;

    const identity = `${cidInfo.aid || ""}${cidInfo.cid || ""}`;
    if (identity && url.includes(identity)) return true;
    if (!cidInfo.aid && cidInfo.cid && url.includes(String(cidInfo.cid))) return true;

    return false;
  }

  async function fetchSubtitleLines(url) {
    const data = await requestJson(url);
    const body = Array.isArray(data?.body) ? data.body : [];
    return body
      .map((line, index) => ({
        key: `line-${index}`,
        index,
        from: Number(line.from) || 0,
        to: Number(line.to) || 0,
        text: String(line.content || "").trim()
      }))
      .filter((line) => line.text);
  }

  function sortSubtitles(subtitles) {
    return [...subtitles].sort((a, b) => scoreSubtitle(b) - scoreSubtitle(a));
  }

  function pickBestSubtitleIndex(subtitles) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    subtitles.forEach((subtitle, index) => {
      const score = scoreSubtitle(subtitle);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    return bestIndex;
  }

  function scoreSubtitle(subtitle) {
    const label = `${subtitle.label} ${subtitle.lan} ${subtitle.lanDoc}`.toLowerCase();
    const sample = subtitle.rawLines.slice(0, 80).map((line) => line.text).join("");
    let score = 0;
    if (subtitle.isAi) score += 35;
    if (/zh|cn|chinese|中文|简体|繁体|智能|自动/.test(label)) score += 40;
    if (/en|english|英文/.test(label)) score -= 20;
    if (/双语|bilingual|中英/.test(label)) score -= 10;
    score += chineseRatio(sample) * 30;
    score -= latinRatio(sample) * 18;
    return score;
  }

  function rebuildDerivedSubtitles() {
    for (const subtitle of STATE.subtitles) {
      subtitle.lines = buildReadableLines(subtitle.rawLines);
      subtitle.paragraphs = buildParagraphs(subtitle.lines);
    }
  }

  function buildReadableLines(lines) {
    return lines
      .map((line, index) => ({
        ...line,
        key: `line-${index}`,
        index,
        text: STATE.chineseOnly ? cleanChineseSubtitleText(line.text) : normalizeSubtitleText(line.text)
      }))
      .filter((line) => line.text);
  }

  function cleanChineseSubtitleText(text) {
    const parts = String(text)
      .replace(/\r/g, "\n")
      .split(/\n+| {2,}| \/ | \| /)
      .map((part) => part.trim())
      .filter(Boolean);

    const kept = parts.filter((part) => hasChinese(part) || !isLatinSentence(part));
    return normalizeSubtitleText((kept.length ? kept : parts).join(""));
  }

  function normalizeSubtitleText(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  function isLatinSentence(text) {
    const value = text.trim();
    return /[A-Za-z]/.test(value) && !hasChinese(value) && latinRatio(value) > 0.45;
  }

  function hasChinese(text) {
    return /[\u3400-\u9fff]/.test(text);
  }

  function chineseRatio(text) {
    const value = String(text);
    if (!value.length) return 0;
    const count = (value.match(/[\u3400-\u9fff]/g) || []).length;
    return count / value.length;
  }

  function latinRatio(text) {
    const value = String(text);
    if (!value.length) return 0;
    const count = (value.match(/[A-Za-z]/g) || []).length;
    return count / value.length;
  }

  function buildParagraphs(lines) {
    const paragraphs = [];
    let current = null;

    for (const line of lines) {
      if (!current) {
        current = startParagraph(line);
        continue;
      }

      const gap = line.from - current.to;
      const nextLength = current.text.length + line.text.length;
      const shouldBreak =
        endsSentence(current.text) ||
        gap > 2.2 ||
        nextLength > 150 ||
        (current.lines.length >= 7 && gap > 0.6);

      if (shouldBreak) {
        paragraphs.push(finishParagraph(current, paragraphs.length));
        current = startParagraph(line);
      } else {
        current.text = joinText(current.text, line.text);
        current.to = line.to || line.from;
        current.lines.push(line);
      }
    }

    if (current) paragraphs.push(finishParagraph(current, paragraphs.length));
    return paragraphs;
  }

  function startParagraph(line) {
    return { from: line.from, to: line.to || line.from, text: line.text, lines: [line] };
  }

  function finishParagraph(paragraph, index) {
    return {
      key: `paragraph-${index}`,
      index,
      from: paragraph.from,
      to: paragraph.to,
      text: punctuateParagraph(paragraph.text),
      lines: paragraph.lines
    };
  }

  function endsSentence(text) {
    return /[\u3002\uff01\uff1f!?;；…]$/.test(text.trim());
  }

  function joinText(left, right) {
    if (!left) return right;
    if (/^[\u3002\uff0c\uff01\uff1f\u3001\uff1b\uff1a,.!?;:)]/.test(right)) return `${left}${right}`;
    if (/[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right)) return `${left} ${right}`;
    if (hasChinese(left) || hasChinese(right)) return `${trimTrailingComma(left)}，${right}`;
    return `${left} ${right}`;
  }

  function punctuateParagraph(text) {
    const value = normalizeSubtitleText(text);
    if (!value) return value;
    if (/[。！？!?；;…]$/.test(value)) return value;
    if (/[?？]$/.test(value)) return value;
    return `${trimTrailingComma(value)}。`;
  }

  function trimTrailingComma(text) {
    return String(text).replace(/[，,、\s]+$/g, "");
  }

  function renderLanguageOptions() {
    const select = document.querySelector(`#${ROOT_ID} .bsr-language`);
    select.innerHTML = "";

    STATE.subtitles.forEach((subtitle, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = subtitle.label;
      select.appendChild(option);
    });

    select.value = String(STATE.selectedIndex);
  }

  function renderSubtitles() {
    const subtitle = STATE.subtitles[STATE.selectedIndex];
    if (!subtitle) {
      setStatus("No subtitles to display.");
      return;
    }

    setVideoMeta(`${STATE.videoLabel} | ${subtitle.label}${STATE.chineseOnly ? " | CN clean" : ""}`);
    const content = document.querySelector(`#${ROOT_ID} .bsr-content`);
    const items = getDisplayItems(subtitle).filter((item) => {
      return !STATE.searchText || item.text.toLowerCase().includes(STATE.searchText);
    });

    if (!items.length) {
      content.innerHTML = '<div class="bsr-empty">No matching subtitles.</div>';
      return;
    }

    content.innerHTML = "";
    for (const item of items) content.appendChild(createSubtitleItem(item));
    syncActiveItem();
  }

  function getDisplayItems(subtitle) {
    return STATE.viewMode === "line" ? subtitle.lines : subtitle.paragraphs;
  }

  function createSubtitleItem(item) {
    const row = document.createElement("div");
    row.tabIndex = 0;
    row.role = "button";
    row.className = STATE.viewMode === "line" ? "bsr-item bsr-line" : "bsr-item bsr-paragraph";
    row.dataset.key = item.key;
    row.dataset.from = String(item.from);
    row.innerHTML = `
      <span class="bsr-time">${formatTime(item.from)}</span>
      <span class="bsr-text"></span>
    `;
    row.querySelector(".bsr-text").textContent = item.text;
    row.addEventListener("click", () => {
      if (hasTextSelection()) return;
      seekVideo(item.from);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      seekVideo(item.from);
    });
    return row;
  }

  function hasTextSelection() {
    const selection = window.getSelection?.();
    return Boolean(selection && selection.type === "Range" && String(selection).trim());
  }

  function syncActiveItem() {
    const video = document.querySelector("video");
    const subtitle = STATE.subtitles[STATE.selectedIndex];
    if (!video || !subtitle) return;

    const items = getDisplayItems(subtitle);
    const time = video.currentTime;
    const active = items.find((item) => time >= item.from && time <= Math.max(item.to, item.from + 0.8));
    const nextKey = active ? active.key : "";
    if (nextKey === STATE.activeKey) return;

    STATE.activeKey = nextKey;
    document.querySelectorAll(`#${ROOT_ID} .bsr-item`).forEach((row) => {
      const isActive = row.dataset.key === nextKey;
      row.classList.toggle("bsr-active", isActive);
      if (isActive && STATE.followEnabled) {
        STATE.suppressFollowScroll = true;
        row.scrollIntoView({ block: "nearest" });
        setTimeout(() => {
          STATE.suppressFollowScroll = false;
        }, 120);
      }
    });
  }

  function seekVideo(seconds) {
    const video = document.querySelector("video");
    if (!video) return;
    video.currentTime = seconds;
    video.play().catch(() => {});
  }

  function setStatus(text) {
    const select = document.querySelector(`#${ROOT_ID} .bsr-language`);
    const content = document.querySelector(`#${ROOT_ID} .bsr-content`);
    if (select) select.innerHTML = '<option>Subtitles</option>';
    if (content) {
      content.innerHTML = '<div class="bsr-empty"></div>';
      content.querySelector(".bsr-empty").textContent = text;
    }
  }

  function setVideoMeta(text) {
    const meta = document.querySelector(`#${ROOT_ID} .bsr-meta`);
    if (meta) meta.textContent = text;
  }

  function formatVideoLabel(info) {
    const id = `${info.bvid || `av${info.aid}`} p${info.page}`;
    const part = info.part ? ` - ${info.part}` : "";
    const expected = info.expectedCid && info.expectedCid !== info.cid ? ` view:${info.expectedCid}` : "";
    return `${id} cid:${info.cid}${expected} source:${info.source}${part}`;
  }

  function toggleFollow() {
    setFollow(!STATE.followEnabled);
  }

  function setFollow(enabled) {
    STATE.followEnabled = enabled;
    const button = document.querySelector(`#${ROOT_ID} [data-action="follow"]`);
    button.classList.toggle("bsr-active-control", enabled);
    button.title = enabled ? "Following current subtitle; manual scroll turns it off" : "Follow current subtitle";
  }

  function togglePanel() {
    const panel = document.querySelector(`#${ROOT_ID} .bsr-panel`);
    const meta = document.querySelector(`#${ROOT_ID} .bsr-meta`);
    const toolbar = document.querySelector(`#${ROOT_ID} .bsr-toolbar`);
    const content = document.querySelector(`#${ROOT_ID} .bsr-content`);
    const button = document.querySelector(`#${ROOT_ID} [data-action="toggle"]`);
    const collapsed = panel.classList.toggle("bsr-collapsed");

    meta.classList.toggle("bsr-hidden", collapsed);
    toolbar.classList.toggle("bsr-hidden", collapsed);
    content.classList.toggle("bsr-hidden", collapsed);
    button.textContent = collapsed ? "+" : "-";
  }

  function enableDragging(root) {
    const header = root.querySelector("[data-drag-handle]");
    let drag = null;

    header.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      const rect = root.getBoundingClientRect();
      drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      root.classList.add("bsr-dragging");
      header.setPointerCapture(event.pointerId);
    });

    header.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const left = clamp(event.clientX - drag.dx, 8, window.innerWidth - root.offsetWidth - 8);
      const top = clamp(event.clientY - drag.dy, 8, window.innerHeight - root.offsetHeight - 8);
      setPanelPosition(root, left, top);
    });

    header.addEventListener("pointerup", (event) => {
      if (!drag) return;
      drag = null;
      root.classList.remove("bsr-dragging");
      header.releasePointerCapture(event.pointerId);
      savePanelPosition(root);
    });
  }

  function restorePanelPosition(root) {
    try {
      const saved = JSON.parse(localStorage.getItem("bsr-panel-position") || "null");
      if (!saved) return;
      setPanelPosition(
        root,
        clamp(Number(saved.left) || 16, 8, window.innerWidth - 80),
        clamp(Number(saved.top) || 16, 8, window.innerHeight - 80)
      );
    } catch (_error) {
      localStorage.removeItem("bsr-panel-position");
    }
  }

  function setPanelPosition(root, left, top) {
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.right = "auto";
    root.style.bottom = "auto";
  }

  function savePanelPosition(root) {
    const rect = root.getBoundingClientRect();
    localStorage.setItem("bsr-panel-position", JSON.stringify({ left: rect.left, top: rect.top }));
  }

  function observeUrlChanges(callback) {
    let lastUrl = location.href;
    const notify = () => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      STATE.currentVideoKey = "";
      ++STATE.loadToken;
      STATE.runtimeInfo = null;
      injectPageBridge();
      setTimeout(callback, 450);
    };

    const pushState = history.pushState;
    const replaceState = history.replaceState;
    history.pushState = function patchedPushState(...args) {
      const result = pushState.apply(this, args);
      notify();
      return result;
    };
    history.replaceState = function patchedReplaceState(...args) {
      const result = replaceState.apply(this, args);
      notify();
      return result;
    };
    window.addEventListener("popstate", notify);
  }

  function startRuntimeKeepAlive() {
    let port = null;
    let timer = null;
    let reconnectTimer = null;

    const scheduleReconnect = () => {
      if (reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, 1000);
    };

    const disconnect = () => {
      if (timer) clearInterval(timer);
      timer = null;
      port = null;
      scheduleReconnect();
    };

    const ping = () => {
      try {
        port?.postMessage({ type: "ping", at: Date.now() });
      } catch (_error) {
        disconnect();
      }
    };

    const connect = () => {
      if (port || typeof chrome === "undefined" || !chrome.runtime?.connect) return;

      try {
        port = chrome.runtime.connect({ name: "bsr-keepalive" });
        port.onDisconnect.addListener(disconnect);
        timer = setInterval(ping, KEEPALIVE_INTERVAL_MS);
        ping();
      } catch (_error) {
        disconnect();
      }
    };

    connect();
  }

  async function requestJson(url) {
    let lastError = null;

    for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
      try {
        return await sendFetchJsonMessage(url);
      } catch (error) {
        lastError = error;
        if (!isTransientRuntimeError(error) || attempt === REQUEST_ATTEMPTS) break;
        await sleep(REQUEST_RETRY_DELAY_MS * attempt);
      }
    }

    throw lastError || new Error("Request failed");
  }

  function sendFetchJsonMessage(url) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        finish(reject, new Error("Extension request timed out"));
      }, REQUEST_TIMEOUT_MS);

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        callback(value);
      };

      try {
        chrome.runtime.sendMessage({ type: "fetchJson", url }, (response) => {
          if (chrome.runtime.lastError) {
            finish(reject, new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response?.ok) {
            finish(reject, new Error(response?.error || "Request failed"));
            return;
          }
          finish(resolve, response.data);
        });
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  function isTransientRuntimeError(error) {
    const message = String(error?.message || error || "").toLowerCase();
    return (
      message.includes("receiving end does not exist") ||
      message.includes("could not establish connection") ||
      message.includes("message port closed") ||
      message.includes("message channel closed") ||
      message.includes("asynchronous response") ||
      message.includes("extension context invalidated") ||
      message.includes("extension request timed out") ||
      message.includes("extension fetch timed out") ||
      message.includes("aborterror")
    );
  }

  function formatTime(seconds) {
    const value = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(value / 60);
    const rest = value % 60;
    return `${minutes}:${String(rest).padStart(2, "0")}`;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }
})();

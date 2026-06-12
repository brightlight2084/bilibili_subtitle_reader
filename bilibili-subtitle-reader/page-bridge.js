(() => {
  const TYPE = "BSR_RUNTIME_INFO";
  let ticks = 0;

  postRuntimeInfo();
  const timer = setInterval(() => {
    postRuntimeInfo();
    ticks += 1;
    if (ticks > 20) clearInterval(timer);
  }, 500);

  window.addEventListener("popstate", postRuntimeInfo);

  function postRuntimeInfo() {
    window.postMessage({ type: TYPE, payload: readRuntimeInfo() }, "*");
  }

  function readRuntimeInfo() {
    const initial = window.__INITIAL_STATE__ || {};
    const videoData = initial.videoData || {};
    const playInfo = window.__playinfo__ || {};
    const urlBvid = readUrlBvid();
    const page = readUrlPage();
    const pages = Array.isArray(videoData.pages) ? videoData.pages : [];
    const selectedPage = selectPage(pages, page);
    const playerInfo = readPlayerInfo();
    const stateBvid = initial.bvid || videoData.bvid || "";
    const playerBvid = playerInfo.bvid || "";
    const stateMatchesUrl = !urlBvid || stateBvid === urlBvid;
    const playerMatchesUrl = !urlBvid || playerBvid === urlBvid;
    const trustedPlayerInfo = playerMatchesUrl ? playerInfo : {};
    const trustedState = stateMatchesUrl ? { initial, videoData, selectedPage } : {};

    return {
      href: location.href,
      bvid: urlBvid || trustedPlayerInfo.bvid || stateBvid,
      aid: String(trustedPlayerInfo.aid || trustedState.initial?.aid || trustedState.videoData?.aid || ""),
      cid: String(
        trustedPlayerInfo.cid ||
          trustedState.initial?.cid ||
          trustedState.videoData?.cid ||
          trustedState.selectedPage?.cid ||
          ""
      ),
      page,
      part: trustedState.selectedPage?.part || trustedState.selectedPage?.title || "",
      title: trustedState.videoData?.title || "",
      hasPlayInfo: Boolean(playInfo?.data)
    };
  }

  function readPlayerInfo() {
    const player = window.player || window.Player;
    if (!player) return {};

    for (const name of ["getVideoInfo", "getCurrentVideoInfo", "getMediaInfo"]) {
      try {
        if (typeof player[name] !== "function") continue;
        const info = player[name]();
        if (info && typeof info === "object") return info;
      } catch (_error) {
        // Ignore player implementation differences.
      }
    }

    return {};
  }

  function readUrlBvid() {
    return location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] || "";
  }

  function readUrlPage() {
    const url = new URL(location.href);
    return Math.max(Number(url.searchParams.get("p")) || 1, 1);
  }

  function selectPage(pages, pageNumber) {
    return pages.find((item) => Number(item.page) === pageNumber) || pages[pageNumber - 1] || pages[0];
  }
})();

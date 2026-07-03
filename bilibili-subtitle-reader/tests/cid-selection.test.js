const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const testHook = {};
const sandbox = {
  console,
  URL,
  globalThis: null,
  location: {
    href: "https://www.bilibili.com/video/BV1yXE963ERm/",
    origin: "https://www.bilibili.com"
  },
  __BSR_TEST__: testHook
};
sandbox.globalThis = sandbox;

vm.runInNewContext(fs.readFileSync(path.join(root, "content.js"), "utf8"), sandbox, {
  filename: "content.js"
});

const { buildCidInfo, isSubtitleUrlForCurrentVideo, isTransientRuntimeError, normalizeSubtitleList } = testHook.helpers;

const first = {
  bvid: "BV1F7EQ6tE7i",
  aid: "116724108105054",
  cid: "39003555346"
};
const second = {
  bvid: "BV1yXE963ERm",
  aid: "116724829525887",
  cid: "39007948553"
};

function viewInfo(video) {
  return {
    data: {
      bvid: video.bvid,
      aid: video.aid,
      title: "test video",
      pages: [{ page: 1, cid: video.cid, part: "part 1" }]
    }
  };
}

{
  const info = buildCidInfo(
    { bvid: second.bvid, aid: "", page: 1 },
    viewInfo(second),
    {
      href: `https://www.bilibili.com/video/${second.bvid}/`,
      bvid: second.bvid,
      page: 1,
      cid: first.cid
    }
  );

  assert.equal(info.cid, second.cid);
  assert.equal(info.source, "view");
}

{
  const info = buildCidInfo(
    { bvid: second.bvid, aid: "", page: 1 },
    viewInfo(second),
    {
      href: `https://www.bilibili.com/video/${first.bvid}/`,
      bvid: first.bvid,
      page: 1,
      cid: first.cid
    }
  );

  assert.equal(info.cid, second.cid);
  assert.equal(info.source, "view");
}

{
  const info = buildCidInfo(
    { bvid: second.bvid, aid: "", page: 1 },
    viewInfo(second),
    {
      href: `https://www.bilibili.com/video/${second.bvid}/`,
      bvid: second.bvid,
      page: 1,
      cid: second.cid
    }
  );

  assert.equal(info.cid, second.cid);
  assert.equal(info.source, "view+runtime");
}

{
  assert.equal(isTransientRuntimeError(new Error("Could not establish connection. Receiving end does not exist.")), true);
  assert.equal(
    isTransientRuntimeError(
      new Error("A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received.")
    ),
    true
  );
  assert.equal(isTransientRuntimeError(new Error("Extension request timed out")), true);
  assert.equal(isTransientRuntimeError(new Error("HTTP 404")), false);
}

{
  const current = {
    aid: second.aid,
    cid: second.cid
  };
  const correctUrl = `https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/${second.aid}${second.cid}8ae8bb0703ff95aee20c83f286ec5f60?auth_key=test`;
  const wrongUrl =
    "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/11336633287193026452230716d491c36540817befeb1ba9aed2e558f0?auth_key=test";
  const wrongManualUrl =
    "https://aisubtitle.hdslb.com/bfs/subtitle/8e004211c63e15429de430af50a1e6d307dd4daa.json?auth_key=test";

  assert.equal(isSubtitleUrlForCurrentVideo({ url: correctUrl }, current), true);
  assert.equal(isSubtitleUrlForCurrentVideo({ url: wrongUrl }, current), false);
  assert.equal(isSubtitleUrlForCurrentVideo({ url: wrongManualUrl }, current), false);

  const subtitles = normalizeSubtitleList(
    {
      data: {
        subtitle: {
          subtitles: [
            { id: "wrong", lan: "ai-zh", lan_doc: "中文", subtitle_url: wrongUrl },
            { id: "right", lan: "ai-zh", lan_doc: "中文", subtitle_url: correctUrl },
            { id: "wrong-manual", lan: "zh-Hans", lan_doc: "中文（简体）", subtitle_url: wrongManualUrl }
          ]
        }
      }
    },
    current
  );

  assert.deepEqual(
    subtitles.map((subtitle) => subtitle.id),
    ["right"]
  );
}

console.log("cid-selection.test.js passed");

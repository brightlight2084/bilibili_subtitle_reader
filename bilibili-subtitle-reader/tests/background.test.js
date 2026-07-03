const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
let messageListener = null;
let connectListener = null;
const responses = [];

const sandbox = {
  AbortController,
  URL,
  clearTimeout,
  setTimeout,
  fetch: async (url) => ({
    ok: true,
    async json() {
      return { url };
    }
  }),
  chrome: {
    runtime: {
      onMessage: {
        addListener(listener) {
          messageListener = listener;
        }
      },
      onConnect: {
        addListener(listener) {
          connectListener = listener;
        }
      }
    }
  }
};

vm.runInNewContext(fs.readFileSync(path.join(root, "background.js"), "utf8"), sandbox, {
  filename: "background.js"
});

assert.equal(typeof messageListener, "function");
assert.equal(typeof connectListener, "function");

{
  let pingListener = null;
  const port = {
    name: "bsr-keepalive",
    onMessage: {
      addListener(listener) {
        pingListener = listener;
      }
    },
    postMessage(message) {
      responses.push(message);
    }
  };

  connectListener(port);
  assert.equal(typeof pingListener, "function");
  pingListener({ type: "ping" });
  assert.equal(responses.at(-1).type, "pong");
  assert.equal(typeof responses.at(-1).at, "number");
}

{
  let response = null;
  const keepChannelOpen = messageListener(
    { type: "fetchJson", url: "https://api.bilibili.com/x/web-interface/view?bvid=BV1" },
    null,
    (value) => {
      response = value;
    }
  );

  assert.equal(keepChannelOpen, true);
  setImmediate(() => {
    assert.equal(response.ok, true);
    assert.equal(response.data.url, "https://api.bilibili.com/x/web-interface/view?bvid=BV1");
    console.log("background.test.js passed");
  });
}

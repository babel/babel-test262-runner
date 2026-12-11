"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const http = require("node:http");
const { describe, test } = require("node:test");

const { download } = require("../lib/download-node");

const BODY = Buffer.from("pretend this is node-v0.10.48.tar.gz\n".repeat(1000));
const CHECKSUM = createHash("sha256").update(BODY).digest("hex");

// Serves each request with the next of `handlers`, the last one repeating.
async function serve(t, handlers) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    handlers[Math.min(requests.length, handlers.length) - 1](res);
  });
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { url: name => `${base}/${name}`, requests };
}

const ok = res => res.end(BODY);
const serverError = res => {
  res.statusCode = 503;
  res.end();
};
// What happened on CI: the connection drops before the whole body is sent.
const truncated = res => {
  res.setHeader("content-length", BODY.length);
  res.write(BODY.subarray(0, 100), () => res.destroy());
};
const stalled = res => {
  res.setHeader("content-length", BODY.length);
  res.write(BODY.subarray(0, 100));
};
const corrupted = res => res.end(Buffer.from("not node"));

const options = { idleTimeout: 2_000, retryDelay: 1, log: () => {} };

describe("download-node", () => {
  test("returns the body when the first attempt succeeds", async t => {
    const server = await serve(t, [ok]);
    const buffer = await download([server.url("a")], CHECKSUM, options);
    assert.deepEqual(buffer, BODY);
    assert.deepEqual(server.requests, ["/a"]);
  });

  test("retries after errors, truncated bodies, stalls and bad checksums", async t => {
    const server = await serve(t, [
      serverError,
      truncated,
      stalled,
      corrupted,
      ok,
    ]);
    const buffer = await download(
      [server.url("primary"), server.url("mirror")],
      CHECKSUM,
      options
    );
    assert.deepEqual(buffer, BODY);
    assert.deepEqual(server.requests, [
      "/primary",
      "/mirror",
      "/primary",
      "/mirror",
      "/primary",
    ]);
  });

  test("throws after the last attempt", async t => {
    const server = await serve(t, [truncated]);
    await assert.rejects(
      download([server.url("a")], CHECKSUM, { ...options, attempts: 3 }),
      error => {
        assert.ok(error instanceof AggregateError);
        assert.match(error.message, /after 3 attempts/);
        assert.equal(error.errors.length, 3);
        return true;
      }
    );
    assert.equal(server.requests.length, 3);
  });
});

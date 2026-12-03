"use strict";

const { tgz } = require("compressing");
const {
  rmSync,
  mkdirSync,
  writeFileSync,
  createWriteStream,
  existsSync,
} = require("fs");
const { createHash } = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { setTimeout: sleep } = require("timers/promises");
const path = require("path");

const { platform } = process;
const arch = require("os").arch();

const isWin = platform === "win32";

const NODE_VERSION = "v0.10.48";
const NODE_NAME = isWin ? "x64/node.exe" : `node-${NODE_VERSION}-${platform}-x64`;
const NODE_DOWNLOAD_NAME = isWin ? NODE_NAME : `${NODE_NAME}.tar.gz`;
// The checksum is verified on every download, so a mirror can't change what gets
// installed. It only helps when nodejs.org is slow or unreachable.
const NODE_URLS = [
  // Cloudflare CDN
  `https://nodejs.org/dist/${NODE_VERSION}/${NODE_DOWNLOAD_NAME}`,
  // Node.js's own server, which releases are uploaded to before being copied
  // to the storage nodejs.org serves from. It doesn't go through Cloudflare.
  `https://direct.nodejs.org/dist/${NODE_VERSION}/${NODE_DOWNLOAD_NAME}`,
];
const CHECKSUM = {
  linux: "82f5fe186349ca69d8889d1079dbb86ae77ce54fce5282b806c359ce360cec7b",
  darwin: "35d510ca5e8dd0c21cb11c2bf33b90f3715f92281aaaa49645f61c565c8adceb",
  win32: "5d8cb2b12068166be30b48dcfd03bb46aee81d9e61f13fe4a650603e9ab1b951",
}[platform];

// Fetches url, aborting if no data arrives for `idleTimeout` ms: a stalled
// connection would otherwise hang until the CI job times out.
async function fetchBuffer(url, { idleTimeout, fetch }) {
  const controller = new AbortController();
  let timer;
  const resetTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () =>
        controller.abort(
          new Error(`No data received for ${idleTimeout / 1000}s`)
        ),
      idleTimeout
    );
  };

  resetTimer();
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const chunks = [];
    for await (const chunk of res.body) {
      resetTimer();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}

// Downloads the first of `urls` whose content matches `checksum`, rotating
// through them and backing off between failed attempts.
async function download(
  urls,
  checksum,
  {
    attempts = 6,
    idleTimeout = 30_000,
    retryDelay = 1_000,
    fetch = globalThis.fetch,
    log = console.log,
  } = {}
) {
  const errors = [];
  for (let i = 0; i < attempts; i++) {
    const url = urls[i % urls.length];
    try {
      log(`Downloading ${url} (attempt ${i + 1}/${attempts})`);
      const buffer = await fetchBuffer(url, { idleTimeout, fetch });
      const actual = createHash("sha256").update(buffer).digest("hex");
      if (actual !== checksum) {
        throw new Error(`Checksum mismatch: expected ${checksum}, got ${actual}`);
      }
      return buffer;
    } catch (error) {
      log(`  failed: ${error.cause?.message ?? error.message}`);
      errors.push(error);
      if (i < attempts - 1) await sleep(retryDelay * 2 ** Math.min(i, 4));
    }
  }
  throw new AggregateError(
    errors,
    `Failed to download ${urls.join(" or ")} after ${attempts} attempts`
  );
}

async function extractNode(buffer, engineDir) {
  const target = path.join(engineDir, "node");
  await new Promise((resolve, reject) => {
    Readable.from(buffer).pipe(
      new tgz.UncompressStream()
        .on("error", reject)
        .on("finish", resolve)
        .on("entry", (header, stream, next) => {
          if (header.name.endsWith("bin/node")) {
            pipeline(stream, createWriteStream(target, { mode: 0o755 })).then(
              next,
              reject
            );
          } else {
            stream.on("end", next);
            stream.resume();
          }
        })
    );
  });
  if (!existsSync(target)) {
    throw new Error(`bin/node not found in ${NODE_DOWNLOAD_NAME}`);
  }
}

async function main() {
  const isValidPlatform =
    ((platform === "linux" || platform === "win32") && arch === "x64") ||
    (platform === "darwin" && (arch === "arm64" || arch === "x64"));

  if (!isValidPlatform) {
    throw new Error("Only 64-bit linux, darwin and windows are supported.");
  }

  const engineDir = path.join(__dirname, "../../engine/node/bin");

  // Download before removing the old engine, so that a failed download
  // doesn't leave a working checkout without one.
  const buffer = await download(NODE_URLS, CHECKSUM);

  console.log("Removing old engine");
  rmSync(engineDir, { recursive: true, force: true });
  mkdirSync(engineDir, { recursive: true });

  console.log("Writing to engine/");
  if (isWin) {
    writeFileSync(path.join(engineDir, "node.exe"), buffer);
  } else {
    await extractNode(buffer, engineDir);
  }
}

if (require.main === module) {
  main().catch(e => {
    console.error(e);
    process.exitCode = 1;
  });
}

module.exports = { download };

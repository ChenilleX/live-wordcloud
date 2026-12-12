/**
 * Live Interactive Word-Graph & Word-Cloud Server
 * Zero external dependencies — built strictly on Node.js built-in modules.
 * Optimized for live events, lectures, workshops, and keynote speeches (30-300+ concurrent phones).
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const zlib = require("zlib");

const { generateQRSvg } = require("./lib/qrcode");
const { checkProfanity, extractKeywordsFromSentence, buildWordCloudData } = require("./lib/nlp");
const { SakuraManager } = require("./lib/sakura");
const { CpolarManager } = require("./lib/cpolar");

const PORT = Number(process.env.PORT) || 3888;
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const DATA_DIR = path.join(ROOT_DIR, "data");
const ARCHIVE_DIR = path.join(DATA_DIR, "archives");
const SESSION_FILE = path.join(DATA_DIR, "session.json");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

// =========================================================================
// 1. State & Crash-Safe Atomic Persistence
// =========================================================================
const DEFAULT_WARMUP_MESSAGES = [
  "保持独立思考，勇敢表达自己的真实想法！",
  "今天的主题很有共鸣，期待接下来更多干货分享",
  "跳出舒适圈，每一次主动发声都是成长的开始",
  "少一点焦虑内耗，多一点专注与执行力",
  "很高兴来到现场，希望能结识更多志同道合的朋友",
  "真诚沟通比沉默更重要，大胆说出不同的观点",
  "把复杂的问题拆解成行动，一步一步去突破",
  "保持热爱与好奇心，永远在探索新世界的路上",
  "听完刚才的分享很有启发，决定回去立刻实践！",
  "拒绝盲目跟风，找到适合自己的节奏最重要",
  "希望团队之间能有更多坦诚交流和深度碰撞",
  "每一个微小的改变，长期坚持都会带来巨大惊喜",
  "与其在观望中等待，不如现在就迈出第一步",
  "很喜欢这种实时互动的氛围，科技感拉满！",
  "保持清醒与松弛感，做自己人生的主角",
  "愿我们在各自的领域持续发光发热，共同进步！"
];

function generateAdminKey() {
  return crypto.randomBytes(4).toString("hex");
}

function defaultState() {
  return {
    config: {
      title: "现场实时互动 · 写下你的想法",
      subtitle: "手机相机 / 微信扫码，发送一句话点亮互动星河",
      promptQuestion: "关于今天的分享主题，你此刻最想写下哪一句话或关键词？",
      publicUrl: "",
      adminKey: generateAdminKey(),
      requireApproval: false,
      allowSubmissionWhenCloud: false,
      maxSubmissionsPerDevice: 3,
      maxLength: 60,
      phase: "collecting",        // 'collecting' | 'wordcloud'
      visualMode: "constellation", // 'constellation' | 'danmaku' | 'livecloud'
      constellationStyle: "3d",   // '2d' | '3d' (applies when visualMode === 'constellation')
      palette: "cyber",           // 'cyber' | 'gold' | 'aurora' | 'youth'
      qrExpanded: false,
      blockedWords: [],
      hiddenWords: [],
      warmup: {
        startSec: 0,
        endSec: 60,
        shuffle: true,
        messages: [...DEFAULT_WARMUP_MESSAGES]
      }
    },
    messages: [] // { id, text, nick, deviceId, createdAt, status: 'approved'|'pending'|'rejected', isWarmup? }
  };
}

let appState = defaultState();
let detectedTunnelUrl = "";
let cachedKeywords = [];
let saveTimer = null;

const notifyTunnelUpdate = () => {
  broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
};

const cpolar = new CpolarManager(ROOT_DIR, PORT, notifyTunnelUpdate);
const sakura = new SakuraManager(ROOT_DIR, notifyTunnelUpdate);

function loadStateFromDisk() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      const raw = fs.readFileSync(SESSION_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.config && Array.isArray(parsed.messages)) {
        const def = defaultState().config;
        appState.config = {
          ...def,
          ...parsed.config,
          adminKey: parsed.config.adminKey || def.adminKey,
          warmup: { ...def.warmup, ...(parsed.config.warmup || {}) }
        };
        appState.messages = parsed.messages;
      }
    }
  } catch (err) {
    console.warn("[Warn] Failed to load session.json, starting fresh:", err.message);
  }
  recomputeKeywords();
}

function saveStateNow() {
  try {
    const tmp = SESSION_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(appState, null, 2), "utf8");
    fs.renameSync(tmp, SESSION_FILE);
  } catch (err) {
    console.error("[Error] Failed to persist session:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveStateNow();
  }, 200);
}

function recomputeKeywords() {
  cachedKeywords = buildWordCloudData(appState.messages, appState.config.hiddenWords);
}

// =========================================================================
// 2. Network & Tunnel Auto-Detection (LAN + cpolar/ngrok local API)
// =========================================================================
function getBestLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    const lowerName = name.toLowerCase();
    // Deprioritize virtual adapters (WSL, VMware, VirtualBox, Docker, Hyper-V)
    const isVirtual = /vmware|virtual|vbox|wsl|vethernet|docker|loopback|tailscale|clash|meta|tun|tap/.test(lowerName);
    for (const addr of addrs || []) {
      if (addr.family === "IPv4" && !addr.internal) {
        let priority = isVirtual ? 10 : 0;
        if (addr.address.startsWith("192.168.")) priority -= 3;
        else if (addr.address.startsWith("10.")) priority -= 2;
        else if (addr.address.startsWith("172.")) priority -= 1;
        candidates.push({ ip: addr.address, priority });
      }
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates.length > 0 ? candidates[0].ip : "127.0.0.1";
}

function normalizeBaseUrl(rawUrl) {
  let u = String(rawUrl || "").trim();
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  u = u.replace(/\/+$/, "");
  // Strip trailing /m if user pasted full mobile link
  u = u.replace(/\/m$/i, "");
  return u;
}

function getActiveBaseUrl() {
  const cpolarUrl = cpolar.config.enabled ? cpolar.getEffectiveUrl() : "";
  if (cpolarUrl) return cpolarUrl;
  const sakuraUrl = sakura.config.enabled ? sakura.getEffectiveUrl() : "";
  if (sakuraUrl) return sakuraUrl;
  const manual = normalizeBaseUrl(appState.config.publicUrl);
  if (manual) return manual;
  if (detectedTunnelUrl) return detectedTunnelUrl;
  return `http://${getBestLanIp()}:${PORT}`;
}

function getMobileEntryUrl() {
  return getActiveBaseUrl() + "/m";
}

function getRemoteControlUrl() {
  return `${getActiveBaseUrl()}/remote?k=${encodeURIComponent(appState.config.adminKey)}`;
}

function isLocalhostDirect(req) {
  const host = String(req.headers.host || "").toLowerCase();
  const xff = req.headers["x-forwarded-for"];
  return !xff && (
    host === "localhost" ||
    host.startsWith("localhost:") ||
    host === "127.0.0.1" ||
    host.startsWith("127.0.0.1:")
  );
}

function isAdminAuthorized(req, parsedUrl) {
  if (isLocalhostDirect(req)) return true;
  const key = parsedUrl.searchParams.get("k") || req.headers["x-admin-key"] || "";
  return Boolean(key && key === appState.config.adminKey);
}

function pollLocalTunnelApi() {
  // Check common local tunnel inspector API (cpolar/ngrok often expose 127.0.0.1:4040/api/tunnels)
  const req = http.get("http://127.0.0.1:4040/api/tunnels", { timeout: 600 }, (res) => {
    let body = "";
    res.on("data", (chunk) => { body += chunk; });
    res.on("end", () => {
      try {
        const data = JSON.parse(body);
        const tunnels = Array.isArray(data.tunnels) ? data.tunnels : [];
        const httpsT = tunnels.find((t) => typeof t.public_url === "string" && t.public_url.startsWith("https://"));
        const anyT = httpsT || tunnels.find((t) => typeof t.public_url === "string");
        const found = anyT ? normalizeBaseUrl(anyT.public_url) : "";
        if (found !== detectedTunnelUrl) {
          detectedTunnelUrl = found;
          broadcast("state_updated", buildPublicSnapshot(false));
        }
      } catch {
        // ignore non-json
      }
    });
  });
  req.on("error", () => {});
  req.on("timeout", () => req.destroy());
}

// =========================================================================
// 3. SSE Real-Time Broadcaster (Only /screen and /admin hold SSE — phones do NOT!)
// =========================================================================
const sseClients = new Set(); // { res, isAdmin }

function buildStats() {
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  const devices = new Set();
  for (const m of appState.messages) {
    if (m.status === "approved") {
      approvedCount++;
      if (m.deviceId) devices.add(m.deviceId);
    } else if (m.status === "pending") {
      pendingCount++;
    } else {
      rejectedCount++;
    }
  }
  return {
    approvedCount,
    pendingCount,
    rejectedCount,
    keywordCount: cachedKeywords.length,
    uniqueParticipants: devices.size
  };
}

function buildPublicSnapshot(includeAllMessages = false) {
  const lanUrl = `http://${getBestLanIp()}:${PORT}`;
  const cpolarFull = cpolar.getPublicState();
  const sakuraFull = sakura.getPublicState();
  // Strip adminKey and warmup pool details from public /screen snapshot
  const publicConfig = { ...appState.config };
  if (!includeAllMessages) {
    delete publicConfig.adminKey;
    delete publicConfig.warmup;
  }
  return {
    config: publicConfig,
    lanUrl,
    detectedTunnelUrl,
    qrTargetUrl: getMobileEntryUrl(),
    ...(includeAllMessages ? { remoteUrl: getRemoteControlUrl(), warmupStatus: getWarmupStatus() } : {}),
    cpolar: includeAllMessages
      ? cpolarFull
      : { enabled: cpolarFull.enabled, status: cpolarFull.status, effectiveUrl: cpolarFull.effectiveUrl },
    sakura: includeAllMessages
      ? sakuraFull
      : { enabled: sakuraFull.enabled, status: sakuraFull.status, effectiveUrl: sakuraFull.effectiveUrl },
    stats: buildStats(),
    keywords: cachedKeywords,
    messages: includeAllMessages
      ? appState.messages
      : appState.messages.filter((m) => m.status === "approved")
  };
}

function broadcast(eventName, payloadForScreen, payloadForAdmin = null) {
  const screenMsg = `event: ${eventName}\ndata: ${JSON.stringify(payloadForScreen)}\n\n`;
  const adminMsg = payloadForAdmin
    ? `event: ${eventName}\ndata: ${JSON.stringify(payloadForAdmin)}\n\n`
    : screenMsg;

  for (const client of sseClients) {
    try {
      client.res.write(client.isAdmin ? adminMsg : screenMsg);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Heartbeat every 15s to keep SSE alive cleanly
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.res.write(": ping\n\n");
    } catch {
      sseClients.delete(client);
    }
  }
}, 15000);

// =========================================================================
// 4. Rate Limiting
// =========================================================================
const deviceLastSubmit = new Map();

// =========================================================================
// 4b. Warmup / Anti-Silence Timed Random Message Scheduler
// =========================================================================
const warmupRuntime = {
  running: false,
  timers: [],
  sentCount: 0,
  totalCount: 0,
  startSec: 0,
  endSec: 60,
  startedAt: 0,
  endsAt: 0
};

function getWarmupStatus() {
  return {
    running: warmupRuntime.running,
    sentCount: warmupRuntime.sentCount,
    totalCount: warmupRuntime.totalCount,
    startSec: warmupRuntime.startSec,
    endSec: warmupRuntime.endSec,
    startedAt: warmupRuntime.startedAt,
    endsAt: warmupRuntime.endsAt
  };
}

function stopWarmup(silent = false) {
  warmupRuntime.timers.forEach((t) => clearTimeout(t));
  warmupRuntime.timers = [];
  const wasRunning = warmupRuntime.running;
  warmupRuntime.running = false;
  if (!silent && wasRunning) {
    broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
  }
}

/**
 * Schedule every message in warmup.messages at organic random timestamps inside [startSec, endSec].
 * Uses stratified jittered buckets so every message fires within the exact window without robotic rhythm.
 */
function startWarmup(override = {}) {
  stopWarmup(true);
  const wCfg = appState.config.warmup || {};
  const rawList = Array.isArray(override.messages) ? override.messages : (wCfg.messages || []);
  const cleanList = rawList.map((s) => sanitizeText(s)).filter((s) => s.length >= 2);
  if (cleanList.length === 0) {
    return { ok: false, message: "预设消息列表为空，请先填写至少一条消息！" };
  }

  const startSec = Math.max(0, Number(override.startSec ?? wCfg.startSec) || 0);
  const endSec = Math.max(startSec + 1, Number(override.endSec ?? wCfg.endSec) || 60);
  const shuffle = override.shuffle !== undefined ? Boolean(override.shuffle) : wCfg.shuffle !== false;

  const list = shuffle ? [...cleanList].sort(() => Math.random() - 0.5) : [...cleanList];
  const n = list.length;
  const spanMs = (endSec - startSec) * 1000;
  const baseMs = startSec * 1000;

  // Generate organic random arrival delays covering [startSec, endSec]
  const bucketMs = spanMs / n;
  const delays = list.map((_, i) => {
    const center = (i + 0.5) * bucketMs;
    const jitter = (Math.random() - 0.5) * bucketMs * 0.92;
    return Math.round(baseMs + Math.max(0, Math.min(spanMs, center + jitter)));
  }).sort((a, b) => a - b);

  const now = Date.now();
  warmupRuntime.running = true;
  warmupRuntime.sentCount = 0;
  warmupRuntime.totalCount = n;
  warmupRuntime.startSec = startSec;
  warmupRuntime.endSec = endSec;
  warmupRuntime.startedAt = now;
  warmupRuntime.endsAt = now + endSec * 1000;
  warmupRuntime.timers = [];

  // Switch back to collecting phase if currently on wordcloud
  if (appState.config.phase !== "collecting") {
    appState.config.phase = "collecting";
  }

  list.forEach((text, i) => {
    const t = setTimeout(() => {
      if (!warmupRuntime.running) return;
      const msg = {
        id: "wu_" + Date.now() + "_" + crypto.randomBytes(3).toString("hex"),
        text,
        nick: "",
        deviceId: "wu_" + i + "_" + now,
        createdAt: Date.now(),
        status: "approved",
        isWarmup: true
      };
      appState.messages.push(msg);
      recomputeKeywords();
      scheduleSave();

      warmupRuntime.sentCount += 1;
      const isLast = warmupRuntime.sentCount >= warmupRuntime.totalCount;
      if (isLast) {
        warmupRuntime.running = false;
        warmupRuntime.timers = [];
      }

      const extractedKeywords = extractKeywordsFromSentence(msg.text, new Set(appState.config.hiddenWords));
      const payload = {
        message: msg,
        extractedKeywords,
        stats: buildStats(),
        keywords: cachedKeywords,
        warmupStatus: getWarmupStatus()
      };
      broadcast("message_approved", payload, payload);
      if (isLast) {
        broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
      }
    }, delays[i]);
    warmupRuntime.timers.push(t);
  });

  broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
  return { ok: true, warmupStatus: getWarmupStatus() };
}

// =========================================================================
// 5. HTTP Helper Utilities
// =========================================================================
const staticCache = new Map();

function serveHtmlFile(req, res, filename, cacheSeconds = 0) {
  const fullPath = path.join(PUBLIC_DIR, filename);
  try {
    const stat = fs.statSync(fullPath);
    let cached = staticCache.get(filename);
    if (!cached || cached.mtimeMs !== stat.mtimeMs) {
      const buf = fs.readFileSync(fullPath);
      const gz = zlib.gzipSync(buf);
      cached = { mtimeMs: stat.mtimeMs, buf, gz };
      staticCache.set(filename, cached);
    }
    const acceptEnc = String(req.headers["accept-encoding"] || "");
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-cache"
    };
    if (acceptEnc.includes("gzip")) {
      headers["Content-Encoding"] = "gzip";
      res.writeHead(200, headers);
      res.end(cached.gz);
    } else {
      res.writeHead(200, headers);
      res.end(cached.buf);
    }
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Missing page: " + filename);
  }
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error("Payload too large"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const str = Buffer.concat(chunks).toString("utf8");
        resolve(str ? JSON.parse(str) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sanitizeText(s) {
  return String(s || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/[<>]/g, "")
    .trim();
}

function buildMobileInfo() {
  return {
    title: appState.config.title,
    promptQuestion: appState.config.promptQuestion,
    maxLength: appState.config.maxLength,
    maxSubmissionsPerDevice: appState.config.maxSubmissionsPerDevice,
    phase: appState.config.phase,
    allowSubmissionWhenCloud: appState.config.allowSubmissionWhenCloud,
    requireApproval: appState.config.requireApproval,
    approvedCount: buildStats().approvedCount
  };
}

let mobileRenderCache = { ts: 0, key: "", buf: null, gz: null };
function serveMobileInlineHtml(req, res) {
  try {
    const info = buildMobileInfo();
    const infoJson = JSON.stringify(info).replace(/</g, "\\u003c");
    const now = Date.now();
    // Re-use gzipped mobile HTML for 1.5s across simultaneous scan bursts to keep CPU ~0%
    if (!mobileRenderCache.buf || now - mobileRenderCache.ts > 1500 || mobileRenderCache.key !== infoJson) {
      const tpl = fs.readFileSync(path.join(PUBLIC_DIR, "m.html"), "utf8");
      const html = tpl.replace("/*__INIT_INFO__*/null", infoJson);
      const buf = Buffer.from(html, "utf8");
      mobileRenderCache = { ts: now, key: infoJson, buf, gz: zlib.gzipSync(buf) };
    }
    const acceptEnc = String(req.headers["accept-encoding"] || "");
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache"
    };
    if (acceptEnc.includes("gzip")) {
      headers["Content-Encoding"] = "gzip";
      res.writeHead(200, headers);
      res.end(mobileRenderCache.gz);
    } else {
      res.writeHead(200, headers);
      res.end(mobileRenderCache.buf);
    }
  } catch {
    serveHtmlFile(req, res, "m.html", 0);
  }
}

// =========================================================================
// 6. Main HTTP Request Router
// =========================================================================
const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  // Pages
  if (method === "GET" && pathname === "/") {
    res.writeHead(302, { Location: "/screen" });
    res.end();
    return;
  }
  if (method === "GET" && pathname === "/screen") {
    serveHtmlFile(req, res, "screen.html", 0);
    return;
  }
  if (method === "GET" && pathname === "/admin") {
    if (!isAdminAuthorized(req, parsedUrl)) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h2 style='font-family:sans-serif;padding:40px;text-align:center'>需要管理员授权才能访问管理员后台</h2>");
      return;
    }
    serveHtmlFile(req, res, "admin.html", 0);
    return;
  }
  if (method === "GET" && pathname === "/remote") {
    if (!isAdminAuthorized(req, parsedUrl)) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h2 style='font-family:sans-serif;padding:40px;text-align:center;background:#0b0f1a;color:#f8fafc;min-height:100vh;margin:0'>🔒 仅限扫描管理员后台专属二维码进入手机遥控端</h2>");
      return;
    }
    serveHtmlFile(req, res, "remote.html", 0);
    return;
  }
  if (method === "GET" && (pathname === "/m" || pathname === "/mobile")) {
    // Inline live prompt & config directly into HTML so phones need only 1 request on scan!
    serveMobileInlineHtml(req, res);
    return;
  }

  // Vector SVG QR Code endpoint
  if (method === "GET" && pathname === "/api/qr.svg") {
    const target = parsedUrl.searchParams.get("url") || getMobileEntryUrl();
    try {
      const svg = generateQRSvg(target, { margin: 3, darkColor: "#0b1229", lightColor: "#ffffff" });
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(svg);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("QR Error: " + err.message);
    }
    return;
  }

  // Mobile lightweight config endpoint (tiny <500B response)
  if (method === "GET" && pathname === "/api/mobile-info") {
    sendJson(res, 200, buildMobileInfo());
    return;
  }

  // Full state snapshot
  if (method === "GET" && pathname === "/api/state") {
    const wantsAdmin = parsedUrl.searchParams.get("scope") === "admin";
    if (wantsAdmin && !isAdminAuthorized(req, parsedUrl)) {
      sendJson(res, 403, { ok: false, message: "未授权访问管理接口" });
      return;
    }
    sendJson(res, 200, buildPublicSnapshot(wantsAdmin));
    return;
  }

  // SSE stream for /screen, /admin and /remote
  if (method === "GET" && pathname === "/api/events") {
    const wantsAdmin = parsedUrl.searchParams.get("scope") === "admin";
    if (wantsAdmin && !isAdminAuthorized(req, parsedUrl)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    const client = { res, isAdmin: wantsAdmin };
    sseClients.add(client);
    res.write(`event: init\ndata: ${JSON.stringify(buildPublicSnapshot(wantsAdmin))}\n\n`);
    req.on("close", () => sseClients.delete(client));
    return;
  }

  // Student submit endpoint
  if (method === "POST" && pathname === "/api/submit") {
    try {
      const body = await readJsonBody(req, 16 * 1024);
      if (appState.config.phase === "wordcloud" && !appState.config.allowSubmissionWhenCloud) {
        sendJson(res, 200, { ok: false, code: "CLOSED", message: "本轮收集已结束，快抬头看大屏幕的关键词词云吧 ✨" });
        return;
      }

      const text = sanitizeText(body.text);
      const nick = sanitizeText(body.nick).slice(0, 12);
      const deviceId = sanitizeText(body.deviceId).slice(0, 48) || (req.socket.remoteAddress || "anon");

      if (text.length < 2) {
        sendJson(res, 400, { ok: false, message: "再多写几个字吧（至少 2 个字）" });
        return;
      }
      if (text.length > appState.config.maxLength) {
        sendJson(res, 400, { ok: false, message: `最多输入 ${appState.config.maxLength} 个字哦` });
        return;
      }

      // Per-device rate limit & submission count check
      const now = Date.now();
      const lastTs = deviceLastSubmit.get(deviceId) || 0;
      if (now - lastTs < 1800) {
        sendJson(res, 429, { ok: false, message: "发送太快啦，请稍等 2 秒再发~" });
        return;
      }

      const maxPerDev = Number(appState.config.maxSubmissionsPerDevice) || 3;
      const prevCount = appState.messages.filter((m) => m.deviceId === deviceId && m.status !== "rejected").length;
      if (maxPerDev > 0 && prevCount >= maxPerDev) {
        sendJson(res, 429, { ok: false, message: `每人最多提交 ${maxPerDev} 条，你的心声已经收到啦 ✨` });
        return;
      }

      // Profanity filter
      const prof = checkProfanity(text, appState.config.blockedWords);
      if (prof.blocked) {
        sendJson(res, 400, { ok: false, message: "内容包含不适宜大屏展示的词汇，请修改后再发哦~" });
        return;
      }

      deviceLastSubmit.set(deviceId, now);
      const status = appState.config.requireApproval ? "pending" : "approved";
      const msg = {
        id: "m_" + now + "_" + crypto.randomBytes(3).toString("hex"),
        text,
        nick,
        deviceId,
        createdAt: now,
        status
      };
      appState.messages.push(msg);

      if (status === "approved") {
        recomputeKeywords();
      }
      scheduleSave();

      const stats = buildStats();
      if (status === "approved") {
        const extractedKeywords = extractKeywordsFromSentence(msg.text, new Set(appState.config.hiddenWords));
        broadcast("message_approved", { message: msg, extractedKeywords, stats, keywords: cachedKeywords });
      } else {
        broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
      }

      sendJson(res, 200, {
        ok: true,
        status,
        remaining: maxPerDev > 0 ? Math.max(0, maxPerDev - prevCount - 1) : 99,
        message: status === "approved"
          ? "发送成功！快抬头看大屏幕 ✨"
          : "提交成功！审核通过后立刻登上大屏 ✨"
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: "请求格式异常，请重试" });
    }
    return;
  }

  // Protect all /api/admin/* endpoints for remote requests (localhost stays frictionless)
  if (pathname.startsWith("/api/admin/") && !isAdminAuthorized(req, parsedUrl)) {
    sendJson(res, 403, { ok: false, message: "无权限：请通过管理员遥控二维码访问" });
    return;
  }

  // Admin: update config / phase / visualMode / publicUrl
  if (method === "POST" && pathname === "/api/admin/config") {
    try {
      const body = await readJsonBody(req);
      const c = appState.config;
      const prevPhase = c.phase;

      if (typeof body.title === "string") c.title = body.title.trim().slice(0, 60) || c.title;
      if (typeof body.subtitle === "string") c.subtitle = body.subtitle.trim().slice(0, 100);
      if (typeof body.promptQuestion === "string") c.promptQuestion = body.promptQuestion.trim().slice(0, 120);
      if (typeof body.publicUrl === "string") c.publicUrl = normalizeBaseUrl(body.publicUrl);
      if (typeof body.requireApproval === "boolean") c.requireApproval = body.requireApproval;
      if (typeof body.allowSubmissionWhenCloud === "boolean") c.allowSubmissionWhenCloud = body.allowSubmissionWhenCloud;
      if (typeof body.qrExpanded === "boolean") c.qrExpanded = body.qrExpanded;
      if (typeof body.maxSubmissionsPerDevice === "number") c.maxSubmissionsPerDevice = Math.max(0, Math.min(20, Math.round(body.maxSubmissionsPerDevice)));
      if (typeof body.maxLength === "number") c.maxLength = Math.max(10, Math.min(120, Math.round(body.maxLength)));
      if (["collecting", "wordcloud"].includes(body.phase)) c.phase = body.phase;
      if (["constellation", "danmaku", "livecloud"].includes(body.visualMode)) c.visualMode = body.visualMode;
      if (["2d", "3d"].includes(body.constellationStyle)) c.constellationStyle = body.constellationStyle;
      if (["cyber", "gold", "aurora", "youth"].includes(body.palette)) c.palette = body.palette;
      if (Array.isArray(body.blockedWords)) c.blockedWords = body.blockedWords.map((w) => String(w).trim()).filter(Boolean);
      if (Array.isArray(body.hiddenWords)) {
        c.hiddenWords = body.hiddenWords.map((w) => String(w).trim()).filter(Boolean);
        recomputeKeywords();
      }

      scheduleSave();
      const screenSnap = buildPublicSnapshot(false);
      const adminSnap = buildPublicSnapshot(true);

      if (prevPhase !== c.phase) {
        broadcast("phase_changed", screenSnap, adminSnap);
      } else {
        broadcast("state_updated", screenSnap, adminSnap);
      }
      sendJson(res, 200, { ok: true, state: adminSnap });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  // Admin: moderate a single message
  const msgMatch = pathname.match(/^\/api\/admin\/message\/([^/]+)$/);
  if (method === "POST" && msgMatch) {
    try {
      const id = decodeURIComponent(msgMatch[1]);
      const body = await readJsonBody(req);
      const action = body.action; // 'approve' | 'reject' | 'delete'
      const idx = appState.messages.findIndex((m) => m.id === id);
      if (idx === -1) {
        sendJson(res, 404, { ok: false, message: "未找到该留言" });
        return;
      }

      let newlyApproved = null;
      if (action === "delete") {
        appState.messages.splice(idx, 1);
      } else if (action === "approve") {
        const wasPending = appState.messages[idx].status !== "approved";
        appState.messages[idx].status = "approved";
        if (wasPending) newlyApproved = appState.messages[idx];
      } else if (action === "reject") {
        appState.messages[idx].status = "rejected";
      }

      recomputeKeywords();
      scheduleSave();

      if (newlyApproved) {
        const extractedKeywords = extractKeywordsFromSentence(newlyApproved.text, new Set(appState.config.hiddenWords));
        broadcast("message_approved", {
          message: newlyApproved,
          extractedKeywords,
          stats: buildStats(),
          keywords: cachedKeywords
        });
      }
      broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  // Admin: approve all pending
  if (method === "POST" && pathname === "/api/admin/approve-all") {
    let changed = 0;
    for (const m of appState.messages) {
      if (m.status === "pending") {
        m.status = "approved";
        changed++;
      }
    }
    if (changed > 0) {
      recomputeKeywords();
      scheduleSave();
      broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
    }
    sendJson(res, 200, { ok: true, approved: changed });
    return;
  }

  // Admin: hide/unhide a keyword from word cloud
  if (method === "POST" && pathname === "/api/admin/word/toggle") {
    try {
      const body = await readJsonBody(req);
      const word = String(body.word || "").trim();
      if (!word) {
        sendJson(res, 400, { ok: false });
        return;
      }
      const set = new Set(appState.config.hiddenWords);
      if (set.has(word)) set.delete(word);
      else set.add(word);
      appState.config.hiddenWords = Array.from(set);
      recomputeKeywords();
      scheduleSave();
      broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
      sendJson(res, 200, { ok: true, hiddenWords: appState.config.hiddenWords });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  // Admin: archive & clear messages for fresh live event
  if (method === "POST" && pathname === "/api/admin/clear") {
    stopWarmup(true);
    if (appState.messages.length > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      try {
        fs.writeFileSync(
          path.join(ARCHIVE_DIR, `session_${stamp}.json`),
          JSON.stringify(appState, null, 2),
          "utf8"
        );
      } catch {}
    }
    appState.messages = [];
    appState.config.phase = "collecting";
    deviceLastSubmit.clear();
    recomputeKeywords();
    saveStateNow();
    broadcast("cleared", buildPublicSnapshot(false), buildPublicSnapshot(true));
    sendJson(res, 200, { ok: true });
    return;
  }

  // Admin: configure & start/stop built-in cpolar engine
  if (method === "POST" && pathname === "/api/admin/cpolar") {
    try {
      const body = await readJsonBody(req);
      if (body.enabled === true && sakura.config.enabled) {
        sakura.updateConfig({ enabled: false }, true);
      }
      cpolar.updateConfig(body, true);
      sendJson(res, 200, { ok: true, cpolar: cpolar.getPublicState(), qrTargetUrl: getMobileEntryUrl() });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/admin/cpolar/restart") {
    cpolar.restart();
    sendJson(res, 200, { ok: true, cpolar: cpolar.getPublicState() });
    return;
  }

  // Admin: configure & start/stop built-in SakuraFrp engine
  if (method === "POST" && pathname === "/api/admin/sakura") {
    try {
      const body = await readJsonBody(req);
      if (body.enabled === true && cpolar.config.enabled) {
        cpolar.updateConfig({ enabled: false }, true);
      }
      sakura.updateConfig(body, true);
      sendJson(res, 200, { ok: true, sakura: sakura.getPublicState(), qrTargetUrl: getMobileEntryUrl() });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/admin/sakura/restart") {
    sakura.restart();
    sendJson(res, 200, { ok: true, sakura: sakura.getPublicState() });
    return;
  }

  // Admin: warmup preset message pool config & timed random scheduler
  if (method === "POST" && pathname === "/api/admin/warmup/config") {
    try {
      const body = await readJsonBody(req, 128 * 1024);
      const w = appState.config.warmup || { startSec: 0, endSec: 60, shuffle: true, messages: [] };
      if (body.startSec !== undefined) w.startSec = Math.max(0, Number(body.startSec) || 0);
      if (body.endSec !== undefined) w.endSec = Math.max(w.startSec + 1, Number(body.endSec) || 60);
      if (typeof body.shuffle === "boolean") w.shuffle = body.shuffle;
      if (Array.isArray(body.messages)) {
        w.messages = body.messages.map((s) => sanitizeText(s)).filter((s) => s.length >= 2).slice(0, 200);
      }
      appState.config.warmup = w;
      scheduleSave();
      broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
      sendJson(res, 200, { ok: true, warmup: w });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/admin/warmup/start") {
    try {
      const body = await readJsonBody(req, 128 * 1024);
      // Persist any inline edits passed on start
      if (body && (body.startSec !== undefined || body.endSec !== undefined || Array.isArray(body.messages))) {
        const w = appState.config.warmup || {};
        if (body.startSec !== undefined) w.startSec = Math.max(0, Number(body.startSec) || 0);
        if (body.endSec !== undefined) w.endSec = Math.max(w.startSec + 1, Number(body.endSec) || 60);
        if (typeof body.shuffle === "boolean") w.shuffle = body.shuffle;
        if (Array.isArray(body.messages)) {
          w.messages = body.messages.map((s) => sanitizeText(s)).filter((s) => s.length >= 2).slice(0, 200);
        }
        appState.config.warmup = w;
        scheduleSave();
      }
      const resObj = startWarmup(body || {});
      sendJson(res, resObj.ok ? 200 : 400, resObj);
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/admin/warmup/stop") {
    stopWarmup(false);
    sendJson(res, 200, { ok: true, warmupStatus: getWarmupStatus() });
    return;
  }

  // Admin: remotely trigger big-screen 4K PNG download
  if (method === "POST" && pathname === "/api/admin/export-screen-png") {
    broadcast("trigger_export_png", { ts: Date.now() });
    sendJson(res, 200, { ok: true });
    return;
  }

  // Admin: rotate remote control access key
  if (method === "POST" && pathname === "/api/admin/rotate-key") {
    appState.config.adminKey = generateAdminKey();
    saveStateNow();
    broadcast("state_updated", buildPublicSnapshot(false), buildPublicSnapshot(true));
    sendJson(res, 200, { ok: true, remoteUrl: getRemoteControlUrl() });
    return;
  }

  // Admin: export CSV (Excel UTF-8 BOM)
  if (method === "GET" && pathname === "/api/admin/export.csv") {
    const rows = [["序号", "时间", "状态", "昵称", "留言内容", "提取关键词"]];
    const hiddenSet = new Set(appState.config.hiddenWords);
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    appState.messages.forEach((m, i) => {
      const t = new Date(m.createdAt).toLocaleString("zh-CN");
      const kws = extractKeywordsFromSentence(m.text, hiddenSet).join(" / ");
      rows.push([i + 1, t, m.status, m.nick || "", m.text, kws]);
    });
    const csv = "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="speech_interaction_records.csv"'
    });
    res.end(csv);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});

// =========================================================================
// 7. Boot & Graceful Shutdown
// =========================================================================
loadStateFromDisk();
pollLocalTunnelApi();
setInterval(pollLocalTunnelApi, 8000);

server.listen(PORT, "0.0.0.0", () => {
  const lanIp = getBestLanIp();
  console.log("============================================================");
  console.log("  演讲互动实时词图 & 关键词词云系统 已启动！");
  console.log("------------------------------------------------------------");
  console.log(`  大屏展示页 (按F11全屏): http://localhost:${PORT}/screen`);
  console.log(`  管理员后台:             http://localhost:${PORT}/admin`);
  console.log(`  手机端本地测试地址:     http://${lanIp}:${PORT}/m`);
  console.log("------------------------------------------------------------");
  if (cpolar.config.enabled && cpolar.config.authtoken) {
    console.log(`  [🚀 cpolar 极点云] 检测到已预置配置，正在自动启动国内高速穿透 (${cpolar.config.region})...`);
    cpolar.start();
  } else if (sakura.config.enabled && sakura.config.token && sakura.config.tunnelId) {
    console.log(`  [🌸 樱花穿透] 检测到已预置配置，正在自动启动隧道 #${sakura.config.tunnelId}...`);
    sakura.start();
  } else {
    console.log("  [🌐 内置穿透] 尚未启用自动穿透，请在管理员后台选择 cpolar 或樱花填入一次 Token，");
    console.log("               保存后以后运行 npm start 或双击 start.bat 即可全自动拉起公网扫码！");
  }
  console.log("============================================================");
});

function shutdown() {
  stopWarmup(true);
  cpolar.stop(true);
  sakura.stop(true);
  if (saveTimer) clearTimeout(saveTimer);
  saveStateNow();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => {
  cpolar.stop(true);
  sakura.stop(true);
});

/**
 * Live Concurrency Stress Test for Public Tunnel (cpolar / SakuraFrp)
 * Simulates real classroom students scanning QR (/m -> /api/mobile-info -> POST /api/submit)
 * with the same retry logic built into m.html, and reports success rate + latency percentiles.
 *
 * Usage:
 *   runtime\node.exe stress-test.js https://xxxx.cpolar.top/m [users=60] [spreadSec=6]
 */
"use strict";

const https = require("https");
const http = require("http");

const rawArg = process.argv[2] || "http://127.0.0.1:3888/m";
const TOTAL_USERS = Math.max(1, Number(process.argv[3]) || 60);
const SPREAD_SEC = Math.max(0, Number(process.argv[4]) || 6); // 0 = simultaneous spike, 6 = realistic 6s scan wave

const baseUrl = rawArg.replace(/\/+$/, "").replace(/\/m$/i, "");
const parsedBase = new URL(baseUrl);
const transport = parsedBase.protocol === "https:" ? https : http;

const SAMPLE_TEXTS = [
  "不做盲从的NPC，从今天开始独立思考！",
  "拒绝精神内耗，找到属于自己的节奏",
  "小组作业有想法一定要大胆发声，别总说我都行",
  "希望和室友多一点真诚沟通和深度交流",
  "不要盲目跟风报班，适合自己的才是最好的",
  "勇敢说不！夺回自己人生的主动权",
  "少刷手机多看看身边的人，打破浅层社交",
  "停止内耗，保持清醒和自律，自信向前冲",
  "拒绝当只会点头的工具人，勇敢表达真实想法",
  "大学不是随大流的赛道，做自己的主角！"
];

function doRequest(method, urlPath, bodyObj = null, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const start = performance.now();
    const body = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = transport.request(
      {
        hostname: parsedBase.hostname,
        port: parsedBase.port || (parsedBase.protocol === "https:" ? 443 : 80),
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: {
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.50",
          "Accept-Encoding": "gzip, deflate",
          ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const ms = performance.now() - start;
          const buf = Buffer.concat(chunks);
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, ms, bytes: buf.length, buf, headers: res.headers });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, status: "TIMEOUT", ms: performance.now() - start, bytes: 0, err: "Timeout" });
    });
    req.on("error", (err) => {
      resolve({ ok: false, status: "ERR", ms: performance.now() - start, bytes: 0, err: err.code || err.message });
    });
    if (body) req.write(body);
    req.end();
  });
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function summarize(name, records) {
  const okList = records.filter((r) => r.ok);
  const failList = records.filter((r) => !r.ok);
  const latencies = okList.map((r) => r.ms);
  const errCounts = {};
  failList.forEach((f) => {
    const k = `${f.status}${f.err ? "(" + f.err + ")" : ""}`;
    errCounts[k] = (errCounts[k] || 0) + 1;
  });

  const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  console.log(`\n【${name}】`);
  console.log(`  成功率: ${okList.length}/${records.length} (${((okList.length / records.length) * 100).toFixed(1)}%)`);
  if (latencies.length) {
    console.log(
      `  耗时(ms): 平均 ${avg.toFixed(0)}ms | P50 ${percentile(latencies, 50).toFixed(0)}ms | P95 ${percentile(latencies, 95).toFixed(0)}ms | 最大 ${Math.max(...latencies).toFixed(0)}ms`
    );
  }
  if (failList.length) {
    console.log(`  失败分布: ${JSON.stringify(errCounts)}`);
  }
}

async function runSingleUser(userIdx) {
  // Stagger arrival to mimic real students raising phones & scanning
  const delayMs = SPREAD_SEC > 0 ? Math.random() * SPREAD_SEC * 1000 : 0;
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

  // Step 1: Load /m HTML page
  const pageRes = await doRequest("GET", "/m");

  // Step 2: Load /api/mobile-info
  const infoRes = await doRequest("GET", "/api/mobile-info");

  // Simulate brief typing jitter (0.3s ~ 1.5s)
  await new Promise((r) => setTimeout(r, 300 + Math.random() * 1200));

  // Step 3: Submit a sentence (with same 2-retry policy as m.html!)
  const payload = {
    text: SAMPLE_TEXTS[userIdx % SAMPLE_TEXTS.length] + ` (${userIdx + 1})`,
    nick: `压测${String(userIdx + 1).padStart(2, "0")}`,
    deviceId: `stress_${Date.now()}_${userIdx}`
  };

  let firstTry = null;
  let finalTry = null;
  let retriesUsed = 0;

  for (let attempt = 0; attempt <= 2; attempt++) {
    const r = await doRequest("POST", "/api/submit", payload, 9000);
    let jsonOk = false;
    if (r.ok && r.buf) {
      try {
        const parsed = JSON.parse(r.buf.toString("utf8"));
        jsonOk = parsed.ok === true;
      } catch {}
    }
    const result = { ...r, ok: jsonOk, status: r.ok && !jsonOk ? "BAD_JSON" : r.status };
    if (attempt === 0) firstTry = result;
    finalTry = result;
    if (jsonOk) break;
    retriesUsed++;
    await new Promise((res) => setTimeout(res, 700 * (attempt + 1)));
  }

  return { pageRes, infoRes, firstTry, finalTry, retriesUsed };
}

(async () => {
  console.log("============================================================");
  console.log(`  穿透高并发压测工具`);
  console.log(`  目标公网地址: ${baseUrl}`);
  console.log(`  模拟学生人数: ${TOTAL_USERS} 人（模拟在 ${SPREAD_SEC} 秒内陆续扫码 + 发送）`);
  console.log("============================================================");

  // Pre-check 1 request to verify tunnel is alive and check for interstitial warning pages
  console.log("\n[1/2] 预检单次连通性与响应内容...");
  const probe = await doRequest("GET", "/m");
  if (!probe.ok) {
    console.error(`❌ 预检失败！status=${probe.status} err=${probe.err || ""}`);
    console.error("请确认 1_启动互动大屏.bat 正在运行且 cpolar 显示已在线！");
    process.exit(1);
  }
  console.log(`✅ 预检通过！HTTP ${probe.status} | 耗时 ${probe.ms.toFixed(0)}ms | 传输体积 ${(probe.bytes / 1024).toFixed(2)} KB | 编码 ${probe.headers["content-encoding"] || "plain"}`);

  const testStart = performance.now();
  console.log(`\n[2/2] 开始并发压测（${TOTAL_USERS} 名学生）... 请同时观察大屏动态！`);

  const jobs = Array.from({ length: TOTAL_USERS }, (_, i) => runSingleUser(i));
  const results = await Promise.all(jobs);
  const totalSec = ((performance.now() - testStart) / 1000).toFixed(2);

  summarize("阶段 1：扫码打开网页 GET /m", results.map((r) => r.pageRes));
  summarize("阶段 2：拉取题目配置 GET /api/mobile-info", results.map((r) => r.infoRes));
  summarize("阶段 3a：提交心声 POST /api/submit（首次直达）", results.map((r) => r.firstTry));
  summarize("阶段 3b：提交心声 POST /api/submit（含手机端自动重试）", results.map((r) => r.finalTry));

  const retriedCount = results.filter((r) => r.retriesUsed > 0).length;
  const finalOk = results.filter((r) => r.finalTry.ok).length;

  console.log("\n============================================================");
  console.log(`  总压测用时: ${totalSec} 秒 | 触发重试次数: ${retriedCount} 人`);
  if (finalOk === TOTAL_USERS && results.every((r) => r.pageRes.ok)) {
    console.log("  🎉 结论：完美通过！现场 60~100 人同时扫码毫无压力！");
  } else if (finalOk >= TOTAL_USERS * 0.95) {
    console.log("  ✅ 结论：整体可用（>=95% 成功），极少数偶发波动已由手机端重试兜底。");
  } else {
    console.log("  ⚠️ 结论：并发丢包/限流偏明显，建议控制扫码节奏或升级 cpolar 带宽套餐。");
  }
  console.log("  提示：压测产生的测试数据可在管理员后台点「🗑️ 清空准备正式开场」一键清理。");
  console.log("============================================================\n");
})();

/**
 * Cross-platform Launcher for Live WordCloud
 * Detects existing instance, boots HTTP/SSE server, and opens Admin + Big Screen in browser.
 */
"use strict";

const http = require("http");
const { spawn } = require("child_process");

const PORT = Number(process.env.PORT) || 3888;
const NO_BROWSER = process.env.NO_BROWSER === "1";

function openUrl(url) {
  if (NO_BROWSER) return;
  try {
    let cmd;
    let args;
    if (process.platform === "win32") {
      cmd = "cmd";
      args = ["/c", "start", "", url];
    } else if (process.platform === "darwin") {
      cmd = "open";
      args = [url];
    } else {
      cmd = "xdg-open";
      args = [url];
    }
    const child = spawn(cmd, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true
    });
    child.unref();
  } catch {
    // ignore if browser cannot be opened
  }
}

function checkAlreadyRunning() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/api/mobile-info`, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

(async () => {
  console.log("============================================================");
  console.log("  正在启动「Live WordCloud · 现场实时互动词图与词云系统」...");
  console.log("============================================================\n");

  const running = await checkAlreadyRunning();
  if (running) {
    console.log("[提示] 互动大屏服务已在后台运行中，正在直接打开浏览器页面...");
    openUrl(`http://localhost:${PORT}/admin`);
    setTimeout(() => openUrl(`http://localhost:${PORT}/screen`), 350);
    setTimeout(() => process.exit(0), 1200);
    return;
  }

  console.log("[提示] 请不要关闭本黑色窗口（关闭窗口将停止互动服务）。");
  console.log("[提示] 大屏页面打开后，按键盘 F11 可一键全屏投影！\n");

  // Start the actual HTTP/SSE server in-process
  require("./server.js");

  // Open admin & big screen shortly after server binds
  setTimeout(() => {
    openUrl(`http://localhost:${PORT}/admin`);
    setTimeout(() => openUrl(`http://localhost:${PORT}/screen`), 400);
  }, 900);
})();

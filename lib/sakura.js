/**
 * Built-in SakuraFrp (樱花内网穿透) Engine Manager
 * Spawns bundled runtime/frpc.exe automatically with pre-configured Token & Tunnel ID,
 * auto-parses live public URL from stdout, auto-reconnects on drop, and cleans up on exit.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

class SakuraManager {
  constructor(rootDir, onUpdate) {
    this.rootDir = rootDir;
    this.frpcBin = path.join(rootDir, "runtime", "frpc.exe");
    this.configFile = path.join(rootDir, "sakura.config.json");
    this.onUpdate = onUpdate || (() => {});

    this.config = {
      enabled: false,
      token: "",
      tunnelId: "",
      scheme: "http",       // 'http' or 'https' (used when frpc outputs host:port without scheme)
      customPublicUrl: ""   // optional override if user prefers a specific domain/URL
    };

    this.proc = null;
    this.reconnectTimer = null;
    this.manualStop = false;

    this.status = "idle"; // 'idle' | 'starting' | 'connected' | 'error' | 'missing_binary'
    this.detectedUrl = "";
    this.primaryHost = "";
    this.ipHost = "";
    this.httpsRequiresIp = false;
    this.lastError = "";
    this.logs = [];

    this.loadConfig();
  }

  hasBinary() {
    return fs.existsSync(this.frpcBin);
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configFile)) {
        const raw = fs.readFileSync(this.configFile, "utf8");
        const parsed = JSON.parse(raw);
        this.config = { ...this.config, ...parsed };
      } else {
        this.saveConfig();
      }
    } catch (err) {
      this.pushLog("[Warn] 读取 sakura.config.json 失败: " + err.message);
    }
  }

  saveConfig() {
    try {
      const tmp = this.configFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), "utf8");
      fs.renameSync(tmp, this.configFile);
    } catch (err) {
      this.pushLog("[Error] 保存 sakura.config.json 失败: " + err.message);
    }
  }

  pushLog(line) {
    const clean = String(line || "").replace(ANSI_RE, "").trim();
    if (!clean) return;
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    this.logs.push(`[${ts}] ${clean}`);
    if (this.logs.length > 60) this.logs.shift();
  }

  getPublicState() {
    const t = this.config.token || "";
    const maskedToken = t.length > 8 ? `${t.slice(0, 4)}****${t.slice(-4)}` : (t ? "****" : "");
    return {
      hasBinary: this.hasBinary(),
      enabled: !!this.config.enabled,
      hasToken: Boolean(t),
      maskedToken,
      tunnelId: this.config.tunnelId || "",
      scheme: this.config.scheme || "http",
      customPublicUrl: this.config.customPublicUrl || "",
      status: this.status,
      detectedUrl: this.detectedUrl,
      effectiveUrl: this.getEffectiveUrl(),
      lastError: this.lastError,
      logs: this.logs.slice(-20)
    };
  }

  getEffectiveUrl() {
    const custom = this._normalizeUrl(this.config.customPublicUrl);
    if (custom) return custom;
    return this.detectedUrl || "";
  }

  _normalizeUrl(raw) {
    let u = String(raw || "").trim();
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = `${this.config.scheme || "http"}://${u}`;
    return u.replace(/\/+$/, "").replace(/\/m$/i, "");
  }

  /**
   * Parse SakuraFrp frpc stdout lines for the live public address.
   * Examples from SakuraFrp 0.51.0-sakura:
   *   "使用 >> cn-hk-bgp-2.ofalias.net:24567 << 连接你的隧道"
   *   "Use >> frp-fun.top:12345 << to connect"
   *   "使用 >> https://demo.example.com << 访问你的隧道"
   *   "隧道启动成功 ... [https://xxx.com]"
   */
  _refreshDetectedUrl() {
    const scheme = this.config.scheme || "http";
    let chosen = this.primaryHost || this.ipHost;
    // Some mainland SakuraFrp nodes explicitly require raw IP for high-port HTTPS
    if (scheme === "https" && this.httpsRequiresIp && this.ipHost) {
      chosen = this.ipHost;
    }
    this.detectedUrl = chosen ? this._normalizeUrl(chosen) : "";
  }

  _parseOutputLine(rawLine) {
    const line = String(rawLine || "").replace(ANSI_RE, "").trim();
    if (!line) return;
    this.pushLog(line);

    // Detect node notice: "当前节点高位端口 HTTPS ... 只能用 IP 连接"
    if (/HTTPS.*只能用\s*IP\s*连接/i.test(line)) {
      this.httpsRequiresIp = true;
      this._refreshDetectedUrl();
      this.onUpdate();
      return;
    }

    // 1. SakuraFrp canonical `>> address <<` pattern
    const arrowMatch = line.match(/>>\s*([^\s<>]+)\s*<</);
    if (arrowMatch && arrowMatch[1]) {
      const candidate = arrowMatch[1].trim();
      if (candidate && !/^127\.|^localhost/i.test(candidate)) {
        const isFallbackIpLine = /不推荐|节点\s*IP/i.test(line);
        if (isFallbackIpLine) {
          this.ipHost = candidate;
        } else {
          this.primaryHost = candidate;
        }
        this._refreshDetectedUrl();
        this.status = "connected";
        this.lastError = "";
        console.log(`[SakuraFrp] 隧道已连通！公网扫码地址: ${this.detectedUrl}/m`);
        this.onUpdate();
        return;
      }
    }

    // 2. Fallback: explicit http(s) URL in proxy success line (ignore natfrp.com help/doc links)
    const urlMatch = line.match(/https?:\/\/[A-Za-z0-9.-]+(?::\d+)?/i);
    if (urlMatch && !/natfrp\.com|sakurafrp|github\.com|doc\./i.test(urlMatch[0])) {
      this.primaryHost = urlMatch[0];
      this._refreshDetectedUrl();
      this.status = "connected";
      this.lastError = "";
      console.log(`[SakuraFrp] 隧道已连通！公网扫码地址: ${this.detectedUrl}/m`);
      this.onUpdate();
      return;
    }

    // 3. Detect proxy success even if customPublicUrl is used
    if (/start proxy success|隧道启动成功|proxy.*available/i.test(line)) {
      this.status = "connected";
      this.lastError = "";
      this.onUpdate();
      return;
    }

    // 4. Detect common auth/tunnel errors for clear user feedback
    if (/token|密钥|不存在|无效|login to server failed|error|failed|denied|拒绝|未实名|流量/i.test(line)) {
      if (!/info|\[I\]/i.test(line.slice(0, 32))) {
        this.lastError = line;
        this.onUpdate();
      }
    }
  }

  updateConfig(patch = {}, restartIfEnabled = true) {
    if (typeof patch.enabled === "boolean") this.config.enabled = patch.enabled;
    // Only overwrite token if a non-empty, non-masked new token was supplied
    if (typeof patch.token === "string" && patch.token.trim() && !patch.token.includes("****")) {
      this.config.token = patch.token.trim();
    }
    if (patch.clearToken === true) this.config.token = "";
    if (typeof patch.tunnelId === "string") this.config.tunnelId = patch.tunnelId.trim();
    if (patch.scheme === "http" || patch.scheme === "https") this.config.scheme = patch.scheme;
    if (typeof patch.customPublicUrl === "string") this.config.customPublicUrl = patch.customPublicUrl.trim();

    this.saveConfig();

    if (restartIfEnabled) {
      if (this.config.enabled && this.config.token && this.config.tunnelId) {
        this.restart();
      } else {
        this.stop();
      }
    } else {
      this.onUpdate();
    }
  }

  start() {
    if (!this.config.enabled) {
      this.status = "idle";
      this.onUpdate();
      return;
    }
    if (!this.config.token || !this.config.tunnelId) {
      this.status = "idle";
      this.lastError = "请先填写樱花访问密钥 (Token) 和隧道 ID";
      this.onUpdate();
      return;
    }
    if (!this.hasBinary()) {
      this.status = "missing_binary";
      this.lastError = "未找到内置引擎 runtime/frpc.exe";
      this.onUpdate();
      return;
    }

    this.stop(true);
    this.manualStop = false;
    this.status = "starting";
    this.detectedUrl = "";
    this.primaryHost = "";
    this.ipHost = "";
    this.httpsRequiresIp = false;
    this.lastError = "";
    this.pushLog(`正在启动内置樱花穿透引擎 (隧道 ID: ${this.config.tunnelId})...`);
    this.onUpdate();

    const argTarget = `${this.config.token}:${this.config.tunnelId}`;
    const proc = spawn(this.frpcBin, ["-f", argTarget], {
      cwd: this.rootDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    this.proc = proc;

    let stdoutBuf = "";
    let stderrBuf = "";

    const handleChunk = (buf, chunk, cb) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      const rem = lines.pop();
      lines.forEach(cb);
      return rem;
    };

    proc.stdout.on("data", (c) => {
      if (this.proc !== proc) return;
      stdoutBuf = handleChunk(stdoutBuf, c, (ln) => this._parseOutputLine(ln));
    });
    proc.stderr.on("data", (c) => {
      if (this.proc !== proc) return;
      stderrBuf = handleChunk(stderrBuf, c, (ln) => this._parseOutputLine(ln));
    });

    proc.on("error", (err) => {
      if (this.proc !== proc) return;
      this.status = "error";
      this.lastError = "启动 frpc.exe 失败: " + err.message;
      this.pushLog(this.lastError);
      this.onUpdate();
    });

    proc.on("exit", (code) => {
      // CRITICAL: Ignore exit events from stale/replaced frpc processes (prevents 5s infinite reconnect loop!)
      if (this.proc !== proc) return;
      this.proc = null;
      if (this.manualStop) return;

      this.status = "error";
      if (!this.lastError) {
        this.lastError = `樱花穿透进程退出 (code=${code})，5 秒后自动重连...`;
      }
      this.pushLog(`隧道连接断开 (code=${code})，5 秒后自动重连...`);
      this.onUpdate();

      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (!this.manualStop && this.config.enabled) {
          this.start();
        }
      }, 5000);
    });
  }

  restart() {
    this.stop(true);
    this.start();
  }

  stop(silent = false) {
    this.manualStop = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    this.detectedUrl = "";
    this.primaryHost = "";
    this.ipHost = "";
    this.httpsRequiresIp = false;
    if (!silent) {
      this.status = "idle";
      this.pushLog("已停止樱花穿透引擎");
      this.onUpdate();
    }
  }
}

module.exports = { SakuraManager };

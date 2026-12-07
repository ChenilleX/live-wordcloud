/**
 * Built-in Portable cpolar (极点云) Engine Manager
 * Fully USB-portable: passes inline -authtoken & local -config YAML inside project dir,
 * NEVER depends on %USERPROFILE%\.cpolar, auto-extracts live HTTPS URL via stdout + 4040 API.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

class CpolarManager {
  constructor(rootDir, localPort, onUpdate) {
    this.rootDir = rootDir;
    this.localPort = Number(localPort) || 3888;
    this.cpolarBin = path.join(rootDir, "runtime", "cpolar.exe");
    this.configFile = path.join(rootDir, "cpolar.config.json");
    this.runtimeYml = path.join(rootDir, "data", "cpolar.runtime.yml");
    this.onUpdate = onUpdate || (() => {});

    this.config = {
      enabled: false,
      authtoken: "",
      region: "cn_top",
      subdomain: "",
      preferHttps: true
    };

    this.proc = null;
    this.reconnectTimer = null;
    this.pollTimer = null;
    this.manualStop = false;

    this.status = "idle"; // 'idle' | 'starting' | 'connected' | 'error' | 'missing_binary'
    this.httpsUrl = "";
    this.httpUrl = "";
    this.lastError = "";
    this.logs = [];

    this.loadConfig();
  }

  hasBinary() {
    return fs.existsSync(this.cpolarBin);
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
      this.pushLog("[Warn] 读取 cpolar.config.json 失败: " + err.message);
    }
  }

  saveConfig() {
    try {
      const tmp = this.configFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), "utf8");
      fs.renameSync(tmp, this.configFile);
    } catch (err) {
      this.pushLog("[Error] 保存 cpolar.config.json 失败: " + err.message);
    }
  }

  _writeRuntimeYml() {
    const dir = path.dirname(this.runtimeYml);
    fs.mkdirSync(dir, { recursive: true });
    const yml = [
      `authtoken: ${this.config.authtoken}`,
      `region: ${this.config.region || "cn_top"}`,
      ""
    ].join("\n");
    fs.writeFileSync(this.runtimeYml, yml, "utf8");
  }

  pushLog(line) {
    const clean = String(line || "").replace(ANSI_RE, "").trim();
    if (!clean) return;
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    this.logs.push(`[${ts}] ${clean}`);
    if (this.logs.length > 60) this.logs.shift();
  }

  getEffectiveUrl() {
    if (this.config.preferHttps) {
      return this.httpsUrl || this.httpUrl || "";
    }
    return this.httpUrl || this.httpsUrl || "";
  }

  getPublicState() {
    const t = this.config.authtoken || "";
    const maskedToken = t.length > 10 ? `${t.slice(0, 5)}****${t.slice(-5)}` : (t ? "****" : "");
    return {
      hasBinary: this.hasBinary(),
      enabled: !!this.config.enabled,
      hasToken: Boolean(t),
      maskedToken,
      region: this.config.region || "cn_top",
      subdomain: this.config.subdomain || "",
      preferHttps: this.config.preferHttps !== false,
      status: this.status,
      httpsUrl: this.httpsUrl,
      httpUrl: this.httpUrl,
      effectiveUrl: this.getEffectiveUrl(),
      lastError: this.lastError,
      logs: this.logs.slice(-20)
    };
  }

  _recordUrl(rawUrl) {
    const clean = String(rawUrl || "").trim().replace(/\/+$/, "").replace(/\/m$/i, "");
    if (!clean) return false;
    let changed = false;
    if (/^https:\/\//i.test(clean) && clean !== this.httpsUrl) {
      this.httpsUrl = clean;
      changed = true;
    } else if (/^http:\/\//i.test(clean) && clean !== this.httpUrl) {
      this.httpUrl = clean;
      changed = true;
    }
    if (changed) {
      this.status = "connected";
      this.lastError = "";
      console.log(`[cpolar] 国内隧道已连通！公网扫码地址: ${this.getEffectiveUrl()}/m`);
      this.onUpdate();
    }
    return changed;
  }

  _parseOutputLine(rawLine) {
    const line = String(rawLine || "").replace(ANSI_RE, "").trim();
    if (!line) return;
    this.pushLog(line);

    // Extract any cpolar public URLs printed to stdout (e.g. https://xxxx.r12.cpolar.top)
    const matches = line.match(/https?:\/\/[A-Za-z0-9.-]+\.cpolar\.[a-z]+(?::\d+)?/gi);
    if (matches) {
      matches.forEach((u) => this._recordUrl(u));
      return;
    }

    // Surface clear auth / quota / region errors
    if (/authtoken|invalid|authentication failed|failed to start|error|expired|limit|not allowed/i.test(line)) {
      if (!/\[INFO\]/i.test(line)) {
        this.lastError = line;
        this.onUpdate();
      }
    }
  }

  _pollInspectorApi() {
    if (!this.proc || this.manualStop) return;
    const req = http.get("http://127.0.0.1:4040/api/tunnels", { timeout: 800 }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => {
        try {
          const data = JSON.parse(body);
          const tunnels = Array.isArray(data.tunnels) ? data.tunnels : [];
          for (const t of tunnels) {
            if (typeof t.public_url === "string" && /^https?:\/\//i.test(t.public_url)) {
              this._recordUrl(t.public_url);
            }
          }
        } catch {
          // ignore non-json
        }
      });
    });
    req.on("error", () => {});
    req.on("timeout", () => req.destroy());
  }

  updateConfig(patch = {}, restartIfEnabled = true) {
    if (typeof patch.enabled === "boolean") this.config.enabled = patch.enabled;
    if (typeof patch.authtoken === "string" && patch.authtoken.trim() && !patch.authtoken.includes("****")) {
      this.config.authtoken = patch.authtoken.trim();
    }
    if (patch.clearToken === true) this.config.authtoken = "";
    if (typeof patch.region === "string" && patch.region.trim()) {
      this.config.region = patch.region.trim();
    }
    if (typeof patch.subdomain === "string") {
      this.config.subdomain = patch.subdomain.trim();
    }
    if (typeof patch.preferHttps === "boolean") {
      this.config.preferHttps = patch.preferHttps;
    }

    this.saveConfig();

    if (restartIfEnabled) {
      if (this.config.enabled && this.config.authtoken) {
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
    if (!this.config.authtoken) {
      this.status = "idle";
      this.lastError = "请先填写 cpolar 的 Authtoken（在 cpolar 官网「验证」页获取）";
      this.onUpdate();
      return;
    }
    if (!this.hasBinary()) {
      this.status = "missing_binary";
      this.lastError = "未找到内置引擎 runtime/cpolar.exe";
      this.onUpdate();
      return;
    }

    this.stop(true);
    this.manualStop = false;
    this.status = "starting";
    this.httpsUrl = "";
    this.httpUrl = "";
    this.lastError = "";
    this._writeRuntimeYml();

    const region = this.config.region || "cn_top";
    this.pushLog(`正在启动内置 cpolar 引擎 (区域: ${region} -> 本地 ${this.localPort} 端口)...`);
    this.onUpdate();

    const args = [
      "http",
      `-config=${this.runtimeYml}`,
      `-authtoken=${this.config.authtoken}`,
      `-region=${region}`,
      "-proto=http+https",
      "-daemon=off",
      "-dashboard=off",
      "-inspect-addr=127.0.0.1:4040",
      "-log=stdout",
      "-log-level=INFO"
    ];
    if (this.config.subdomain) {
      args.push(`-subdomain=${this.config.subdomain}`);
    }
    args.push(String(this.localPort));

    const proc = spawn(this.cpolarBin, args, {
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
      this.lastError = "启动 cpolar.exe 失败: " + err.message;
      this.pushLog(this.lastError);
      this.onUpdate();
    });

    proc.on("exit", (code) => {
      // Ignore stale exit events from replaced processes
      if (this.proc !== proc) return;
      this.proc = null;
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      if (this.manualStop) return;

      this.status = "error";
      if (!this.lastError) {
        this.lastError = `cpolar 进程退出 (code=${code})，5 秒后自动重连...`;
      }
      this.pushLog(`cpolar 连接断开 (code=${code})，5 秒后自动重连...`);
      this.onUpdate();

      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (!this.manualStop && this.config.enabled) {
          this.start();
        }
      }, 5000);
    });

    // Poll cpolar's local 4040 inspector API immediately & regularly to guarantee instant URL detection
    clearInterval(this.pollTimer);
    setTimeout(() => this._pollInspectorApi(), 1000);
    this.pollTimer = setInterval(() => this._pollInspectorApi(), 2000);
  }

  restart() {
    this.stop(true);
    this.start();
  }

  stop(silent = false) {
    this.manualStop = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    this.httpsUrl = "";
    this.httpUrl = "";
    if (!silent) {
      this.status = "idle";
      this.pushLog("已停止 cpolar 引擎");
      this.onUpdate();
    }
  }
}

module.exports = { CpolarManager };

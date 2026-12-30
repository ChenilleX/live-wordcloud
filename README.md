# Live WordCloud · 现场实时互动大屏与关键词词云系统

![Version](https://img.shields.io/badge/Version-v1.2.0-0ea5e9)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.0-339933?logo=nodedotjs&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-38bdf8)
![Built with AI](https://img.shields.io/badge/Built%20with-AI-a855f7)
![License](https://img.shields.io/badge/License-MIT-6366f1)

一款 **零外部依赖（Zero Dependencies）**、纯 Node.js 原生构建的现场演讲 / 课堂 / 沙龙 / 年会大屏互动系统。

观众手机扫码发送一句话，实时以 **3D 旋转球体星河 / 2D 平面星河（清爽无卡片纯彩字）/ 防重叠弹幕流 / 实时生长词云** 呈现在暗夜科技风投影大屏上；互动收尾一键触发 **粒子汇聚动效**，基于 `Intl.Segmenter` 自动中文分词生成高清关键词词云，支持点击热词弹窗查看原句与一键导出 **4K 超清 PNG 词云图**。

---

## 效果预览

### 1. 纯净投影大屏（3D 旋转球体星河 ⇄ 粒子汇聚关键词词云）

| 实时收集阶段 · 3D 旋转球体星河（无卡片纯彩字） | 互动收尾阶段 · 中文关键词词云（支持原句钻取与 4K 导出） |
| :---: | :---: |
| ![3D旋转球体星河](docs/images/screen-sphere-3d.jpg) | ![关键词词云效果](docs/images/screen-wordcloud.jpg) |

### 2. 管理员后台（Bento 暗夜控制台）

![管理员后台](docs/images/admin-console.jpg)

### 3. 移动端体验（观众极速扫码页 & 主持人手机遥控端）

| 观众扫码提交页 (`/m`) | 主持人手机遥控端 (`/remote`) |
| :---: | :---: |
| <img src="docs/images/mobile-submit.jpg" alt="观众扫码提交页" width="265" /> | <img src="docs/images/mobile-remote.jpg" alt="主持人手机遥控端" width="265" /> |

---

## 核心特性

- **零外部依赖 · 开箱即用**：不依赖任何 npm 包、数据库或构建工具，纯 Node.js (>= 18) 原生模块即可运行；内置纯 JS 实现的 ISO/IEC 18004 二维码 SVG 引擎与中文分词词频算法。
- **Obsidian Stage 暗夜设计体系**：
  - 全站 4 个界面统一采用 OLED 高对比暗夜配色与语义化 Design Tokens，彻底告别 Emoji 图标，全面采用统一描边的内联矢量 SVG 图标体系。
  - 支持原生 `<dialog>` 热词钻取弹窗、自定义胶囊切换开关、分段控制条、实时主题色点预览与完整键盘焦点可访问性 (`:focus-visible`)。
- **纯净投影大屏 (`/screen`) & 60fps 渲染优化**：
  - 专为投屏打磨，画面隐藏所有敏感后台按钮与冗余角标，仅保留静止自动隐藏的全屏按钮与讲台隐形快捷键。
  - **3D 旋转球体星河 / 2D 平面星河无缝形变**：采用黄金角斐波那契球面分布 + 球面邻域避撞配色（杜绝同色纵列）+ 鼠标拖拽惯性旋转；采用离屏高分文字纹理缓存（Sprite Cache）与静态背景缓存，彻底消除每帧 `shadowBlur` 卡顿，二维码放缩纯 GPU 合成零掉帧。
  - **科技弹幕流 & 实时生长词云**：弹幕采用同轨道匀速 + 自动避让排布，零重叠覆盖；内置四套高对比配色（赛博青紫 / 鎏金盛典 / 极光霓虹 / 青春活力）。
  - **粒子汇聚词云 & 4K PNG 导出**：结束收集后文字粒子汇聚绽放成中文关键词词云，点击热词可弹窗查看对应原句并高亮关键词，一键保存 **3840×2160 4K PNG**。
- **手机遥控端 (`/remote`)**：
  - 后台自动生成带独立安全口令（`?k=xxxx`）的专属二维码，演讲者/主持人手机扫码即可在台下远程放缩大屏二维码、切换 2D/3D 球体星河、更换配色主题、审核留言、启动暖场投放、生成词云并远程触发保存 4K 图。
- **防冷场 · 预设消息定时随机投放**：
  - 支持提前配置暖场消息池并设定起止秒数（如 `0s ~ 60s`），启动后系统会在区间内以随机时间间隔将全部消息自然分散推送到大屏。
- **百人并发手机扫码优化 (`/m`)**：
  - 单页静态 HTML 开启 gzip 后仅 ~5.7 KB，服务端首屏直出内联配置（单次请求即渲染），内置提交自动重试与 IME 安全提交，轻松应对百人同时扫码峰值。
- **内置可选双穿透引擎（cpolar / SakuraFrp）**：
  - 局域网默认直连可用；跨网 4G/5G 扫码可在后台托管 `cpolar`（推荐，国内 HTTPS 直连）或 `SakuraFrp`，亦可填写任意反向代理 / 穿透域名。
- **安全审核与崩溃留档**：
  - 支持「先审后上屏」、敏感词自动拦截、单设备条数/字数限流；会话原子落盘至 `data/session.json`，清空开场前自动归档，支持一键导出 UTF-8 CSV。

---

## 快速开始

### 环境要求
- **Node.js >= 18.0.0**（推荐 Node.js 20 / 22 LTS，完整内置 `Intl.Segmenter('zh-CN')` 中文分词）

### 启动方式

```bash
# 克隆仓库后直接启动（无需 npm install！）
npm start
```

Windows 用户也可以直接双击根目录下的 **`start.bat`**。

启动后浏览器会自动打开以下页面（默认端口 `3888`，可通过环境变量 `PORT` 自定义）：

| 页面 | 地址 | 用途 |
| :--- | :--- | :--- |
| **管理员后台** | `http://localhost:3888/admin` | 标题/视觉/2D与3D球体切换、暖场消息池、手机遥控二维码、留言审核与穿透配置 |
| **纯净投影大屏** | `http://localhost:3888/screen` | 拖入投影仪/副屏按 `F11` 全屏展示 |
| **手机遥控端** | 扫描后台专属二维码 (`/remote?k=...`) | 手机远程控屏（非本机访问需安全口令鉴权） |
| **观众扫码页** | 扫描大屏左下角二维码 (`/m`) | 观众手机填写并提交留言 |

---

## 公网访问配置（跨网 4G/5G 扫码）

默认情况下大屏二维码指向本机局域网 IP（同 Wi-Fi 可直接扫码）。若需支持现场观众使用 4G/5G 流量扫码，任选以下三种方式之一：

1. **方式一：内置 cpolar 极点云（推荐，国内 HTTPS 直连）**
   - 前往官网下载 `cpolar.exe` 放入 `runtime/` 目录（详见 [runtime/README.md](runtime/README.md)）；
   - 在管理员后台第 2 栏填入 `Authtoken`，选择 `cn_top` 区域启动，大屏二维码与遥控二维码会自动切换为公网 HTTPS 链接。
2. **方式二：内置 SakuraFrp 樱花穿透**
   - 下载官方 `frpc.exe` 放入 `runtime/` 目录，在后台填入 Token 与隧道 ID 启动即可。
3. **方式三：任意外部穿透 / 反向代理**
   - 用 Nginx、Cloudflare Tunnel、ngrok 等将公网域名转发至 `http://127.0.0.1:3888`，在后台「备用：手动填写其他公网网址」填入并应用即可。

> **安全提示**：`cpolar.config.json`、`sakura.config.json` 与 `data/` 均已写入 `.gitignore`，请勿将含个人密钥的配置提交到公开仓库。模板见 `cpolar.config.example.json` 和 `sakura.config.example.json`。

---

## 大屏讲台键盘快捷键

以下快捷键在大屏界面中完全隐藏，仅供讲台操作者使用：

| 按键 | 功能 |
| :--- | :--- |
| `F` / `F11` | 进入 / 退出全屏投影 |
| `Q` | 放大 / 缩小大屏扫码二维码 |
| `G` | 在星河词图模式下切换「3D 旋转球体」⇄「2D 平面星河」 |
| `Enter` | 切换「实时收集阶段」⇄「粒子汇聚生成关键词词云」 |
| `S` | 一键导出 4K (3840×2160) 超清词云 PNG 图片 |
| `Esc` | 关闭关键词原句弹窗 / 缩小二维码 |

---

## 并发压力测试

内置零依赖压测脚本 `stress-test.js`，活动前可实测公网穿透链路与承载能力：

```bash
# 模拟 60 位观众在 5 秒内陆续扫码并提交留言
node stress-test.js http://127.0.0.1:3888/m 60 5

# 测试公网穿透链接
node stress-test.js https://your-tunnel-domain.example/m 60 5
```

---

## 目录结构

```text
live-wordcloud/
├── server.js                    # 核心 HTTP + SSE 实时服务、权限校验、暖场定时调度器
├── launcher.js                  # 跨平台一键启动器（防重复启动并自动拉起浏览器）
├── start.bat                    # Windows 双击启动脚本（自动优先调用 portable runtime）
├── stress-test.js               # 模拟多手机并发扫码提交压力测试工具
├── lib/
│   ├── qrcode.js                # 零依赖 ISO/IEC 18004 二维码 SVG 生成器
│   ├── nlp.js                   # 基于 Intl.Segmenter 的中文分词、停用词与敏感词过滤
│   ├── cpolar.js                # 内置 cpolar 穿透进程管理器
│   └── sakura.js                # 内置 SakuraFrp 穿透进程管理器
├── public/
│   ├── screen.html              # 纯净投影大屏（3D 球体星河、无卡片纯彩字、60fps 精灵缓存、4K 导出）
│   ├── admin.html               # 电脑端管理员后台（Bento 控制台）
│   ├── remote.html              # 手机遥控端（带口令保护与色板预览）
│   └── m.html                   # 观众极速扫码提交页（SSR 内联配置 + 自动重试）
├── docs/
│   └── images/                  # README 效果预览截图（完全脱敏演示数据）
├── runtime/                     # 可选：存放 Windows 便携二进制（node.exe 等）
├── cpolar.config.example.json   # cpolar 配置模板
├── sakura.config.example.json   # SakuraFrp 配置模板
├── package.json
└── LICENSE                      # MIT License
```

---

## Contributors · 贡献者

本项目采用人机协作（**Built with AI**）模式共同完成，欢迎提交 Issue 或 PR 一起打磨：

- **[@ChenilleX](https://github.com/ChenilleX)** — 项目发起人、产品创意与现场体验设计、实测调优
- **Antigravity (Google DeepMind)** — AI 协作开发（零依赖服务端架构、Canvas 3D 球体与词云渲染引擎、Obsidian Stage UI 升级与 60fps 性能优化）

---

## 开源协议与免责声明

本项目基于 [MIT License](LICENSE) 开源，欢迎自由使用、二次开发或提交 PR！

> **第三方工具声明**：本项目仅提供与 `cpolar`、`SakuraFrp` 等外部穿透客户端的命令行对接能力，**不包含也不分发**任何第三方可执行文件；相关软件的著作权与商标均归各自官方所有，请用户自行前往官网下载并遵守其服务条款。

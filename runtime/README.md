# Optional Portable Windows Runtime Directory

默认情况下，只要本机已安装 Node.js (>= 18)，运行 `npm start` 或双击 `start.bat` 即可启动本系统，无需在此目录放置任何文件。

如果你希望将本项目制作成 **“U 盘绿色便携版”**（在没有安装 Node.js 且无管理员权限的讲台 Windows 电脑上双击即用），可以将以下官方可执行文件放入本 `runtime/` 目录（`.gitignore` 已默认忽略 `*.exe`，不会被提交到 Git 仓库）：

| 文件名 | 用途 | 官方获取方式 |
| :--- | :--- | :--- |
| `node.exe` | 免安装便携 Node.js 运行时 | 从 [nodejs.org](https://nodejs.org/) 下载 Windows Binary (`.zip`) 解压取出 |
| `cpolar.exe` | 内置国内 HTTPS 公网穿透（推荐） | 从 [cpolar.com](https://www.cpolar.com/) 下载 Windows 版取出 |
| `frpc.exe` | 内置樱花穿透引擎（备选） | 从 [natfrp.com](https://www.natfrp.com/) 下载官方 frpc 客户端 |

放置后，`start.bat` 会优先使用 `runtime\node.exe` 启动，并在管理员后台一键托管 `cpolar.exe` / `frpc.exe`。

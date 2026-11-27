# VOXEL STRIKE 像素突击 (v2.1)

纯前端 WebGL 3D 像素风 FPS / TPS 射击游戏，支持 FPV 无人机深度改装与 WebSocket / WebRTC 联机对战。

## 主要特性

- **双视角与多种模式**：支持第一人称 (FPS) / 第三人称 (TPS) 切换与 FPV 无人机驾驶模式
- **8 张 3D 战术地图**：`sandstorm`、`skyline`、`cargo`、`canyon`、`arctic`、`cyber`、`temple`、`carrier`
- **FPV 无人机改装库**：自定义装甲、速度、火力与机动配置
- **多种联机方式**：本地单机 / Bot 对战、WebSocket 房间中继服务器、WebRTC P2P 直连
- **零依赖 WebSocket 中继服**：内置 RFC 6455 零依赖 Node.js 服务端 [`server/ws-server.js`](server/ws-server.js)

## 项目结构

```text
.
├── index.html                # 模块化主入口
├── styles.css                # 界面与 HUD 样式
├── src/
│   ├── game.js               # 核心游戏逻辑
│   ├── renderer.js           # WebGL 3D 渲染器
│   ├── maps.js               # 8 张 3D 像素战术地图定义
│   ├── weapons.js            # 武器系统
│   ├── network.js            # WebSocket / WebRTC 联机模块
│   ├── audio.js              # 音频合成与音效
│   └── math.js               # 3D 数学工具库
├── server/
│   └── ws-server.js          # 零依赖 WebSocket 联机中继服务器
└── voxel_strike_v2.1.html    # 单文件离线独立版（双击即可打开）
```

## 快速开始

### 方式一：模块化源码运行（推荐）

由于使用了 ES Modules，请通过本地静态服务器打开：

```bash
# Python 3
python3 -m http.server 8080

# 或 Node.js
npx serve .
```

然后在浏览器访问 `http://localhost:8080`。

### 方式二：单文件直接运行

直接用浏览器打开 [`voxel_strike_v2.1.html`](voxel_strike_v2.1.html) 即可游玩。

### 启动 WebSocket 联机服务器（可选）

```bash
node server/ws-server.js 8765
```

默认监听端口 `8765`（可通过命令行参数或环境变量 `PORT` 指定）。

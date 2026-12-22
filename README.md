# NDS 第四世代汉化补丁 · 一键向导

纯静态网页向导：在浏览器本地为《宝可梦 钻石 / 珍珠 / 白金 / 心金 / 魂银》（NDS 日版）打简体中文汉化补丁。ROM 全程不离开你的设备，不上传、不联网。

## 功能

- **三步向导**：选择 ROM → 配置补丁 → 生成并下载。
- **自动识别**：读取 ROM 头的 Game Code，自动匹配对应游戏（ADAJ / APAJ / CPUJ / IPKJ / IPGJ）。
- **源校验**：对照补丁白名单校验源 ROM，支持日版原版与 2.0.0+ 汉化修正版。
- **历史版本**：内置上游 v2.0.0 至最新版的全部补丁，可在第 2 步自由切换；新增版本由 GitHub Actions 自动同步。
- **日文名补丁**：可选项，在主补丁之上叠加日文宝可梦名字（部分早期版本未提供）。
- **输出校验**：显示生成 ROM 的 MD5 / CRC32；未叠加日文名补丁时与对应版本的官方基准值比对。
- **本地处理**：读取、校验、打补丁全部在 Web Worker 中完成，不卡界面。
- **界面**：新粗野主义风格，支持深色模式与响应式布局。

## 部署到 GitHub Pages（全云端，无需本地电脑）

1. 新建仓库，名为 `Pokemon-Gen4-Chinese-Web`，勾选初始化 README。
2. 把本项目**源码文件**上传到仓库根目录（网页拖文件夹即可）：`index.html`、`package*.json`、`tsconfig.json`、`vite.config.ts`、`README.md`、`patches.js`、`src/`、`.github/`、`tools/`、`public/favicon.svg`。
   **不要上传** `node_modules/`、`dist/`、`public/patches/`、`.git`、任何 `.zip` —— 补丁文件由工作流在云端下载。
3. 仓库 Settings → Pages → Source 选 **GitHub Actions**。
4. 进入 Actions 标签，手动运行一次 **「同步上游汉化补丁」** 工作流。它会在云端拉取全部历史补丁（约 151 MB）、生成版本清单并提交，随后自动触发 **「部署到 GitHub Pages」**。
5. 完成后访问 `https://<用户名>.github.io/Pokemon-Gen4-Chinese-Web/`。

此后完全自动：每日 UTC 03:00 检查上游发布，发现新版本就拉取、更新清单、重新构建并部署。源码改动推送到 `main` 也会自动重新部署。

> 部署到子路径依赖 `deploy.yml` 中的 `BASE_PATH`（已按仓库名设置）；`index.html` 使用相对路径引用资源。

## 参考项目

- 汉化补丁上游：[Xzonn/PokemonChineseTranslationRevise](https://github.com/Xzonn/PokemonChineseTranslationRevise)
- 打补丁引擎：[Xzonn/nitro-patcher](https://github.com/Xzonn/nitro-patcher)
- 官方在线补丁器：[Xzonn/NitroPatcher](https://xzonn.github.io/NitroPatcher/)

本网页仅为本地应用补丁的工具，不含任何 ROM。汉化补丁版权归上游作者所有（CC BY-NC-SA 3.0），构建代码 GPLv3。

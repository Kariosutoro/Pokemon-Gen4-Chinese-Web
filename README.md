# NDS 第四世代汉化补丁 · 一键向导

纯静态网页向导：在浏览器本地为《宝可梦 钻石 / 珍珠 / 白金 / 心金 / 魂银》（NDS 日版）打简体中文汉化补丁。

## 在线使用与补丁来源

- **在线使用**：[https://kariosutoro.github.io/Pokemon-Gen4-Chinese-Web/)](https://kariosutoro.github.io/Pokemon-Gen4-Chinese-Web)，打开即可在浏览器本地打补丁。
- **补丁发布页**：[上游 Releases](https://github.com/Xzonn/PokemonChineseTranslationRevise/releases) —— 汉化补丁由上游作者在此发布，可按版本下载原始 `.xzp` 补丁包。
- **本项目内置补丁**：随网页分发，覆盖上游 v2.0.0 至最新版（5 个游戏的主补丁 + 日文名补丁），由 GitHub Actions 每日自动同步，无需手动下载。

## 功能

- **三步向导**：选择 ROM → 配置补丁 → 生成并下载。
- **自动识别**：读取 ROM 头的 Game Code，自动匹配对应游戏（ADAJ / APAJ / CPUJ / IPKJ / IPGJ）。
- **源校验**：对照补丁白名单校验源 ROM，支持日版原版与 2.0.0+ 汉化修正版。
- **历史版本**：内置上游 v2.0.0 至最新版的全部补丁，可在第 2 步自由切换；新增版本由 GitHub Actions 自动同步。
- **日文名补丁**：可选项，在主补丁之上叠加日文宝可梦名字（部分早期版本未提供）。
- **输出校验**：显示生成 ROM 的 MD5 / CRC32；未叠加日文名补丁时与对应版本的官方基准值比对。
- **本地处理**：读取、校验、打补丁全部在 Web Worker 中完成，不卡界面。
- **界面**：新粗野主义风格，支持深色模式与响应式布局。

## 参考项目

- 汉化补丁上游：[Xzonn/PokemonChineseTranslationRevise](https://github.com/Xzonn/PokemonChineseTranslationRevise)
- 打补丁引擎：[Xzonn/nitro-patcher](https://github.com/Xzonn/nitro-patcher)
- 官方在线补丁器：[Xzonn/NitroPatcher](https://xzonn.github.io/NitroPatcher/)

本网页仅为本地应用补丁的工具，不含任何 ROM。汉化补丁版权归上游作者所有（CC BY-NC-SA 3.0），构建代码 GPLv3。

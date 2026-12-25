# 星弥桌宠 · Hoshimi Pet

独立解耦的 Antigravity 桌面宠物插件（零 npm 依赖，通过本地 MCP + Loopback CDP 注入运行，不修改 `app.asar`），已内置 `gemini`（原版星弥）与 `gemini-magician`（魔术师星弥）两套立绘及 SVG 周边动效，**开箱即用**。

## 主要特性

- **双皮肤开箱即用**：内置 `assets/characters/gemini`（默认修长 `idle-3`/`idle-2` 待机）与 `assets/characters/gemini-magician`（带 ~220ms 待机眨眼）及 `assets/effects.js` 内联 SVG 动效；也支持通过环境变量自定义外部路径。
- **实时状态与多任务动画**：自动同步本地 CrossPet Hook 状态（`gemini@antigravity-state.json`、`gemini-state.json` 及 `*-sessions.json`）与会话压缩记录；未安装 CrossPet 时依然可依托 DOM 停止按钮兜底与完整待机/漫游/互动动画运行。支持单任务周边 SVG 动效（思考云、`$ npm test` 小终端、胜利星光等）及多任务 `busy` / `swamped` 左右切帧与两侧自动裁剪 SVG 道具卡。
- **物理与交互**：支持默认底部停靠、反重力起飞→悬停→缓降自由漫游、鼠标拖拽拎起（松手缓降、贴左右边窥视、吸附输入栏上方）、点击摸摸头、右键快捷菜单与 `Alt+Shift+P` 快捷开关。
- **高清渲染**：优先使用原生 `<img>`（`data:` / `blob:`），在宿主 CSP 限制时回退到 1:1 物理像素预乘 Alpha Lanczos-3 `<canvas>`。
- **原生设置集成**：在 Antigravity 的 **Settings → Appearance** 底部自然挂载桌宠卡片（开关、64–220px 大小、皮肤、自由漫游、动画间隔 15–180s），也提供 MCP 工具 `hoshimi_pet_config`。

## 运行前提与环境变量

1. **启用远程调试端口**：启动 Antigravity 时需带 `--remote-debugging-port=0`（供插件读取 `DevToolsActivePort` 注入前端组件）。
2. **可选环境变量**（默认自动读取插件内置 `assets/` 目录，无需手动配置）：
   - `HOSHIMI_PET_ASSETS_DIR`：覆盖角色立绘目录（需包含 `gemini/` 或 `gemini-magician/`）
   - `HOSHIMI_PET_EFFECTS_FILE`：覆盖 `effects.js` 路径
   - `HOSHIMI_PET_SETTINGS_FILE`：覆盖设置文件路径（默认 `data/settings.json`）

## 运行测试

```bash
node --test tests/hoshimi-pet.test.mjs
```

## 参考出处与许可

- 本插件内置的 `assets/effects.js` 以及交互状态机、多任务切换与周边动效设计参考并复用了开源项目 **[CrossPet](https://github.com/lokicorvus/crosspet)**（`lokicorvus` and CrossPet contributors，**MIT License**）。
- 本插件内置的 `assets/characters/gemini/` 与 `assets/characters/gemini-magician/` 立绘来源于 **[CrossPet](https://github.com/lokicorvus/crosspet)**，采用 **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)** 协议（非商业性使用、须署名、相同方式共享），原协议全文保留于 [`assets/characters/LICENSE.md`](assets/characters/LICENSE.md)。

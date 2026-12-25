# Hoshimi Antigravity Suite

Google Antigravity 个人定制插件集合，将**星弥星空主题**与**独立星弥桌宠**收敛在同一个仓库中进行版本管理；安装到 Antigravity 后两者仍是完全解耦的独立插件，可分别启用、更新或卸载，**下载即开箱可用**。

## 仓库结构

```text
hoshimi-antigravity/
├── plugins/
│   ├── gemini-constructivism/      # 星弥蓝紫星空暗色主题插件
│   └── hoshimi-pet/                # 独立星弥桌宠插件（MCP + CDP，零 npm 依赖，已内置立绘与动效）
├── scripts/
│   └── sync-plugins.ps1            # 一键同步到 ~/.gemini/config/plugins/（保留本地个人设置）
├── THIRD_PARTY_LICENSES.md         # 第三方开源许可与详细参考出处
├── .gitignore
└── README.md
```

## 快速安装 / 同步到 Antigravity（Windows）

```powershell
# 同步全部两个插件（自动保留本地 hoshimi-pet/data/settings.json）
powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugins.ps1

# 或只同步单个插件
powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugins.ps1 -Plugin gemini-constructivism
powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugins.ps1 -Plugin hoshimi-pet

# 先预览将要同步的文件（不实际写入）
powershell -ExecutionPolicy Bypass -File .\scripts\sync-plugins.ps1 -WhatIf
```

同步完成后：
- **主题插件（`gemini-constructivism`）**：在 Antigravity 的 **Settings → Appearance → Preset** 中选择 **Gemini Constructivism**（若之前已启用同名主题，可先切一次 `Default` 再切回以刷新缓存）。
- **桌宠插件（`hoshimi-pet`）**：确保 Antigravity 启动参数包含 `--remote-debugging-port=0`；首次启用或更新后端文件后，在 Antigravity 插件页关闭再开启一次 **星弥桌宠 · Hoshimi Pet** 即可生效。

## 本地验收测试

```powershell
node --test .\plugins\hoshimi-pet\tests\hoshimi-pet.test.mjs
```

## 参考出处与致谢

本项目在开发与定制过程中参考并复用了以下优秀开源项目与社区设定，特此致谢：

| 项目 / 来源 | 使用范围 | 许可协议 / 版权说明 |
|---|---|---|
| **[CrossPet](https://github.com/lokicorvus/crosspet)**（`lokicorvus` and CrossPet contributors） | 1. 桌宠交互设计、状态超时窗口、多任务切换节奏与 `web/effects.js` 内联 SVG 动效<br>2. `gemini` 与 `gemini-magician` 两套角色立绘（已随插件内置，开箱即用） | 代码（含 `effects.js`）：**MIT License**<br>角色立绘（`assets/characters/`）：**CC BY-NC-SA 4.0**（非商业、须署名、相同方式共享，详见 [`plugins/hoshimi-pet/assets/characters/LICENSE.md`](plugins/hoshimi-pet/assets/characters/LICENSE.md)） |
| **`gemini-constructivism-theme`**（Antigravity 原主题包） | 主题结构与主页/聊天壁纸中的 Gemini 娘人物构图基础（本仓库替换了蓝紫星空背景并重调了 UI 配色） | 原人物立绘版权归原作者所有，仅作个人/同人非商业展示 |
| **社区 Gemini 娘角色设定** | 蓝紫长发、猫耳、粉金异色瞳、四芒星发饰与星空配色灵感（参考三视图：`https://aigengtu.com/public/assets/characters/turnarounds/gemini.webp`） | 社区非官方同人设定；`Gemini` / `Antigravity` 等商标归 Google 所有 |

完整许可文本与第三方声明请查阅 [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)。如相关原作者对素材使用方式有任何异议，欢迎通过 Issue 联系，我们会第一时间修改或移除。

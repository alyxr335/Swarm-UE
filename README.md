# Swarm-UE

本仓库是 SwarmCC 的可编辑源工程，使用 `SwarmCCGimbal.uproject` 打开。仓库不含独立运行包。运行演示请使用单独交付包根目录的 Start-Demo.cmd。这里是 UE 5.8.4 源工程，仅修改/重新编译时需要 UE 与 C++ 工具链。

开发与重新打包见 [开发与重新打包](tools/distribution/docs/开发与重新打包.md)；详细功能和限制见 docs/使用指南.md 与 docs/技术方案3-功能覆盖核对.md。

地形原始输入保存在 SourceData/terrain，资源和网页全部随包。编译前建议将本目录放在 D:/Swarm-UE 等短英文路径。

## SwarmCC Lab 双屏研究原型

场景交接请看[三步接入与字段说明](docs/场景接入.md)。可以在「导入方案」中同时选择 [场景样例](docs/scenario.json) 和 [实验参数样例](docs/study-preset.json)，验证平面预览、记录复盘与同题 A/B 对照。此接口不修改 UE 场景。

双击 [Start-Study.cmd](Start-Study.cmd) 启动本机实验页。使用已有的 Node.js 18+，无需 npm 安装。服务仅监听 `127.0.0.1:8776`，保持终端打开，结束后按 Ctrl+C。也可直接打开 [Web/study.html](Web/study.html) 做离线脚本实验。查看[图文开发日志与操作说明](docs/SwarmCC-Lab.html)。

- 在「场景设置」选择任务、5–7 架、题组、时限与 A/B 版。保存方案覆盖浏览器里的一个常用槽位，导出 JSON 可保存多份。分离上屏需浏览器允许弹窗。按数字选机，回车提交。下屏网页隐藏时自动暂停。
- 实验记录按浏览器和来源隔离。文件打开、8776 端口和 UE 同源服务的记录互不共享。结束一轮后及时导出 JSON 和 CSV。不要在参与者之间开放历史记录。受试视图只隐藏设置，没有身份认证。未结束的轮次在关闭页面后无法恢复。
- 原独立包另行启动后，在 8776 页面选择「UE 观察」。服务只代理本机 8765 的状态和主相机 GET。UE 模式不出题，不修改原场景。脚本任务不依赖 UE，也不生成 UE 飞行轨迹。源工程重新打包后可从原工作台的「双屏实验」进入，旧独立包仍使用原网页。
- 运行 `node --test Web/*.test.cjs`。有 Chrome 与 Playwright 时，关闭占用 8776 的实验服务，再运行 `node tests/study-browser.cjs`。可加 `--ue` 检查已启动的 96 机独立包。仅在更新日志配图时加 `--screenshots`，该参数会刷新对应实验截图。

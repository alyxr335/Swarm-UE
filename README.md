# Swarm-UE

本仓库是 SwarmCC 的可编辑源工程，使用 `SwarmCCGimbal.uproject` 打开。仓库不含独立运行包。运行演示请使用单独交付包根目录的 Start-Demo.cmd。这里是 UE 5.8.4 源工程，仅修改/重新编译时需要 UE 与 C++ 工具链。

开发与重新打包见 [开发与重新打包](tools/distribution/docs/开发与重新打包.md)；详细功能和限制见 docs/使用指南.md 与 docs/技术方案3-功能覆盖核对.md。

地形原始输入保存在 SourceData/terrain，资源和网页全部随包。编译前建议将本目录放在 D:/Swarm-UE 等短英文路径。

## UE 双屏操作实验

双击 [Start-Station.cmd](Start-Station.cmd)，启动或复用本机的 UE 独立包并打开操作台。首次启动默认跟随 1 号机，底部勾选前 6 架。点击卡片更换上屏焦点，勾选改变任务成员。使用「开始巡检」预览并确认，用「逐机回执」查看结果。[图文操作说明](docs/Station-Lab.html)

- 启动器默认在工程的同级目录查找原版两层同名的独立包。如位置不同，传入 `Start-Station.cmd -PackageRoot "包含 Start-Demo.ps1 的目录"`。使用 `-NoArrange` 跳过窗口排列，使用 `-SyncOnly` 仅更新网页。启动器只同步本项目的 station 和 study 文件到运行版 Web 目录，记录文件哈希，检测到手工修改时停止覆盖。旧版首页仍然保留。
- 操作页仅从 UE 同源的 [本机入口](http://127.0.0.1:8765/station.html) 连接。现有接口见 [PROTOCOL.md](PROTOCOL.md)，无需另启 Node 服务或安装 UE 编辑器。主次监看需要允许弹窗，原生实时视频在 UE。原场景的 96 架和预置故障仍在，5–7 架指操作范围。双屏操作记录、脚本题目记录和 UE 回执各自独立。
- 「开始记录」清空本轮人工标记。「结束记录」保存到本浏览器，可导出 JSON 和事件 CSV。关页前请结束并导出，退出网页不会停止 UE 仿真。不同端口的历史记录独立。
- 测试使用 `node --test Web/*.test.cjs`。仅在独立空闲 UE 测试会话下运行 `node tests/station-browser.cjs --idle-demo`，需要 Chrome 和 Playwright，涉及实际本地仿真移动及返航，UE 会话会留下测试记录。

## SwarmCC Lab 双屏研究原型

场景交接请看[三步接入与字段说明](docs/场景接入.md)。可以在「导入方案」中同时选择 [场景样例](docs/scenario.json) 和 [实验参数样例](docs/study-preset.json)，验证平面预览、记录复盘与同题 A/B 对照。此接口不修改 UE 场景。

双击 [Start-Study.cmd](Start-Study.cmd) 启动本机实验页。使用已有的 Node.js 18+，无需 npm 安装。服务仅监听 `127.0.0.1:8776`，保持终端打开，结束后按 Ctrl+C。也可直接打开 [Web/study.html](Web/study.html) 做离线脚本实验。查看[图文开发日志与操作说明](docs/SwarmCC-Lab.html)。

- 在「场景设置」选择任务、5–7 架、题组、时限与 A/B 版。保存方案覆盖浏览器里的一个常用槽位，导出 JSON 可保存多份。分离上屏需浏览器允许弹窗。按数字选机，回车提交。下屏网页隐藏时自动暂停。
- 实验记录按浏览器和来源隔离。文件打开、8776 端口和 UE 同源服务的记录互不共享。结束一轮后及时导出 JSON 和 CSV。不要在参与者之间开放历史记录。受试视图只隐藏设置，没有身份认证。未结束的轮次在关闭页面后无法恢复。
- 原独立包另行启动后，在 8776 页面选择「UE 观察」。服务只代理本机 8765 的状态和主相机 GET。UE 模式不出题，不修改原场景。脚本任务不依赖 UE，也不生成 UE 飞行轨迹。源工程重新打包后可从原工作台的「双屏实验」进入，旧独立包仍使用原网页。
- 运行 `node --test Web/*.test.cjs`。有 Chrome 与 Playwright 时，关闭占用 8776 的实验服务，再运行 `node tests/study-browser.cjs`。可加 `--ue` 检查已启动的 96 机独立包。仅在更新日志配图时加 `--screenshots`，该参数会刷新对应实验截图。

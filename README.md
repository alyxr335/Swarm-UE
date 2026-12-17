# Swarm-UE

本仓库是 SwarmCC 的可编辑源工程，使用 `SwarmCCGimbal.uproject` 打开。仓库不含独立运行包。运行演示请使用单独交付包根目录的 Start-Demo.cmd。这里是 UE 5.8.4 源工程，仅修改/重新编译时需要 UE 与 C++ 工具链。

开发与重新打包见 [开发与重新打包](tools/distribution/docs/开发与重新打包.md)；详细功能和限制见 docs/使用指南.md 与 docs/技术方案3-功能覆盖核对.md。

地形原始输入保存在 SourceData/terrain，资源和网页全部随包。编译前建议将本目录放在 D:/Swarm-UE 等短英文路径。

## UE 双屏操作实验

### 协作版工作日志

| 版本 | 主要改动 | 对照基线 |
| --- | --- | --- |
| [07 · 看谁、选谁、谁在飞](docs/07-station-layout.md) | 三页布局、告警定位、草稿切换、[15 分钟操作路书](docs/Station-Quick-Tour.html) | `b4295d4` |
| [06 · 双击选中了哪些飞机](docs/06-nearby.md) | 选区范围反馈与比例尺 | `d9937c0` |
| [05 · 轮盘选机与状态颜色](docs/05-station-wheel.md) | 5–7 架选机、任务轮盘、分级告警、并行进度同屏 | `1333a4c` |
| [04 · 批量编排与监看](docs/04-station-capacity.md) | A/B 版操作对照与原始试验范围 | `71d95e0` |

在 GitHub 上点击版本标题即可查看图文。最新操作台使用 [Start-Station.cmd](Start-Station.cmd)，按 Q 打开轮盘。在「实验设置」里可切换机型来源。默认保留 UE 回传类型，混合演练只改变下屏标签。

### 本轮 A/B 对照 · 熟练操作容量

双击 [Start-Control.cmd](Start-Control.cmd) 运行 A 版（基线 `71d95e0`），双击 [Start-Station.cmd](Start-Station.cmd) 运行 B 版。两版隔离网页草稿与记录，共享本机 UE 进程。请按顺序使用，正式对照时每轮取相同初始场景、空草稿和参与机组，避免同时操作。详见 [04 · 从两架到二十架](docs/Station-Capacity.html)。

在 B 版「航线规划」画完两个点，点另一架可直接换线。进「任务图」选批量编排，核对派发时自动保存至 UE，确认后执行。运行时从底栏暂停、继续或终止整图。实验设置增加 10、15、20 架，底栏按 5 架翻页，任务监看每组最多 4 路。参与机数不等于人能可靠控制的机数。

Windows 默认双屏启动时，2、3 路任务尝试用桌面合成显示原生画面的对应区域。点击该区域可退回 UE 原生画面。仅打开网页、禁用排列或合成不可用时仍可用原生四路与聚焦。B 版默认派发使用机载或多路监看。三维跟随的航线带隐藏逻辑需重新编译 UE 源码才会生效，旧独立包保留原显示。

回归请先运行 `node --test Web/*.test.cjs`。专用空闲仿真中，已配好 Playwright 与 Chrome 时可依次执行 `node tests/station-capacity.cjs --idle-demo` 和 `node tests/station-scale.cjs --idle-demo`。这两项会在本机实际派发虚拟任务，附加 `--screenshots` 会更新报告截图。

### 基线操作与启动参数

双击 [Start-Control.cmd](Start-Control.cmd)，启动或复用本机的 UE 独立包并打开对照操作台。新会话默认跟随 1 号机，底部勾选前 6 架。点击卡片更换上屏焦点，勾选改变候选成员。原「开始巡检」现叫「固定巡检」，用「逐机回执」查看结果。[固定巡检说明](docs/Station-Lab.html)

自定义任务见 [图文开发日志 03 · 两条航线，一张任务图](docs/Station-Flow.html)。在「航线规划」点选一架，点「＋ 航线」并画至少两个点。切回「点选」后换机，再加一条线。进入「任务图」安排依赖，校验并发布至本机 UE，核对后派发。成员绑定在新建节点时确定，后续可主动重新绑定。运行中点任务状态条可暂停、继续或终止整张图。地图默认随缩放切换任务群、分队和单机层级。仅用于本地虚拟巡检，同线多机共用航点，没有自动避障。

- 启动器默认在工程的同级目录查找原版两层同名的独立包。如位置不同，传入 `Start-Station.cmd -PackageRoot "包含 Start-Demo.ps1 的目录"`。使用 `-NoArrange` 跳过窗口排列，使用 `-SyncOnly` 仅更新网页。启动器只同步本项目的 station 和 study 文件到运行版 Web 目录，记录文件哈希，检测到手工修改时停止覆盖。旧版首页仍然保留。
- 操作页仅从 UE 同源的 [本机入口](http://127.0.0.1:8765/station.html) 连接。现有接口见 [PROTOCOL.md](PROTOCOL.md)，无需另启 Node 服务或安装 UE 编辑器。主次监看需要允许弹窗，原生实时视频在 UE。原场景的 96 架和预置故障仍在，5–7 架指操作范围。双屏操作记录、脚本题目记录和 UE 回执各自独立。
- 「开始记录」清空本轮人工标记。「结束记录」保存到本浏览器，可导出 JSON 和事件 CSV。关页前请结束并导出，退出网页不会停止 UE 仿真。不同端口的历史记录独立。
- 测试使用 `node --test Web/*.test.cjs`。仅在独立空闲 UE 测试会话下运行 `node tests/station-browser.cjs --idle-demo`，需要 Chrome 和 Playwright，涉及实际本地仿真移动及返航，UE 会话会留下测试记录。
- 自定义任务测试用 `node tests/station-flow-browser.cjs --idle-demo`，需使用初始机位的独立空闲会话。测试会派发、暂停、继续、返航、重新派发后终止，完成后建议重启测试会话。浏览器按机组保留编排草稿和收藏，刷新同一标签可回读本次任务，重启 UE 需重新发布。

## SwarmCC Lab 双屏研究原型

场景交接请看[三步接入与字段说明](docs/场景接入.md)。可以在「导入方案」中同时选择 [场景样例](docs/scenario.json) 和 [实验参数样例](docs/study-preset.json)，验证平面预览、记录复盘与同题 A/B 对照。此接口不修改 UE 场景。

双击 [Start-Study.cmd](Start-Study.cmd) 启动本机实验页。使用已有的 Node.js 18+，无需 npm 安装。服务仅监听 `127.0.0.1:8776`，保持终端打开，结束后按 Ctrl+C。也可直接打开 [Web/study.html](Web/study.html) 做离线脚本实验。查看[图文开发日志与操作说明](docs/SwarmCC-Lab.html)。

- 在「场景设置」选择任务、5–7 架、题组、时限与 A/B 版。保存方案覆盖浏览器里的一个常用槽位，导出 JSON 可保存多份。分离上屏需浏览器允许弹窗。按数字选机，回车提交。下屏网页隐藏时自动暂停。
- 实验记录按浏览器和来源隔离。文件打开、8776 端口和 UE 同源服务的记录互不共享。结束一轮后及时导出 JSON 和 CSV。不要在参与者之间开放历史记录。受试视图只隐藏设置，没有身份认证。未结束的轮次在关闭页面后无法恢复。
- 原独立包另行启动后，在 8776 页面选择「UE 观察」。服务只代理本机 8765 的状态和主相机 GET。UE 模式不出题，不修改原场景。脚本任务不依赖 UE，也不生成 UE 飞行轨迹。源工程重新打包后可从原工作台的「双屏实验」进入，旧独立包仍使用原网页。
- 运行 `node --test Web/*.test.cjs`。有 Chrome 与 Playwright 时，关闭占用 8776 的实验服务，再运行 `node tests/study-browser.cjs`。可加 `--ue` 检查已启动的 96 机独立包。仅在更新日志配图时加 `--screenshots`，该参数会刷新对应实验截图。

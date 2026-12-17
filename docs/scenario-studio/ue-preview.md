# Scenario Studio · UE 桥梁巡检预览

把浏览器和 UE 窗口并排放置。**在网页里编辑和保存方案，在 UE 里观察桥梁结构、岸线、遮挡和光照。** 两个窗口各自渲染三维画面，共用同一份场景参数和对象清单。网页顶栏的「已应用」和 UE 左上角的版本号相符，表示 UE 已接收并处理这一版方案。

## 启动

1. 准备 Windows x64、Unreal Engine 5.8.4、支持该引擎的 Visual Studio C++ 工具链与 Windows SDK。网页使用支持 WebGL 2 的 Chrome 或 Edge。保留仓库中 `Plugins/ScenarioStudio`、`Web/scenario-studio` 和 `tools/Resolve-UEEngine.ps1` 的相对位置。
2. 双击 [Start-Environment.cmd](../../Plugins/ScenarioStudio/Start-Environment.cmd)。首次启动要编译独立预览工程，后续启动按源码、模板及引擎指纹判断是否需要重编。首次载入若正在准备着色器，请等待画面稳定后再比较明暗。
3. 启动器等待 UE 就绪，再打开 [本机工作台](http://127.0.0.1:8767/)。UE 先载入[桥梁中等预设](../../Web/scenario-studio/presets/bridge-medium/scenario.json)，网页连接后以当前编辑方案为准。原入口 [Start-ScenarioStudio.cmd](../../Plugins/ScenarioStudio/Start-ScenarioStudio.cmd) 和本地文件的手动连接使用 8766。两个端口有不同的浏览器本地存储，跨端口请用完整 JSON。建议只保留一个控制页面。
4. 结束前在网页保存，并导出 `scenario.json`。点「UE」→「断开」可停止发送，UE 保留最后收到的画面。关闭 UE 窗口即可结束本机服务。

开发时可在仓库根目录的 PowerShell 中运行以下命令。第一条仅编译，第二条指定引擎安装目录及窗口大小。请按本机安装位置替换示例路径。

```powershell
.\Plugins\ScenarioStudio\Start-Environment.cmd -BuildOnly
.\Plugins\ScenarioStudio\Start-Environment.cmd -EngineRoot "D:\Epic Games\UE_5.8" -Width 1440 -Height 900
```

默认窗口为 1280 × 800。加 `-NoBrowser` 只启动 UE，之后手动打开本机工作台。强制重编时先关掉预览窗口，再用 `-Recompile`。启动器会复用同一工作目录已启动的实例。

## 视角操作

| 意图 | 触控板 | 鼠标 |
| --- | --- | --- |
| 移动画面 | 双指同向滑动，也可以按住左键拖动 | 左键拖动 |
| 看近或看远 | 双指张开或捏合 | 滚轮 |
| 绕观察点旋转 | 按住 Alt 再按左键拖动，或按住右键拖动 | 右键拖动 |
| 回到固定视角 | 网页点上方机位按钮，UE 按 1 至 4 | 同左 |

想围绕某个桥墩观察，先切到「桥墩」再旋转。单击仍可在网页选取对象。操作指南内可设置网页的「自动识别 / 触控板 / 鼠标」。UE 里按 **T** 按顺序切换自动、触控板、鼠标，当前选择在底栏显示。UE 模式在本次运行内生效。触控板模式下，普通竖向滚动固定用于平移，Ctrl + 滚轮仍可缩放。若设备把捏合也报告成普通滚轮，系统无法区分两种手势，请使用 Ctrl 组合键。

精确式触控板优先通过 Windows [Direct Manipulation](https://learn.microsoft.com/en-us/windows/win32/directmanipulation/direct-manipulation-portal) 获取缩放和位移，旧驱动按滚动消息兼容。旋转快捷键沿用 [UE 视口的 Alt + 左键环绕](https://dev.epicgames.com/documentation/en-us/unreal-engine/viewport-controls-in-unreal-engine)。网页物理触摸屏保留单指旋转，双指平移与缩放。两端的自由视角独立，场景参数共享。

若已有工作台在运行，先保存再退出旧 UE，或双击 [Start-Navigation.cmd](../../Plugins/ScenarioStudio/Start-Navigation.cmd) 使用 [8768 预览](http://127.0.0.1:8768/)。新端口保留独立本地存储，切换时使用完整 JSON。避免同时保持多个 UE 预览窗口运行。

## 第一次演示

在网页「环境」中试用四个条件快调，详见[环境实验说明](environment.md)。在 UE 里按 **V** 切换右上角数据面板，**H** 切换完整标注。窗口过小时面板自动隐藏。

| 在网页上操作 | 在 UE 中观察 |
| --- | --- |
| 选「桥梁巡检」→「中等」，种子设为 17。切到「桥下」，把桥面高度从 18 m 调到 27 m | 看桥面、桥墩、引桥如何变化。桥面高度以基准水面为零点，桥下净空还受梁体厚度等因素影响 |
| 切到「桥墩」，调节桥宽或河宽 | 机位跟随西侧 1 号墩。观察水尺、反光带、墩身纹理和排水立管，换成暮色或夜间比较细节可辨性 |
| 静态状态下，退出输入框，按住 G 或「按住对照」，再松开 | 左上角显示「对照中 · 编辑前」，松开恢复本次修改。在同一机位比较遮挡 |
| 切回「俯视」，调整河宽、道路宽度和建筑密度。随后选中某栋建筑，改高度，按 F | 两岸和相关对象更新，F 将机位切到选中对象。先改整体分布，再微调单体，避免重新生成清单覆盖手动编辑 |
| 从对象树选 U04，打开编号，修改位置和高度 | 选中机编号高亮。标注优先避开其他标签和角落面板，过密时仅留位置点。移动后可再次按 F 聚焦 |
| 在「环境」切换暮色、降雨，调反光和雾。风速设为 6 m/s，吹向设为 90°，点「运行预览」 | 观察阴影、路面光泽、雨丝、水纹与河面的风向标记。右上角风向以正北为 0°，顺时针增加，90° 表示吹向东 |
| 点「结束预览」，导出完整方案，改动后再导回 | 比对桥面高度、对象位置与环境参数。版本号随发送递增，不能作为方案 ID |

**在 UE 窗口内操作**　先点击 UE 窗口取得键盘焦点。按 1 回到全桥总览，2 俯视，3 桥下，4 观察 1 号墩，H 隐藏或恢复全部界面标注。左键或中键拖动平移，右键拖动或 Alt + 左键拖动旋转，鼠标滚轮缩放。网页的透视、俯视、桥下、桥墩和聚焦指令会切换 UE 机位。自由拖动只改变当前窗口的视角，便于保留两种观察角度。

## 接口与工程隔离

[插件描述](../../Plugins/ScenarioStudio/ScenarioStudio.uplugin) 默认关闭插件。[启动脚本](../../Plugins/ScenarioStudio/Tools/Preview.ps1) 将模板、插件源码和材质复制到按工作目录区分的本机缓存，用独立 `ScenarioPreview.uproject`、引擎自带的 `/Engine/Maps/Entry` 与 `AScenarioStudioGameMode` 启动原生窗口。网页从当前仓库读取。无需在共用工程中启用插件、保存地图或改动地面站协议。

**数据流**　[网页同步器](../../Web/scenario-studio/ue-link.js) 通过本机 HTTP 服务发送完整场景。[UE 接口](../../Plugins/ScenarioStudio/Source/ScenarioStudio/Private/StudioHttp.cpp) 接收请求，[校验器](../../Plugins/ScenarioStudio/Source/ScenarioStudio/Private/StudioValidation.cpp) 核对版本、坐标、参数范围、对象数量和编号，再由渲染器更新受影响的部分。UE 回传应用状态，不回写网页参数。

| 接口 | 约定 |
| --- | --- |
| [GET /studio/state](http://127.0.0.1:8767/studio/state) | 返回 `product`、`workspace`、`ready`、`client`、`revision`、`sceneId`、主要环境值、选中项、视角和重建计数。此响应仅供核对，不足以恢复场景 |
| `POST /studio/apply` | UTF-8 的 `application/json`，整个请求体不超过 1 MiB。成功返回上述状态。参数越界、过期版本或未知机位等返回 HTTP 400 和 `error`，不应用该版 |

请求体包含以下七项。通信字段不写入保存文件。

| 字段 | 含义 |
| --- | --- |
| `client`、`revision` | 每个网页实例使用独立标识，同一实例的正整数版本号严格递增 |
| `scene` | 完整 [scenario.json](interface.md) 对象，结构版本及生成器版本均为 `1.0`。十字段 `study-preset.json` 须先在网页导入、补全场景 |
| `view` | `default`、`top`、`under`、`pier`、`focus` 分别切换任务总览、俯视、桥下、桥墩和对象特写。`keep` 保留 UE 当前机位 |
| `selected` | 对象 ID、`bridge`、`road`、`water` 或空字符串 |
| `playing`、`compare` | 布尔值，分别控制动态预览和对照提示。对照时网页直接发送编辑前的场景快照 |

坐标以河心水面为原点，X 向东、Y 向北、Z 向上。统一用米和角度，独立 UE 预览从右手坐标转入左手坐标，使用 `100 × (东, −北, 上)` 厘米。镜头、编号、日照与风向同步变换，保持与网页俯视图相同的左右关系。文件中仍保存原始 ENU 坐标。共享工程若要接入，需另行约定其世界锚点和轴向。地面标高为 3 m。显式对象清单决定建筑、树、障碍物和展示机的布局，UE 另按种子生成岸线细节。不同渲染器的模型和画面可有差异。

**增量更新**　连续调整时网页合并中间值，发送间隔约 115 ms，同一时刻只处理一组请求。此间隔不保证端到端延迟。空闲时约每 2 秒检查一次连接。UE 按[分组重建逻辑](../../Plugins/ScenarioStudio/Source/ScenarioStudio/Private/StudioSurfaces.cpp)复用实例和材质，可用 `bridgeRebuilds`、`bankRebuilds` 核对变化。

| 仅改动以下内容 | 对应更新 |
| --- | --- |
| 桥面高度、桥宽 | 桥体和水面实例组 |
| 河宽、水位、道路宽度 | 桥体、水面及两岸实例组 |
| 种子、任务或对象清单 | 两岸实例组，含地物和展示机。编辑一个对象也会更新整组 |
| 明暗、天气、雾、反光、风向、标签或机位 | 相应的灯光、材质、天气标记、界面或相机，保留桥和两岸几何 |

## 适用范围和资源

- 桥梁、道路和岸区由实例化网格构成，可比较空间关系和视觉干扰。场景为参数化虚构场地。车辆、船只和远景是环境细节，不能逐一编辑。其他三个任务复用河岸环境并调整布局和机位。
- 亮度、雾、湿润反光、风和雨服务于视觉条件对比。能见度为情景设定值，渲染效果没有经过光度或能见度实测标定。水波来自程序化材质，风向驱动水纹和提示标记。未求解水动力、空气动力或传感器成像。
- 环境编辑时展示初始位置，[任务演练](rehearsal.md)中按当前进度更新 5–7 个模型和镜头。UE 以相机到机号锚点的连线检查主要桥体和建筑等长方体的遮挡，隐藏此类编号并提示数量。网页保留选取用标记。此近似检查不包含细拉索、树冠、透明度或能见度阈值。没有碰撞约束、航迹执行、设备连接、任务评分或实验采集。自由机位和演练进度不随标准场景文件保存，观察记录单独保存预演时间。新版实验系统的加载与双屏流程需要另行联调。
- [插件材质目录](../../Plugins/ScenarioStudio/Content/Materials)含 `M_StudioSurface`、`M_StudioWater`、`M_StudioSky` 与五组 Poly Haven 的 1K 纹理（每组含基色、切线法线和 AO / 粗糙度 / 金属度混合贴图），采用 [CC0](https://polyhaven.com/license)。`T_Concrete` 来自 [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004)，`T_Asphalt` 来自 [Asphalt 02](https://polyhaven.com/a/asphalt_02)，`T_Grass` 来自 [Aerial Grass Rock](https://polyhaven.com/a/aerial_grass_rock)，`T_Rock` 来自 [Rock Face 03](https://polyhaven.com/a/rock_face_03)，`T_Leaves` 来自 [Leaves Forest Ground](https://polyhaven.com/a/leaves_forest_ground)。生成逻辑见 [bake_materials.py](../../Plugins/ScenarioStudio/Tools/bake_materials.py)。日常运行直接加载插件资产和引擎基础形体，无需重新制作或联网下载。

## 常见问题

**只看到原来的沙漠或地面站？** 关闭错误入口，使用本页的插件启动器。直接打开 `SwarmCCGimbal.uproject` 会进入共用工程。

**没有自动打开浏览器？** 等待启动窗口显示 `Ready`，再访问 `http://127.0.0.1:8767/`。请使用这个地址，避免用其他主机名替代。端口已被其他工作目录的预览占用时，先保存并关闭该预览。服务供同机调试使用，勿转发至公网。

**网页有变化，UE 仍是上一版？** 点顶栏「UE」查看状态。「待接管」表示已有另一页控制预览，确认要替换画面后再接管。「重连中」会自动重试。「未应用」时按错误提示检查场景后点「重新同步」。网页保存和 UE 确认是两个操作。换浏览器或从本地文件改用 HTTP 时可导入之前保存的完整方案。

**编译或启动失败？** 检查引擎路径和 C++ 工具链。启动器输出的 `Preview project` 所在目录中，`studio-build.log` 记录构建信息，`Saved\Logs\NativeStudio.log` 记录启动信息。默认缓存位于 `%USERPROFILE%\AppData\Local\SwarmCC-ScenarioStudio\UE58-<目录指纹>-8767`（原端口无后缀）。若缓存路径包含中文，可在启动前把环境变量 `SCENARIO_STUDIO_CACHE` 设为仅含 ASCII 字符且可写的目录。

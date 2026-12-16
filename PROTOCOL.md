# SwarmCC UE 副屏接入 v1

本地 UE 仿真，不连接真实飞行器。上物理屏为 3D/云台/四路观察，下屏为二维地图和控制。保留旧网页交付，新入口由 UE 同源服务于 http://127.0.0.1:8765/。仅绑定回环地址。

## 数据所有权

UE 为唯一运行状态和相机状态来源。前端不独立生成飞机位置，不把 96 架编排容量当实际接入数。默认场景 96 个仿真飞机，4 群、每群 4 队、每队 6 架，初始悬停，不自动绕圈。只有明确的手动控制、返航或执行航线会改变位置。ID 为不补零字符串 `1`..`96`，显示时可补零。默认选择 19，四路 19/20/47/65。正式 200+、7 类容量独立验收。

GET `/api/state` 返回以下结构（数值时间均为 UTC epoch 毫秒）：

```json
{"schemaVersion":1,"sessionId":"uuid","source":"UE_LOCAL_SIMULATION","serverTime":0,"sequence":1,"running":true,"selectedVehicleId":"19","viewMode":"overview","channels":["19","20","47","65"],"coordinateFrame":{"axes":"X east, Y north, Z up","unit":"m","widthM":13326,"heightM":8884,"baseElevationM":515,"originLat":-24.7269,"originLon":15.31494},"vehicles":[{"id":"19","name":"UAV 19","groupId":"A","squadId":"A-4","type":"multirotor","mapX":500,"mapY":500,"xM":0,"yM":0,"zM":100,"lat":0,"lon":0,"aglM":90,"mslM":600,"yawDeg":0,"batteryPct":80,"linkState":"connected","telemetryAt":0}],"gimbals":{"19":{"yawDeg":0,"pitchDeg":-35,"fovDeg":70}},"cameras":{"primary":{"vehicleId":"19","frameSeq":1,"capturedAt":0,"frozen":false},"19":{"vehicleId":"19","frameSeq":1,"capturedAt":0,"frozen":false}},"alerts":[{"id":"a19battery","vehicleId":"19","type":"battery","severity":"P2","message":"电量偏低","occurredAt":0,"acknowledged":false,"disposalPriority":70}],"capabilities":{"viewModes":["overview","follow","gimbal","free"],"pitchMin":-90,"pitchMax":20,"yawMin":-180,"yawMax":180,"fovMin":20,"fovMax":100,"maxChannels":4},"plans":[]}
```

GET `/api/frame?camera=primary` 或 `camera=19` 返回 JPEG。头：`X-Frame-Sequence`、`X-Captured-At`、`X-Session-Id`、`X-Vehicle-Id`、`X-Camera-Id`、`Cache-Control: no-store`。无帧返回 503；未知相机返回 404。相同帧序号不代表新帧，冻结时不更新 capturedAt。视频与遥测独立过期；重新联网必须等新的帧序号再解除视频冻结。

POST `/api/command` JSON：公共 `requestId`、`sessionId`、`kind`，均须为 JSON 字符串。所有请求携带当前 sessionId，旧会话请求拒绝。返回 `requestId,sessionId,status:completed|accepted|failed,errorCode,reason,appliedAt`。短操作 completed 表示 UE 已应用；返航、航线启动/继续返回 accepted 与 executionId，仅表示已开始，实际完成以 state.executions 为准。递归规范化 JSON 键顺序后缓存重复 requestId，参数不同则拒绝复用。512 个详细回执之外的旧 ID 保留墓碑并返回 RESULT_EXPIRED，不会再次执行。

动作字段：
- `selection`：`vehicleId`；可带 `vehicleIds` 指定全群、群或队的完整观察范围，焦点须在范围内；省略则观察该单机。state 的 `selectedVehicleIds` 回读范围；overview 框选该范围，follow/gimbal 使用焦点。不会修改已冻结的群控或任务成员；改变焦点时释放旧手动租约，使旧对象悬停。
- `view`：`mode:overview|follow|gimbal|free`；可选 `vehicleId`。
- `gimbal`：`vehicleId,yawDeg,pitchDeg,fovDeg`，必须都为有限数且在范围内。相对机身航向 yaw，pitch 负数向下；FOV 是视场角，不称光学变焦。
- `channels`：`vehicleIds` 恰好 4 个不同且有效的 ID。
- `nativeLayout`：`layout:single|quad`；可选字符串 `focusVehicleId`。具体焦点与状态语义见下文。
- `freeze`：`vehicleId,frozen:boolean`，只测试该视频源冻结；不会改变遥测或飞行位置。
- `link`：`vehicleId,connected:boolean`，演示该成员遥测/相机停止更新，并生成故障事件；恢复后等新帧。
- `ack`：`alertIds`，只确认通知不消除故障。
- `simulation`：`running:boolean`，暂停/运行 UE 演示。
- `freeCamera`：`eastM,northM,upM,yawDeg,pitchDeg`；有边界校验，只移动观察相机。
- `plan`：`phase:draft|apply|cancel`，`planId,vehicleIds,points:[{mapX,mapY,aglM}],polygon:[{mapX,mapY}]`。航线为空或含 2–500 个航点，禁止仅 1 个航点（即使区域有效）；区域为空或含 3–128 个顶点；航线与区域至少提供一个。`mapX` 范围 0–1600、`mapY` 范围 0–1067，航点 `aglM` 为 **5–500 米**且必须是 JSON 数字。`cancel` 只移除指定计划的草稿，不改变生效计划。应用只更新场景航线/区域叠加；必须另发 executePlan 才开始本地仿真飞行，无真实飞控。

地图从现有真实底图及 DEM 转换。mapX 0..1600、mapY 0..1067；UE cm = 局部米×100，X东、Y北、Z上；局部原点为地图中心，Z为 DEM 最低值。Mercator→局部米用中心纬度 cos 修正；经纬度仍由原始投影边界反算。地形高程是来源估计，无障碍物净空保证。

## 网页布局与能力边界

`/` 下屏，`/?screen=upper` 上屏，同一服务状态轮询≤500ms。上屏可单路或四路，独立帧元数据；下屏地图点位、选择、视向、云台角度回读关联。标准字号和 1920×1200、16:10，深蓝灰/青绿/黄/Maroon，图标与文字并用。未连 UE 时保留空态与重试，不回退静态图。历史卫星影像可作为地图背景。

UE 原生窗口是主用上屏，直接渲染真实三维并接收鼠标键盘输入。网页 JPEG 是辅助预览，限制每路约 2 fps，不能替代原生操控画面。GET /api/frame 给对应源登记 2 秒预览需求，没有需求时不额外捕获；默认不持续渲染全部五路。`state.nativeFrameMs` 与 `smoothedFPS` 为实际 UE Tick 平滑测量值，不承诺固定帧率；`cameras.*.captureFps` 是最近实际捕获间隔测量值。

## 可实际操作的仿真控制

以下控制只作用于此 UE 本地运动学场景，不包含真实飞控、动力学、碰撞避障或航线安全保证。

### 手动控制租约

同一时刻仅允许一个手动租约，原生键盘与网页共享仲裁。当前状态 `manualControl` 是 null 或 `{vehicleId,controlId,owner:"web"|"native",expiresInMs,inputSeq}`。

- `kind:"manual",action:"acquire",vehicleId`：在线且仿真运行时申请。成功 completed 回包顶层 `controlId`；初始速度为零。若该机属于活动多任务编排，整个关联任务链停止、后续节点阻塞；独立航线按原有单机暂停逻辑处理，不自动继续。
- `kind:"manual",action:"input",vehicleId,controlId,inputSeq,eastMps,northMps,upMps`：只接受当前未过期租约；inputSeq 必须是严格递增的正整数。水平速度合量 ≤20 m/s，垂直速度 -10..10 m/s。每次合法输入续租 500 ms。时间使用单调时钟，不依赖系统日期。
- `kind:"manual",action:"release",vehicleId,controlId`：立即清租约与速度，悬停。超时、失联、切换观察焦点或暂停仿真也会清租约。旧 input 即使晚到也返回 CONTROL_EXPIRED，不能重新启动。过期必须重新 acquire；旧 inputSeq 返回 INPUT_SEQUENCE。
- 网页按下时 acquire，取得 controlId 后每 100–150 ms 发送新 inputSeq；松手/失焦/断连时 release。重新 acquire 后序号从 1 开始。错误参数不续租。

每机新增 `flightState:"hover"|"manual"|"route"|"returnHome"`、`velocity:{eastMps,northMps,upMps}`、`taskStatus:"idle"|"executing"|"paused"|"completed"|"stopped"`、`executionId,progressPct,waypointIndex`。

### 悬停与返航

`kind:"vehicleAction",action:"hover"|"returnHome",vehicleIds:[...]` 要求明确且全部在线的对象集合；有离线成员则整项失败，不部分偷偷执行。hover 清该集合的手动控制并停止当前任务，回 completed。returnHome 返回 accepted 和 executionId，以 8 m/s 返回各自启动时的悬停点，不自动降落。执行期间在状态中回读进度与最终完成。

### 航线执行

- 启动：`kind:"executePlan",action:"start",planId,appliedAt,speedMps`。appliedAt 必须等于当前已应用 plan.updatedAt；速度 1–20 m/s。所有计划成员必须在线，且不能被手动租约占用。只含区域的计划返回 NO_ROUTE，绝不自动生成航线。
- 成功返回 accepted、executionId。执行时复制成员、三维航点和计划 revision；随后修改草稿或应用新版本不会改变正在执行的快照。启动新执行会停止相同成员的旧执行。
- 暂停/继续/停止：`kind:"executePlan",action:"pause"|"resume"|"stop",executionId`。只针对该执行快照中仍在执行或暂停的成员。pause 保留航点游标，stop 结束并悬停；resume 要求成员在线且已释放手动控制。暂停/停止返回 completed，继续返回 accepted。
- `state.executions` 每项为 `{executionId,kind:"route"|"returnHome",planId,appliedAt,startedAt,speedMps,status,progressPct,members:[{vehicleId,status,progressPct,waypointIndex}]}`。waypointIndex 从 0 开始，完成时等于航点数。实际位置按速度推进，只有到达最后航点才 completed。混合成员状态优先反映 executing/paused，再反映已终止结果。

### 原生上屏输入

点击 UE 窗口取得焦点。默认 W/S 沿北/南方向，A/D 沿西/东方向，Q/E 下降/上升，水平与升降默认均为 8 m/s。松手悬停，空格停止当前单机任务。单路云台支持方向键或左键拖动调整 yaw/pitch，滚轮和加减键改变 FOV。按 F1 显示按键和手感设置，按 Esc 返回。失焦时清除按键及原生租约。

状态字段 `inputPreferences` 为双屏共享配置，`inputHelpOpen` 表示副屏帮助面板是否展开。用 `kind:"inputPreferences"` 和完整的 `preferences` 对象提交，成功回执返回 `preferences`。使用原有会话和请求编号。UE 将有效配置保存在项目的 `Saved/SwarmCC/InputPreferences.json`。校验失败或文件写入失败时保留原值。

```json
{"moveSpeed":8,"liftSpeed":8,"turnRate":60,"tapDegrees":2,"dragScale":0.18,"zoomStep":5,"zoomRate":30,"cameraWASD":false}
```

数值字段按示例顺序的范围和步长分别为 1–20/1、1–10/1、5–180/5、0.5–10/0.5、0.02–0.60/0.02、1–20/1、5–90/5。仅在单路云台模式下，`cameraWASD:true` 会把 WASD 改成角度键。网页键盘复用 `kind:"gimbal"` 并带 `keyboard:true`，服务端针对这类请求额外核对当前镜头对象、视角、冻结和帮助面板状态。直接提交数值的路径保留。

原生云台与四路视频使用独立 GPU 渲染目标保留完整末帧。冻结源不再对该纹理调用 CaptureScene，画面中的运动对象也停止更新；不再以“仅保持相机位姿”代替视频冻结。冻结 HUD 使用捕获时的视场角、云台角度和方位；其时间戳不前进。未曾捕获的源显示“无有效末帧”，不会借用别的飞机画面。恢复后继续该源实时渲染，不依赖网页是否请求 JPEG。

47 的演示故障通过场景启动时显式初始化：独立捕获一次末帧后注入失联，不由网页 GET 请求触发。原有测试按钮可以恢复链路或再次注入故障。冻结、遥测断联与实际运动状态仍分别记录。

## 原生四路视频合同

本节对应代码实现，**本轮运行验收待完成**。`nativeLayout` 只改变原生 UE 窗口布局，不能把网页 JPEG 预览变成连续视频；录屏应捕获原生窗口。

```json
{"requestId":"layout-01","sessionId":"当前会话","kind":"nativeLayout","layout":"quad"}
```

- `layout:"quad"` 且省略 `focusVehicleId`，或传入空字符串：显示四路，不改变当前主屏观察范围。
- `layout:"quad",focusVehicleId:"47"`：该 ID 必须属于当前四路通道。原生画面聚焦到该源，同时将 `selectedVehicleId` 和 `selectedVehicleIds` 更新为该单机，`viewMode` 设为 `gimbal`。原生画面点击使用相同规则。
- 改变焦点会释放旧手动租约；不会重写已创建群控快照或任务编排的成员。
- `layout:"single"`：恢复单路原生三维画面，清除视频焦点，保留当前 `viewMode`。非空 `focusVehicleId` 只允许与 `quad` 同用。
- `kind:"view"` 或 `kind:"freeCamera"` 成功后也会回到原生单路。四路中主屏随后改选其他单机时，已有视频焦点跟随到该机；若该机不在四路内，返回四路概览。
- 四路/聚焦模式不接受原生窗口 WASD 飞行输入，避免观看视频时意外控制飞机；飞行、云台参数仍可在主屏显式操作。单路三维模式保留原生按键控制。

`state` 新增字段：

```json
{
  "nativeLayout":"quad",
  "nativeFocusVehicleId":"",
  "nativeVideoTransport":"gpu-render-target",
  "nativeChannels":[
    {"channel":1,"vehicleId":"19","frameSeq":123,"capturedAt":1796800000000,
     "frozen":false,"hasFrame":true,"frameFovDeg":70,"frameYawDeg":0,
     "framePitchDeg":-35,"captureFps":29.8,"width":960,"height":600}
  ]
}
```

`nativeChannels` 是当前四路通道元数据，共 4 项，`channel` 从 1 开始。`frameSeq` 使用原生渲染源共享递增计数，不要求同一路相邻值只加 1；会话重启后重置。`hasFrame:false` 时序号/时间戳为 0，不应呈现有效视频。`frameFovDeg/frameYawDeg/framePitchDeg` 是该末帧捕获参数，不是冻结期间新设置的参数。时间戳仍为 UTC epoch 毫秒；原生 HUD 转换为北京时间。

每源纹理为 960×600、16:10；四路和聚焦同一源共享该纹理，保持视场比例，不以拉伸改变取景。活动源逐 Tick 渲染并设有约 30 ms 的最小捕获间隔，实际帧率依硬件、场景及 UE Tick 而变化。四路聚焦时其他通道仍持续更新；冻结通道保留完整纹理，其他通道继续。`captureFps` 是间隔估算，不是帧率保证；原生单路布局时四路字段该值为 0。

原生源与网页辅助源相互独立：`nativeChannels` 对应 GPU 纹理；`cameras` 和 `/api/frame` 对应受请求驱动、约 2 fps 的 JPEG 辅助预览。不能用 JPEG 的帧号推断原生实时画面帧率，不能把网页预览作为此次连续双屏录屏的视频源。

## 群控预览、确认与逐机回执

本节对应代码实现，**本轮运行验收待完成**。所有命令仍遵守公共请求幂等、会话和错误合同；任务类参数错误使用 `TASK_INVALID`。

1. `kind:"groupCommand",action:"preview",operation:"hover"|"returnHome"|"route",vehicleIds:[...]` 创建不可变对象快照，返回 `groupCommandId`。对象须非空、有效且不重复；允许包含离线机，以便明确给出逐机失败结果。预览不执行飞机动作。
2. `route` 预览还须 `planId,appliedAt,speedMps`：匹配现有应用版 `plan.updatedAt`，速度 1–20 m/s，至少两个航点，对象必须为该计划成员的子集。只含区域的计划不能执行航线。航点、版本、成员和速度在预览时复制；后续地图编辑不偷偷改变此指令。
3. `action:"confirm",groupCommandId` 执行该快照。在线成员悬停、返航或执行航线；离线成员直接记 `failed`，不会排队后自动执行。移动操作要求仿真运行；悬停可在仿真暂停时确认。确认会终止与本次对象重叠的活动任务链，并释放本次对象的手动租约。
4. `action:"retry",groupCommandId` 只重试该快照中结果为 `failed` 的成员；不会重发已成功成员。须已确认且存在失败成员；再次失联的成员继续失败。
5. `action:"cancel",groupCommandId` 只取消未确认预览，不停止已执行指令。

同一 `groupCommandId` 的第二次 confirm 即使换新 requestId 也不重复执行。一次返回 `completed` 只表示请求处理完成，**并不保证群内所有飞机成功**；`accepted` 表示至少一个移动执行已开始。最终结果必须读取 `state.groupCommands`：

```json
{
  "groupCommandId":"uuid","operation":"route","status":"partial",
  "vehicleIds":["19","47"],"createdAt":0,"confirmedAt":0,
  "planId":"R-A","appliedAt":0,"speedMps":5,
  "results":[
    {"vehicleId":"19","status":"completed","reason":"","executionId":"uuid","progressPct":100,"connected":true},
    {"vehicleId":"47","status":"failed","reason":"链路不可用，未执行","executionId":"","progressPct":0,"connected":false}
  ]
}
```

群状态为 `preview/cancelled/executing/completed/partial/failed`，逐机结果为 `pending/executing/completed/failed`。`connected` 是当前链路状态，不能替代不可变的执行结果；重连本身不将失败结果改为成功。执行中失联、执行被替换或中断会产生逐机失败。

## 多任务依赖编排合同

本节对应代码实现，**本轮运行验收待完成**。任务 ID 为 1–80 字符；节点 ID 为 1–64 字符且同一任务内唯一。当前可执行节点是下列 5 类，不将视觉分类标签视为额外已实现节点：

| `type` | 特定参数与作用 |
|---|---|
| `route` | `planId,appliedAt,speedMps`；验证并复制已应用航线，成员必须为计划成员子集，1–20 m/s |
| `hover` | 对当前节点成员停止执行并悬停 |
| `returnHome` | 以 8 m/s 回到各自初始悬停位置，不自动降落 |
| `gimbal` | `yawDeg:-180..180,pitchDeg:-90..20,fovDeg:20..100`；调整节点成员的云台 |
| `wait` | `waitSeconds:0.1..3600`；按仿真 Tick 等待 |

每节点都必须提供 `vehicleIds` 与 `dependsOn` 数组；只有 wait 允许空成员集合。一个任务包含 1–32 个节点。验证拒绝未知或重复依赖、依赖环，以及没有先后依赖却共享飞机的并行节点。独立成员分支可并行；有依赖的节点等待所有前序实际 `completed` 后才能调度。

```json
{
  "requestId":"mission-save-01","sessionId":"当前会话","kind":"mission",
  "action":"save","missionId":"M-A","name":"A群联合巡检",
  "nodes":[
    {"id":"hover-1","type":"hover","vehicleIds":["19","20"],"dependsOn":[]},
    {"id":"wait-1","type":"wait","vehicleIds":[],"dependsOn":["hover-1"],"waitSeconds":2},
    {"id":"gimbal-1","type":"gimbal","vehicleIds":["19","20"],"dependsOn":["wait-1"],"yawDeg":0,"pitchDeg":-45,"fovDeg":55}
  ]
}
```

- `action:"validate",missionId,nodes`：只校验，返回 `valid:true,missionId`，不保存。
- `action:"save",missionId,name,nodes`：校验后保存新节点快照，版本自增，返回 `revision`。运行/暂停中的任务不可编辑。每个保存版本留存节点快照；`savedVersions` 是版本号列表，目前无单独 `restore` 命令，恢复旧内容需再次 save 创建新版本。
- `action:"start",missionId,revision`：版本须与当前保存版一致；仿真须运行，成员不得被手动租约占用，也不得归属于其他运行/暂停任务。启动会停止这些成员既有独立执行，并从保存快照重新调度，返回 `accepted`。同一活动任务不会被重复重启。
- `action:"pause",missionId`：冻结该任务等待时钟，暂停正在运行节点的飞行执行；返回 `completed`。
- `action:"resume",missionId`：要求仿真运行、当前运行节点成员在线；继续保留的执行游标和等待剩余时间，返回 `accepted`。
- `action:"stop",missionId`：停止活动节点与相关飞行执行，待执行节点记 `blocked`，返回 `completed`。pause/resume/stop 只适用于运行或暂停中的任务。

`simulation.running:false` 同时暂停任务计时和节点调度，不伪造完成。节点失联或执行被中断时，任务变为 `failed`，未执行节点阻塞，不能跳过失败进入后续步骤。已明确下发的独立飞行、航线、云台操作或手动接管，会停止相关旧任务链；地图选取、查看视频与布局切换本身不执行任务动作。

`state.missions` 为数组，每项包含：

```text
missionId, name, revision, status, startedAt, updatedAt, savedVersions,
nodes:[{
  id, type, vehicleIds, dependsOn, status, reason, executionId, progressPct,
  planId, appliedAt, speedMps, yawDeg, pitchDeg, fovDeg, waitSeconds, waitRemaining
}]
```

任务状态为 `draft/running/paused/completed/failed/stopped`；节点状态为 `pending/running/completed/failed/stopped/blocked`。飞行节点的进度来自实际执行回读；hover/gimbal 为瞬时本地应用，wait 使用仿真时间。`completed` 描述本地模拟结果，不是外部飞控确认。所有任务、版本和回执目前保存在当前 UE 会话内，重启后不作为持久历史恢复。

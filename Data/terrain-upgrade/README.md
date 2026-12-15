# 近景地形清晰度核对与素材

2026-12-07。此目录只新增研究记录和通用材质，未覆盖原卫星影像，也未修改前端、C++ 源码或 UE 运行状态。

## 可直接使用的素材

| 文件 | 内容 | 大小与核对 |
|---|---|---|
| sand-detail.jpg | 2048 × 2048 沙地漫反射纹理 | 457,152 bytes；MD5 与官方 API 一致 |
| sand-normal.jpg | 2048 × 2048 DirectX 法线纹理 | 867,539 bytes；MD5 与官方 API 一致 |
| sand-material-source.json | 来源、许可、SHA256、真实性边界 | 可随项目交付 |

来自 [Poly Haven / Aerial Beach 01](https://polyhaven.com/a/aerial_beach_01)，作者 Rob Tuytel；官方标注真实表面宽度 30 m，采用 [CC0 许可](https://polyhaven.com/license)。已查看漫反射文件，内容为沙地波纹，无 UI、文字或水印。官方 API 原始清单保存在 `polyhaven-aerial-beach-01-files.json`。

建议以 30 m 世界空间周期为近景增加轻微表面明暗和法线，随距离渐隐；漫反射启用 sRGB，DX 法线关闭 sRGB 并使用法线压缩。不要据此修改地形顶点高度或海拔。原始卫星图继续提供大尺度颜色和地理位置。

**这些是通用沙地材质，不是纳米布当地实测纹理，也不是新的高分辨率卫星影像。** 没有生成或 AI 放大地貌。2048 像素覆盖 30 m 的材质细节不能转称为此场地 1.5 cm 测绘分辨率。

## 为什么原画面发糊

1. 原数据 `../terrain-source.json` 指明 Sentinel-2 TCI 原生分辨率为 10 m；1536 × 1024 图片铺在约 13.33 km × 8.89 km 场景上，只能表达大地形。裁小或扩大输出像素都不会凭空新增真实细节。
2. 查阅时 C++ 的 SceneCapture 为主路 960 × 600、四路各 480 × 300，放到 1920 × 1200 屏幕后还会放大；JPEG 编码有额外损失。这与原生 UE 视口渲染清晰度是两个层次。
3. 材质原版仅把卫星图接 BaseColor，粗糙度为 1；没有人为模糊节点。手动曝光为 0、运动模糊为 0。最新配置已改 FXAA、100% 屏幕百分比及 8 倍各向异性，不能继续把问题单独归因于 TAA。
4. 原始 DEM 网格间距约 17.36 m。最新生成的 `terrain.json` 已为 513 × 343；这只是对原数据重新采样，不能等同更高的实测地形精度。

## 同坐标高分影像核对结果

官方 World Imagery 在当前原点（15.3149414° E，24.7268749° S）的查询返回：Vantor / Vivid、LG02、采集日期 2025-12-07、`SRC_RES = 0.34 m`、本次显示层 `SAMP_RES = 1.2 m`、`SRC_ACC = 5 m`。三者分别代表源分辨率、当前采样和位置精度，不能混写。只验证了原点，不声称全场都被同一景覆盖。

原始响应保存在 `world-imagery-identify-center.json`；服务及条目记录分别为 `world-imagery-service.json`、`world-imagery-item.json`。

[官方条目](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) 不提供此图层的离线瓦片导出；[官方许可摘要](https://www.esri.com/content/dam/arcgisonline/docs/tou_summary.pdf) 对下载、自托管和离线分发有限制。因此没有抓取影像图块，也没有将该图作为当前 UE 离线贴图。若后续使用，可经已授权的 [ArcGIS Maps SDK for Unreal Engine](https://developers.arcgis.com/unreal-engine/layers/basemap-layers/) 接入，并保留 Esri 与影像提供商归属，或取得可离线使用的影像授权。

若将来取得同坐标授权数据，建议约 3.6 km × 3.0 km 的局部细节层，覆盖现有 96 架模拟机约 3.2 km × 2.2 km 的活动范围。保持现有 EPSG:3857 原点、DEM、飞机位置不变，以实际地理包围盒转换局部 UV；不要把小裁片拉伸覆盖原 13.33 km 宽地形。

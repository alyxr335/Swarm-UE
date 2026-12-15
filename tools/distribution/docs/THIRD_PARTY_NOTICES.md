# Third-Party Notices／第三方组件与素材来源

版本：2026-12-09。本文随 SwarmCC Windows 本地仿真交付包提供，记录实际工程使用的主要引擎、字体、数据和材质来源。各组件原许可、版权和免责声明继续适用；本文不授予超出这些许可的权利。

**本机独立运行验证及 11／11 项任务 API 检查已通过；本机新目录解压启动已验证；跨电脑测试尚未完成。** 许可资料以包根 `licenses/` 和实际随包清单为准；独立程序运行通过不替代各项许可和来源核对。工程来源 JSON 也应保留，不仅保留网址。

## 1. Unreal Engine 运行组件

- 提供方：Epic Games, Inc.；工程引擎基线 UE 5.8，现有开发验证版本为 5.8.4。
- 用途：三维渲染、程序运行、相机／材质、输入、HTTP 服务及相关引擎模块。
- 许可：[Unreal Engine End User License Agreement](https://www.unrealengine.com/eula/unreal)。本项目不是引擎源码或完整编辑器的再发布。
- 交付时保留运行包所带的引擎和第三方版权／许可通知；若产品提供 credits，按适用 EULA 保留对应 Unreal Engine 署名和版权说明。不要把包内运行组件理解为可独立再分发的通用引擎安装器。

项目自有代码与 Epic 引擎代码、字体及其他第三方内容的许可应分别理解。可编辑源工程需要接收方自行安装相应 UE 开发环境；本包未给第三方内容另加统一 MIT、Apache 或其他开源授权。

## 2. 中文 HUD 字体及引擎第三方库

- 当前 HUD 字体：引擎附带的 `DroidSansFallback.ttf`，运行代码从 `Engine/Content/Slate/Fonts` 使用。
- 引擎的 `DroidSans.tps` 将该字体关联至 Android Open Source Project；本次引擎附有 `AndroidOpenSourceProject_License.txt`，包含 AOSP 版权声明及 Apache License 2.0。
- 请随字体保留对应版权和许可正文，不从接收方 Windows 字体目录拷贝商业字体来替代。
- FreeType、HarfBuzz 等引擎第三方组件应保留本次 UE 打包实际携带的第三方 notice；不因本文只列主要来源而删除其他引擎通知。

许可参考：[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)。实际归档应使用本次引擎版本附带的许可文件。

## 3. Copernicus Sentinel-2 历史影像

- 区域：纳米布沙漠 Sossusvlei；影像日期：2025-06-29。
- 数据项：`S2B_33JWN_20250629_0_L2A`；数据由 ESA／Element 84 相关服务处理和提供。
- 工程使用的是裁切／投影后的历史影像，不是实时航拍，不是 Google Maps 截图。
- 应保留的来源标注：**Contains modified Copernicus Sentinel data (2025), processed by ESA / Element 84**。
- 来源记录：`Source/SwarmCC-UE/Data/terrain-source.json`、`Source/SwarmCC-UE/SourceData/terrain/terrain-metadata.json`，含原始 URL、坐标范围、时间和数据限制。

参考：[Copernicus Sentinel 数据许可](https://cds.climate.copernicus.eu/licences/ec-sentinel)、[原始影像元数据](https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2B_33JWN_20250629_0_L2A)。保留许可中适用的来源说明和无担保条款。

## 4. Mapzen／Tilezen 地形高程

- 数据：Mapzen／Tilezen Terrain Tiles，Terrarium 编码；当前区域记录使用全球 SRTM／GMTED2010 来源。
- 来源标注：**Mapzen / Tilezen Terrain Tiles; global SRTM / GMTED2010 courtesy USGS**。
- 归档：保留 `Data/terrain-source.json` 中的高程来源、瓦片 URL、哈希和垂直基准说明，并随包保留 Tilezen 的 attribution 文件。
- 高程是来源估计值，未为实飞独立测绘或统一垂直基准。重采样、分层设色和等高线不增加测量精度，也不能替代障碍物净空验证。

参考：[Tilezen terrain attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。不同地区瓦片可能包含不同供应方；以后更换地图区域时，需要重新核对该区域来源和归属，不能只沿用当前纳米布区域标注。

## 5. Poly Haven 通用沙地表面材质

- 资源：**Aerial Beach 01**；作者：**Rob Tuytel**；提供方：**Poly Haven**。
- 文件：2K 漫反射／基础颜色和 DirectX 法线，工程原始文件为 `sand-detail.jpg`、`sand-normal.jpg`，导入后用于 UE 地形表面。
- 许可：**CC0 1.0 Universal**。Poly Haven 允许素材使用和再分发；这里保留来源是为了可追溯，不将网站其他内容一并当作 CC0 素材。
- 来源记录：`Source/SwarmCC-UE/Data/terrain-upgrade/sand-material-source.json`，含下载地址、文件哈希、许可网址和使用边界。
- 这是通用重复沙地材质，不是纳米布当地实测纹理，不改变 DEM；不能据其近景外观宣称更高的地形精度。

参考：[资源页面](https://polyhaven.com/a/aerial_beach_01)、[Poly Haven 素材许可](https://polyhaven.com/license)、[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。

## 6. Microsoft 运行组件

- `Prerequisites/vc_redist.x64.exe`：Microsoft Visual C++ x64 Redistributable。
- `Prerequisites/GameInputRedist.msi`：Microsoft GameInput 运行组件。
- 运行目录另附官方应用本地 CRT 和 DirectX DLL，以原文件随应用加载；离线安装器用于缺失运行组件时的后备安装。
- 这些是原提供方的运行组件，受 Microsoft 许可及相关条款约束，不是项目自有代码。保留原始文件、签名及通知，不修改 DLL；不要从不明来源替换或单独抽出再发布。
- 按环境需要安装；拥有 GameInput 运行组件不代表项目已实现物理摇杆或设备控制适配。

参考：[Microsoft Visual C++ 支持的运行库](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)、[Epic 前置运行组件说明](https://dev.epicgames.com/documentation/unreal-engine/hardware-and-software-specifications-for-unreal-engine)。

## 7. 发布时的核对清单

1. 保留本次 UE 运行包自动生成的版权／第三方 notices，以及当前字体对应的 AOSP／Apache 许可正文。
2. 在 `licenses` 归档 Sentinel 数据许可、Tilezen attribution、Poly Haven／CC0 来源资料和两个素材来源 JSON；工程内原有来源记录继续保留。
3. 前端地图来源标注不应因重新布局被删除；修改影像、高程或材质时同步更新来源与许可。
4. 源码和运行版不附带完整 UE 编辑器、商店账号、下载凭据、个人环境配置或私有访问令牌。
5. 新增模型、字体、库或素材时单独核对并补充本清单。当前记录不自动涵盖以后引入的第三方内容。

构建及功能检查明细见 [部署验收结果](部署验收结果.md)；许可归档清单由打包负责人随实际包核对。本文件不宣称已在其他电脑完成安装或功能验证。

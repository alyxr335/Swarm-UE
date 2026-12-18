# Swarm-UE

**双人协作**　[项目规范](AGENTS.md) · [协作手册与 Codex 开工提示](docs/COLLABORATION.md) · [项目备忘与待联调项](docs/PROJECT-NOTES.md)

正式规范以 [main](https://github.com/alyxr335/Swarm-UE/tree/main) 为准。已有开发分支可直接读取，首次接入请把协作手册开头的提示交给各自的 Codex。

| 开发线 | 分支中的文档 |
| --- | --- |
| [双屏操作台](https://github.com/alyxr335/Swarm-UE/tree/feature/station-capacity) | [图文工作日志索引](https://github.com/alyxr335/Swarm-UE/blob/feature/station-capacity/README.md) · [场景接入](https://github.com/alyxr335/Swarm-UE/blob/feature/station-capacity/docs/场景接入.md) |
| [场景调试平台](https://github.com/alyxr335/Swarm-UE/tree/feature/scenario-studio) | [场景操作说明](https://github.com/alyxr335/Swarm-UE/blob/feature/scenario-studio/docs/scenario-studio/README.md) · [文件接口](https://github.com/alyxr335/Swarm-UE/blob/feature/scenario-studio/docs/scenario-studio/interface.md) |

## 本分支工程说明

本仓库是 SwarmCC 的可编辑源工程，使用 `SwarmCCGimbal.uproject` 打开。仓库不含独立运行包。运行演示请使用单独交付包根目录的 Start-Demo.cmd。这里是 UE 5.8.4 源工程，仅修改/重新编译时需要 UE 与 C++ 工具链。

开发与重新打包见 [开发与重新打包](tools/distribution/docs/开发与重新打包.md)；详细功能和限制见 docs/使用指南.md 与 docs/技术方案3-功能覆盖核对.md。

地形原始输入保存在 SourceData/terrain，资源和网页全部随包。编译前建议将本目录放在 D:/Swarm-UE 等短英文路径。

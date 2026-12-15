"""Assemble the standalone Windows runtime plus an editable source project.
This is a maintainer tool; recipients do not need Python.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import zipfile

PROJECT = Path(__file__).resolve().parents[2]
TOOLS = Path(__file__).resolve().parent

def copy_tree(src, dst):
    shutil.copytree(src, dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '*.log', '*.pdb', '*.pid'))

def portable_guide(text):
    text = re.sub(r'C:/Users/[^<`\n]+/([^/<>`\n]+\.docx)', r'\1', text)
    text = text.replace('Start-SwarmCC.cmd', 'Start-Demo.cmd（交付包根目录）')
    text = text.replace('首次资源准备或编译可能较久，等待启动日志，不要连续双击。', '独立运行版无需编译；等待启动日志，不要连续双击。')
    text = text.replace('换电脑时需安装对应 UE 版本及 C++ 构建依赖，调整脚本的引擎路径；本工程不是可拷走即运行的独立打包程序。', '仅修改 Source 源工程时需要 UE 5.8.4 和 C++ 构建工具。交付包的 Runtime 是独立运行版，运行演示无需安装 UE、Visual Studio 或 Python；启动方法以随包《部署与使用指南》为准。')
    text = text.replace('tools/Start-SwarmCC.ps1 -Editor', 'Source/SwarmCC-UE/tools/Start-SwarmCC.ps1 -Editor')
    text = text.replace('工程根目录的', '交付包根目录的')
    text = re.sub(r'\[本轮验收记录\]\([^)]*\)', '随包 docs/verification 中的本轮验收摘要', text)
    text = text.replace('工程 <code>outputs/双屏协同连续录屏/SwarmCC_双屏协同连续操作演示.mp4</code>（请从文件管理器打开）', '单独交付的双屏协同连续演示视频（本工程压缩包未附视频）')
    return text

def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()

def assemble(args):
    dest = args.dest.resolve()
    dest.mkdir(parents=True, exist_ok=True)
    runtime = dest / 'Runtime/Windows'
    if not (args.runtime / 'SwarmCCGimbal/Binaries/Win64/SwarmCCGimbal.exe').is_file():
        raise SystemExit('A completed standalone Windows archive is required.')
    copy_tree(args.runtime, runtime)
    source = dest / 'Source/SwarmCC-UE'
    source.mkdir(parents=True, exist_ok=True)
    for name in ('Config', 'Content', 'Source', 'SourceData', 'Data', 'Web', 'tools', 'tests', 'docs'):
        copy_tree(PROJECT / name, source / name)
    for name in ('SwarmCCGimbal.uproject', 'Start-SwarmCC.cmd', 'PROTOCOL.md', '.gitignore'):
        shutil.copy2(PROJECT / name, source / name)
    (source / 'README.md').write_text('# SwarmCC 可编辑源工程\n\n运行演示请使用交付包根目录 Start-Demo.cmd。这里是 UE 5.8.4 源工程，仅修改/重新编译时需要 UE 与 C++ 工具链。\n\n开发与重新打包见 ../../docs/开发与重新打包.md；详细功能和限制见 docs/使用指南.md 与 docs/技术方案3-功能覆盖核对.md。\n\n地形原始输入保存在 SourceData/terrain，资源和网页全部随包。编译前建议将本目录放在 D:/SwarmCCSource 等短英文路径。\n', encoding='utf-8')
    for file in TOOLS.iterdir():
        if file.is_file() and file.suffix.lower() in ('.ps1', '.cmd'):
            shutil.copy2(file, dest / file.name)
    copy_tree(TOOLS / 'docs', dest / 'docs')
    shutil.copy2(dest / 'docs/部署与使用指南.html', dest / 'docs/index.html')
    guide = portable_guide((PROJECT / 'Web/guide.html').read_text(encoding='utf-8-sig'))
    (dest / 'docs/详细使用指南.html').write_text(guide, encoding='utf-8')
    # The same deployed guide is served by the independent UE process.
    (runtime / 'SwarmCCGimbal/Web/guide.html').write_text(guide, encoding='utf-8')
    (source / 'Web/guide.html').write_text(guide, encoding='utf-8')
    verification = dest / 'docs/verification'
    verification.mkdir(exist_ok=True)
    for name in ('api-task-verification.json', 'take02-recording-evidence.json'):
        f = PROJECT.parent / 'qa/ue-core-dualscreen-20261209' / name
        if f.exists():
            shutil.copy2(f, verification / name)
    (verification / 'README.md').write_text('# 验证记录索引\n\n当前独立运行版的验证结论见上一级《部署验收结果》。\n\n- standalone-task-verification.json：独立运行版的 11 项实际任务接口检查。\n- api-task-verification.json：此前开发环境的接口检查，供追溯。\n- take02-recording-evidence.json：此前连续录屏的证据摘要；视频单独交付，不在本工程包内。\n\n历史记录不等于当前运行包、全部操作组合或第二台电脑已经验证。测试程序见 ../../Source/SwarmCC-UE/tests/verify_tasks.py。\n', encoding='utf-8')
    prerequisites = dest / 'Prerequisites'
    prerequisites.mkdir(exist_ok=True)
    for name in ('vc_redist.x64.exe', 'GameInputRedist.msi'):
        shutil.copy2(args.engine / 'Engine/Extras/Redist/en-us' / name, prerequisites / name)
    # App-local official runtime DLLs avoid an installer on supported Windows machines.
    app_local = args.engine / 'Engine/Binaries/ThirdParty/AppLocalDependencies/Win64/x64'
    binary_dirs = [runtime / 'SwarmCCGimbal/Binaries/Win64', runtime / 'Engine/Binaries/Win64']
    for binary_dir in binary_dirs:
        binary_dir.mkdir(parents=True, exist_ok=True)
        for dll in app_local.rglob('*.dll'):
            shutil.copy2(dll, binary_dir / dll.name)
        if args.vc_crt:
            for dll in args.vc_crt.glob('*.dll'):
                shutil.copy2(dll, binary_dir / dll.name)
    license_dir = dest / 'licenses'
    copy_tree(args.engine / 'Engine/Source/ThirdParty/Licenses', license_dir / 'UE-ThirdParty')
    shutil.copy2(PROJECT / 'Data/terrain-source.json', license_dir / 'terrain-source.json')
    shutil.copy2(PROJECT / 'Data/terrain-upgrade/sand-material-source.json', license_dir / 'sand-material-source.json')
    shutil.copy2(TOOLS / 'docs/THIRD_PARTY_NOTICES.md', license_dir / 'THIRD_PARTY_NOTICES.md')
    (dest / 'README-先读我.txt').write_text('SwarmCC 网页主屏 + UE 原生副屏｜Windows 独立运行与源工程包\n\n1. 完整解压到可写目录，勿在压缩软件内部运行。\n2. 双击 Start-Demo.cmd。它会启动 UE 并在就绪后打开主屏网页。\n3. 把 UE 窗口放上屏，浏览器放下屏；单显示器也可左右摆放。\n4. 详细教程：打开使用指南.cmd 或 docs/部署与使用指南.html。\n5. 有问题先运行 Check-Environment.cmd，查看 logs/ 下的结果。\n\n运行演示不需要安装 UE、Visual Studio、Python、Node。包内提供应用本地运行库；遇到VC运行库错误时参照指南手动安装 Prerequisites/vc_redist.x64.exe。仅支持 Windows x64，其他平台需另行构建。\n\nSource/SwarmCC-UE 是可编辑源工程。源码开发依赖与运行演示依赖不同。\n默认96架本地仿真，不连接真实飞机；不能等同完整技术方案验收或实飞系统。\n', encoding='utf-8-sig')
    shutil.copy2(dest / 'README-先读我.txt', dest / 'README.md')
    # No editor installations, saved sessions, recordings, browser profiles or caches are copied.
    (dest / 'PACKAGE-INFO.json').write_text(json.dumps({'name':'SwarmCC Windows standalone and source', 'version':'2026.12.09', 'platform':'Windows x64', 'engine':'5.8.4', 'runtime':'Runtime/Windows/SwarmCCGimbal/Binaries/Win64/SwarmCCGimbal.exe', 'source':'Source/SwarmCC-UE', 'backend':'UE local simulation', 'aircraft':96, 'prerequisites':'Official app-local CRT and DirectX DLLs included; offline installers provided as fallback', 'verification':'See docs/部署验收结果.md; no external computer compatibility claim'}, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'assembled':str(dest), 'files':sum(f.is_file() for f in dest.rglob('*'))}, ensure_ascii=False))

def deliverable_file(path, root):
    relative = path.relative_to(root)
    if not path.is_file() or relative.parts[0].lower() == 'logs':
        return False
    if any(part in ('Saved', '__pycache__') for part in relative.parts):
        return False
    return path.suffix.lower() not in ('.log', '.pid', '.pyc')

def archive(args):
    dest = args.dest.resolve()
    files = sorted(f for f in dest.rglob('*') if deliverable_file(f, dest) and f.name != 'SHA256SUMS.txt')
    (dest / 'SHA256SUMS.txt').write_text(''.join(sha(f)+'  '+f.relative_to(dest).as_posix()+'\n' for f in files), encoding='utf-8')
    out = dest.parent / (dest.name + '.zip')
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=4, allowZip64=True) as z:
        for f in files + [dest / 'SHA256SUMS.txt']:
            z.write(f, dest.name + '/' + f.relative_to(dest).as_posix())
    with zipfile.ZipFile(out) as z:
        bad = z.testzip()
        if bad:
            raise RuntimeError('ZIP CRC failed: ' + bad)
    digest = sha(out)
    out.with_suffix('.zip.sha256').write_text(digest+'  '+out.name+'\n', encoding='utf-8')
    print(json.dumps({'zip':str(out), 'bytes':out.stat().st_size, 'sha256':digest, 'crc':'passed'}, ensure_ascii=False))

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--dest', type=Path, required=True)
    p.add_argument('--runtime', type=Path)
    p.add_argument('--engine', type=Path)
    p.add_argument('--vc-crt', type=Path)
    p.add_argument('--archive-only', action='store_true')
    p.add_argument('--zip', action='store_true')
    a = p.parse_args()
    if not a.archive_only:
        if not a.runtime or not a.engine:
            p.error('--runtime and --engine are required for assembly')
        assemble(a)
    if a.zip or a.archive_only:
        archive(a)

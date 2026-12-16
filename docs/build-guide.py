"""Build the offline user manual from local Markdown; no external assets/dependencies."""
from pathlib import Path
import re
from html import escape

ROOT = Path(__file__).resolve().parent

def inline(text):
    text = escape(text)
    text = re.sub(r'`([^`]+)`', r'<code>\1</code>', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', text)
    def link(match):
        title, path = match.groups()
        if path.startswith('https://'):
            return f'<a href="{path}" target="_blank" rel="noopener noreferrer">{title}</a>'
        if path == '使用指南.md':
            return f'<a href="#guide-1">{title}</a>'
        # UE serves only Web assets. Show local paths as references instead of broken links.
        return f'{title}（<code>{path}</code>）'
    return re.sub(r'\[([^\]]+)\]\(([^\s)]+)\)', link, text)

def render(md, prefix):
    lines = md.splitlines()
    out, nav = [], []
    i = 0
    section_open = False
    hnum = 0
    while i < len(lines):
        line = lines[i].strip()
        if not line:
            i += 1
            continue
        if line.startswith('# '):
            i += 1
            continue
        if line.startswith('## '):
            if section_open:
                out.append('</section>')
            hnum += 1
            anchor = f'{prefix}-{hnum}'
            label = line[3:]
            out.append(f'<section id="{anchor}"><h2>{inline(label)}</h2>')
            nav.append((anchor, label))
            section_open = True
            i += 1
            continue
        if line.startswith('### '):
            out.append(f'<h3>{inline(line[4:])}</h3>')
            i += 1
            continue
        if line.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].strip().startswith('|'):
                cells = [x.strip() for x in lines[i].strip().strip('|').split('|')]
                if not all(re.fullmatch(r'[:\- ]+', c) for c in cells):
                    rows.append(cells)
                i += 1
            out.append('<div class="table-scroll" tabindex="0" role="region" aria-label="横向可滚动对照表"><table>')
            for j, row in enumerate(rows):
                tag = 'th' if j == 0 else 'td'
                if j == 0:
                    out.append('<thead>')
                elif j == 1:
                    out.append('<tbody>')
                scope = ' scope="col"' if j == 0 else ''
                out.append('<tr>' + ''.join(f'<{tag}{scope}>{inline(c)}</{tag}>' for c in row) + '</tr>')
                if j == 0:
                    out.append('</thead>')
            if len(rows) > 1:
                out.append('</tbody>')
            out.append('</table></div>')
            continue
        numbered = re.match(r'^\d+\. (.*)', line)
        if line.startswith('- ') or numbered:
            ordered = bool(numbered)
            tag = 'ol' if ordered else 'ul'
            out.append('<' + tag + '>')
            while i < len(lines):
                item = lines[i].strip()
                match = re.match(r'^\d+\. (.*)', item)
                if ordered and match:
                    content = match.group(1)
                elif not ordered and item.startswith('- '):
                    content = item[2:]
                else:
                    break
                out.append('<li>' + inline(content) + '</li>')
                i += 1
            out.append('</' + tag + '>')
            continue
        out.append('<p>' + inline(line) + '</p>')
        i += 1
    if section_open:
        out.append('</section>')
    return '\n'.join(out), nav

guide, nav = render((ROOT/'使用指南.md').read_text(encoding='utf-8'), 'guide')
audit, audit_nav = render((ROOT/'三份文档逐项核对-1215.md').read_text(encoding='utf-8'), 'audit')
nav_html = ''.join(f'<a href="#{a}">{escape(t)}</a>' for a,t in nav)
audit_nav_html = ''.join(f'<a href="#{a}" class="audit-link">{escape(t)}</a>' for a,t in audit_nav)
html = '''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>SwarmCC 双屏使用指南与功能核对</title>
<style>
:root{--ink:#193642;--muted:#5b6e77;--line:#d6e1e4;--mint:#247c7b;--panel:#f0f6f5;--nav:#142d39}*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:28px}body{margin:0;background:#f9fbfb;color:var(--ink);font:16px/1.85 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}a{color:#226979;text-underline-offset:3px}a:focus-visible,button:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:3px solid #d8a124;outline-offset:3px}button{font:inherit;cursor:pointer}nav{position:fixed;inset:0 auto 0 0;width:260px;overflow:auto;padding:30px 20px;background:var(--nav);color:#c4d9e1}nav strong{display:block;color:#fff;font-size:22px;margin-bottom:4px}nav small{display:block;color:#9cb9c5;margin-bottom:24px}nav a{display:block;color:#d1e4e9;font-size:13px;line-height:1.6;text-decoration:none;padding:7px 8px;border-radius:4px}nav a:hover{background:#264856;color:#fff}.nav-sep{margin:20px 8px 8px;color:#9ad0c2;font-size:12px;letter-spacing:.08em}.audit-link{font-size:12px!important}main{max-width:1460px;margin-left:260px;padding:56px clamp(24px,4vw,72px) 80px}.eyebrow{color:var(--mint);font-size:13px;letter-spacing:.08em;font-weight:700}h1{font-size:36px;line-height:1.3;margin:12px 0 18px;font-weight:700;letter-spacing:-.04em}h2{font-size:24px;line-height:1.5;margin:0 0 22px;letter-spacing:-.02em}h3{font-size:18px;margin:26px 0 12px}p{margin:0 0 16px}section{padding-top:40px;margin-top:34px;border-top:1px solid var(--line)}strong{color:#164b59}li{padding-left:4px;margin-bottom:8px}ol,ul{padding-left:26px;margin:14px 0 24px}.intro{max-width:850px;color:var(--muted)}.actions{display:flex;gap:10px;flex-wrap:wrap;margin:24px 0}.actions a,.actions button{border:1px solid #a6bec7;border-radius:5px;background:white;padding:8px 15px;text-decoration:none;font-size:14px;color:var(--ink)}.actions a:first-child{background:#247c7b;border-color:#247c7b;color:white}.notice{background:var(--panel);border-left:3px solid #65aaa2;padding:18px 22px;margin:22px 0 32px;font-size:15px}.table-scroll{overflow:auto;margin:20px 0 26px;max-width:100%;border:1px solid var(--line);border-radius:5px}table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.75}th,td{padding:12px 14px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line);min-width:115px}th{background:#e8f1f2;font-weight:700;color:#1c4b59}tr:last-child td{border-bottom:0}tbody tr:nth-child(even){background:#f3f7f7}td:first-child{font-weight:500}code{font-family:Consolas,monospace;font-size:.88em;background:#edf2f3;padding:2px 5px;border-radius:3px;overflow-wrap:anywhere}p,td{overflow-wrap:anywhere}details.audit{margin-top:56px;border-top:3px solid #247c7b}summary{cursor:pointer;padding:22px 0;font-size:23px;font-weight:700;color:#164b59}summary small{display:block;font-weight:400;font-size:14px;color:var(--muted)}details.audit table{min-width:760px}details.audit td:first-child{width:60px}footer{margin-top:60px;padding-top:20px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}.mobile-nav{display:none}.backtop{position:fixed;right:22px;bottom:20px;background:white;border:1px solid var(--line);border-radius:5px;padding:8px 13px;text-decoration:none;font-size:13px}@media(max-width:1000px){nav{width:220px;padding:24px 12px}main{margin-left:220px;padding:36px 24px}h1{font-size:30px}th,td{padding:10px}}@media(max-width:720px){nav{position:static;width:auto;padding:18px 20px;max-height:230px}nav small{margin-bottom:10px}nav a{display:inline-block;margin:2px;font-size:12px}.nav-sep,.audit-link{display:none!important}main{margin-left:0;padding:30px 18px}h1{font-size:28px}h2{font-size:22px}body{font-size:15px}.table-scroll table{min-width:550px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}@media print{nav,.actions,.backtop{display:none}main{margin:0;padding:0;max-width:none}body{font-size:10pt;line-height:1.65;background:#fff}h1{font-size:24pt}h2{font-size:17pt;break-after:avoid}h3{break-after:avoid}section{padding-top:16px;margin-top:16px}details.audit{display:block}.table-scroll{overflow:visible;border:0}table,details.audit table,.table-scroll table{min-width:0;font-size:9pt}tr{break-inside:avoid}th,td{padding:6px;min-width:0}.notice{background:transparent}summary{font-size:17pt}a{color:inherit}}
</style></head><body id="top"><nav aria-label="使用指南目录"><strong>SwarmCC</strong><small>双屏仿真使用指南 · 2026-12-15</small>__NAV__<div class="nav-sep">三份文档逐项核对</div>__AUDITNAV__</nav><main><div class="eyebrow">操作主屏 + UE 三维副屏</div><h1>SwarmCC 双屏仿真使用指南</h1><p class="intro">从观察编队、圈选成员，到在地图上绘制航线与区域。每一步都可对照下屏状态和上屏三维画面。</p><div class="actions"><a href="http://127.0.0.1:8765/">打开操作主屏</a><a href="#guide-1">三分钟上手</a><a href="#guide-4">地图选取</a><a href="#guide-11">航线与区域</a><a href="#guide-15">异构节点实验</a><a href="#audit">查看功能覆盖清单</a><button type="button" id="printGuide">打印／保存为 PDF</button></div><div class="notice"><strong>下屏操作，上屏观察。</strong> 本机开发版请先双击工作区的「启动 SwarmCC 双屏.cmd」，等独立三维窗口载入地形，网页显示「UE 已连接」后再操作。指南可离线阅读。</div>__GUIDE__<details class="audit" id="audit"><summary>三份开发文档逐项核对<small>先列修改前的需求与缺项，新增能力与验证范围请看「本轮变更与测试」。</small></summary>__AUDIT__</details><footer>本指南依据当前工程与三份开发文档整理。修改《使用指南.md》或《三份文档逐项核对-1215.md》后，运行 docs/build-guide.py 重新生成此页。</footer></main><a class="backtop" href="#top">回到顶部 ↑</a><script>
function revealAudit(){if(location.hash.startsWith('#audit'))document.querySelector('#audit').open=true;}
addEventListener('hashchange',revealAudit);revealAudit();
document.querySelectorAll('a[href^="#audit"]').forEach(a=>a.addEventListener('click',()=>{document.querySelector('#audit').open=true}));
document.querySelector('#printGuide').addEventListener('click',()=>{document.querySelector('#audit').open=true;window.print()});
addEventListener('beforeprint',()=>{document.querySelector('#audit').open=true});
</script></body></html>'''
html=html.replace('__NAV__',nav_html).replace('__AUDITNAV__',audit_nav_html).replace('__GUIDE__',guide).replace('__AUDIT__',audit)
target=ROOT.parent/'Web'/'guide.html'
target.write_text(html,encoding='utf-8')
assert len(re.findall(r'<section id="',html))==len(nav)+len(audit_nav)
assert all(f'id="{a}"' in html for a,_ in nav+audit_nav)
assert '\ufffd' not in html
print(f'{target.name}: {len(nav)} guide sections, {len(audit_nav)} audit sections, {target.stat().st_size} bytes')

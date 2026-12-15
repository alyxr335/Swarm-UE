"""Generate scientific map layers from the same DEM as the UE terrain.
No added terrain detail or fabricated elevation. Run from any cwd.
"""
import json
from pathlib import Path
import numpy as np
from PIL import Image
import contourpy

ROOT = Path(__file__).resolve().parent
source = ROOT.parent / 'Data/terrain.json'
d = json.loads(source.read_text(encoding='utf-8'))
z = np.array(d['heights']).reshape(d['height'], d['width'])
palette = [(518, '#273e50'), (600, '#375862'), (680, '#526d68'), (760, '#7d8873'), (840, '#acaa86'), (920, '#ddd3ad')]
rgb = np.array([[int(c[i:i+2],16) for i in (1,3,5)] for _, c in palette])
base = np.stack([np.interp(z, [p[0] for p in palette], rgb[:, c]) for c in range(3)],axis=-1)
dy,dx = np.gradient(z, d['heightM']/(d['height']-1), d['widthM']/(d['width']-1))
normal = np.stack([-dx, -dy, np.ones_like(z)],axis=-1)
normal /= np.linalg.norm(normal,axis=-1,keepdims=True)
light = np.array([-.55,-.55,.63]);light /= np.linalg.norm(light)
shade = np.clip(np.sum(normal*light,axis=-1),0,1)*.45+.62
image = Image.fromarray(np.uint8(np.clip(base*shade[...,None],0,255))).resize((1536,1024), Image.Resampling.BICUBIC)
image.save(ROOT/'assets/terrain-height.png',optimize=True)
contours = contourpy.contour_generator(x=np.linspace(0,1600,d['width']),y=np.linspace(0,1067,d['height']),z=z)
parts=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1067"><g fill="none" stroke="#d9e9df" stroke-linejoin="round">']
labels=[]
for h in range(520,921,20):
    lines=sorted(contours.lines(h),key=len,reverse=True)
    for j,line in enumerate(lines):
        if len(line)<5:continue
        path='M'+'L'.join(f'{x:.1f},{y:.1f}' for x,y in line)
        parts.append(f'<path d="{path}" stroke-width="{.95 if h%100==0 else .45}" stroke-opacity="{.45 if h%100==0 else .23}"/>')
        if h%100==0 and j<2 and len(line)>60:
            x,y=line[len(line)//2];labels.append(f'<text x="{x:.1f}" y="{y:.1f}">{h}</text>')
parts.append('</g><g fill="#dbebe2" font-family="Segoe UI,sans-serif" font-size="11" text-anchor="middle" stroke="#263e4c" stroke-width="3" paint-order="stroke">'+''.join(labels)+'</g></svg>')
(ROOT/'assets/terrain-contours.svg').write_text(''.join(parts),encoding='utf-8')
# Keep the full grid for the centre readout; it shares UE's bilinear sampling.
out={k:d[k] for k in ['width','height','heights','source','datum','sourceGridSpacingM','widthM','heightM']}
out.update(minM=float(z.min()),maxM=float(z.max()),contourIntervalM=20,palette=palette)
(ROOT/'assets/terrain-elevation.json').write_text(json.dumps(out,separators=(',',':'),ensure_ascii=False),encoding='utf-8')
print(json.dumps({"minM":float(z.min()),"maxM":float(z.max()),"contourIntervalM":20,"source":d['source']},ensure_ascii=False))

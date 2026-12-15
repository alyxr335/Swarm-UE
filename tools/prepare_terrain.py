"""Reuse the approved satellite/DEM study area; no invented terrain."""
import argparse
import base64
import json
import math
import pathlib
import shutil
import struct

ROOT = pathlib.Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source', type=pathlib.Path, default=ROOT/'SourceData/terrain', help='Folder with terrain-data.js, namib-georeferenced.jpg and terrain-metadata.json')
SOURCE = parser.parse_args().source.resolve()
data = json.loads((SOURCE / 'terrain-data.js').read_text(encoding='utf-8').split('=', 1)[1].strip().rstrip(';'))
meta = data['meta']
grid = struct.unpack('<' + 'h' * (meta['gridWidth'] * meta['gridHeight']), base64.b64decode(data['grid']))

def sample(u, v):
    x = max(0, min(meta['gridWidth']-1, u*meta['gridWidth']-.5))
    y = max(0, min(meta['gridHeight']-1, v*meta['gridHeight']-.5))
    a,b=int(x),int(y)
    c,d=min(a+1,meta['gridWidth']-1),min(b+1,meta['gridHeight']-1)
    fx,fy=x-a,y-b
    at=lambda xx,yy:grid[yy*meta['gridWidth']+xx]
    return round((at(a,b)*(1-fx)+at(c,b)*fx)*(1-fy)+(at(a,d)*(1-fx)+at(c,d)*fx)*fy, 3)

west,south,east,north=meta['bounds']
R=6378137
lat=math.degrees(math.atan(math.sinh((south+north)/2/R)))
lon=math.degrees((west+east)/2/R)
scale=math.cos(math.radians(lat))
w,h=513,343
heights=[sample(x/(w-1),y/(h-1)) for y in range(h) for x in range(w)]
result={
    'width':w,'height':h,'worldWidth':1600,'worldHeight':1067,
    'widthM':(east-west)*scale,'heightM':(north-south)*scale,
    'bounds':meta['bounds'],'originLat':lat,'originLon':lon,
    'baseElevationM':min(grid),'heights':heights,
    'source':meta['demSource'],'datum':meta['demDatum'],
    'imageSource':meta['imageSource'],'imageDate':meta['imageDate'],
    'axes':'X east, Y north, Z up; UE centimetres = local metres * 100',
    'sourceGridSpacingM':meta['demGridSpacingM'],
    'renderGridSpacingM':[(east-west)*scale/(w-1),(north-south)*scale/(h-1)],
    'limits':'Historical imagery and estimated DEM. Not obstacle or safe-flight validation.'
}
(ROOT/'Data').mkdir(exist_ok=True)
(ROOT/'Web/assets').mkdir(parents=True,exist_ok=True)
(ROOT/'Data/terrain.json').write_text(json.dumps(result,separators=(',',':'),ensure_ascii=False),encoding='utf-8')
shutil.copy2(SOURCE/'namib-georeferenced.jpg',ROOT/'Data/terrain.jpg')
shutil.copy2(SOURCE/'namib-georeferenced.jpg',ROOT/'Web/assets/map.jpg')
shutil.copy2(SOURCE/'terrain-metadata.json',ROOT/'Data/terrain-source.json')
print(json.dumps({k:v for k,v in result.items() if k!='heights'},ensure_ascii=False,indent=2))

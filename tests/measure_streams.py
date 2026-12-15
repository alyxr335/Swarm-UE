"""Read-only local stream timing sample; not a video capacity certification."""
import json, time, urllib.request
from pathlib import Path

base='http://127.0.0.1:8765'
started=time.time()
seen={x:{} for x in ('primary','19','20','47','65')}
latencies=[]
ages=[]
failures=[]
state=None
for _ in range(30):
    tick=time.time()
    try:
        with urllib.request.urlopen(base+'/api/state',timeout=5) as r:
            state=json.load(r)
        latencies.append((time.time()-tick)*1000)
        ages.append(max(0,time.time()*1000-state['serverTime']))
        for camera,frames in seen.items():
            with urllib.request.urlopen(base+'/api/frame?camera='+camera,timeout=5) as r:
                r.read()
                frames[r.headers['X-Frame-Sequence']]=float(r.headers['X-Captured-At'])
    except Exception as e:
        failures.append(str(e))
    time.sleep(max(0,.25-(time.time()-tick)))
elapsed=time.time()-started
result={'durationSeconds':elapsed,'sampledAtEpochMs':time.time()*1000,
    'sessionId':None if state is None else state['sessionId'],
    'stateHttpMs':{'median':sorted(latencies)[len(latencies)//2] if latencies else None,'max':max(latencies,default=None)},
    'stateAgeMsMax':max(ages,default=None),
    'channels':{k:{'distinctFrames':len(v),'observedFramesPerSecond':round(max(0,len(v)-1)/elapsed,2),
        'lastCapturedAt':max(v.values(),default=None)} for k,v in seen.items()},
    'errors':failures,'note':'Read-only 30-sample loopback JPEG observation, 96 homogeneous simulation nodes; not 200-node or heterogeneous acceptance.'}
out=Path(__file__).resolve().parents[2]/'qa/ue-gimbal-20261207/stream-measurement.json'
out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result,ensure_ascii=False,indent=2))

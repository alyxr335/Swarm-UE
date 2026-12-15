"""Capture a reversible UE route/region draft for visual inspection, then restore context."""
import json
import time
import uuid
import urllib.request
from pathlib import Path

BASE = 'http://127.0.0.1:8765'
OUT = Path(__file__).resolve().parents[2] / 'qa' / 'ue-gimbal-20261207'

def state():
    with urllib.request.urlopen(BASE + '/api/state', timeout=10) as r:
        return json.load(r)

original = state()
if original['viewMode'] == 'free':
    raise RuntimeError('Choose overview/follow/gimbal first; protocol v1 does not expose the free-camera pose for restoration.')
session = original['sessionId']
plan_id = 'visual-draft-' + uuid.uuid4().hex

def command(kind, **args):
    data = dict(requestId=uuid.uuid4().hex, sessionId=session, kind=kind, **args)
    request = urllib.request.Request(BASE + '/api/command', data=json.dumps(data).encode(), headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(request, timeout=10) as r:
        result = json.load(r)
    assert result['status'] == 'completed', result
    return result

def capture(name):
    after = state()['cameras']['primary']['frameSeq']
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        with urllib.request.urlopen(BASE + '/api/frame?camera=primary', timeout=10) as r:
            jpg = r.read()
            seq = int(r.headers['X-Frame-Sequence'])
            captured = float(r.headers['X-Captured-At'])
        if seq > after + 4:
            (OUT / name).write_bytes(jpg)
            return {'path':str(OUT / name), 'sequence':seq, 'capturedAt':captured}
        time.sleep(.2)
    raise TimeoutError('No new primary frame')

evidence = {'sessionId':session, 'visualAssessment':'Requires human/model inspection; HTTP success is not a rendering pass.'}
try:
    command('plan', phase='draft', planId=plan_id, vehicleIds=['19','20'],
            points=[{'mapX':600,'mapY':420,'aglM':70},{'mapX':780,'mapY':470,'aglM':85}],
            polygon=[{'mapX':600,'mapY':400},{'mapX':820,'mapY':400},{'mapX':820,'mapY':580},{'mapX':600,'mapY':580}])
    command('freeCamera', eastM=-833, northM=279, upM=1800, yawDeg=0, pitchDeg=-75)
    evidence['draft'] = capture('route-region-draft-final.jpg')
    command('plan', phase='cancel', planId=plan_id)
    evidence['cancelled'] = capture('route-region-cancelled-final.jpg')
finally:
    command('plan', phase='cancel', planId=plan_id)
    command('view', mode=original['viewMode'], vehicleId=original['selectedVehicleId'])
    final = state()
    evidence['noTestPlanRemaining'] = all(p['planId'] != plan_id for p in final.get('plans', []))
    evidence['originalPlansPreserved'] = final.get('plans', []) == original.get('plans', [])
    (OUT / 'plan-rendering-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(evidence, ensure_ascii=False))

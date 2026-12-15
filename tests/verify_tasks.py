#!/usr/bin/env python3
"""Exercise actual local UE group commands and mission dependencies.

Requires a fresh, idle UE runtime and --allow-persistent-test-state. This suite
moves UAV 1 over a short route, toggles UAV 2's simulated link, and restores
positions/links/gimbals in finally. Test plans, missions, commands and execution
records remain; restart UE before recording or operator work. Never calls flight
hardware, starts UE, or drives the UI.
"""
from __future__ import annotations
import argparse
import copy
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import time
import traceback
import urllib.parse
import uuid

from verify_bridge import Bridge, require


class TaskSuite:
    def __init__(self, bridge):
        self.b=bridge
        self.prefix='tasks-'+uuid.uuid4().hex
        self.rows=[]
        self.initial=None
        self.plan=None
        self.mutated=False

    def check(self,name,fn):
        started=time.monotonic()
        try:
            evidence=fn()
            row={'name':name,'status':'passed','evidence':evidence}
        except Exception as exc:
            row={'name':name,'status':'failed','error':str(exc),'traceback':traceback.format_exc(limit=4)}
        row['seconds']=round(time.monotonic()-started,3)
        self.rows.append(row)
        print(f"[{row['status'].upper()}] {name}",flush=True)
        return row['status']=='passed'

    def command(self,kind,fail=False,**fields):
        self.mutated=True
        payload=self.b.payload(kind,**fields)
        status,_,raw=self.b.request('/api/command',payload)
        reply=json.loads(raw)
        require(reply.get('requestId')==payload['requestId'],'Request identity mismatch')
        require(reply.get('status')==('failed' if fail else reply.get('status')),'Expected command rejection')
        if fail:
            require(reply.get('status')=='failed' and bool(reply.get('reason')),f'Expected rejection: {reply}')
        else:
            require(status==200 and reply.get('status') in ('completed','accepted'),f'Command failed: {reply}')
        return reply

    def wait(self,condition,timeout=12):
        deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            state=self.b.state()
            value=condition(state)
            if value:return value
            time.sleep(.08)
        raise AssertionError('Timed out waiting for actual UE state')

    def item(self,collection,key,value,state=None):
        return next((x for x in (state or self.b.state()).get(collection,[]) if x[key]==value),None)

    def vehicle(self,id='1',state=None):
        return self.item('vehicles','id',id,state)

    def group(self,id,state=None):
        return self.item('groupCommands','groupCommandId',id,state)

    def mission(self,id,state=None):
        return self.item('missions','missionId',id,state)

    def node(self,id,type,depends=(),members=('1',),**params):
        return {'id':id,'type':type,'vehicleIds':list(members),'dependsOn':list(depends),**params}

    def save(self,id,nodes):
        return self.command('mission',action='save',missionId=id,name='API验收任务',nodes=nodes)['revision']

    def start(self,id,revision):
        return self.command('mission',action='start',missionId=id,revision=revision)

    def route_fields(self):
        return {'planId':self.plan['planId'],'appliedAt':self.plan['updatedAt'],'speedMps':12}

    def preflight(self):
        state=self.b.state()
        require(state.get('source')=='UE_LOCAL_SIMULATION','Only local UE simulation is supported')
        require('groupCommands' in state and 'missions' in state,'Updated task backend is not loaded')
        require(not state.get('plans') and not state.get('executions') and not state.get('missions') and not state.get('groupCommands'),'Restart into a fresh idle runtime first')
        require(not state.get('manualControl'),'Manual control is active')
        self.initial=copy.deepcopy(state)
        self.b.session=state['sessionId']
        require(self.vehicle('1',state)['linkState']=='connected' and self.vehicle('2',state)['linkState']=='connected','Test aircraft must initially be connected')
        if not state['running']:self.command('simulation',running=True)
        return {'sessionId':state['sessionId'],'aircraft':len(state['vehicles'])}

    def group_partial_retry(self):
        self.command('link',vehicleId='2',connected=False)
        reply=self.command('groupCommand',action='preview',operation='hover',vehicleIds=['1','2'])
        id=reply['groupCommandId']
        require(self.group(id)['status']=='preview','Preview unexpectedly executed')
        self.command('groupCommand',action='confirm',groupCommandId=id)
        first=self.group(id)
        require(first['status']=='partial',f'Expected partial outcome: {first}')
        results={r['vehicleId']:r for r in first['results']}
        require(results['1']['status']=='completed' and results['2']['status']=='failed','Offline member not isolated')
        self.command('groupCommand',action='confirm',groupCommandId=id)
        require(self.group(id)==first,'Repeated confirm changed a completed command')
        self.command('link',vehicleId='2',connected=True)
        self.command('groupCommand',action='retry',groupCommandId=id)
        after=self.group(id)
        require(after['status']=='completed','Retry did not complete recovered member')
        require(next(r for r in after['results'] if r['vehicleId']=='1')==results['1'],'Retry repeated a successful member')
        self.command('groupCommand',action='retry',groupCommandId=id,fail=True)
        return {'groupCommandId':id,'firstStatus':first['status'],'retryStatus':after['status']}

    def cancelled_preview(self):
        id=self.command('groupCommand',action='preview',operation='hover',vehicleIds=['1'])['groupCommandId']
        self.command('groupCommand',action='cancel',groupCommandId=id)
        self.command('groupCommand',action='confirm',groupCommandId=id,fail=True)
        require(self.group(id)['status']=='cancelled','Cancelled preview survived')
        return {'groupCommandId':id}

    def route_completion(self):
        v=self.vehicle();frame=self.b.state()['coordinateFrame']
        points=[{'mapX':v['mapX'],'mapY':v['mapY'],'aglM':v['aglM']},
                {'mapX':v['mapX']+12/frame['widthM']*1600,'mapY':v['mapY'],'aglM':v['aglM']}]
        plan_id=self.prefix+'-route'
        self.command('plan',phase='apply',planId=plan_id,vehicleIds=['1','2'],points=points,polygon=[])
        self.plan=next(p for p in self.b.state()['plans'] if p['planId']==plan_id)
        fields=self.route_fields()
        self.command('groupCommand',action='preview',operation='route',vehicleIds=['3'],fail=True,**fields)
        self.command('groupCommand',action='preview',operation='route',vehicleIds=['1'],fail=True,**{**fields,'appliedAt':fields['appliedAt']-1})
        id=self.command('groupCommand',action='preview',operation='route',vehicleIds=['1'],**fields)['groupCommandId']
        self.command('groupCommand',action='confirm',groupCommandId=id)
        self.wait(lambda s:self.group(id,s)['status']=='completed')
        end=self.vehicle()
        moved=math.dist([v[k] for k in ('xM','yM','zM')],[end[k] for k in ('xM','yM','zM')])
        require(moved>10,'Route completed without real movement')
        record=copy.deepcopy(self.group(id))
        count=len(self.b.state()['executions'])
        self.command('groupCommand',action='confirm',groupCommandId=id)
        require(len(self.b.state()['executions'])==count and self.group(id)==record,'Repeated confirm restarted route')
        return {'groupCommandId':id,'movedM':moved,'executionId':record['results'][0]['executionId']}

    def graph_validation(self):
        base=self.prefix+'-invalid'
        cases=[
            [self.node('a','hover',['b']),self.node('b','hover',['a'])],
            [self.node('a','hover',['missing'])],
            [self.node('a','hover',members=['999'])],
            [self.node('a','route')],
            [self.node('a','hover'),self.node('b','hover')],
            [self.node('a','gimbal',yawDeg=0,pitchDeg=-35,fovDeg=0)]
        ]
        reasons=[]
        for nodes in cases:reasons.append(self.command('mission',action='validate',missionId=base,nodes=nodes,fail=True)['reason'])
        require(self.mission(base) is None,'Invalid graphs were persisted')
        parallel=self.command('mission',action='validate',missionId=base,nodes=[self.node('a','hover'),self.node('b','hover',members=['2'])])
        require(parallel.get('valid') is True,'Independent aircraft branches were rejected')
        return {'rejections':reasons,'independentBranchesValid':True}

    def mission_route_wait_pause(self):
        id=self.prefix+'-lifecycle'
        nodes=[self.node('route','route',**self.route_fields()),
               self.node('gimbal','gimbal',['route'],yawDeg=20,pitchDeg=-60,fovDeg=55),
               self.node('wait','wait',['gimbal'],waitSeconds=1.4),
               self.node('hover','hover',['wait'])]
        rev1=self.save(id,nodes);rev2=self.save(id,nodes)
        self.command('mission',action='start',missionId=id,revision=rev1,fail=True)
        self.start(id,rev2)
        current=self.wait(lambda s:(m if (m:=self.mission(id,s)) and m['nodes'][2]['status']=='running' else None))
        require(current['nodes'][0]['status']=='completed' and current['nodes'][1]['status']=='completed' and current['nodes'][3]['status']=='pending','Dependencies unlocked too early')
        self.command('mission',action='pause',missionId=id)
        before=self.mission(id)['nodes'][2]['waitRemaining'];time.sleep(.35);after=self.mission(id)['nodes'][2]['waitRemaining']
        require(abs(after-before)<.001,'Wait clock advanced while mission paused')
        self.command('mission',action='resume',missionId=id)
        done=self.wait(lambda s:(m if (m:=self.mission(id,s)) and m['status']=='completed' else None))
        require(all(n['status']=='completed' for n in done['nodes']),'Not all nodes completed')
        g=self.b.state()['gimbals']['1'];require(g['yawDeg']==20 and g['pitchDeg']==-60 and g['fovDeg']==55,'Gimbal node did not apply actual camera values')
        return {'missionId':id,'revision':rev2,'savedVersions':done['savedVersions'],'waitWhilePaused':[before,after]}

    def mission_external_override(self):
        id=self.prefix+'-override';nodes=[self.node('wait','wait',waitSeconds=2),self.node('later','returnHome',['wait'])]
        self.start(id,self.save(id,nodes))
        self.wait(lambda s:self.mission(id,s)['nodes'][0]['status']=='running')
        group=self.command('groupCommand',action='preview',operation='hover',vehicleIds=['1'])['groupCommandId']
        self.command('groupCommand',action='confirm',groupCommandId=group)
        time.sleep(.15)
        m=self.mission(id)
        require(m['status']=='stopped' and m['nodes'][1]['status']=='blocked' and not m['nodes'][1]['executionId'],'Old task resumed after external takeover')
        manual_id=self.prefix+'-manual'
        self.start(manual_id,self.save(manual_id,nodes))
        self.wait(lambda s:self.mission(manual_id,s)['nodes'][0]['status']=='running')
        lease=self.command('manual',action='acquire',vehicleId='1')
        try:
            manual=self.mission(manual_id)
            require(manual['status']=='stopped' and manual['nodes'][1]['status']=='blocked','Manual takeover left old task armed')
        finally:self.command('manual',action='release',vehicleId='1',controlId=lease['controlId'])
        return {'missionId':id,'status':m['status'],'blocked':m['nodes'][1]['status'],'manualTakeoverStatus':manual['status']}

    def offline_group_no_takeover(self):
        id=self.prefix+'-offline-takeover'
        self.start(id,self.save(id,[self.node('wait','wait',members=['2'],waitSeconds=4)]))
        self.wait(lambda s:self.mission(id,s)['nodes'][0]['status']=='running')
        self.command('link',vehicleId='2',connected=False)
        group=self.command('groupCommand',action='preview',operation='hover',vehicleIds=['2'])['groupCommandId']
        self.command('groupCommand',action='confirm',groupCommandId=group)
        require(self.group(group)['status']=='failed','Offline group action was not rejected per member')
        require(self.mission(id)['status']=='running','A failed offline command incorrectly took over a mission')
        self.command('mission',action='stop',missionId=id)
        self.command('link',vehicleId='2',connected=True)
        return {'groupStatus':'failed','missionBeforeExplicitStop':'running'}

    def mission_failure_blocks(self):
        id=self.prefix+'-failure';nodes=[self.node('route','route',members=['2'],**self.route_fields()),self.node('later','hover',['route'],members=['2'])]
        revision=self.save(id,nodes)
        self.command('link',vehicleId='2',connected=False)
        self.start(id,revision)
        m=self.wait(lambda s:(m if (m:=self.mission(id,s)) and m['status']=='failed' else None))
        require(m['nodes'][0]['status']=='failed' and m['nodes'][1]['status']=='blocked','Failure incorrectly released dependency')
        self.command('link',vehicleId='2',connected=True)
        return {'missionId':id,'reason':m['nodes'][0]['reason']}

    def nonchannel_freeze(self):
        require('1' not in self.b.state()['channels'],'Fixture aircraft is unexpectedly in video channels')
        self.command('freeze',vehicleId='1',frozen=True)
        require(self.vehicle()['videoFrozen'] is True,'Source freeze not available in per-vehicle state')
        self.command('freeze',vehicleId='1',frozen=False)
        require(self.vehicle()['videoFrozen'] is False,'Non-channel source could not resume')
        return {'vehicleId':'1','videoFrozen':False}

    def cleanup(self):
        if not self.initial:return {'mutated':False}
        for m in self.b.state().get('missions',[]):
            if m['missionId'].startswith(self.prefix) and m['status'] in ('running','paused'):self.command('mission',action='stop',missionId=m['missionId'])
        for id in ('1','2'):self.command('link',vehicleId=id,connected=True)
        self.command('vehicleAction',action='hover',vehicleIds=['1','2'])
        self.command('simulation',running=True)
        reply=self.command('vehicleAction',action='returnHome',vehicleIds=['1','2'])
        self.wait(lambda s:any(e['executionId']==reply['executionId'] and e['status']=='completed' for e in s['executions']),timeout=20)
        for id in ('1','2'):
            original=self.vehicle(id,self.initial)
            self.command('gimbal',vehicleId=id,**self.initial['gimbals'][id])
            self.command('freeze',vehicleId=id,frozen=original.get('videoFrozen',False))
            self.command('link',vehicleId=id,connected=original['linkState']=='connected')
        self.command('simulation',running=self.initial['running'])
        return {'restored':'UAV 1/2 home positions, links, camera parameters, freeze and simulation-run state','restartRequired':True}

    def run(self):
        if not self.check('fresh_local_runtime_preflight',self.preflight):return
        try:
            for name,fn in [('group_partial_failed_only_retry',self.group_partial_retry),('preview_cancel_blocks_confirm',self.cancelled_preview),('route_real_motion_and_confirm_idempotence',self.route_completion),('dag_validation_rejections',self.graph_validation),('versioned_actual_route_gimbal_wait_pause_resume',self.mission_route_wait_pause),('external_group_manual_override_blocks_future_nodes',self.mission_external_override),('offline_group_failure_does_not_take_over_mission',self.offline_group_no_takeover),('offline_failure_blocks_dependencies',self.mission_failure_blocks),('nonchannel_camera_freeze_resume',self.nonchannel_freeze)]:
                if not self.check(name,fn):break
        finally:self.check('cleanup_and_persistent_state_notice',self.cleanup)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url',default='http://127.0.0.1:8765')
    parser.add_argument('--output',type=Path,default=Path(__file__).resolve().parents[1]/'Saved'/'task-verification.json')
    parser.add_argument('--allow-persistent-test-state',action='store_true')
    args=parser.parse_args()
    url=urllib.parse.urlparse(args.base_url)
    if url.scheme!='http' or url.hostname not in ('localhost','127.0.0.1','::1'):parser.error('Local HTTP simulation only')
    if not args.allow_persistent_test_state:parser.error('Require --allow-persistent-test-state and an isolated runtime; restart afterward')
    suite=TaskSuite(Bridge(args.base_url,8));suite.run()
    passed=sum(row['status']=='passed' for row in suite.rows)
    report={'finishedAt':datetime.now(timezone.utc).isoformat(),'sessionId':suite.b.session,'passed':passed==11 and len(suite.rows)==11,'checks':suite.rows,'restartRequired':suite.mutated,'limits':['API simulation behavior; native visuals and UI require separate inspection.','No physical-flight, collision-avoidance or sensor-accuracy validation.']}
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'{passed}/{len(suite.rows)} passed; expected 11. Report: {args.output.resolve()}',flush=True)
    return 0 if report['passed'] else 1


if __name__=='__main__':raise SystemExit(main())

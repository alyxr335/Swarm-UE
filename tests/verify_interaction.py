#!/usr/bin/env python3
"""Verify real local UE motion; never start/restart UE or contact flight hardware.

Requires --allow-persistent-applied-plans and a fresh, idle service (empty plans
and executions). The suite moves UAV 19, returns it to its initial home, and
restores selection/scope/view/running settings. Applied plans, execution history,
and taskStatus cannot be deleted/restored via protocol v1: restart UE after this
test, even on success. Close interactive controls while running this suite.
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

from verify_bridge import Bridge, finite, require


def position(vehicle):
    return tuple(vehicle[k] for k in ('xM', 'yM', 'zM'))


def distance(a, b):
    return math.dist(position(a), position(b))


class InteractionSuite:
    def __init__(self, bridge):
        self.b = bridge
        self.rows = []
        self.initial = None
        self.target = '19'
        self.prefix = 'interaction-' + uuid.uuid4().hex
        self.plan_ids = []
        self.execution_ids = []
        self.current_control = None
        self.mutated = False
        self.cleanup_result = None

    def check(self, name, action):
        started = time.monotonic()
        try:
            result = {'name': name, 'status': 'passed', 'evidence': action()}
        except Exception as exc:
            result = {'name': name, 'status': 'failed', 'error': str(exc),
                      'traceback': traceback.format_exc(limit=4)}
        result['durationSeconds'] = round(time.monotonic()-started, 3)
        self.rows.append(result)
        print(f"[{result['status'].upper()}] {name}", flush=True)
        return result['status'] == 'passed'

    def send(self, payload, expected='completed', error_code=None):
        status, _, raw = self.b.request('/api/command', payload)
        response = json.loads(raw)
        require(response.get('requestId') == payload['requestId'], f'Wrong requestId: {response}')
        require(response.get('sessionId') == self.b.session, f'Wrong session: {response}')
        require(response.get('status') == expected,
                f"Expected {expected}, HTTP {status}: {response}")
        if expected == 'failed':
            require(bool(response.get('errorCode')) and bool(response.get('reason')), 'Unexplained failure')
            if error_code:
                require(response['errorCode'] == error_code, f'Wrong rejection code: {response}')
        else:
            require(200 <= status < 300, f'Unexpected HTTP {status}')
            require(finite(response.get('appliedAt')) and response['appliedAt'] > 0, 'No appliedAt')
        return response

    def command(self, kind, expected='completed', error_code=None, **kwargs):
        self.mutated = True
        return self.send(self.b.payload(kind, **kwargs), expected, error_code)

    def vehicle(self, state=None, vehicle_id=None):
        state = state or self.b.state()
        return next(v for v in state['vehicles'] if v['id'] == (vehicle_id or self.target))

    def execution(self, execution_id, state=None):
        state = state or self.b.state()
        item = next((e for e in state.get('executions', []) if e['executionId'] == execution_id), None)
        require(item is not None, f'Execution disappeared: {execution_id}')
        return item

    def sample(self, seconds=.4):
        first = self.b.state()
        time.sleep(seconds)
        last = self.b.state()
        require(last['serverTime'] > first['serverTime'], 'State time did not advance')
        require(last['sequence'] > first['sequence'], 'State sequence did not advance')
        return first, last

    def stationary(self, seconds=.4, vehicle_id=None):
        first, last = self.sample(seconds)
        a, b = self.vehicle(first, vehicle_id), self.vehicle(last, vehicle_id)
        moved = distance(a, b)
        require(moved < .025, f'Expected hover; moved {moved:.4f} m')
        require(all(abs(b['velocity'][k]) < .001 for k in ('eastMps', 'northMps', 'upMps')),
                f'Hover velocity nonzero: {b["velocity"]}')
        require(b['telemetryAt'] > a['telemetryAt'], 'Hover was stale telemetry rather than a live stable position')
        return {'from': position(a), 'to': position(b), 'distanceM': moved,
                'telemetryAdvanced': True, 'taskStatus': b['taskStatus'], 'flightState': b['flightState']}

    def acquire(self):
        result = self.command('manual', action='acquire', vehicleId=self.target)
        control = result.get('controlId')
        require(isinstance(control, str) and bool(control), 'acquire missing controlId')
        self.current_control = control
        return control

    def release(self):
        if not self.current_control:
            return
        control = self.current_control
        current = self.b.state().get('manualControl')
        if current and current.get('controlId') == control:
            self.command('manual', action='release', vehicleId=self.target, controlId=control)
        self.current_control = None

    def manual_payload(self, control, seq, east=0, north=0, up=0):
        return self.b.payload('manual', action='input', vehicleId=self.target,
                              controlId=control, inputSeq=seq, eastMps=east, northMps=north, upMps=up)

    def drive(self, seconds=.8, east=6, north=0, up=0):
        start = self.b.state()
        control = self.acquire()
        until = time.monotonic()+seconds
        seq = 0
        while time.monotonic() < until:
            seq += 1
            self.send(self.manual_payload(control, seq, east, north, up))
            time.sleep(.09)
        end = self.b.state()
        self.release()
        a, b = self.vehicle(start), self.vehicle(end)
        require(distance(a,b) > .4, f'Commands acknowledged but position did not change: {position(a)} -> {position(b)}')
        require(east == 0 or (b['xM']-a['xM'])*east > 0, 'Motion east axis has wrong sign')
        require(north == 0 or (b['yM']-a['yM'])*north > 0, 'Motion north axis has wrong sign')
        require(up == 0 or (b['zM']-a['zM'])*up > 0, 'Motion up axis has wrong sign')
        require(distance(self.vehicle(start,'20'), self.vehicle(end,'20')) < .025,
                'Single-vehicle control moved unselected UAV 20')
        return {'controlId': control, 'inputs': seq, 'from':position(a),'to':position(b),
                'distanceM':distance(a,b), 'unselected20Stable':True, 'releasedHover':self.stationary()}

    def preflight(self):
        state = self.b.state()
        require(state.get('source') == 'UE_LOCAL_SIMULATION' and state.get('schemaVersion') == 1,
                'Only documented local UE simulation is supported')
        self.b.session = state['sessionId']
        require(not state.get('plans'), 'Fresh restart required: applied plans cannot be deleted')
        require(not state.get('executions'), 'Fresh restart required: pre-existing execution history found')
        require(state.get('manualControl') is None, 'An operator already owns a manual control lease')
        require(len(state['vehicles']) == 96, 'Expected the existing 96-vehicle scenario')
        require(all(v.get('flightState') == 'hover' and v.get('taskStatus') == 'idle' for v in state['vehicles']),
                'Fresh default hover/idle scene required; refusing to replace user flight state')
        require(self.vehicle(state)['linkState'] == 'connected', 'Test UAV 19 must be online')
        self.initial = copy.deepcopy(state)
        return {'sessionId':self.b.session,'target':self.target,'requiresRestartAfterward':True}

    def default_hover(self):
        if not self.initial['running']:
            self.command('simulation', running=True)
        first, last = self.sample(.7)
        moves = {v['id']:distance(v,self.vehicle(last,v['id'])) for v in first['vehicles']}
        require(max(moves.values()) < .025, f'Default scene automatically moved: {moves}')
        require(self.vehicle(last)['telemetryAt'] > self.vehicle(first)['telemetryAt'], 'No live telemetry')
        return {'all96Stable':True,'maxDistanceM':max(moves.values()),'running':last['running']}

    def sequence_release(self):
        before = self.vehicle()
        control = self.acquire()
        self.send(self.manual_payload(control, 1))
        duplicate = self.send(self.manual_payload(control, 1), 'failed', 'INPUT_SEQUENCE')
        older = self.send(self.manual_payload(control, 0), 'failed', 'INPUT_SEQUENCE')
        s = self.b.state()
        require(s['manualControl']['inputSeq'] == 1, 'Rejected sequence changed accepted inputSeq')
        self.release()
        late = self.send(self.manual_payload(control, 2, east=6), 'failed', 'CONTROL_EXPIRED')
        require(self.b.state()['manualControl'] is None, 'Released token reacquired control')
        stable = self.stationary(.3)
        require(distance(before,self.vehicle()) < .025, 'Zero/rejected inputs moved UAV')
        return {'duplicate':duplicate,'older':older,'lateAfterRelease':late,'stable':stable}

    def invalid_manual(self):
        cases = [({'eastMps':'6'},'INVALID_PARAMETERS'),({'eastMps':21},'INVALID_PARAMETERS'),
                 ({'eastMps':20,'northMps':20},'INVALID_PARAMETERS'),({'upMps':11},'INVALID_PARAMETERS'),
                 ({'inputSeq':1.5},'INPUT_SEQUENCE'),({'inputSeq':True},'INPUT_SEQUENCE')]
        evidence = []
        for changes, code in cases:
            control = self.acquire()
            payload = self.manual_payload(control,1)
            payload.update(changes)
            before = self.vehicle()
            result = self.send(payload,'failed',code)
            state = self.b.state()
            if state['manualControl'] is not None:
                require(state['manualControl']['inputSeq'] == 0, 'Invalid input advanced sequence')
            require(distance(before,self.vehicle(state)) < .025, 'Invalid input moved vehicle')
            self.release()
            evidence.append({'input':changes,'rejection':result})
        return {'cases':evidence}

    def watchdog(self):
        start = self.vehicle()
        control = self.acquire()
        original = self.manual_payload(control,1,east=6)
        accepted = self.send(original)
        time.sleep(.28)
        moving = self.vehicle()
        require(moving['xM']-start['xM'] > .15, 'Accepted manual input did not move before expiry')
        time.sleep(.45)
        require(self.b.state()['manualControl'] is None, '500 ms watchdog failed to clear lease')
        stable = self.stationary(.35)
        replay = self.send(original)
        require(replay == accepted, 'Idempotent replay did not return original receipt')
        require(self.b.state()['manualControl'] is None, 'Cached request replay renewed expired lease')
        late = self.send(self.manual_payload(control,2,east=6),'failed','CONTROL_EXPIRED')
        stable_after_late = self.stationary(.25)
        self.current_control = None
        return {'movementBeforeExpiryM':moving['xM']-start['xM'],'watchdogHover':stable,
                'cachedReplyDidNotRenew':True,'lateInput':late,'stableAfterLatePacket':stable_after_late}

    def invalid_does_not_renew(self):
        control = self.acquire()
        self.send(self.manual_payload(control,1))
        time.sleep(.28)
        bad = self.manual_payload(control,2,east=21)
        rejected = self.send(bad,'failed','INVALID_PARAMETERS')
        time.sleep(.3)
        require(self.b.state()['manualControl'] is None, 'Invalid input incorrectly renewed lease')
        self.current_control = None
        return {'rejection':rejected,'expiredWithoutRenewal':True,'hover':self.stationary(.2)}

    def focus_revokes(self):
        self.command('selection',vehicleId=self.target,vehicleIds=[self.target,'20'])
        control = self.acquire()
        self.send(self.manual_payload(control,1))
        self.command('selection',vehicleId='20',vehicleIds=[self.target,'20'])
        require(self.b.state()['manualControl'] is None, 'Switching focus retained old manual control')
        rejection = self.send(self.manual_payload(control,2,east=5),'failed','CONTROL_EXPIRED')
        self.current_control = None
        self.command('selection',vehicleId=self.target,vehicleIds=[self.target,'20'])
        return {'lateOldFocusInput':rejection,'hover':self.stationary(.25)}

    def make_plan(self, suffix, east_m=80, region_only=False):
        state = self.b.state()
        v = self.vehicle(state)
        px = v['mapX']; py = v['mapY']; dx = east_m/state['coordinateFrame']['widthM']*1600
        plan_id = self.prefix+'-'+suffix
        self.plan_ids.append(plan_id)
        points = [] if region_only else [{'mapX':px,'mapY':py,'aglM':v['aglM']},
                                        {'mapX':px+dx,'mapY':py,'aglM':v['aglM']}]
        payload = {'planId':plan_id,'vehicleIds':[self.target],'points':points,
                   'polygon':[{'mapX':px-2,'mapY':py-2},{'mapX':px+2,'mapY':py-2},
                              {'mapX':px+2,'mapY':py+2},{'mapX':px-2,'mapY':py+2}]}
        self.command('plan',phase='apply',**payload)
        applied = next(p for p in self.b.state()['plans'] if p['planId']==plan_id and p['phase']=='apply')
        return payload,applied

    def start_plan(self, applied, speed=8):
        result = self.command('executePlan',expected='accepted',action='start',planId=applied['planId'],
                              appliedAt=applied['updatedAt'],speedMps=speed)
        eid = result.get('executionId')
        require(isinstance(eid,str) and eid,'Accepted start missing executionId')
        self.execution_ids.append(eid)
        return eid,result

    def invalid_plan_execution(self):
        _, area = self.make_plan('area-only',region_only=True)
        before = self.vehicle()
        area_reply = self.command('executePlan',expected='failed',error_code='NO_ROUTE',action='start',
                                  planId=area['planId'],appliedAt=area['updatedAt'],speedMps=8)
        _, route = self.make_plan('stale-route')
        stale_reply = self.command('executePlan',expected='failed',error_code='PLAN_REVISION',action='start',
                                   planId=route['planId'],appliedAt=route['updatedAt']-1000,speedMps=8)
        require(not self.b.state()['executions'],'Rejected start created execution')
        stable=self.stationary(.25)
        require(distance(before,self.vehicle()) < .025,'Rejected start changed position')
        return {'polygonOnly':area_reply,'staleAppliedAt':stale_reply,'stable':stable}

    def route_lifecycle(self):
        payload,applied = self.make_plan('main')
        before=self.vehicle()
        eid,receipt=self.start_plan(applied)
        first=self.execution(eid)
        require(first['status']=='executing' and first['progressPct']<100,'Start receipt was mistaken for completion')
        time.sleep(.6)
        moving=self.vehicle()
        require(moving['xM']-before['xM']>.5,'Route was accepted without actual eastward motion')
        self.command('executePlan',action='pause',executionId=eid)
        paused=self.execution(eid)
        require(paused['status']=='paused','Pause state not reflected')
        pause_hover=self.stationary(.45)
        pause_cursor=self.vehicle()['waypointIndex']
        draft=copy.deepcopy(payload)
        draft['points'][1]['mapX']=draft['points'][0]['mapX']-80/self.b.state()['coordinateFrame']['widthM']*1600
        self.command('plan',phase='draft',**draft)
        require(self.execution(eid)['appliedAt']==applied['updatedAt'],'Draft changed running revision snapshot')
        require(self.vehicle()['waypointIndex']==pause_cursor,'Draft reset paused route cursor')
        plans=[p for p in self.b.state()['plans'] if p['planId']==payload['planId']]
        require(next(p for p in plans if p['phase']=='apply')['points']==payload['points'],'Draft overwrote applied route')
        resume_before=self.vehicle()
        resume_reply=self.command('executePlan',expected='accepted',action='resume',executionId=eid)
        time.sleep(.6)
        resumed=self.vehicle()
        require(resumed['xM']-resume_before['xM']>.5,'Resume followed reversed draft or did not move')
        require(self.execution(eid)['progressPct']>paused['progressPct'],'Progress failed to advance after resume')
        self.command('executePlan',action='stop',executionId=eid)
        require(self.execution(eid)['status']=='stopped','Stop did not end execution')
        stop_hover=self.stationary(.4)
        require(self.vehicle()['flightState']=='hover','Stopped vehicle not hovering')
        self.command('plan',phase='cancel',planId=payload['planId'])
        return {'executionId':eid,'startReceipt':receipt,'firstState':first,'movementM':distance(before,moving),
                'pausedCursor':pause_cursor,'paused':pause_hover,'draftOpposesAppliedRoute':True,
                'snapshotAppliedAt':applied['updatedAt'],'resumeReceipt':resume_reply,
                'resumeEastwardM':resumed['xM']-resume_before['xM'],'stopped':stop_hover}

    def short_route_completes(self):
        payload,applied=self.make_plan('short',east_m=3)
        initial=self.vehicle()
        eid,receipt=self.start_plan(applied,speed=5)
        deadline=time.monotonic()+8
        samples=[]
        while time.monotonic()<deadline:
            state=self.b.state(); vehicle=self.vehicle(state); execution=self.execution(eid,state)
            samples.append({'position':position(vehicle),'progressPct':execution['progressPct'],
                            'waypointIndex':vehicle['waypointIndex'],'status':execution['status']})
            if execution['status']=='completed':
                break
            time.sleep(.15)
        require(execution['status']=='completed','Short route failed to reach completion within 8 seconds')
        require(vehicle['waypointIndex']==2 and execution['progressPct']==100,'Completion cursor/progress is wrong')
        require(abs(vehicle['xM']-(initial['xM']+3))<.08 and abs(vehicle['yM']-initial['yM'])<.08,
                'Completed status without arrival at final XY coordinates')
        require(abs(vehicle['aglM']-payload['points'][-1]['aglM'])<.08,'Final altitude differs from route AGL')
        require(vehicle['flightState']=='hover','Completed route is not hovering')
        return {'receipt':receipt,'executionId':eid,'samples':samples,'atFinalWaypoint':True,
                'completedHover':self.stationary(.3)}

    def cleanup(self):
        if self.initial is None or not self.mutated:
            return {'mutationsMade':False,'requiresOwnerRestart':False}
        self.release()
        state=self.b.state()
        for eid in self.execution_ids:
            execution=self.execution(eid,state)
            if execution['status'] in ('executing','paused'):
                self.command('executePlan',action='stop',executionId=eid)
        for plan_id in self.plan_ids:
            self.command('plan',phase='cancel',planId=plan_id)
        self.command('simulation',running=True)
        home_receipt=self.command('vehicleAction',expected='accepted',action='returnHome',vehicleIds=[self.target])
        home_eid=home_receipt['executionId']; self.execution_ids.append(home_eid)
        deadline=time.monotonic()+20
        while time.monotonic()<deadline:
            current=self.b.state()
            if self.execution(home_eid,current)['status']=='completed':
                break
            time.sleep(.2)
        require(self.execution(home_eid,current)['status']=='completed','Cleanup returnHome timed out')
        require(distance(self.vehicle(self.initial),self.vehicle(current))<.05,'Cleanup did not restore initial home position')
        self.command('selection',vehicleId=self.initial['selectedVehicleId'],
                     vehicleIds=self.initial.get('selectedVehicleIds',[self.initial['selectedVehicleId']]))
        self.command('view',mode=self.initial['viewMode'])
        self.command('simulation',running=self.initial['running'])
        final=self.b.state()
        for key in ('selectedVehicleId','selectedVehicleIds','viewMode','running','channels','gimbals'):
            require(final.get(key)==self.initial.get(key),f'Original setting not restored: {key}')
        require(final['manualControl'] is None,'Cleanup left manual control active')
        final_moves={v['id']:distance(v,self.vehicle(final,v['id'])) for v in self.initial['vehicles']}
        require(max(final_moves.values())<.05,'Cleanup left changed aircraft positions')
        remaining=[p for p in final['plans'] if p['planId'] in self.plan_ids]
        require(all(p['phase']=='apply' for p in remaining),'Cleanup left draft geometry')
        require(all(e['status'] not in ('executing','paused') for e in final['executions']),'Cleanup left active execution')
        self.cleanup_result={'settingsRestored':True,'initialPositionsRestored':True,'maxHomeErrorM':max(final_moves.values()),
                             'noManualLease':True,'noActiveExecution':True,'draftsRemoved':True,
                             'remainingAppliedPlans':remaining,'executionHistoryCount':len(final['executions']),
                             'requiresOwnerRestart':True,'taskStatusNotRestored':True,
                             'limitation':'No API deletes applied plans/executions or restores initial idle taskStatus. Restart the fresh test runtime before user work.'}
        return self.cleanup_result

    def run(self):
        if not self.check('fresh_local_idle_preflight',self.preflight):
            return
        try:
            checks=[('default_96_live_hover_no_auto_orbit',self.default_hover),
                    ('manual_real_motion_release_and_unselected_isolation',self.drive),
                    ('manual_sequence_and_release_late_packet_rejection',self.sequence_release),
                    ('manual_invalid_parameters_do_not_move',self.invalid_manual),
                    ('manual_watchdog_and_cached_late_packets_do_not_reactivate',self.watchdog),
                    ('invalid_input_does_not_renew_watchdog',self.invalid_does_not_renew),
                    ('focus_change_revokes_manual_lease',self.focus_revokes),
                    ('polygon_only_and_stale_revision_rejected_without_motion',self.invalid_plan_execution),
                    ('route_accepted_real_motion_pause_draft_snapshot_resume_stop',self.route_lifecycle),
                    ('short_route_arrives_then_completes',self.short_route_completes)]
            for name,fn in checks:
                if not self.check(name,fn):
                    break  # Avoid cascading changes after a failed behavioural assertion.
        finally:
            self.check('restore_positions_settings_and_report_persistent_test_state',self.cleanup)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url',default='http://127.0.0.1:8765')
    parser.add_argument('--output',type=Path)
    parser.add_argument('--timeout',type=float,default=8)
    parser.add_argument('--allow-persistent-applied-plans',action='store_true',
                        help='Acknowledge this isolated test must be followed by an owner-controlled UE restart')
    args=parser.parse_args()
    parsed=urllib.parse.urlparse(args.base_url)
    if parsed.scheme!='http' or parsed.hostname not in ('localhost','127.0.0.1','::1'):
        parser.error('Only localhost HTTP simulation services may be tested')
    if not args.allow_persistent_applied_plans:
        parser.error('--allow-persistent-applied-plans is required; start with a fresh runtime and restart afterward')
    stamp=datetime.now(timezone.utc)
    suite=InteractionSuite(Bridge(args.base_url,args.timeout))
    suite.run()
    passed=sum(row['status']=='passed' for row in suite.rows)
    good=len(suite.rows)==12 and passed==12
    report={'startedAt':stamp.isoformat(),'finishedAt':datetime.now(timezone.utc).isoformat(),
            'baseUrl':args.base_url,'sessionId':suite.b.session,'passed':good,
            'summary':{'passed':passed,'failed':len(suite.rows)-passed,'total':len(suite.rows),'expected':12},
            'checks':suite.rows,'cleanup':suite.cleanup_result,
            'limits':['Local kinematic HTTP behaviour only, not native keyboard/touch visual acceptance.',
                      'No flight hardware, dynamics, collision avoidance, route safety, or long-duration stability validation.',
                      'Applied plans/execution records/taskStatus persist. Owner must restart UE after this suite.']}
    output=args.output or Path(__file__).resolve().parents[2]/'qa'/'ue-gimbal-20261207'/'interaction-verification.json'
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'{passed}/{len(suite.rows)} passed; expected 12. Report: {output.resolve()}',flush=True)
    if suite.mutated:
        print('RESTART REQUIRED: persistent test plans/executions remain; positions/settings cleanup is recorded above.',flush=True)
    return 0 if good else 1


if __name__=='__main__':
    raise SystemExit(main())

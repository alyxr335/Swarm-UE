#!/usr/bin/env python3
"""Plan lifecycle regression for a running local UE service.

Default: reversible draft validation and cancellation only.
--allow-persistent-applied-plan: also verify apply A -> draft B -> cancel keeps A.
This requires an initially empty plan store, because protocol v1 cannot remove an
applied plan. The unique test plan remains until the owner restarts the simulation.
No selection, gimbal, channel, simulation-run, or link commands are issued.
"""
from __future__ import annotations

import argparse
import copy
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
import traceback
import urllib.parse
import uuid

from verify_bridge import Bridge, require


class PlanSuite:
    def __init__(self, bridge, full):
        self.b = bridge
        self.full = full
        self.plan_id = 'verification-' + uuid.uuid4().hex
        self.initial = None
        self.rows = []
        self.a = None
        self.b_draft = None
        self.applied_snapshot = None
        self.draft_snapshot = None
        self.mutated = False
        self.remaining = []

    def check(self, name, fn):
        start = time.monotonic()
        try:
            row = {'name': name, 'status': 'passed', 'evidence': fn()}
        except Exception as error:
            row = {'name': name, 'status': 'failed', 'error': str(error),
                   'traceback': traceback.format_exc(limit=3)}
        row['durationSeconds'] = round(time.monotonic() - start, 3)
        self.rows.append(row)
        print(f"[{row['status'].upper()}] {name}", flush=True)
        return row['status'] == 'passed'

    def plans(self):
        return {p['phase']: p for p in self.b.state().get('plans', []) if p['planId'] == self.plan_id}

    def preflight(self):
        s = self.b.state()
        require(s.get('schemaVersion') == 1 and s.get('source') == 'UE_LOCAL_SIMULATION',
                'Only the documented local UE simulation is supported')
        self.b.session = s['sessionId']
        self.initial = copy.deepcopy(s)
        if self.full:
            require(not s.get('plans'), 'Full lifecycle test requires plans=[]; refusing to leave a test plan beside user plans')
        ids = {v['id'] for v in s['vehicles']}
        require({'19', '20'} <= ids, 'Test members 19/20 are missing')
        self.a = {'planId': self.plan_id, 'vehicleIds': ['19', '20'],
                  'points': [{'mapX': 600, 'mapY': 420, 'aglM': 70},
                             {'mapX': 780, 'mapY': 470, 'aglM': 85}],
                  'polygon': [{'mapX': 600, 'mapY': 400}, {'mapX': 820, 'mapY': 400},
                              {'mapX': 820, 'mapY': 580}, {'mapX': 600, 'mapY': 580}]}
        self.b_draft = copy.deepcopy(self.a)
        self.b_draft['points'] = [{'mapX': 630, 'mapY': 450, 'aglM': 90},
                                  {'mapX': 750, 'mapY': 540, 'aglM': 100},
                                  {'mapX': 850, 'mapY': 600, 'aglM': 95}]
        self.b_draft['polygon'] = [{'mapX': 620, 'mapY': 440}, {'mapX': 880, 'mapY': 440},
                                   {'mapX': 880, 'mapY': 650}, {'mapX': 620, 'mapY': 650}]
        return {'sessionId': self.b.session, 'testPlanId': self.plan_id,
                'existingPlanCount': len(s.get('plans', [])),
                'mode': 'full_requires_restart_cleanup' if self.full else 'reversible_draft_only'}

    def create(self, phase, payload):
        self.mutated = True
        response = self.b.command('plan', phase=phase, **payload)
        actual = self.plans().get(phase)
        require(actual is not None, f'{phase} plan was not persisted')
        for key in ('planId', 'vehicleIds', 'points', 'polygon'):
            require(actual[key] == payload[key], f'{phase} {key} differs from submitted data')
        require(actual['phase'] == phase and actual.get('updatedAt', 0) > 0, 'plan phase/time missing')
        if phase == 'apply':
            self.applied_snapshot = copy.deepcopy(actual)
        else:
            self.draft_snapshot = copy.deepcopy(actual)
        return {'receipt': response, 'plan': actual}

    def coexist(self):
        self.create('draft', self.b_draft)
        plans = self.plans()
        require(plans.get('apply') == self.applied_snapshot, 'draft B overwrote applied A')
        require(plans['draft']['points'] != plans['apply']['points'], 'test A/B routes are not distinct')
        require(plans['draft']['polygon'] != plans['apply']['polygon'], 'test A/B regions are not distinct')
        return {'appliedA': plans['apply'], 'draftB': plans['draft']}

    def invalid_preserves(self, phase, mutation):
        before = copy.deepcopy(self.plans())
        invalid = copy.deepcopy(self.b_draft)
        mutation(invalid)
        response = self.b.send(self.b.payload('plan', phase=phase, **invalid), success=False)
        require(self.plans() == before, f'invalid {phase} payload overwrote saved draft/applied plan')
        return {'rejection': response, 'preservedPhases': sorted(before)}

    def maximum_height_accepted(self):
        boundary = copy.deepcopy(self.b_draft)
        boundary['points'][0]['aglM'] = 500
        accepted = self.create('draft', boundary)
        require(accepted['plan']['points'][0]['aglM'] == 500, '500 m AGL was not preserved')
        if self.full:
            require(self.plans().get('apply') == self.applied_snapshot,
                    'valid height-boundary draft changed applied A')
        self.create('draft', self.b_draft)
        return {'maximumAcceptedAglM': 500, 'acceptedDraft': accepted['plan'],
                'originalDraftBRestored': True}

    def cancel_preserves(self):
        response = self.b.command('plan', phase='cancel', planId=self.plan_id)
        plans = self.plans()
        require('draft' not in plans, 'cancel left draft B')
        if self.full:
            require(plans.get('apply') == self.applied_snapshot, 'cancel changed or removed applied A')
            require(set(plans) == {'apply'}, 'unexpected phases after cancel')
        else:
            require(not plans, 'draft-only test left a plan')
        return {'receipt': response, 'remainingPlan': plans.get('apply')}

    def cleanup(self):
        if not self.initial:
            return {'mutationsMade': False}
        if self.mutated:
            self.b.command('plan', phase='cancel', planId=self.plan_id)
        final = self.b.state()
        self.remaining = [p for p in final.get('plans', []) if p['planId'] == self.plan_id]
        require(all(p['phase'] != 'draft' for p in self.remaining), 'cleanup left a test draft')
        if not self.full:
            require(not self.remaining, 'reversible test unexpectedly left an applied plan')
        original_by_key = {(p['planId'], p['phase']): p for p in self.initial.get('plans', [])}
        final_by_key = {(p['planId'], p['phase']): p for p in final.get('plans', []) if p['planId'] != self.plan_id}
        require(final_by_key == original_by_key, 'pre-existing user plans changed during test')
        for key in ('selectedVehicleId', 'selectedVehicleIds', 'viewMode', 'channels', 'running', 'gimbals'):
            require(final.get(key) == self.initial.get(key), f'non-plan setting changed during test: {key}; no restore is attempted while another operator may be active')
        return {'draftRemoved': True, 'preExistingPlansPreserved': True, 'nonPlanSettingsUnchanged': True,
                'remainingTestPlans': self.remaining,
                'requiresOwnerRestart': bool(self.remaining),
                'explanation': 'Applied-plan deletion is absent from protocol v1; do not call this a fully cleaned run while remainingTestPlans is nonempty.'}

    def run(self):
        if not self.check('preflight_and_empty_store_guard', self.preflight):
            return
        try:
            if self.full:
                applied = self.check('apply_A_route_and_region', lambda: self.create('apply', self.a))
                if not applied:
                    return
                drafted = self.check('draft_B_coexists_without_overwriting_A', self.coexist)
            else:
                drafted = self.check('create_reversible_route_and_region_draft', lambda: self.create('draft', self.b_draft))
            if not drafted:
                return
            self.check('maximum_height_500_allowed_without_changing_applied_plan', self.maximum_height_accepted)
            cases = [
                ('out_of_map_endpoint', lambda p: p['points'][0].update(mapX=-1)),
                ('unknown_vehicle', lambda p: p.update(vehicleIds=['19', 'not-a-vehicle'])),
                ('height_501_out_of_range', lambda p: p['points'][0].update(aglM=501)),
                ('two_vertex_region', lambda p: p.update(polygon=p['polygon'][:2])),
                ('single_point_route_even_with_valid_region', lambda p: p.update(points=p['points'][:1])),
            ]
            for name, mutation in cases:
                self.check('invalid_draft_' + name, lambda mutation=mutation: self.invalid_preserves('draft', mutation))
            if self.full:
                self.check('invalid_apply_preserves_A_and_B', lambda: self.invalid_preserves(
                    'apply', lambda p: p['polygon'][0].update(mapY=1068)))
            self.check('cancel_draft_preserves_applied_A' if self.full else 'cancel_removes_only_test_draft', self.cancel_preserves)
        finally:
            self.check('cleanup_draft_and_check_original_settings', self.cleanup)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://127.0.0.1:8765')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--allow-persistent-applied-plan', action='store_true',
                        help='Run full lifecycle only with an empty plan store; owner must restart UE afterwards to remove test applied plan')
    parser.add_argument('--timeout', type=float, default=8)
    args = parser.parse_args()
    parsed = urllib.parse.urlparse(args.base_url)
    if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost', '::1'):
        parser.error('Plan tests are restricted to a local HTTP simulation service.')
    stamp = datetime.now(timezone.utc)
    suite = PlanSuite(Bridge(args.base_url, args.timeout), args.allow_persistent_applied_plan)
    suite.run()
    good = bool(suite.rows) and all(row['status'] == 'passed' for row in suite.rows)
    report = {'startedAt': stamp.isoformat(), 'finishedAt': datetime.now(timezone.utc).isoformat(),
              'baseUrl': args.base_url, 'sessionId': suite.b.session, 'testPlanId': suite.plan_id,
              'status': ('passed' if suite.full else 'partial_draft_only_passed') if good else 'failed',
              'fullLifecycleExecuted': suite.full and suite.applied_snapshot is not None,
              'cleanupStatus': 'owner_restart_required' if suite.remaining else 'no_test_plans_remaining',
              'remainingTestPlans': suite.remaining, 'checks': suite.rows,
              'limits': 'No visual line/region verification, collision checks, route execution, or real flight control. Full mode intentionally requires an owner restart because no applied-plan delete API exists.'}
    output = args.output or Path(__file__).resolve().parents[2] / 'qa' / 'ue-gimbal-20261207' / ('plan-verification-' + stamp.strftime('%Y%m%dT%H%M%SZ') + '.json')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Report: {output.resolve()}')
    if suite.remaining:
        print('WARNING: test applied plan remains; owner must restart UE before final delivery.')
    return 0 if good else 1


if __name__ == '__main__':
    sys.exit(main())

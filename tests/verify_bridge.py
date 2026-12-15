#!/usr/bin/env python3
"""Exercise a running SwarmCC UE bridge using only Python's standard library.

Does not start UE or the service. Mutations target the local simulation only.
All initial selection, camera, channel, run and link settings touched by this
test are restored in finally. New command/audit records cannot be rolled back
by protocol v1; acknowledge only newly created test alerts, never prior alerts.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
from pathlib import Path
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone


class VerificationError(AssertionError):
    pass


def require(condition, message):
    if not condition:
        raise VerificationError(message)


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


class Bridge:
    def __init__(self, base_url, timeout):
        self.base = base_url.rstrip('/')
        self.timeout = timeout
        self.session = None
        self.prefix = 'verify-' + uuid.uuid4().hex
        self.counter = 0

    def request(self, path, body=None):
        data = None if body is None else json.dumps(body, ensure_ascii=False).encode('utf-8')
        headers = {'Accept': 'application/json, image/jpeg', 'Cache-Control': 'no-cache'}
        if data is not None:
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(self.base + path, data=data, headers=headers)
        try:
            response = urllib.request.urlopen(req, timeout=self.timeout)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.code, dict(response.headers.items()), response.read()

    def state(self):
        status, _, body = self.request('/api/state')
        require(status == 200, f'/api/state HTTP {status}: {body[:300]!r}')
        value = json.loads(body)
        require(isinstance(value, dict), 'state must be an object')
        if self.session is not None:
            require(value.get('sessionId') == self.session, 'UE session changed during test')
        return value

    def payload(self, kind, **kwargs):
        self.counter += 1
        return {'requestId': f'{self.prefix}-{self.counter}', 'sessionId': self.session,
                'kind': kind, **kwargs}

    def send(self, payload, success=True):
        status, _, body = self.request('/api/command', payload)
        try:
            reply = json.loads(body)
        except (ValueError, UnicodeDecodeError) as error:
            raise VerificationError(f'non-JSON command response HTTP {status}: {body[:250]!r}') from error
        require(isinstance(reply, dict), 'command response must be an object')
        require(reply.get('requestId') == payload['requestId'], f'wrong requestId: {reply}')
        if success:
            require(200 <= status < 300 and reply.get('status') == 'completed',
                    f'command {payload["kind"]} was not completed: HTTP {status}, {reply}')
            require(finite(reply.get('appliedAt')) and reply['appliedAt'] > 0,
                    f'missing application timestamp: {reply}')
        else:
            require(reply.get('status') == 'failed', f'invalid request was not rejected: {reply}')
            require(bool(reply.get('errorCode')) and bool(reply.get('reason')),
                    f'failure lacks errorCode/reason: {reply}')
        return reply

    def command(self, kind, **kwargs):
        return self.send(self.payload(kind, **kwargs))

    def frame(self, camera):
        path = '/api/frame?' + urllib.parse.urlencode({'camera': camera})
        status, headers, body = self.request(path)
        h = {k.lower(): v for k, v in headers.items()}
        require(status == 200, f'camera {camera} HTTP {status}: {body[:120]!r}')
        require(h.get('content-type', '').split(';')[0].strip() == 'image/jpeg',
                f'camera {camera} Content-Type is not image/jpeg')
        require(len(body) > 100 and body[:2] == b'\xff\xd8' and body[-2:] == b'\xff\xd9',
                f'camera {camera} is not a complete JPEG marker stream')
        require('no-store' in h.get('cache-control', '').lower(), 'frame must be no-store')
        for key in ('x-frame-sequence', 'x-captured-at', 'x-session-id', 'x-vehicle-id', 'x-camera-id'):
            require(key in h, f'camera {camera} missing {key}')
        require(h['x-session-id'] == self.session, f'camera {camera} returned wrong session')
        require(h['x-camera-id'] == str(camera), f'camera identity mismatch: {h}')
        seq, captured = int(h['x-frame-sequence']), int(h['x-captured-at'])
        require(seq >= 1 and captured > 0, f'camera {camera} invalid frame sequence/time')
        require(captured <= time.time() * 1000 + 5000, 'frame timestamp is in the future')
        return {'cameraId': str(camera), 'vehicleId': h['x-vehicle-id'], 'frameSeq': seq,
                'capturedAt': captured, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()}


class Suite:
    def __init__(self, bridge, wait_seconds):
        self.b = bridge
        self.wait_seconds = wait_seconds
        self.initial = None
        self.rows = []
        self.touched_gimbals = set()
        self.touched_freeze = set()
        self.touched_links = set()
        self.new_alert_ids = set()
        self.acknowledged_test_alerts = set()
        self.frames_before = {}
        self.freeze_id = None
        self.link_id = None
        self.offline47_frame = None

    def check(self, name, fn):
        started = time.monotonic()
        try:
            evidence = fn()
            row = {'name': name, 'status': 'passed', 'evidence': evidence}
        except Exception as error:
            row = {'name': name, 'status': 'failed', 'error': str(error),
                   'exception': type(error).__name__, 'traceback': traceback.format_exc(limit=3)}
        row['durationSeconds'] = round(time.monotonic() - started, 3)
        self.rows.append(row)
        print(f"[{row['status'].upper()}] {name}", flush=True)
        return row['status'] == 'passed'

    def wait(self, predicate, label, seconds=None):
        deadline = time.monotonic() + (seconds or self.wait_seconds)
        last = None
        while time.monotonic() < deadline:
            try:
                last = predicate()
                if last:
                    return last
            except (VerificationError, urllib.error.URLError, ValueError) as error:
                last = str(error)
            time.sleep(.15)
        raise VerificationError(f'timed out waiting for {label}; last result: {last}')

    def vehicle(self, state, vehicle_id):
        return next(v for v in state['vehicles'] if v['id'] == vehicle_id)

    def read_snapshot(self):
        s = self.b.state()
        require(s.get('schemaVersion') == 1, 'unexpected schemaVersion')
        require(s.get('source') == 'UE_LOCAL_SIMULATION', 'not the local UE simulation')
        require(bool(s.get('sessionId')), 'missing sessionId')
        self.b.session = s['sessionId']
        self.initial = copy.deepcopy(s)
        require(finite(s.get('serverTime')) and s['serverTime'] > 0, 'missing server clock')
        require(isinstance(s.get('running'), bool), 'running must be boolean')
        require(isinstance(s.get('selectedVehicleIds'), list) and s['selectedVehicleIds'],
                'selectedVehicleIds must preserve a nonempty observation scope')
        require(s['selectedVehicleId'] in s['selectedVehicleIds'], 'initial focus is outside observation scope')
        return {'sessionId': self.b.session, 'source': s['source'], 'serverTime': s['serverTime']}

    def identity_and_statistics(self):
        s = self.b.state()
        vs = s['vehicles']
        ids = [v['id'] for v in vs]
        require(len(vs) == 96 and set(ids) == {str(i) for i in range(1, 97)},
                f'expected exactly 96 unique unpadded IDs; count={len(vs)}, unique={len(set(ids))}')
        groups, squads = {}, {}
        for v in vs:
            groups[v['groupId']] = groups.get(v['groupId'], 0) + 1
            squads[v['squadId']] = squads.get(v['squadId'], 0) + 1
            require(v['squadId'].startswith(v['groupId'] + '-'), f'wrong group/squad: {v["id"]}')
            require(finite(v.get('batteryPct')) and 0 <= v['batteryPct'] <= 100,
                    f'invalid battery for {v["id"]}')
        require(groups == dict.fromkeys('ABCD', 24), f'wrong group statistics: {groups}')
        require(len(squads) == 16 and all(n == 6 for n in squads.values()), f'wrong squads: {squads}')
        require(s['selectedVehicleId'] in ids, 'selected vehicle is missing')
        return {'vehicles': 96, 'groups': groups, 'squads': squads,
                'connected': sum(v['linkState'] == 'connected' for v in vs),
                'alertEvents': len(s.get('alerts', [])),
                'alertVehicles': len({a['vehicleId'] for a in s.get('alerts', [])})}

    def coordinates(self):
        s = self.b.state()
        c = s['coordinateFrame']
        require(c.get('unit') == 'm', 'state positions must be metres')
        for key in ('widthM', 'heightM', 'baseElevationM', 'originLat', 'originLon'):
            require(finite(c.get(key)), f'coordinate frame missing {key}')
        radius, rad = 6378137.0, math.pi / 180
        cos_lat = math.cos(c['originLat'] * rad)
        merc_y0 = radius * math.log(math.tan(math.pi / 4 + c['originLat'] * rad / 2))
        evidence = []
        for vehicle_id in ('1', '19', '24', '47', '65', '88', '96'):
            v = self.vehicle(s, vehicle_id)
            for key in ('mapX', 'mapY', 'xM', 'yM', 'zM', 'lat', 'lon', 'mslM', 'aglM'):
                require(finite(v.get(key)), f'{vehicle_id} missing/nonfinite {key}')
            x = (v['mapX'] / 1600 - .5) * c['widthM']
            y = (.5 - v['mapY'] / 1067) * c['heightM']
            require(abs(x - v['xM']) < 2 and abs(y - v['yM']) < 2,
                    f'{vehicle_id} map/metre mismatch: expected {(x,y)}, actual {(v["xM"],v["yM"])}')
            lon = c['originLon'] + v['xM'] / (radius * cos_lat) / rad
            lat = (2 * math.atan(math.exp((merc_y0 + v['yM'] / cos_lat) / radius)) - math.pi / 2) / rad
            error_m = math.hypot((v['lon'] - lon) * rad * radius * cos_lat,
                                 (v['lat'] - lat) * rad * radius)
            require(error_m < 3, f'{vehicle_id} geographic transform error {error_m:.3f} m')
            require(abs(v['mslM'] - (v['zM'] + c['baseElevationM'])) < 2,
                    f'{vehicle_id} MSL/local-Z origin mismatch')
            require(v['aglM'] >= 0, f'{vehicle_id} negative AGL')
            evidence.append({'id': vehicle_id, 'lat': v['lat'], 'lon': v['lon'],
                             'geographicErrorM': round(error_m, 4), 'aglM': v['aglM'], 'mslM': v['mslM']})
        require(len({(v['lat'], v['lon']) for v in evidence}) == len(evidence), 'test points collapse')
        return {'samples': evidence, 'limit': 'Checks API spatial consistency; UE actor centimetres and terrain accuracy require engine inspection.'}

    def prepare(self):
        self.b.command('simulation', running=True)
        self.b.command('channels', vehicleIds=['19', '20', '47', '65'])
        s = self.b.state()
        require(s['channels'] == ['19', '20', '47', '65'], 'channels were not applied')
        live = [i for i in s['channels'] if self.vehicle(s, i)['linkState'] == 'connected'
                and not s.get('cameras', {}).get(i, {}).get('frozen', False)]
        require(len(live) >= 2, 'need at least two initially live/unfrozen channels; existing offline channels will not be altered')
        self.freeze_id, self.link_id = live[0], live[1]
        return {'freezeTestVehicle': self.freeze_id, 'linkTestVehicle': self.link_id}

    def four_frames(self):
        for vehicle_id in ('19', '20', '47', '65'):
            f = self.wait(lambda: self.b.frame(vehicle_id), f'camera {vehicle_id}')
            require(f['vehicleId'] == vehicle_id, f'camera {vehicle_id} header points to {f["vehicleId"]}')
            self.frames_before[vehicle_id] = f
        hashes = {f['sha256'] for f in self.frames_before.values()}
        require(len(hashes) == 4, f'four channels contain only {len(hashes)} distinct JPEG payloads')
        return {'frames': self.frames_before, 'limit': 'Distinct JPEG payloads plus isolated freeze are protocol evidence, not a visual assessment of scene quality.'}

    def primary_switch(self):
        self.b.command('selection', vehicleId='19', vehicleIds=['19', '20'])
        self.b.command('view', mode='gimbal', vehicleId='19')
        first = self.wait(lambda: self.identity_frame('primary', '19'), 'primary camera 19')
        self.b.command('selection', vehicleId='20')
        second = self.wait(lambda: self.identity_frame('primary', '20'), 'primary camera 20')
        s = self.b.state()
        require(s['selectedVehicleId'] == '20', 'selectedVehicleId did not change')
        return {'before': first, 'after': second}

    def offline_channel_cache(self):
        """Retain the exact last frame when channels are repeated or reordered."""
        ids = ['19', '20', '47', '65']
        self.b.command('channels', vehicleIds=ids)
        self.wait(lambda: self.identity_frame('47', '47'), 'existing frame from camera 47')
        if self.vehicle(self.b.state(), '47')['linkState'] == 'connected':
            self.touched_links.add('47')
            self.b.command('link', vehicleId='47', connected=False)
        self.offline47_frame = self.b.frame('47')
        require(self.b.state()['cameras']['47']['frozen'] is True, '47 is not marked frozen after link loss')
        evidence = []
        for channels in (ids, ['65', '47', '20', '19'], ids):
            self.b.command('channels', vehicleIds=channels)
            require(self.b.state()['channels'] == channels, 'channel order was not applied')
            actual = self.b.frame('47')
            require(actual['vehicleId'] == '47', 'reordered channel 47 refers to another vehicle')
            require(all(actual[k] == self.offline47_frame[k] for k in ('frameSeq', 'capturedAt', 'sha256')),
                    f'channel repeat/reorder replaced or lost offline 47 frame: {actual}')
            require(self.b.state()['cameras']['47']['frozen'] is True, 'channel reorder falsely cleared frozen state')
            evidence.append({'channels': channels, 'frame': actual})
        return {'originalLastFrame': self.offline47_frame, 'channelChanges': evidence}

    def offline_primary_cache(self):
        require(self.offline47_frame is not None, 'offline cache regression did not establish camera 47 last frame')
        scope = [str(i) for i in range(25, 49)]
        self.b.command('selection', vehicleId='47', vehicleIds=scope)
        self.b.command('view', mode='gimbal', vehicleId='47')
        f = self.b.frame('primary')
        require(f['vehicleId'] == '47', 'primary did not switch to offline UAV47')
        require(all(f[k] == self.offline47_frame[k] for k in ('frameSeq', 'capturedAt', 'sha256')),
                f'primary failed to preserve original UAV47 sequence/time/JPEG: {f}')
        state = self.b.state()
        require(state['cameras']['primary']['frozen'] is True, 'offline primary is not marked frozen')
        require(set(state['selectedVehicleIds']) == set(scope), 'switching to gimbal lost B group observation scope')
        return {'primary': f, 'sourceLastFrame': self.offline47_frame, 'scope': state['selectedVehicleIds']}

    def hierarchical_selection(self):
        evidence = []
        for label, ids, focus in (
            ('A task group', [str(i) for i in range(1, 25)], '19'),
            ('A-4 squad', [str(i) for i in range(19, 25)], '19'),
            ('whole fleet', [str(i) for i in range(1, 97)], '19')):
            self.b.command('selection', vehicleId=focus, vehicleIds=ids)
            self.b.command('view', mode='overview')
            state = self.b.state()
            require(state['selectedVehicleId'] == focus, f'{label} focus changed')
            require(len(state['selectedVehicleIds']) == len(ids) and set(state['selectedVehicleIds']) == set(ids),
                    f'{label} scope was lost: {state["selectedVehicleIds"]}')
            require(state['viewMode'] == 'overview', 'overview mode was not applied')
            evidence.append({'scope': label, 'focus': focus, 'members': state['selectedVehicleIds']})
        before = self.b.state()
        bad_focus = self.b.send(self.b.payload('selection', vehicleId='47',
                                             vehicleIds=[str(i) for i in range(19, 25)]), success=False)
        empty_scope = self.b.send(self.b.payload('selection', vehicleId='19', vehicleIds=[]), success=False)
        after = self.b.state()
        require(after['selectedVehicleId'] == before['selectedVehicleId']
                and after['selectedVehicleIds'] == before['selectedVehicleIds'],
                'invalid selection partially mutated focus or scope')
        return {'scopes': evidence, 'outsideScopeRejected': bad_focus, 'emptyScopeRejected': empty_scope,
                'limit': 'Checks scope state and view retention, not visual framing of the UE camera.'}

    def invalid_view_vehicle_type(self):
        before = self.b.state()
        replies = []
        for bad_value in (19, {'id': '19'}, None):
            replies.append(self.b.send(self.b.payload('view', mode='gimbal', vehicleId=bad_value), success=False))
        after = self.b.state()
        for key in ('selectedVehicleId', 'selectedVehicleIds', 'viewMode'):
            require(before[key] == after[key], f'invalid view.vehicleId changed {key}')
        return {'rejections': replies}

    def identity_frame(self, camera, vehicle_id):
        f = self.b.frame(camera)
        return f if f['vehicleId'] == vehicle_id else False

    def gimbal(self):
        self.touched_gimbals.add('19')
        values = {'yawDeg': 17.25, 'pitchDeg': -42.0, 'fovDeg': 64.0}
        self.b.command('gimbal', vehicleId='19', **values)
        current = self.b.state()['gimbals']['19']
        require(all(abs(current[k] - v) < .01 for k, v in values.items()), f'wrong gimbal readback: {current}')
        return current

    def invalid_gimbal(self):
        before = copy.deepcopy(self.b.state()['gimbals']['19'])
        cap = self.b.state()['capabilities']
        invalid = [('yawDeg', cap['yawMin'] - 1), ('pitchDeg', cap['pitchMax'] + 1),
                   ('fovDeg', cap['fovMin'] - 1), ('yawDeg', None)]
        replies = []
        for key, value in invalid:
            p = self.b.payload('gimbal', vehicleId='19',
                               **{k: before[k] for k in ('yawDeg', 'pitchDeg', 'fovDeg')})
            p[key] = value
            replies.append(self.b.send(p, success=False))
        after = self.b.state()['gimbals']['19']
        require(all(abs(after[k] - before[k]) < .01 for k in ('yawDeg', 'pitchDeg', 'fovDeg')),
                'rejected gimbal command mutated camera state')
        return {'rejections': replies}

    def idempotency(self):
        self.touched_gimbals.add('19')
        p = self.b.payload('gimbal', vehicleId='19', yawDeg=21.0, pitchDeg=-43.0, fovDeg=62.0)
        first = self.b.send(p)
        duplicate = self.b.send(p)
        require(first == duplicate, f'duplicate request did not return cached result: {first} != {duplicate}')
        reordered = self.b.send(dict(reversed(list(p.items()))))
        require(first == reordered, f'JSON key order changed idempotent receipt: {first} != {reordered}')
        conflict = self.b.send({**p, 'pitchDeg': -44.0}, success=False)
        stale_cached = self.b.send({**p, 'sessionId': 'stale-' + uuid.uuid4().hex}, success=False)
        current = self.b.state()['gimbals']['19']
        require(abs(current['pitchDeg'] + 43) < .01, 'conflicting request mutated gimbal')
        return {'first': first, 'duplicate': duplicate, 'reorderedKeys': reordered, 'conflict': conflict,
                'staleSessionCannotReuseCachedReceipt': stale_cached}

    def stale_session(self):
        before = self.b.state()['selectedVehicleId']
        p = self.b.payload('selection', vehicleId='65', sessionId='stale-' + uuid.uuid4().hex)
        result = self.b.send(p, success=False)
        require(self.b.state()['selectedVehicleId'] == before, 'stale-session request changed selection')
        return result

    def freeze_only(self):
        i = self.freeze_id
        require(i is not None, 'prepare check did not identify a live channel')
        self.touched_freeze.add(i)
        self.b.command('freeze', vehicleId=i, frozen=True)
        before = self.wait(lambda: self.b.frame(i), f'last frame {i}')
        s0 = self.b.state()
        require(s0['cameras'][i]['frozen'] is True, 'freeze flag missing')
        other = self.link_id
        other_before = self.b.frame(other)
        t0 = self.vehicle(s0, i)['telemetryAt']
        later = self.wait(lambda: self.advanced_frame(other, other_before), 'unfrozen channel advancing')
        self.wait(lambda: self.vehicle(self.b.state(), i)['telemetryAt'] > t0, 'telemetry updating during video-only freeze')
        time.sleep(.35)
        after = self.b.frame(i)
        require(all(after[k] == before[k] for k in ('frameSeq', 'capturedAt', 'sha256')),
                f'frozen frame advanced or changed: {before} -> {after}')
        self.b.command('freeze', vehicleId=i, frozen=False)
        restored = self.wait(lambda: self.advanced_frame(i, after), 'new frame after unfreeze')
        require(self.b.state()['cameras'][i]['frozen'] is False, 'freeze flag not cleared after new frame')
        return {'frozenBefore': before, 'frozenAfter': after, 'otherAdvanced': later, 'restored': restored}

    def advanced_frame(self, vehicle_id, previous):
        f = self.b.frame(vehicle_id)
        return f if f['frameSeq'] > previous['frameSeq'] and f['capturedAt'] > previous['capturedAt'] else False

    def link_and_ack(self):
        i = self.link_id
        require(i is not None, 'prepare check did not identify a live link-test channel')
        initial_alerts = {a['id'] for a in self.b.state().get('alerts', [])}
        self.touched_links.add(i)
        self.b.command('link', vehicleId=i, connected=False)
        s0 = self.b.state()
        v0 = copy.deepcopy(self.vehicle(s0, i))
        require(v0['linkState'] != 'connected', 'link remains connected')
        f0 = self.b.frame(i)
        require(s0['cameras'][i]['frozen'] is True, 'offline camera is not frozen')
        events = [a for a in s0.get('alerts', []) if a['vehicleId'] == i]
        new = [a for a in events if a['id'] not in initial_alerts]
        self.new_alert_ids.update(a['id'] for a in new)
        require(new, 'link interruption did not produce a new alert; existing alerts will not be acknowledged by tests')
        self.b.command('ack', alertIds=[a['id'] for a in new])
        self.acknowledged_test_alerts.update(a['id'] for a in new)
        other_before = self.b.frame(self.freeze_id)
        self.wait(lambda: self.advanced_frame(self.freeze_id, other_before), 'other channel during link loss')
        time.sleep(.35)
        s1, f1 = self.b.state(), self.b.frame(i)
        v1 = self.vehicle(s1, i)
        require(v1['linkState'] != 'connected', 'ack incorrectly cleared link fault')
        for key in ('telemetryAt', 'mapX', 'mapY', 'xM', 'yM', 'zM', 'lat', 'lon', 'aglM', 'mslM', 'yawDeg', 'batteryPct'):
            require(v1.get(key) == v0.get(key), f'offline telemetry {key} advanced: {v0.get(key)} -> {v1.get(key)}')
        require(all(f1[k] == f0[k] for k in ('frameSeq', 'capturedAt', 'sha256')), 'offline video changed')
        current_events = {a['id']: a for a in s1.get('alerts', [])}
        require(all(a['id'] in current_events and current_events[a['id']].get('acknowledged') is True for a in new),
                'ack removed fault events or failed to mark acknowledgement')
        self.b.command('link', vehicleId=i, connected=True)
        recovered = self.wait(lambda: self.advanced_frame(i, f1), 'new frame after link recovery')
        s2 = self.b.state()
        require(self.vehicle(s2, i)['linkState'] == 'connected', 'link did not recover')
        require(self.vehicle(s2, i)['telemetryAt'] > v1['telemetryAt'], 'telemetry did not recover')
        require(s2['cameras'][i]['frozen'] is False, 'video remained frozen after new frame')
        return {'vehicleId': i, 'newAlertIds': sorted(self.new_alert_ids),
                'frozenFrame': f1, 'telemetryAtDuringLoss': v1['telemetryAt'], 'recoveredFrame': recovered}

    def restore(self):
        if not self.initial:
            return {'notNeeded': True}
        s = self.initial
        errors = []
        def restore_command(kind, **kwargs):
            try:
                self.b.command(kind, **kwargs)
            except Exception as error:
                errors.append({'kind': kind, 'parameters': kwargs, 'error': str(error)})
        for i in self.touched_links:
            restore_command('link', vehicleId=i, connected=self.vehicle(s, i)['linkState'] == 'connected')
        for i in self.touched_freeze:
            restore_command('freeze', vehicleId=i, frozen=s.get('cameras', {}).get(i, {}).get('frozen', False))
        for i in self.touched_gimbals:
            if i in s.get('gimbals', {}):
                restore_command('gimbal', vehicleId=i, **{k: s['gimbals'][i][k] for k in ('yawDeg', 'pitchDeg', 'fovDeg')})
        restore_command('channels', vehicleIds=s['channels'])
        restore_command('selection', vehicleId=s['selectedVehicleId'], vehicleIds=s['selectedVehicleIds'])
        restore_command('view', mode=s['viewMode'], vehicleId=s['selectedVehicleId'])
        restore_command('simulation', running=s['running'])
        final = self.b.state()
        for key in ('channels', 'viewMode', 'selectedVehicleId', 'selectedVehicleIds', 'running'):
            if final.get(key) != s.get(key):
                errors.append({'field': key, 'expected': s.get(key), 'actual': final.get(key)})
        for i in self.touched_gimbals:
            for key in ('yawDeg', 'pitchDeg', 'fovDeg'):
                if abs(final['gimbals'][i][key] - s['gimbals'][i][key]) > .01:
                    errors.append({'vehicleId': i, 'field': key, 'error': 'gimbal not restored'})
        for i in self.touched_links:
            if self.vehicle(final, i)['linkState'] != self.vehicle(s, i)['linkState']:
                errors.append({'vehicleId': i, 'error': 'link state not restored'})
        require(not errors, f'cleanup failed: {errors}')
        return {'restored': True, 'testAlertIds': sorted(self.new_alert_ids),
                'acknowledgedOnlyNewTestAlerts': sorted(self.acknowledged_test_alerts),
                'remainingTestAlertIds': [a['id'] for a in final.get('alerts', []) if a['id'] in self.new_alert_ids],
                'limits': 'Protocol v1 has no audit/alert-history deletion or simulation-time rewind. Test request records, any new fault history, and elapsed simulation time remain; pre-existing alerts are never acknowledged.'}

    def run(self):
        if not self.check('connect_and_snapshot', self.read_snapshot):
            return
        try:
            self.check('96_unique_ids_and_group_statistics', self.identity_and_statistics)
            self.check('multi_point_geographic_coordinates', self.coordinates)
            prepared = self.check('prepare_running_and_four_channels', self.prepare)
            if prepared:
                self.check('four_distinct_jpeg_sources', self.four_frames)
                self.check('offline_frame_survives_same_and_reordered_channels', self.offline_channel_cache)
                self.check('offline_primary_preserves_original_frame_identity_and_time', self.offline_primary_cache)
                self.check('group_squad_fleet_scope_survives_overview', self.hierarchical_selection)
                self.check('wrong_view_vehicle_type_rejected_without_mutation', self.invalid_view_vehicle_type)
                self.check('primary_switch_identity', self.primary_switch)
                self.check('gimbal_applied_readback', self.gimbal)
                self.check('gimbal_invalid_values_rejected', self.invalid_gimbal)
                self.check('request_id_idempotency_and_conflict', self.idempotency)
                self.check('wrong_session_rejected_without_mutation', self.stale_session)
                self.check('video_freeze_isolated_and_new_frame_recovery', self.freeze_only)
                self.check('link_loss_telemetry_freeze_ack_and_recovery', self.link_and_ack)
        finally:
            self.check('restore_original_settings', self.restore)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://127.0.0.1:8765')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--timeout', type=float, default=8, help='Per HTTP request timeout in seconds')
    parser.add_argument('--wait-seconds', type=float, default=12, help='Maximum wait for a new frame/state')
    args = parser.parse_args()
    parsed = urllib.parse.urlparse(args.base_url)
    if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost', '::1'):
        parser.error('This mutation suite is restricted to an HTTP loopback simulation service.')
    if args.timeout <= 0 or args.wait_seconds <= 0:
        parser.error('Timeouts must be positive.')
    stamp = datetime.now(timezone.utc)
    output = args.output or Path(__file__).resolve().parents[2] / 'qa' / 'ue-gimbal-20261207' / ('bridge-verification-' + stamp.strftime('%Y%m%dT%H%M%SZ') + '.json')
    suite = Suite(Bridge(args.base_url, args.timeout), args.wait_seconds)
    suite.run()
    passed = bool(suite.rows) and all(r['status'] == 'passed' for r in suite.rows)
    report = {'startedAt': stamp.isoformat(), 'finishedAt': datetime.now(timezone.utc).isoformat(),
              'baseUrl': args.base_url, 'sessionId': suite.b.session,
              'status': 'passed' if passed else 'failed', 'checks': suite.rows,
              'requirementsBoundary': {
                  'partiallyExercised': ['U02', 'U04', 'U05', 'U06', 'U07', 'U08', 'U09', 'U10', 'U11', 'U13', 'U18'],
                  'notProvenByThisHTTPTest': ['U01 physical layout and standard fonts', 'U03 visual camera behaviour and occlusion',
                      'U04 visual gimbal/image correspondence', 'U05 map frustum visual correctness',
                      'U06 simultaneous rendered view quality', 'U10 alert sorting and UI details',
                      'U11 UE actor centimetres and terrain ground truth', 'U12 route/area draft rendering',
                      'U14 flight/task ownership semantics', 'U15 touch/gamepad', 'U16 visual design',
                      'U17 >=200 nodes, >=7 types and <=3 second latency under load'],
                  'warning': 'Passing this suite does not establish all 18 requirements, a production video encoder, or a real-aircraft integration.'}}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Report: {output.resolve()}')
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())

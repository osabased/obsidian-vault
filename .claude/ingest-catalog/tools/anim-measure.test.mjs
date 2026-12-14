// node --test .claude/ingest-catalog/tools/anim-measure.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { measure } from './anim-measure.mjs';

const still = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const turned = deg => { const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return [0, 0, 0, 1, 0, 0, 0, c, -s, 0, s, c]; };
const pose = (cf, es = 'Linear', ed = 'In') => ({ cf, w: 1, es, ed });
const key = (t, arm, es) => ({ t, name: 'Keyframe', markers: [], parts: { Torso: pose(still), Head: pose(still), 'Right Arm': pose(arm, es), 'Left Arm': pose(still) } });

test('a right-arm swing between 0.4 and 0.5 s peaks there, led by the arm', () => {
  const seq = { length: 1, keyframes: 4, loop: false, priority: 'Action', keys: [key(0, still), key(0.4, still), key(0.5, turned(90)), key(1, turned(90))] };
  const m = measure(seq);
  assert.ok(Math.abs(m.peak - 0.45) <= 0.04, `peak ${m.peak}`);
  assert.equal(m.lead[0], 'Right Arm');
  assert.ok(m.burst[0] >= 0.36 && m.burst[1] <= 0.54, `burst ${m.burst}`);
  assert.equal(m.beats.length, 1);
});

test('a Constant pose holds until the next key, then jumps', () => {
  const seq = { length: 1, keyframes: 3, loop: false, priority: 'Action', keys: [key(0, still, 'Constant'), key(0.7, turned(90)), key(1, turned(90))] };
  assert.ok(Math.abs(measure(seq).peak - 0.7) <= 0.03);
});

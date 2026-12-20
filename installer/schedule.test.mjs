import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { platformDefinition } from './schedule.mjs';

const root = path.join(path.parse(process.cwd()).root, 'a path', "owner's", 'skills');
const node = path.join(path.parse(process.cwd()).root, 'Program Files', 'node', 'node.exe');
const home = path.join(path.parse(process.cwd()).root, 'Users', "owner's home");

test('Windows definition scopes task name and safely quotes executable and runner', () => {
  const d = platformDefinition(root, 'win32', home, node);
  assert.equal(d.kind, 'windows');
  assert.match(d.command, /-RunLevel Limited/);
  assert.match(d.command, /New-TimeSpan -Minutes 5/);
  assert.ok(d.wrapper.includes('runner.mjs'));
  assert.ok(d.command.includes('Hidden'));
});

test('LaunchAgent definition uses argument array and five minute interval', () => {
  const d = platformDefinition(root, 'darwin', home, node);
  assert.equal(d.kind, 'launchd');
  assert.match(d.plist, /<key>StartInterval<\/key><integer>300<\/integer>/);
  assert.match(d.plist, /ProgramArguments/);
  assert.ok(d.plist.includes('&apos;'));
  assert.ok(d.plist.includes('Program Files'));
});

test('systemd user timer runs the exact executable and runner every five minutes', () => {
  const d = platformDefinition(root, 'linux', home, node);
  assert.equal(d.kind, 'systemd');
  assert.match(d.timerText, /OnUnitActiveSec=5min/);
  assert.ok(d.serviceText.includes('Program\\x20Files'));
  assert.ok(d.serviceText.includes('a\\x20path'));
});

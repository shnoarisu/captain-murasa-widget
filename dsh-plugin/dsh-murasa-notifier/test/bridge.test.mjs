import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDshMurasaBridge } from '../lib/bridge.js';
import { name, inject, apply } from '../lib/index.js';

let passed = 0;
function test(label, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${label}`);
}

const rootSession = { id: 'ses-main', firstLiveSeq: 10, header: { id: 'ses-main' } };
const rootSession2 = { id: 'ses-other', firstLiveSeq: 0, header: { id: 'ses-other' } };
const subSession = { id: 'ses-sub', firstLiveSeq: 0, header: { id: 'ses-sub', origin: 'subagent', parentSession: 'ses-main' } };

test('1. Replay events below firstLiveSeq are ignored', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, { seq: 3, type: 'approval/asked', data: { id: 'old-1', toolName: 'bash' } });
  b.handleSessionEvent(rootSession, { seq: 9, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(emitted.length, 0);
});

test('2. Root turn/start sets working + Setting sail on turn 1', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, { seq: 10, type: 'turn/start', data: { turn: 1 } });
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].source, 'DeepSeek Harness');
  assert.equal(emitted[0].state, 'working');
  assert.equal(emitted[0].message, 'Setting sail…');

  b.handleSessionEvent(rootSession, { seq: 11, type: 'turn/start', data: { turn: 2 } });
  assert.equal(emitted[1].state, 'working');
  assert.equal(emitted[1].message, '');
});

test('3. approval/asked -> sticky permission -> approval/decided -> working', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, { seq: 12, type: 'approval/asked', data: { id: 'ap-1', toolName: 'bash', reason: 'Run npm install' } });
  assert.equal(emitted.at(-1).state, 'permission');
  assert.equal(emitted.at(-1).sticky, true);
  assert.equal(emitted.at(-1).message, 'I need permission!');
  assert.equal(emitted.at(-1).detail, 'Run npm install');

  b.handleSessionEvent(rootSession, { seq: 13, type: 'approval/decided', data: { id: 'ap-1', outcome: 'allow' } });
  assert.equal(emitted.at(-1).state, 'working');
  assert.equal(emitted.at(-1).sticky, false);
});

test('4. Multiple concurrent approvals keep sticky alert until all decided', () => {
  const emitted = [];
  let t = 1000;
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s), now: () => ++t });
  b.handleSessionEvent(rootSession, { seq: 14, type: 'approval/asked', data: { id: 'ap-1', reason: 'First' } });
  b.handleSessionEvent(rootSession, { seq: 15, type: 'approval/asked', data: { id: 'ap-2', reason: 'Second' } });
  b.handleSessionEvent(rootSession, { seq: 16, type: 'approval/decided', data: { id: 'ap-2', outcome: 'allow' } });
  assert.equal(emitted.at(-1).state, 'permission');
  assert.equal(emitted.at(-1).sticky, true);
  assert.equal(emitted.at(-1).detail, 'First');

  b.handleSessionEvent(rootSession, { seq: 17, type: 'approval/decided', data: { id: 'ap-1', outcome: 'allow' } });
  assert.equal(emitted.at(-1).state, 'working');
});

test('5. ask_user_question extracts question text and clears on tool/result', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, {
    seq: 20,
    type: 'tool/call',
    data: {
      name: 'ask_user_question',
      callId: 'call-q1',
      arguments: JSON.stringify({ questions: [{ id: 'q1', question: 'Deploy to staging?' }] }),
    },
  });
  assert.equal(emitted.at(-1).state, 'permission');
  assert.equal(emitted.at(-1).sticky, true);
  assert.equal(emitted.at(-1).message, "Captain, I've got a question!");
  assert.equal(emitted.at(-1).detail, 'Deploy to staging?');

  b.handleSessionEvent(rootSession, {
    seq: 21,
    type: 'tool/result',
    data: { message: { toolCallId: 'call-q1', content: 'Yes' } },
  });
  assert.equal(emitted.at(-1).state, 'working');
  assert.equal(emitted.at(-1).sticky, false);
});

test('6. Timed question reply via user/message clears sticky alert', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, {
    seq: 22,
    type: 'tool/call',
    data: { name: 'ask_user_question', callId: 'call-q2', arguments: '{}' },
  });
  // Pending continuation result does NOT clear sticky question
  b.handleSessionEvent(rootSession, {
    seq: 23,
    type: 'tool/result',
    data: { message: { toolCallId: 'call-q2' }, error: { code: 'TOOL_OUTCOME_UNKNOWN' } },
  });
  assert.equal(emitted.length, 1);

  b.handleSessionEvent(rootSession, {
    seq: 24,
    type: 'user/message',
    data: { source: { kind: 'user-question-reply', callId: 'call-q2' } },
  });
  assert.equal(emitted.at(-1).state, 'working');
});

test('7. Subagent turn/end is ignored, but subagent approval/asked still alerts', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, { seq: 30, type: 'turn/start', data: { turn: 1 } });
  b.handleSessionEvent(subSession, { seq: 1, type: 'turn/start', data: { turn: 1 } });
  b.handleSessionEvent(subSession, { seq: 2, type: 'approval/asked', data: { id: 'sub-ap', toolName: 'bash' } });
  assert.equal(emitted.at(-1).state, 'permission');
  b.handleSessionEvent(subSession, { seq: 3, type: 'approval/decided', data: { id: 'sub-ap', outcome: 'allow' } });
  b.handleSessionEvent(subSession, { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  // Must NOT ring Job's done for subagent!
  assert.equal(emitted.at(-1).state, 'working');
});

test('8. turn/end handles completed, error, interrupted, and concurrent root turns', () => {
  const emitted = [];
  const b = createDshMurasaBridge({ emit: (s) => emitted.push(s) });
  b.handleSessionEvent(rootSession, { seq: 40, type: 'turn/start', data: { turn: 1 } });
  b.handleSessionEvent(rootSession2, { seq: 1, type: 'turn/start', data: { turn: 1 } });
  b.handleSessionEvent(rootSession, { seq: 41, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(emitted.at(-1).state, 'working'); // rootSession2 still running

  b.handleSessionEvent(rootSession2, { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(emitted.at(-1).state, 'done');
  assert.equal(emitted.at(-1).message, "Job's done!");

  b.handleSessionEvent(rootSession, { seq: 42, type: 'turn/end', data: { turn: 2, reason: { kind: 'error', error: { message: 'Rate limited' } } } });
  assert.equal(emitted.at(-1).state, 'error');
  assert.equal(emitted.at(-1).detail, 'Rate limited');

  b.handleSessionEvent(rootSession, { seq: 43, type: 'turn/end', data: { turn: 3, reason: { kind: 'interrupted' } } });
  assert.equal(emitted.at(-1).state, 'idle');
  assert.equal(emitted.at(-1).message, 'Voyage paused.');
});

test('9. Atomic file write + Cordis plugin apply() contract', () => {
  assert.equal(name, 'murasa-notifier');
  assert.deepEqual(inject, []);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'murasa-dsh-test-'));
  const statusFile = path.join(tmpDir, 'dsh.json');
  const b = createDshMurasaBridge({ statusPath: statusFile });
  b.handleSessionEvent(rootSession, { seq: 50, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  const saved = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  assert.equal(saved.source, 'DeepSeek Harness');
  assert.equal(saved.state, 'done');
  assert.equal(saved.message, "Job's done!");
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Verify apply() registers global session/event listener cleanly
  let registeredGlobal = false;
  let listener = null;
  const mockCtx = {
    on(evt, fn, opts) {
      if (evt === 'session/event') {
        registeredGlobal = Boolean(opts?.global);
        listener = fn;
      }
      return () => {};
    },
  };
  apply(mockCtx);
  assert.equal(registeredGlobal, true);
  assert.equal(typeof listener, 'function');
});

console.log(`\nAll ${passed} DeepSeek Harness bridge tests passed!`);

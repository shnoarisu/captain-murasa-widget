#!/usr/bin/env node
/**
 * Antigravity lifecycle hook -> Captain Murasa Desktop Widget bridge.
 * Cross-platform (macOS + Windows). Reads hook JSON from stdin, writes an
 * atomic status file to ~/.gemini/murasa-widget/status.json, and always
 * responds with {} on stdout so it never blocks or alters Antigravity.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(finish, 1500);
    timer.unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function writeStatusAtomic(statusObj) {
  const dir = path.join(os.homedir(), '.gemini', 'murasa-widget');
  const sourcesDir = path.join(dir, 'sources');
  fs.mkdirSync(sourcesDir, { recursive: true });
  const payload = JSON.stringify({ source: 'Antigravity', ...statusObj }, null, 2);
  for (const target of [path.join(sourcesDir, 'antigravity.json'), path.join(dir, 'status.json')]) {
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, target);
    } catch {
      fs.copyFileSync(tmp, target);
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
}

function classifyEvent(payload) {
  const event = payload.hookEventName || '';
  const now = Date.now();
  const base = {
    event,
    conversationId: payload.conversationId || '',
    timestamp: now,
    sticky: false,
    bubbleDurationMs: 0,
    detail: '',
  };

  if (event === 'SessionStart') {
    return {
      ...base,
      state: 'awake',
      message: 'All hands on deck!',
      bubbleDurationMs: 4500,
    };
  }

  if (event === 'PreInvocation') {
    const inv = Number(payload.invocationNum ?? 0);
    return {
      ...base,
      state: 'working',
      message: inv === 0 ? 'Setting sail…' : '',
      bubbleDurationMs: inv === 0 ? 3500 : 0,
    };
  }

  if (event === 'PreToolUse') {
    const tool = payload.toolCall?.name || '';
    const args = payload.toolCall?.args || {};

    if (tool === 'ask_question') {
      return {
        ...base,
        state: 'permission',
        message: "Captain, I've got a question!",
        detail: 'Waiting for your choice in Antigravity',
        sticky: true,
      };
    }

    if (tool === 'run_command' && args.BypassSandbox === true) {
      return {
        ...base,
        state: 'permission',
        message: 'I need permission!',
        detail: args.toolSummary || 'Command needs approval outside sandbox',
        sticky: true,
      };
    }

    return {
      ...base,
      state: 'working',
      message: '',
      detail: args.toolSummary || tool,
    };
  }

  if (event === 'PostToolUse') {
    return {
      ...base,
      state: 'working',
      message: '',
    };
  }

  if (event === 'Stop') {
    const reason = payload.terminationReason || 'NO_TOOL_CALL';
    if (reason === 'ERROR') {
      return {
        ...base,
        state: 'error',
        message: 'Hit a reef! Something errored.',
        detail: payload.error || '',
        bubbleDurationMs: 14000,
      };
    }
    if (reason === 'USER_CANCELED') {
      return {
        ...base,
        state: 'idle',
        message: 'Voyage paused.',
        bubbleDurationMs: 4000,
      };
    }
    return {
      ...base,
      state: 'done',
      message: "Job's done!",
      detail: payload.fullyIdle === false ? 'Background tasks still running' : '',
      bubbleDurationMs: 14000,
    };
  }

  return null;
}

try {
  const raw = await readStdin();
  if (raw.trim()) {
    const payload = JSON.parse(raw);
    const status = classifyEvent(payload);
    if (status) {
      writeStatusAtomic(status);
    }
  }
} catch {
  // Never fail or throw on hook error; fail-open cleanly.
}

process.stdout.write('{}\n');

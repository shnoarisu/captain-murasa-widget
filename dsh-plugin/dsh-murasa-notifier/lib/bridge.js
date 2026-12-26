import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultDshStatusPath() {
  return path.join(os.homedir(), '.gemini', 'murasa-widget', 'sources', 'dsh.json');
}

export function writeStatusAtomic(filePath, statusObj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(statusObj, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    // Windows fallback if reader momentarily holds the file handle
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function getSessionId(session) {
  return String(session?.id || session?.header?.id || 'default');
}

function isBackgroundSession(session) {
  const origin = session?.header?.origin ?? session?.origin;
  if (origin === 'subagent' || origin === 'side') return true;
  if (session?.header?.parentSession || session?.parentSession) return true;
  return false;
}

function extractFirstQuestion(argsRaw) {
  try {
    const parsed = typeof argsRaw === 'string' ? JSON.parse(argsRaw) : argsRaw;
    const first = parsed?.questions?.[0];
    if (first && typeof first.question === 'string' && first.question.trim()) {
      return first.question.trim().slice(0, 120);
    }
  } catch {}
  return '';
}

function extractErrorMessage(reason) {
  const err = reason?.error;
  if (!err) return '';
  if (typeof err === 'string') return err.slice(0, 140);
  if (typeof err.message === 'string') return err.message.slice(0, 140);
  return '';
}

export function createDshMurasaBridge(options = {}) {
  const statusPath = options.statusPath || defaultDshStatusPath();
  const nowFn = options.now || (() => Date.now());
  const emit = options.emit || ((status) => writeStatusAtomic(statusPath, status));

  const activeRootTurns = new Set();     // sessionId
  const pendingApprovals = new Map();    // approvalId -> { sessionId, detail, ts }
  const pendingQuestions = new Map();    // callId -> { sessionId, detail, ts }

  function publish(patch) {
    const payload = {
      source: 'DeepSeek Harness',
      timestamp: nowFn(),
      sticky: false,
      bubbleDurationMs: 0,
      detail: '',
      message: '',
      ...patch,
    };
    emit(payload);
    return payload;
  }

  function latestPendingPrompt() {
    let best = null;
    for (const [id, item] of pendingApprovals) {
      if (!best || item.ts >= best.ts) {
        best = {
          kind: 'approval',
          id,
          ts: item.ts,
          state: 'permission',
          message: 'I need permission!',
          detail: item.detail,
          sticky: true,
        };
      }
    }
    for (const [id, item] of pendingQuestions) {
      if (!best || item.ts >= best.ts) {
        best = {
          kind: 'question',
          id,
          ts: item.ts,
          state: 'permission',
          message: "Captain, I've got a question!",
          detail: item.detail,
          sticky: true,
        };
      }
    }
    return best;
  }

  function handleSessionEvent(session, event) {
    if (!event || typeof event.type !== 'string') return null;

    // Ignore replayed historical events when DSH restores an existing session from disk
    if (
      typeof session?.firstLiveSeq === 'number' &&
      typeof event.seq === 'number' &&
      event.seq < session.firstLiveSeq
    ) {
      return null;
    }

    const sessionId = getSessionId(session);
    const background = isBackgroundSession(session);
    const data = event.data || {};

    if (event.type === 'approval/asked') {
      const id = String(data.id || data.callId || `${sessionId}:${event.seq ?? nowFn()}`);
      const detail = String(data.reason || data.toolName || 'Action needs approval in DeepSeek Harness').slice(0, 120);
      pendingApprovals.set(id, { sessionId, detail, ts: nowFn() });
      return publish({
        event: 'approval/asked',
        conversationId: sessionId,
        state: 'permission',
        message: 'I need permission!',
        detail,
        sticky: true,
      });
    }

    if (event.type === 'approval/decided') {
      const id = String(data.id || '');
      if (!pendingApprovals.has(id)) return null;
      pendingApprovals.delete(id);
      const remaining = latestPendingPrompt();
      if (remaining) {
        return publish({
          event: 'approval/decided',
          conversationId: sessionId,
          state: remaining.state,
          message: remaining.message,
          detail: remaining.detail,
          sticky: true,
        });
      }
      return publish({
        event: 'approval/decided',
        conversationId: sessionId,
        state: 'working',
        message: '',
        detail: '',
      });
    }

    if (event.type === 'tool/call') {
      if (data.name === 'ask_user_question') {
        const callId = String(data.callId || `${sessionId}:${event.seq ?? nowFn()}`);
        const qText = extractFirstQuestion(data.arguments);
        const detail = qText || 'Waiting for your answer in DeepSeek Harness';
        pendingQuestions.set(callId, { sessionId, detail, ts: nowFn() });
        return publish({
          event: 'tool/call:ask_user_question',
          conversationId: sessionId,
          state: 'permission',
          message: "Captain, I've got a question!",
          detail,
          sticky: true,
        });
      }
      return null;
    }

    if (event.type === 'tool/result') {
      const callId = String(data.message?.toolCallId || data.callId || '');
      if (!callId || !pendingQuestions.has(callId)) return null;
      // Keep sticky question alive if timed ask_user_question returned pending continuation
      if (data.error?.code === 'TOOL_OUTCOME_UNKNOWN') return null;
      pendingQuestions.delete(callId);
      const remaining = latestPendingPrompt();
      if (remaining) {
        return publish({
          event: 'tool/result',
          conversationId: sessionId,
          state: remaining.state,
          message: remaining.message,
          detail: remaining.detail,
          sticky: true,
        });
      }
      return publish({
        event: 'tool/result',
        conversationId: sessionId,
        state: 'working',
        message: '',
      });
    }

    if (event.type === 'user/message') {
      const src = data.source;
      if (src?.kind === 'user-question-reply' && src.callId && pendingQuestions.has(String(src.callId))) {
        pendingQuestions.delete(String(src.callId));
        const remaining = latestPendingPrompt();
        if (remaining) {
          return publish({
            event: 'user/message:question-reply',
            conversationId: sessionId,
            state: remaining.state,
            message: remaining.message,
            detail: remaining.detail,
            sticky: true,
          });
        }
        return publish({
          event: 'user/message:question-reply',
          conversationId: sessionId,
          state: 'working',
          message: '',
        });
      }
      return null;
    }

    // Subagent/side sessions shouldn't fire root turn start/done chimes while main chat runs
    if (background) return null;

    if (event.type === 'turn/start') {
      activeRootTurns.add(sessionId);
      const pending = latestPendingPrompt();
      if (pending) return null; // Never overwrite an active permission/question alert
      const turnNum = Number(data.turn ?? 1);
      return publish({
        event: 'turn/start',
        conversationId: sessionId,
        state: 'working',
        message: turnNum === 1 ? 'Setting sail…' : '',
        bubbleDurationMs: turnNum === 1 ? 3500 : 0,
      });
    }

    if (event.type === 'turn/end') {
      activeRootTurns.delete(sessionId);
      // Clear any leftover approvals scoped to this ended turn's session
      for (const [id, item] of pendingApprovals) {
        if (item.sessionId === sessionId) pendingApprovals.delete(id);
      }

      const pending = latestPendingPrompt();
      if (pending) {
        return publish({
          event: 'turn/end',
          conversationId: sessionId,
          state: pending.state,
          message: pending.message,
          detail: pending.detail,
          sticky: true,
        });
      }

      const kind = String(data.reason?.kind || 'completed');
      if (kind === 'error') {
        return publish({
          event: 'turn/end:error',
          conversationId: sessionId,
          state: 'error',
          message: 'Hit a reef! Something errored.',
          detail: extractErrorMessage(data.reason),
          bubbleDurationMs: 14000,
        });
      }

      if (kind === 'interrupted' || kind === 'aborted' || kind === 'canceled') {
        if (activeRootTurns.size > 0) return null;
        return publish({
          event: 'turn/end:interrupted',
          conversationId: sessionId,
          state: 'idle',
          message: 'Voyage paused.',
          bubbleDurationMs: 4000,
        });
      }

      if (activeRootTurns.size > 0) {
        // Another root conversation is still running
        return publish({
          event: 'turn/end:other-active',
          conversationId: sessionId,
          state: 'working',
          message: '',
        });
      }

      return publish({
        event: 'turn/end:completed',
        conversationId: sessionId,
        state: 'done',
        message: "Job's done!",
        detail: '',
        bubbleDurationMs: 14000,
      });
    }

    return null;
  }

  return {
    handleSessionEvent,
    _state: { activeRootTurns, pendingApprovals, pendingQuestions },
  };
}

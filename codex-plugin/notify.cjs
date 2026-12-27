// Captain Murasa | Codex notifier v1
// Read an event from Codex stdin. Never return decisions, context or tool output.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const QUESTION = /(?:^|__|\.)(?:request_user_input(?:_async)?|ask_user_question|ask_question|AskUserQuestion)$/;
const digest = s => createHash('sha256').update(String(s || '')).digest('hex').slice(0,24);
const activeMs = 20 * 60 * 1000;

function update(event, previous, now) {
  const name = event.hook_event_name;
  const turn = digest(event.turn_id);
  const tool = digest(event.tool_name);
  const old = previous?.expiresAt > now ? previous : null;
  const hasTurn = !!event.turn_id;
  if (event.agent_id || event.agent_type || event.is_subagent) return null;
  if (name !== 'UserPromptSubmit' && hasTurn && old?.turn && old.turn !== turn) return null;
  if (['PostToolUse','PostModelRequest'].includes(name) && old?.terminal) return null;

  function state(value, message, duration, ttl, extra={}) {
    return {
      source: 'Codex', state: value, message, detail: '', sticky: false,
      bubbleDurationMs: duration, timestamp: now, expiresAt: now + ttl,
      turn: hasTurn ? turn : old?.turn, ...extra,
    };
  }
  const working = () => state('working', '', 0, activeMs);
  switch (name) {
    case 'UserPromptSubmit':
      return state('working', 'Setting sail…', 2800, activeMs);
    case 'PreToolUse':
      if (!QUESTION.test(event.tool_name)) return null;
      // Async tools return immediately, before the person has answered.
      if (event.tool_name.endsWith('request_user_input_async')) {
        return state('permission','Quick question!',12000,16000,{detail:'Reply in Codex',asyncQuestion:true});
      }
      return state('permission', 'Quick question!', 0, activeMs, {
        sticky: true, tool, call: event.tool_use_id ? digest(event.tool_use_id) : undefined,
        detail: 'Reply in Codex'
      });
    case 'PermissionRequest':
      return state('permission', 'Approval needed', 0, activeMs, {
        sticky: true, tool, detail: 'Review in Codex'
      });
    case 'PostToolUse':
      if (old?.asyncQuestion) return null;
      if (old?.sticky && (old.tool !== tool || (old.call && event.tool_use_id && old.call !== digest(event.tool_use_id)))) return null;
      if (!old || (old.state==='working' && old.timestamp+60000>now)) return null;
      return working();
    case 'PostModelRequest':
      // A failed attempt may be retried. Don't present it as a failed turn.
      if (old?.sticky) return null;
      if (event.status === 'failed') return state('error', 'Request failed', 9000, 13000, {detail:'Codex may retry'});
      if (event.status === 'completed' && old?.state === 'error') return working();
      return null;
    case 'Stop':
      return state('done', 'Turn complete!', 14000, 18000, {terminal:true});
    case 'Interrupt':
      return state('idle', 'Paused', 3000, 3000, {terminal:true});
    case 'SessionEnd':
      if (!old || old.terminal || old.state==='error') return null;
      return state('idle', '', 0, 1000, {terminal:true});
    default: return null;
  }
}

function notify(event, dir=path.join(os.homedir(),'.gemini','murasa-widget','sources'), now=Date.now()) {
  if (!event || typeof event.session_id !== 'string' || !event.session_id) return;
  const file=path.join(dir, 'codex-'+digest(event.session_id)+'.json');
  let previous;
  try { previous=JSON.parse(fs.readFileSync(file,'utf8')); } catch {}
  const status=update(event, previous, now);
  if (!status) return;
  fs.mkdirSync(dir,{recursive:true});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,JSON.stringify(status),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
  // Clean only our own old records. No prompt, answer, tool argument or path is stored.
  if (event.hook_event_name==='UserPromptSubmit') {
    for (const item of fs.readdirSync(dir)) {
      if (!/^codex-[a-f0-9]{24}\.json$/.test(item)) continue;
      const other=path.join(dir,item);
      try {
        if (fs.statSync(other).mtimeMs < now-86400000 &&
            JSON.parse(fs.readFileSync(other,'utf8')).source==='Codex') fs.unlinkSync(other);
      } catch {}
    }
  }
}

module.exports = {notify,update,QUESTION};
if (require.main === module) {
  try {
    notify(JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')));
  } catch { /* best effort only */ }
  process.stdout.write('{}\n');
}

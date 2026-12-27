'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {notify,update}=require('../codex-plugin/notify.cjs');
const {configure}=require('../codex-plugin/setup.cjs');

function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Murasa Caf\u00e9 test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const sample=(name,props={})=>({session_id:'thread A',turn_id:'turn A',hook_event_name:name,...props});
const transition=(event,prev,more)=>update(sample(event,more),prev,Date.now());

test('Codex notifications and pet metadata use English',()=>{
  const labels = [
    ['UserPromptSubmit', {}, 'Setting sail…'],
    ['PermissionRequest', {tool_name:'Bash'}, 'Approval needed'],
    ['PreToolUse', {tool_name:'request_user_input'}, 'Quick question!'],
    ['PostModelRequest', {status:'failed'}, 'Request failed'],
    ['Stop', {}, 'Turn complete!'],
    ['Interrupt', {}, 'Paused']
  ];
  for (const [event, fields, label] of labels) {
    const status = transition(event, null, fields);
    assert.equal(status.message, label);
    assert.doesNotMatch(status.detail, /\p{Script=Han}/u);
  }
  assert.equal(require('../codex-pet/captain-murasa/pet.json').displayName, 'Captain Murasa');
});

test('A real permission request is sticky. An unrelated tool cannot clear it',()=>{
  const start=transition('UserPromptSubmit');
  assert.equal(start.state,'working');
  assert.equal(transition('PreToolUse',start,{tool_name:'Bash'}),null);
  const wait=transition('PermissionRequest',start,{tool_name:'Bash'});
  assert.equal(wait.sticky,true);
  assert.equal(transition('PostToolUse',wait,{tool_name:'apply_patch'}),null);
  assert.equal(transition('PostToolUse',wait,{tool_name:'Bash'}).state,'working');
  assert.equal(transition('SessionEnd',wait).state,'idle');
});
test('Question events match real tools. Async prompts stay visible after the tool returns',()=>{
  for(const tool_name of ['request_user_input','mcp__demo__ask_user_question','AskUserQuestion','functions.request_user_input_async']){
    const question=transition('PreToolUse',null,{tool_name,tool_use_id:'A'});
    assert.equal(question.state,'permission');
    assert.equal(transition('PostToolUse',question,{tool_name,tool_use_id:'B'}),null);
    const result=transition('PostToolUse',question,{tool_name,tool_use_id:'A'});
    if (tool_name.endsWith('async')) {
      assert.equal(result,null);
      assert.equal(question.sticky,false);
      assert.ok(question.bubbleDurationMs>0);
    } else assert.equal(result.state,'working');
  }
});
test('Ignore unknown events, subagents and delayed results. Preserve terminal status',()=>{
  assert.equal(transition('SubagentStop'),null);
  assert.equal(transition('Stop',null,{agent_id:'worker'}),null);
  assert.equal(transition('Other'),null);
  const done=transition('Stop');
  assert.equal(done.state,'done');
  assert.equal(transition('SessionEnd',done),null);
  assert.equal(transition('PostToolUse',done),null);
  const next=transition('UserPromptSubmit',done,{turn_id:'B'});
  assert.equal(transition('Stop',next),null);
  assert.equal(transition('Interrupt',next,{turn_id:'B'}).state,'idle');
});
test('Model attempts may fail and recover',()=>{
  const error=transition('PostModelRequest',null,{status:'failed',error:'secret error text'});
  assert.equal(error.state,'error');
  assert.ok(!JSON.stringify(error).includes('secret'));
  assert.equal(transition('PostModelRequest',error,{status:'completed'}).state,'working');
});
test('Write independent status records without private input or global files',t=>{
  const dir=temp(t);
  notify(sample('UserPromptSubmit',{prompt:'secret text',cwd:'secret path'}),dir);
  notify(sample('PermissionRequest',{tool_name:'Bash',tool_input:{command:'secret cmd'}}),dir);
  notify(sample('Stop',{session_id:'../B',last_assistant_message:'secret answer'}),dir);
  const files=fs.readdirSync(dir);
  assert.equal(files.length,2);
  const states=files.map(name=>{
    assert.match(name,/^codex-[a-f0-9]{24}\.json$/);
    const raw=fs.readFileSync(path.join(dir,name),'utf8');
    assert.doesNotMatch(raw,/secret|thread A|turn A|Bash/);
    return JSON.parse(raw).state;
  });
  assert.deepEqual(states.sort(),['done','permission']);
});
test('Installer merges other hooks, backs up, updates idempotently and uninstalls cleanly',t=>{
  const dir=temp(t);
  const file=path.join(dir,'hooks.json');
  const base={description:'unrelated',hooks:{Stop:[{hooks:[{type:'command',command:'echo hello'}]}],PreCompact:[]}};
  const text=JSON.stringify(base);
  fs.writeFileSync(file,text);
  const config=path.join(dir,'config.toml');
  fs.writeFileSync(config,'notify = ["unrelated"]');
  const result=configure(true,dir);
  assert.equal(fs.readFileSync(result.backup,'utf8'),text);
  assert.equal(configure(true,dir).changed,false);
  const installed=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(installed.hooks.Stop.length,2);
  assert.equal(Object.keys(installed.hooks).length,9);
  assert.ok(new RegExp(installed.hooks.PreToolUse[0].matcher).test('request_user_input'));
  assert.equal(configure(false,dir).changed,true);
  assert.equal(configure(false,dir).changed,false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),base);
  assert.equal(fs.readFileSync(config,'utf8'),'notify = ["unrelated"]');
  assert.ok(!fs.existsSync(path.join(dir,'hooks','captain-murasa','notify.cjs')));
});
test('Do not replace malformed settings or a preexisting unrelated script',t=>{
  const dir=temp(t),file=path.join(dir,'hooks.json');
  for (const raw of ['{','[]','{"hooks":null}','{"hooks":{"Stop":{}}}']) {
    fs.writeFileSync(file,raw);
    assert.throws(()=>configure(true,dir));
    assert.equal(fs.readFileSync(file,'utf8'),raw);
  }
  fs.writeFileSync(file,'{}');
  const dest=path.join(dir,'hooks','captain-murasa','notify.cjs');
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,'// other script');
  assert.throws(()=>configure(true,dir));
  assert.throws(()=>configure(false,dir));
  assert.equal(fs.readFileSync(dest,'utf8'),'// other script');
});
test('Invoke installed command from another cwd, with Unicode, spaces, stdin and no real home',t=>{
  const dir=temp(t);
  const env={...process.env,HOME:dir,USERPROFILE:dir,CODEX_HOME:dir};
  configure(true,dir);
  const config=JSON.parse(fs.readFileSync(path.join(dir,'hooks.json')));
  const cmd=config.hooks.Stop[0].hooks[0].command;
  const win=process.platform==='win32';
  const shell=win?'powershell.exe':'/bin/sh';
  const args=win?['-NoProfile','-NonInteractive','-Command',cmd]:['-c',cmd];
  for (const input of ['oops',JSON.stringify(sample('Stop'))]) {
    const r=spawnSync(shell,args,{env,cwd:__dirname,input,encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(r.status,0,r.stderr);
    assert.equal(r.stdout.trim(),'{}');
    assert.equal(r.stderr,'');
  }
  const status=path.join(dir,'.gemini','murasa-widget','sources');
  const names=fs.readdirSync(status);
  assert.equal(names.length,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(status,names[0]))).state,'done');
});

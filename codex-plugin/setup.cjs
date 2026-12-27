'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { QUESTION } = require('./notify.cjs');
const events = ['UserPromptSubmit','PreToolUse','PermissionRequest','PostToolUse','PostModelRequest','Stop','Interrupt','SessionEnd'];
const owns = '// Captain Murasa | Codex notifier v1';
const isObject = x => x && typeof x==='object' && !Array.isArray(x);

function read(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('Cannot overwrite a link or directory at '+file);
    return fs.readFileSync(file,'utf8');
  } catch(e) { if (e.code==='ENOENT') return null; throw e; }
}
function write(file, content, original) {
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,content,{flag:'wx',mode:0o600});
    if (read(file)!==original) throw new Error('File changed during setup. Please try again with '+file);
    fs.renameSync(tmp,file);
  } finally { try {fs.unlinkSync(tmp)} catch {} }
}
function hookCommand(file) {
  // Quoting also covers spaces and non-ASCII Codex home paths.
  if (process.platform==='win32') {
    if (/["\r\n%$!\x60]/.test(file)) throw new Error('Use a CODEX_HOME path without quotes, line breaks, percent signs, dollar signs, exclamation marks or backticks.');
    return 'node "'+file.replaceAll('\\','/')+'"';
  }
  const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
  const runtime=process.versions.electron
    ? execFileSync('/usr/bin/which',['node'],{encoding:'utf8'}).trim()
    : process.execPath;
  return quote(runtime)+' '+quote(file);
}
function configure(install, home=process.env.CODEX_HOME || path.join(os.homedir(),'.codex')) {
  home=path.resolve(home);
  const file=path.join(home,'hooks.json');
  const script=path.join(home,'hooks','captain-murasa','notify.cjs');
  const original=read(file);
  const config=original===null ? {} : JSON.parse(original.replace(/^\uFEFF/,''));
  if (!isObject(config) || ('hooks' in config && !isObject(config.hooks))) throw new Error('Invalid hooks.json format.');
  const before=JSON.stringify(config);
  const contents=read(script);
  if (contents!==null && !contents.startsWith(owns)) throw new Error('An unrelated script already exists. Left unchanged at '+script);
  if (install) {
    const v=execFileSync('node',['--version'],{encoding:'utf8',timeout:3000,windowsHide:true}).trim();
    if (!(parseInt(v.slice(1))>=18)) throw new Error('Install Node.js 18 or later first.');
  }
  const command=hookCommand(script);
  const hooks=config.hooks || {};
  for (const event of events) {
    const groups=event in hooks ? hooks[event] : [];
    if (!Array.isArray(groups) || groups.some(g=>!Array.isArray(g?.hooks))) throw new Error('Cannot merge hooks for '+event);
    const updated=[];
    let added=false;
    for (const group of groups) {
      const others=group.hooks.filter(h=>h?.type!=='command'||h.command!==command);
      if (others.length===group.hooks.length) { updated.push(group); continue; }
      if (others.length) updated.push({...group,hooks:others});
      if (install && !added) { updated.push(makeGroup(event,command));added=true; }
    }
    if (install && !added) updated.push(makeGroup(event,command));
    if (updated.length) hooks[event]=updated;
    else if (groups.length) delete hooks[event];
  }
  if (install) config.hooks=hooks;
  const changed=before!==JSON.stringify(config);
  let backup;
  if (install) {
    const source=fs.readFileSync(path.join(__dirname,'notify.cjs'),'utf8');
    fs.mkdirSync(path.dirname(script),{recursive:true,mode:0o700});
    if (source!==contents) write(script,source,contents);
  }
  if (changed) {
    if (original!==null) {
      backup=file+'.murasa-'+Date.now()+'.bak';
      fs.writeFileSync(backup,original,{flag:'wx',mode:0o600});
    }
    write(file,JSON.stringify(config,null,2)+'\n',original);
  }
  if (!install && contents!==null && read(script)===contents) fs.unlinkSync(script);
  return {file,changed,backup};
}
function makeGroup(event,command) {
  const group={hooks:[{type:'command',command,timeout:3}]};
  if (event==='PreToolUse') group.matcher=QUESTION.source;
  return group;
}
module.exports={configure};
if (require.main===module) {
  try {
    const remove=process.argv[2]==='--remove';
    const result=configure(!remove);
    if (result.backup) console.log('Backup saved to',result.backup);
    console.log(result.file);
    console.log(remove?'Notifications removed. Restart Codex to apply the change.':'Review the Captain Murasa commands in Settings > Hooks or run /hooks in the Codex CLI.');
  } catch (e) {
    console.error('Could not configure Captain Murasa notifications.',e.message);
    process.exitCode=1;
  }
}

'use strict';
const {git} = require('./workspace');
const fs = require('node:fs/promises');
const path = require('node:path');

const fileLimit = 60;
const textLimit = 24000;
const totalLimit = 180000;
const statusLabels = {M:'Modified', A:'Added', D:'Deleted', T:'Type changed', U:'Conflict', '?':'Untracked'};

function splitRecordedDiff(diff) {
  return (String(diff || '').match(/^diff --git [\s\S]*?(?=^diff --git |(?![\s\S]))/gm) || []).map(section => {
    const lines = section.split('\n');
    const pathHeader = lines.find(line => line.startsWith('+++ ') && !line.includes('/dev/null'))
      || lines.find(line => line.startsWith('--- ') && !line.includes('/dev/null'));
    const filename = pathHeader ? pathHeader.slice(4).split('\t')[0].replace(/^"?(?:a|b)\//,'').replace(/"$/,'')
      : lines[0].replace(/^diff --git .*? b\//,'');
    return {path:filename, status:'Task change', diff:section};
  });
}

function bounded(files) {
  let remaining = totalLimit;
  return {total:files.length, files:files.slice(0,fileLimit).map(file => {
    const raw = file.diff || '';
    const take = Math.min(textLimit, remaining);
    const diff = raw.slice(0,take);
    remaining -= diff.length;
    return {...file,diff,truncated:raw.length > diff.length || file.truncated};
  })};
}

function recorded(run) {
  const integrated = run.events.findLast(event => event.kind === 'integration' && typeof event.data.diff === 'string');
  if (integrated) return bounded(splitRecordedDiff(integrated.data.diff));
  const patches = new Map();
  for (const event of run.events) {
    if (event.kind === 'patch' && typeof event.data.diff === 'string') patches.set(event.data.task || event.seq, event.data.diff);
  }
  return bounded(Array.from(patches.values()).flatMap(splitRecordedDiff));
}

async function untracked(repo, name) {
  // Preview only regular files whose resolved location stays in the selected checkout.
  const target = path.resolve(repo,name);
  const stat = await fs.lstat(target);
  if (!stat.isFile()) return {note:'Preview unavailable for this file type.'};
  const relative = path.relative(await fs.realpath(repo), await fs.realpath(target));
  if (relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) return {note:'Linked file.'};
  const handle = await fs.open(target,'r');
  try {
    const buffer = Buffer.alloc(Math.min(stat.size,textLimit));
    const {bytesRead} = await handle.read(buffer,0,buffer.length,0);
    const text = buffer.subarray(0,bytesRead).toString('utf8');
    if (text.includes('\0')) return {note:'Binary file.'};
    if (!bytesRead) return {note:'Empty file.'};
    const lines = text.replace(/\r\n/g,'\n').split('\n');
    if (lines.at(-1)==='') lines.pop();
    return {diff:'@@ -0,0 +1,'+lines.length+' @@\n'+lines.map(line=>'+'+line).join('\n'),truncated:stat.size>bytesRead};
  } finally { await handle.close(); }
}

async function workingTree(repo) {
  const listing = await git(repo,'--no-optional-locks','status','--porcelain=v1','-z','--untracked-files=all','--no-renames');
  const records = listing.split('\0').filter(Boolean);
  const files = [];
  let remaining = totalLimit;
  for (const entry of records.slice(0,fileLimit)) {
    const code = entry.slice(0,2), name = entry.slice(3);
    const status = code==='??'?'Untracked':code.includes('U')||['AA','DD'].includes(code)?'Conflict':statusLabels[code.trim().at(-1)]||'Changed';
    const file = {path:name,status};
    if (remaining <= 0) {files.push({...file,truncated:true});continue;}
    try {
      if(code==='??') Object.assign(file,await untracked(repo,name));
      else {
        const blocks=[];
        for (const [index,label] of [[0,'Staged'],[1,'Unstaged']]) {
          if(code[index]===' ')continue;
          const diff=await git(repo,'--literal-pathspecs','diff','--no-color','--no-ext-diff','--no-textconv','--no-renames',...(index===0?['--cached']:[]),'--',name);
          if(diff) blocks.push(label+'\n'+diff.trimEnd());
        }
        file.diff=blocks.join('\n');
        if (!file.diff)file.note='No textual diff available.';
      }
    } catch { file.note='Preview unavailable. Refresh to read the current working tree.'; }
    if (file.diff) {
      const take=Math.min(remaining,textLimit);
      file.truncated=!!file.truncated || file.diff.length>take;
      file.diff=file.diff.slice(0,take);
      remaining-=file.diff.length;
    }
    files.push(file);
  }
  return {total:records.length,files};
}

module.exports = {workingTree,recorded};

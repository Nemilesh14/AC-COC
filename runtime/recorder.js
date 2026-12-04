'use strict';
// Records War Room runs so they can be replayed without a phone, a model or an API key.
// Studio records when WAR_ROOM_RECORD names a folder: one JSON file per run, written when the run ends.
// demo/replay.js plays a recording back through the same engine, guardrails and scheduler.
const fs=require('node:fs'),path=require('node:path');

function recordingAsk(ask,recordings){
  return async(seat,prompt,payload,keys,signal,reasoning,opts={})=>{
    const output=await ask(seat,prompt,payload,keys,signal,reasoning,opts);
    for(const r of recordings.values())if(r.signal===signal){r.data.calls.push({role:opts.role||'unknown',output});r.completed++;}
    return output;
  };
}

// Wraps a WarRoom: create(), override() and answer() are noted with the number of model calls completed so far.
function attachRecorder(war,dir){
  if(!dir)return war;
  fs.mkdirSync(dir,{recursive:true});
  const recordings=new Map(),ask=war.ask;
  war.ask=recordingAsk(ask,recordings);
  const create=war.create.bind(war),override=war.override.bind(war),answer=war.answer.bind(war);
  war.create=(kind,request,attachments={},config={})=>{
    const memory=war.memory();
    const id=create(kind,request,attachments,config);
    const run=war.council.read(id);
    recordings.set(id,{signal:war.controls.get(id).abort.signal,completed:0,data:{version:1,scripted:false,label:String(request).slice(0,80),recordedAt:Date.now(),kind,request,
      attachments:{images:attachments.images||[],village:attachments.village||'',notes:attachments.notes||'',player:attachments.player||null},
      memory:{profile:memory.profile,rules:memory.rules,war:memory.war},config:{...run.config,accounts:undefined,hostPid:undefined},calls:[],actions:[]}});
    const timer=setInterval(()=>{
      const state=war.council.read(id).state;
      if(['running','paused'].includes(state))return;
      clearInterval(timer);
      const r=recordings.get(id);recordings.delete(id);
      fs.writeFileSync(path.join(dir,new Date(r.data.recordedAt).toISOString().replace(/[:.]/g,'-')+'-'+kind+'.json'),JSON.stringify(r.data,null,1));
    },1000);
    timer.unref?.();
    return id;
  };
  war.override=(id,text)=>{const r=recordings.get(id);r?.data.actions.push({afterCalls:r.completed,type:'override',value:text});return override(id,text);};
  war.answer=(id,value)=>{const r=recordings.get(id);r?.data.actions.push({afterCalls:r.completed,type:'answer',value});return answer(id,value);};
  return war;
}

// An ask() that returns the recorded outputs in order, per agent role.
function replayAsk(recording,{delay=0,onCall}={}){
  const queues=new Map();
  for(const c of recording.calls)(queues.get(c.role)||queues.set(c.role,[]).get(c.role)).push(c.output);
  return async(seat,prompt,payload,keys,signal,reasoning,opts={})=>{
    if(delay)await new Promise(r=>setTimeout(r,delay));
    signal?.throwIfAborted();
    const q=queues.get(opts.role);
    if(!q?.length)throw Error('The recording has no more '+opts.role+' responses. The engine asked for more calls than were recorded.');
    opts.onUsage?.({input:0,output:0});
    const out=structuredClone(q.shift());
    onCall?.(opts.role,out);
    return out;
  };
}

module.exports={attachRecorder,replayAsk};

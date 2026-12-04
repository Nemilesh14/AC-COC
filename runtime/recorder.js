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

// Plays one recording through the real engine into `council` and waits for it to finish.
// keepMemory restores the player's own profile, rules and war schedule afterwards (used when seeding demo runs).
async function replayRecording(council,rec,{delay=2,requestPrefix='',keepMemory=false,extraConfig={}}={}){
  const {WarRoom}=require('./warroom');
  let id,completed=0,saved=null;
  const actions=[...(rec.actions||[])].sort((a,b)=>a.afterCalls-b.afterCalls);
  const war=new WarRoom(council,{ask:replayAsk(rec,{delay,onCall:()=>{
    completed++;
    // Overrides land when the recorded number of model calls has completed, as they did in the live run.
    while(actions[0]?.type==='override'&&actions[0].afterCalls<=completed)war.override(id,actions.shift().value);
  }})});
  // The WarRoom has created its tables by now, so the player's memory can be snapshotted.
  if(keepMemory)saved=council.db.prepare('SELECT key,value FROM war_memory').all();
  // Recorded war times are shifted so the schedule is as far away now as it was when recorded.
  const shift=Date.now()-(rec.recordedAt||Date.now());
  const memWar={...(rec.memory?.war||{})};
  for(const k of ['nextWar','endTime'])if(memWar[k])memWar[k]=new Date(Date.parse(memWar[k])+shift).toISOString();
  war.remember('rules',rec.memory?.rules||[]);
  war.remember('war',memWar);
  war.remember('profile',rec.memory?.profile||{});
  try{
    id=war.create(rec.kind,requestPrefix+rec.request,rec.attachments||{},{...rec.config,accounts:[],...extraConfig});
    for(let i=0;i<3000;i++){
      const run=council.read(id);
      if(run.events.at(-1)?.kind==='question'&&actions[0]?.type==='answer')war.answer(id,actions.shift().value);
      if(!['running','paused'].includes(run.state))break;
      await new Promise(r=>setTimeout(r,5));
    }
    return council.read(id);
  }finally{
    if(saved){
      council.db.exec('DELETE FROM war_memory');
      for(const row of saved)council.db.prepare('INSERT INTO war_memory(key,value) VALUES(?,?)').run(row.key,row.value);
    }
  }
}

module.exports={attachRecorder,replayAsk,replayRecording};

'use strict';
// Clash of Clans AI War Room: specialised agents scout, plan, critique and verify battle and village decisions.
const {randomUUID}=require('node:crypto');
const {ask,splitSeat,nativeReasoning}=require('./providers');
const {summarizeVillage,accountProfile,maxedViolations}=require('./coc');
const {validateArmy,fitArmy,resolveLimits,troops:troopHousing}=require('./gamedata');

const defaults={
  seats:{scout:'ollama/qwen3-vl:4b-instruct',tactician:'ollama/qwen3:4b-instruct',critic:'ollama/gemma4:e2b',economy:'ollama/qwen3:4b-instruct',reviewer:'ollama/qwen3:4b-instruct'},
  critics:1, reviewer:true, rounds:2, reasoning:'standard', parallel:4, effort:{}, accounts:[],
  budget:{maxCalls:24,maxTokens:150000}
};
const defaultRules=[
  {id:'hero-war',kind:'noHeroDuringWar',text:'No hero upgrades that leave a hero down during war or Clan War League.',enabled:true},
  {id:'offense-first',kind:'offenseFirst',text:'Prioritise offense upgrades over defenses.',enabled:false},
  {id:'no-idle',kind:'noIdle',text:'Keep every free builder and the Laboratory working; nothing sits idle for more than 2 hours.',enabled:true},
  {id:'no-double-book',kind:'noDoubleBooking',text:'Never schedule two upgrades on the same builder, lab or pet house at once.',enabled:true}
];
const persona={
  scout:'You are the Scout Agent of a Clash of Clans War Room. You read base screenshots and village data precisely. Report only what you can see or what the data states; mark anything uncertain. Coordinates are percentages of the image: x from the left edge, y from the top edge, both 0-100.',
  tactician:'You are the Battle Tactician Agent of a Clash of Clans War Room. You design attacks the player can actually execute with their real troop, spell and hero levels. Never repeat a strategy that memory shows failed on a similar base. Coordinates are image percentages (0-100).',
  critic:'You are the Critic Agent of a Clash of Clans War Room. Your job is to find what will go wrong: trap zones (giant bombs, seeking air mines, springs), Clan Castle troops, pathing and funnel failures, spell timing errors, hero ability timing, and violations of the player rules. Do not rubber-stamp. Approve only if the plan is sound.',
  economy:'You are the Upgrade and Economy Agent of a Clash of Clans War Room. You schedule builders, the Laboratory, Pet House, Blacksmith, Hero upgrades, magic items and loot so nothing sits idle, while strictly obeying the war schedule and player rules. Times are hours from now.',
  reviewer:'You are the Chief Reviewer of a Clash of Clans War Room. You verify the final proposal against the evidence, the critiques, the player rules, memory of past results and the cost budget. You approve only verified recommendations and write the plain-English briefing for the player.'
};
const roleTitle={scout:'Scout',tactician:'Battle Tactician',critic:'Critic',critic2:'Critic 2',critic3:'Critic 3',critic4:'Critic 4',economy:'Upgrade & Economy',reviewer:'Chief Reviewer'};

const battleSchema='{strategy:string, army:[{unit:string,count:number}], heroes:[{hero:string,ability:string}], spells:[{spell:string,count:number,x:number,y:number,timing:string}], entry:{x:number,y:number,direction:string}, funnel:[{x:number,y:number,note:string}], steps:[{time:string,call:string}], expectedStars:number, risks:[string]}';
const scheduleSchema='{summary:string, items:[{id:string, worker:"builder"|"lab"|"pet"|"blacksmith", target:string, category:"hero"|"offense"|"defense"|"resource"|"wall"|"lab"|"equipment"|"other", durationHours:number, cost:string, reason:string}], magicItems:[{item:string,use:string,reason:string}], lootPlan:string}. List items in priority order (most important first). Do not include upgrades that are already in progress. The War Room scheduler assigns start times and builders automatically, keeping heroes out of war windows and every builder and the lab busy, so list enough upgrades to keep every free worker busy for 14 days';

class BudgetError extends Error {}
class StopError extends Error {}

function num(v,lo,hi,d){v=Number(v);return Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d;}
function clampPoint(p){return p&&typeof p==='object'?{...p,x:num(p.x,0,100,50),y:num(p.y,0,100,50)}:p;}
function list(v){return Array.isArray(v)?v:[];}
function text(v){return typeof v==='string'?v:(v==null?'':JSON.stringify(v));}

function normalizePlan(p){
  p=p&&typeof p==='object'?p:{};
  return {...p,strategy:text(p.strategy),army:list(p.army),heroes:list(p.heroes),
    spells:list(p.spells).map(clampPoint),entry:p.entry?clampPoint(p.entry):null,
    funnel:list(p.funnel).map(clampPoint),steps:list(p.steps),risks:list(p.risks).map(text)};
}
function normalizeSchedule(s){
  s=s&&typeof s==='object'?s:{};
  return {...s,summary:text(s.summary),lootPlan:text(s.lootPlan),magicItems:list(s.magicItems),
    items:list(s.items).filter(i=>i&&typeof i==='object').map((i,n)=>({...i,id:text(i.id)||'u'+(n+1),track:text(i.track)||'builder1',worker:text(i.worker),
      target:text(i.target),category:text(i.category)||'other',startHours:num(i.startHours,0,24*90,0),durationHours:num(i.durationHours,0,24*60,1)}))};
}

// ---- objection ledger: every high-severity objection must end verified-fixed or dismissed with accepted evidence ----
const planAreas={entry:['entry'],funnel:['funnel'],spells:['spells'],army:['army'],heroes:['heroes'],timing:['steps','spells','heroes'],other:['army','heroes','spells','entry','funnel','steps']};
function areaOf(issue){
  const a=text(issue?.area).toLowerCase().trim();if(planAreas[a])return a;
  const t=(text(issue?.issue)+' '+text(issue?.fix)).toLowerCase();
  if(/\b(entry|enter|entering|deploy(ment)? (side|point)|approach|attack from|side)\b/.test(t))return 'entry';
  if(/\b(funnel|pathing|path)\b/.test(t))return 'funnel';
  if(/\b(spells?|heal(ing|s)?|rage|freeze|jump|poison|earthquake|invisibility|invis|overgrowth|recall)\b/.test(t))return 'spells';
  if(/\b(hero|heroes|queen|king|warden|champion|prince|ability)\b/.test(t))return 'heroes';
  if(/\b(army|troops?|housing|units?|composition)\b/.test(t))return 'army';
  if(/\b(timing|delay|early|late|callouts?)\b/.test(t))return 'timing';
  return 'other';
}
function snapshot(plan,fields){return JSON.stringify(fields.map(f=>plan?.[f]??null));}
function changedIn(base,plan,area){return snapshot(base,planAreas[area])!==snapshot(plan,planAreas[area]);}
const settled=o=>o.status==='fixed'||o.status==='dismissed';
function publicObjection(o){const {baseline,...rest}=o;return {...rest,before:o.area==='entry'?baseline?.entry||null:null};}

class Ledger{
  constructor(){this.items=[];}
  // Record new high-severity objections against the plan they were raised on.
  raise(role,round,critique,plan){
    for(const i of list(critique.issues)){
      if(i?.severity!=='high')continue;
      const area=areaOf(i),issue=text(i.issue).trim();if(!issue)continue;
      const norm=issue.toLowerCase().replace(/\W+/g,' ').slice(0,60);
      const dup=this.items.find(o=>o.by===role&&o.area===area&&o.issue.toLowerCase().replace(/\W+/g,' ').slice(0,60)===norm);
      if(dup){if(dup.status!=='open'){dup.status='open';dup.note='Raised again by '+(roleTitle[role]||role)+' in round '+round+'.';}continue;}
      this.items.push({id:'O'+(this.items.length+1),by:role,round,severity:'high',area,issue,fix:text(i.fix),
        x:i.x==null?null:num(i.x,0,100,50),y:i.y==null?null:num(i.y,0,100,50),status:'open',note:'',resolution:null,baseline:JSON.parse(JSON.stringify(plan))});
    }
  }
  // Critics confirm or reject earlier resolutions of their own objections.
  followUp(role,critique,round){
    for(const f of list(critique.followUp)){
      const o=this.items.find(x=>x.id===text(f?.objection).trim().toUpperCase());
      if(!o||o.by!==role||o.status==='open')continue;
      if(f.resolved===true){if(o.status==='disputed'){o.status='dismissed';o.resolution={...o.resolution,acceptedBy:roleTitle[role]||role,round};}}
      else if(f.resolved===false){o.status='open';o.note=(roleTitle[role]||role)+' rejected the resolution in round '+round+': '+(text(f.note)||'not resolved')+'.';}
    }
  }
  // The Tactician answers each open objection; code verifies claimed fixes against the plan the objection was raised on.
  answer(resolutions,plan,round){
    for(const o of this.items){
      if(o.status!=='open')continue;
      const r=list(resolutions).find(x=>text(x?.objection).trim().toUpperCase()===o.id);
      if(!r){o.note='The Tactician did not answer this objection in round '+round+'.';continue;}
      const action=text(r.action).toLowerCase();
      if(action==='fixed'){
        if(changedIn(o.baseline,plan,o.area)){o.status='fixed';o.note='';o.resolution={action:'fixed',change:text(r.change),verified:'The '+o.area+' changed from the plan the objection was raised on.',round};}
        else o.note='Claimed fixed in round '+round+', but the '+o.area+' is unchanged from the plan the objection was raised on.';
      }else if(action==='dismissed'){
        const evidence=text(r.evidence).trim();
        if(evidence.length<15)o.note='Dismissed in round '+round+' without evidence.';
        else{o.status='disputed';o.note='';o.resolution={action:'dismissed',evidence,round};}
      }else o.note='Unclear answer in round '+round+'; use "fixed" or "dismissed".';
    }
  }
  // The Chief Reviewer rules on dismissals no critic has accepted yet.
  rule(rulings){
    for(const r of list(rulings)){
      const o=this.items.find(x=>x.id===text(r?.objection).trim().toUpperCase());
      if(!o||o.status!=='disputed')continue;
      if(r.accept===true){o.status='dismissed';o.resolution={...o.resolution,acceptedBy:'Chief Reviewer',note:text(r.note)};}
      else{o.status='open';o.note='Chief Reviewer rejected the dismissal: '+(text(r.note)||'evidence not convincing')+'.';}
    }
  }
  // A later revision must not quietly undo a verified fix.
  recheck(plan){
    for(const o of this.items)if(o.status==='fixed'&&!changedIn(o.baseline,plan,o.area)){o.status='open';o.note='A later revision put the '+o.area+' back the way it was when the objection was raised.';}
  }
  unresolved(){return this.items.filter(o=>!settled(o));}
  view(){return this.items.map(o=>({id:o.id,by:o.by,area:o.area,issue:o.issue,fix:o.fix,status:o.status,note:o.note,resolution:o.resolution}));}
  public(){return this.items.map(publicObjection);}
  summary(){return this.unresolved().map(o=>o.id+' ('+(roleTitle[o.by]||o.by)+', '+o.area+'): '+o.issue+(o.note?' — '+o.note:'')).join(' ');}
}

// Deterministic scheduler: agents choose what and in which order; code chooses when and where.
// Every proposed upgrade comes back either placed (with why it starts when it does) or in deferred with a reason.
const unlocks={pet:{th:14,name:'Pet House'},blacksmith:{th:8,name:'Blacksmith'},lab:{th:3,name:'Laboratory'}};
const laneName=t=>t.replace(/^builder(\d+)$/,'Builder $1').replace(/^lab$/,'Laboratory').replace(/^pet$/,'Pet House').replace(/^blacksmith$/,'Blacksmith');
function workerOf(item){
  if(['lab','pet','blacksmith','builder'].includes(item.worker))return item.worker;
  if(item.category==='lab')return 'lab';
  if(item.category==='equipment')return 'blacksmith';
  return 'builder';
}
function packSchedule(schedule,tracks,busy,war,rules,{townHall=null}={}){
  const heroRule=rules.some(r=>r.enabled&&r.kind==='noHeroDuringWar');
  const free=new Map(tracks.map(t=>[t,busy.find(b=>b.track===t)?.remainingHours||0]));
  const lastJob=new Map(tracks.map(t=>{const b=busy.find(x=>x.track===t);return [t,b?.remainingHours?(b.target||'current upgrade'):null];}));
  const inProgress=busy.map(b=>String(b.target||'').toLowerCase()).filter(Boolean);
  const windows=[...(war?.windows||[])].sort((a,b)=>a.start-b.start);
  const items=[],deferred=[],held=[],heldBy=new Map();
  const place=(item,force)=>{
    const name=item.target.toLowerCase();
    if(name&&inProgress.some(t=>t&&(t.includes(name)||name.includes(t)))){deferred.push({...item,reason:'Already upgrading in the village.'});return true;}
    const worker=workerOf(item);
    const candidates=tracks.filter(t=>worker==='builder'?t.startsWith('builder'):t===worker);
    if(!candidates.length){
      const u=unlocks[worker];
      deferred.push({...item,worker,reason:u&&townHall&&townHall<u.th?'No '+u.name+' yet: it unlocks at Town Hall '+u.th+' (you are Town Hall '+townHall+').':'No '+(u?.name||worker)+' lane in this village.'});
      return true;
    }
    let best=null,earliest=Infinity;
    for(const track of candidates){
      let start=free.get(track),clash=null;earliest=Math.min(earliest,start);
      if(heroRule&&item.category==='hero'){
        for(const w of windows)if(start<w.end&&start+item.durationHours>w.start){start=w.end;clash=w;}
      }
      if(!best||start<best.start)best={track,start,clash};
    }
    // A hero held back by war would leave its builder idle; let other work go first.
    if(!force&&best.start>earliest+2){heldBy.set(item,best.clash);return false;}
    const prev=lastJob.get(best.track),clash=best.clash||heldBy.get(item);
    const lane=best.start<=0.05?laneName(best.track)+' is free now.'
      :laneName(best.track)+' is free at hour '+Math.round(best.start*10)/10+(prev?' after '+prev:'')+'.';
    const r1=h=>Math.round(h*10)/10,end=best.start+item.durationHours;
    const after=heroRule&&item.category==='hero'?[...windows].reverse().find(w=>w.end<=best.start+0.05):null;
    const before=heroRule&&item.category==='hero'?windows.find(w=>w.start>=end-0.05):null;
    const why=clash?'Held until '+clash.label+' ends at hour '+r1(clash.end)+' so the hero is ready for war.'+(best.clash?'':' '+lane)
      :after?'Starts after '+after.label+' ends at hour '+r1(after.end)+', so the hero fights in it. '+lane
      :before?'Finishes at hour '+r1(end)+', before '+before.label+' starts at hour '+r1(before.start)+'. '+lane:lane;
    free.set(best.track,best.start+item.durationHours);lastJob.set(best.track,item.target);
    items.push({...item,worker,track:best.track,startHours:Math.round(best.start*10)/10,why});
    return true;
  };
  for(const item of schedule.items)if(!place(item,false))held.push(item);
  for(const item of held)place(item,true);
  return {...schedule,items,deferred,proposed:schedule.items.map(i=>i.id)};
}

// What moved between two schedules, and why (for the timeline and the debate log).
function scheduleMoves(prev,next){
  if(!prev)return [];
  const moves=[];
  const key=i=>i.target.toLowerCase();
  for(const item of next.items){
    const old=prev.items.find(o=>key(o)===key(item));
    if(!old){const was=(prev.deferred||[]).find(o=>key(o)===key(item));moves.push({target:item.target,from:was?'deferred':'not planned',to:laneName(item.track)+' at hour '+item.startHours,why:item.why});continue;}
    if(old.track!==item.track||Math.abs(old.startHours-item.startHours)>=0.5)
      moves.push({target:item.target,from:laneName(old.track)+' at hour '+old.startHours,to:laneName(item.track)+' at hour '+item.startHours,why:item.why});
  }
  for(const d of next.deferred||[])if(prev.items.some(o=>key(o)===key(d)))moves.push({target:d.target,from:'scheduled',to:'deferred',why:d.reason});
  return moves;
}

// A commander override such as "war starts in 6 hours" or "CWL begins in 2 days" moves the war window for this run.
function parseWarOverride(value,now=Date.now()){
  const t=String(value||'');
  const m=t.match(/\b(?:war|cwl|clan war league)\b[^.;]*?\bin\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|d|days?)\b/i);
  if(!m)return null;
  const hours=Number(m[1])*(/^d/i.test(m[2])?24:1);
  if(!(hours>=0&&hours<=24*30))return null;
  const cwl=/\b(cwl|clan war league)\b/i.test(t);
  return {nextWar:new Date(now+hours*36e5).toISOString(),cwl,days:cwl?7:2,source:'override'};
}

// Deterministic guardrails. These cannot be talked around by a model.
function checkSchedule(schedule,rules,war,busy=[],tracks=[]){
  const violations=[];
  const enabled=kind=>rules.some(r=>r.enabled&&r.kind===kind);
  const items=schedule.items;
  if(enabled('noHeroDuringWar')&&war?.windows?.length){
    for(const item of items){
      if(item.category!=='hero')continue;
      const end=item.startHours+item.durationHours;
      const clash=war.windows.find(w=>item.startHours<w.end&&end>w.start);
      if(clash)violations.push({rule:'hero-war',item:item.id,text:item.target+' would be upgrading during '+clash.label+' (hours '+clash.start.toFixed(1)+'–'+clash.end.toFixed(1)+' from now).'});
    }
  }
  if(enabled('noDoubleBooking')){
    const byTrack=new Map();
    for(const item of items){(byTrack.get(item.track)||byTrack.set(item.track,[]).get(item.track)).push(item);}
    for(const [track,group] of byTrack){
      group.sort((a,b)=>a.startHours-b.startHours);
      for(let i=1;i<group.length;i++){
        const prev=group[i-1],cur=group[i];
        if(cur.startHours<prev.startHours+prev.durationHours-0.01)violations.push({rule:'no-double-book',item:cur.id,text:track+' is double-booked: '+cur.target+' starts before '+prev.target+' finishes.'});
      }
      const occupied=busy.find(b=>b.track===track);
      if(occupied&&group[0]&&group[0].startHours<occupied.remainingHours-0.01)violations.push({rule:'no-double-book',item:group[0].id,text:track+' is still busy for '+occupied.remainingHours+'h but '+group[0].target+' starts at '+group[0].startHours+'h.'});
    }
  }
  if(enabled('noIdle')){
    // Builders and the Laboratory must never sit idle for more than 2 hours: before the first job or between any two jobs.
    for(const track of tracks.filter(t=>t.startsWith('builder')||t==='lab')){
      let cursor=busy.find(b=>b.track===track)?.remainingHours||0,prev=busy.find(b=>b.track===track&&b.remainingHours)?.target||null;
      const jobs=items.filter(i=>i.track===track).sort((a,b)=>a.startHours-b.startHours);
      if(!jobs.length){violations.push({rule:'no-idle',item:track,text:track+' is free '+(cursor?'after '+cursor+'h':'now')+' but has nothing scheduled.'});continue;}
      for(const job of jobs){
        if(job.startHours>cursor+2)violations.push({rule:'no-idle',item:track,text:prev
          ?track+' sits idle for '+Math.round((job.startHours-cursor)*10)/10+'h, from hour '+Math.round(cursor*10)/10+' (after '+prev+') to hour '+job.startHours+' ('+job.target+').'
          :track+' is free '+(cursor?'after '+cursor+'h':'now')+' but sits idle until hour '+job.startHours+'.'});
        cursor=Math.max(cursor,job.startHours+job.durationHours);prev=job.target;
      }
    }
  }
  // Every proposed upgrade must be scheduled or deferred with a visible reason; nothing may silently disappear.
  if(Array.isArray(schedule.proposed)){
    const accounted=new Set([...items.map(i=>i.id),...list(schedule.deferred).filter(d=>text(d.reason)).map(d=>d.id)]);
    for(const id of schedule.proposed)if(!accounted.has(id))violations.push({rule:'accounted',item:id,text:'Proposed upgrade '+id+' was neither scheduled nor deferred with a reason.'});
  }
  if(enabled('offenseFirst')){
    const firstOffense=Math.min(...items.filter(i=>['offense','hero','lab','equipment'].includes(i.category)).map(i=>i.startHours),Infinity);
    for(const item of items)if(item.category==='defense'&&item.startHours<firstOffense&&firstOffense!==Infinity)
      violations.push({rule:'offense-first',item:item.id,text:item.target+' (defense) is scheduled before the first offense upgrade.'});
  }
  return violations;
}

function warWindows(war,now=Date.now()){
  const windows=[];
  if(war?.nextWar){
    const t=Date.parse(war.nextWar);
    if(Number.isFinite(t)){
      const days=war.cwl?7:num(war.days,1,7,2);
      // Times from the Clash of Clans API carry an exact end; hand-entered schedules use a length in days.
      const until=Date.parse(war.endTime||'');
      const start=Math.max(0,(t-now)/36e5),end=Number.isFinite(until)&&until>t?(until-now)/36e5:(t-now)/36e5+days*24;
      if(end>0)windows.push({label:war.cwl?'Clan War League':'clan war',start,end,source:war.source||'memory'});
    }
  }
  return {...war,windows};
}

class WarRoom{
  constructor(council,services={}){
    this.ask=services.ask||ask;this.council=council;this.slots=new Map();this.db=council.db;this.controls=new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS war_memory(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS war_assets(run_id TEXT NOT NULL, idx INTEGER NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(run_id,idx));
      CREATE TABLE IF NOT EXISTS war_attacks(id INTEGER PRIMARY KEY, run_id TEXT, created INTEGER NOT NULL, base TEXT, plan TEXT, stars INTEGER, destruction INTEGER, notes TEXT);`);
  }
  // ---- memory ----
  memory(){
    const rows=Object.fromEntries(this.db.prepare('SELECT key,value FROM war_memory').all().map(r=>[r.key,JSON.parse(r.value)]));
    const attacks=this.db.prepare('SELECT id,run_id,created,base,plan,stars,destruction,notes FROM war_attacks ORDER BY id DESC LIMIT 30').all();
    return {profile:rows.profile||{},rules:rows.rules||defaultRules,war:rows.war||{},attacks};
  }
  remember(key,value){
    if(!['profile','rules','war'].includes(key))throw Error('Unknown memory section.');
    if(key==='rules'){
      if(!Array.isArray(value))throw Error('Rules must be a list.');
      value=value.slice(0,40).map((r,i)=>({id:text(r.id)||'rule-'+i,kind:['noHeroDuringWar','offenseFirst','noDoubleBooking','noIdle'].includes(r.kind)?r.kind:'text',text:text(r.text).slice(0,300),enabled:r.enabled!==false})).filter(r=>r.text);
    }
    this.db.prepare('INSERT INTO war_memory(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));
    return this.memory();
  }
  outcome(runId,{stars,destruction,notes}){
    const row=this.db.prepare('SELECT id FROM war_attacks WHERE run_id=?').get(runId);
    if(!row)throw Error('This run has no recorded attack plan.');
    this.db.prepare('UPDATE war_attacks SET stars=?, destruction=?, notes=? WHERE id=?').run(num(stars,0,3,0),num(destruction,0,100,0),text(notes).slice(0,1000),row.id);
    this.council.event(runId,'outcome',{stars:num(stars,0,3,0),destruction:num(destruction,0,100,0),notes:text(notes).slice(0,1000)});
    return this.memory();
  }
  asset(runId,idx){return this.db.prepare('SELECT mime,data FROM war_assets WHERE run_id=? AND idx=?').get(runId,idx)||null;}

  // ---- concurrency: a global cap per run plus an instance cap per CLI account ----
  async acquire(key,cap){
    const slot=this.slots.get(key)||this.slots.set(key,{active:0,queue:[]}).get(key);
    if(slot.active>=cap)await new Promise(r=>slot.queue.push(r));
    slot.active++;
    return ()=>{slot.active--;slot.queue.shift()?.();};
  }

  // ---- run control ----
  control(id){const c=this.controls.get(id);if(!c)throw Error('This run is not active.');return c;}
  pause(id){const c=this.control(id);if(!c.paused){c.paused=true;c.gate=new Promise(r=>c.release=r);this.council.event(id,'paused',{});this.council.state(id,'paused');}}
  resume(id){const c=this.control(id);if(c.paused){c.paused=false;c.release();this.council.event(id,'resumed',{});this.council.state(id,c.pending?'paused':'running');}else if(c.pending)throw Error('Answer the War Room\'s question to continue.');}
  stop(id){const c=this.control(id);c.abort.abort(new StopError('Stopped by the player.'));if(c.paused){c.paused=false;c.release();}}
  override(id,instruction){
    const c=this.control(id),value=text(instruction).trim().slice(0,1000);
    if(!value)throw Error('Write an instruction for the agents.');
    c.overrides.push(value);
    const war=c.kind==='village'?parseWarOverride(value):null;
    if(war)c.war=war;
    this.council.event(id,'override',{text:value,...(war?{war}:{})});
  }
  async gate(c){
    if(c.paused)await c.gate;
    c.abort.signal.throwIfAborted();
  }

  // ---- runs ----
  create(kind,request,attachments={},config={}){
    if(!['battle','village'].includes(kind))throw Error('Unknown War Room mode.');
    request=text(request).trim();
    if(!request)throw Error('Describe what the War Room should decide.');
    const cfg=structuredClone({...defaults,...config,seats:{...defaults.seats,...config.seats},budget:{...defaults.budget,...config.budget}});
    cfg.critics=num(cfg.critics,1,4,1);cfg.rounds=num(cfg.rounds,1,3,2);cfg.parallel=num(cfg.parallel,1,8,4);
    for(const role of ['scout','tactician','critic','economy','reviewer'])splitSeat(cfg.seats[role]);
    const images=list(attachments.images).slice(0,4).filter(i=>/^image\/(png|jpeg|webp)$/.test(i?.mime)&&typeof i.data==='string'&&i.data.length<12e6);
    const id=randomUUID();
    this.db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,NULL)').run(id,':'+kind+':','','',request,JSON.stringify({...cfg,kind,hostPid:process.pid,images:images.length}),'running');
    images.forEach((img,i)=>this.db.prepare('INSERT INTO war_assets VALUES(?,?,?,?)').run(id,i,img.mime,img.data));
    const ctl={kind,abort:new AbortController(),paused:false,overrides:[],meter:{calls:0,tokens:0}};
    this.controls.set(id,ctl);
    const input={request,images,village:text(attachments.village).slice(0,200000),player:attachments.player||null,notes:text(attachments.notes).slice(0,4000)};
    const job=kind==='battle'?this.battle(id,cfg,input,ctl):this.village(id,cfg,input,ctl);
    job.catch(error=>{
      const stopped=error instanceof StopError||ctl.abort.signal.aborted;
      this.council.event(id,stopped?'stopped':'error',{message:stopped?'Stopped by the player.':error.message,budget:error instanceof BudgetError});
      this.council.state(id,stopped?'stopped':'blocked');
    }).finally(()=>this.controls.delete(id));
    return id;
  }

  async call(id,cfg,ctl,role,instruction,input,{images=[],memory}={}){
    await this.gate(ctl);
    const seatKey=role.startsWith('critic')?(cfg.seats[role]?role:'critic'):role;
    const personaKey=role.startsWith('critic')?'critic':role;
    const seat=cfg.seats[seatKey];
    const parsed=splitSeat(seat);
    const account=parsed.account?list(cfg.accounts).find(a=>a.id===parsed.account):null;
    if(parsed.account&&!account)throw Error(roleTitle[role]+' uses an account that no longer exists. Pick another in War Room team.');
    const effort=cfg.effort?.[seatKey]||cfg.effort?.[personaKey]||null;
    if(ctl.meter.calls+1>cfg.budget.maxCalls)throw new BudgetError('Call budget reached ('+cfg.budget.maxCalls+' model calls). Raise the budget in War Room settings to continue.');
    if(ctl.meter.tokens>=cfg.budget.maxTokens)throw new BudgetError('Token budget reached ('+ctl.meter.tokens+' of '+cfg.budget.maxTokens+'). Raise the budget in War Room settings to continue.');
    const reasoning=(cfg.reasoning==='high'||effort==='high')?await nativeReasoning(seat,ctl.abort.signal).catch(()=>({})):{};
    const payload={...input,playerRules:memory.rules.filter(r=>r.enabled).map(r=>r.text),playerProfile:memory.profile};
    if(ctl.overrides.length)payload.commanderOverrides=ctl.overrides.slice();
    ctl.meter.calls++;
    const prompt=persona[personaKey]+' '+instruction+(ctl.overrides.length?' The player has issued commander overrides; they take priority over your own judgement unless they break a game rule.':'');
    const once=async()=>{
      const releaseRun=await this.acquire('run:'+id,cfg.parallel);
      const releaseAccount=await this.acquire('account:'+(account?.id||parsed.provider),num(account?.maxInstances,1,8,account?2:8));
      try{return await this.ask(seat,prompt,payload,p=>this.council.keys(p),ctl.abort.signal,reasoning,{images,account,effort,role,onUsage:u=>{ctl.meter.tokens+=(u.input||0)+(u.output||0);}});}
      finally{releaseAccount();releaseRun();}
    };
    let result;
    try{result=await once();}
    catch(error){
      // Small models sometimes loop or emit broken JSON; one clean retry is cheap compared to a dead run.
      if(ctl.abort.signal.aborted||!/invalid JSON|reason length|longer than 8 minutes|stopped streaming|failed \(exit|exited with code/i.test(error.message))throw error;
      if(ctl.meter.calls+1>cfg.budget.maxCalls)throw error;
      ctl.meter.calls++;
      this.council.event(id,'retry',{agent:role,message:error.message});
      result=await once();
    }
    await this.gate(ctl);
    return result;
  }
  emit(id,ctl,kind,data){this.council.event(id,kind,{...data,meter:{...ctl.meter}});}

  pastAttacks(memory){
    return memory.attacks.filter(a=>a.stars!=null).slice(0,8).map(a=>({when:new Date(a.created).toISOString().slice(0,10),base:a.base,
      strategy:JSON.parse(a.plan||'{}').strategy,stars:a.stars,destruction:a.destruction,notes:a.notes,failed:a.stars<2}));
  }

  // The attacker's own capacity. The enemy base's Town Hall is never used: a TH12 attacking a TH15 still has TH12 camps.
  attackerLimits(memory,input){
    const p=memory.profile||{};
    return {townHall:Number(p.townHall||p.player?.townHall||input.player?.townHall)||null,
      armyCapacity:Number(p.armyCapacity)||null,spellCapacity:Number(p.spellCapacity)||null};
  }

  // Pause the run until the player answers. Stop still works while waiting.
  async question(id,ctl,q){
    const asked=new Promise((resolve,reject)=>{
      ctl.pending={...q,resolve};
      ctl.abort.signal.addEventListener('abort',()=>reject(ctl.abort.signal.reason),{once:true});
    });
    this.council.event(id,'question',{agent:'system',...q});
    this.council.state(id,'paused');
    return asked;
  }
  answer(id,values={}){
    const c=this.control(id);
    if(!c.pending)throw Error('No question is waiting for an answer.');
    const th=values.townHall==null||values.townHall===''?null:Number(values.townHall);
    const army=values.armyCapacity==null||values.armyCapacity===''?null:Number(values.armyCapacity);
    const spellsCap=values.spellCapacity==null||values.spellCapacity===''?null:Number(values.spellCapacity);
    if(th!=null&&!(Number.isInteger(th)&&th>=1&&th<=18))throw Error('Town Hall must be a whole number from 1 to 18.');
    if(army!=null&&!(Number.isInteger(army)&&army>=20&&army<=400))throw Error('Army camp capacity must be a whole number from 20 to 400.');
    if(spellsCap!=null&&!(Number.isInteger(spellsCap)&&spellsCap>=1&&spellsCap<=20))throw Error('Spell capacity must be a whole number from 1 to 20.');
    if(!th&&!army)throw Error('Enter your Town Hall level or your total army camp capacity.');
    const value={...(th?{townHall:th}:{}),...(army?{armyCapacity:army}:{}),...(spellsCap?{spellCapacity:spellsCap}:{})};
    // Remember it so the next attack does not ask again.
    this.remember('profile',{...this.memory().profile,...value});
    const pending=c.pending;c.pending=null;
    this.council.event(id,'answer',{agent:'player',headline:[value.townHall?'Town Hall '+value.townHall:'',value.armyCapacity?'camps hold '+value.armyCapacity:'',value.spellCapacity?'spells hold '+value.spellCapacity:''].filter(Boolean).join(' · '),value});
    if(!c.paused)this.council.state(id,'running');
    pending.resolve(value);
    return value;
  }

  async battle(id,cfg,input,ctl){
    let memory=this.memory();const critics=['critic','critic2','critic3','critic4'].slice(0,cfg.critics);
    const history=this.pastAttacks(memory);
    let attacker=this.attackerLimits(memory,input);
    if(!resolveLimits(attacker).housing){
      // Ask before any model call: an army cannot be marked legal without the attacker's capacity.
      await this.question(id,ctl,{field:'armyCapacity',headline:'What is your Town Hall level or army camp capacity?',
        message:'The War Room needs your own camp capacity to check the army. The enemy base\'s Town Hall cannot be used, because you may be attacking up or down. Enter your Town Hall, or your exact camp and spell capacity from the army screen.',
        fields:[{key:'townHall',label:'Your Town Hall'},{key:'armyCapacity',label:'Army camp capacity'},{key:'spellCapacity',label:'Spell capacity'}]});
      memory=this.memory();attacker=this.attackerLimits(memory,input);
    }
    const scout=await this.call(id,cfg,ctl,'scout','Map the enemy base. Return {townHall:number|null, summary:string, defenses:[{type:string,x:number,y:number,level:number|null,threat:"high"|"medium"|"low"}], clanCastle:{x:number,y:number,radius:number}|null, compartments:string, weaknesses:[string], uncertainty:string}. Include every Scattershot, Inferno Tower, Eagle Artillery, Air Defense, X-Bow, Monolith and the Town Hall you can see.',
      {request:input.request,notes:input.notes,hasScreenshot:input.images.length>0},{images:input.images,memory});
    scout.defenses=list(scout.defenses).map(clampPoint);if(scout.clanCastle)scout.clanCastle=clampPoint(scout.clanCastle);
    this.emit(id,ctl,'scout',{agent:'scout',round:1,headline:text(scout.summary)||'Base mapped.',value:scout});

    const ask1=(role,instr,data,images)=>this.call(id,cfg,ctl,role,instr,data,{images,memory});
    const lim=resolveLimits(attacker),th=lim.townHall;
    const limits={townHall:th,armyHousing:lim.housing,spellHousing:lim.spellSpace,capacitySource:lim.source,enemyTownHall:Number(scout.townHall)||null,housingPerTroop:troopHousing};
    const armyRules='Use only real troop and spell names. The army must fit the attacker\'s own housing in armyLimits exactly (sum of count x housing per troop must not exceed armyHousing; spell space must not exceed spellHousing). The enemy Town Hall does not change your capacity. Heroes go in heroes, never in army, and each hero appears once.';
    const ledger=new Ledger();
    const resolveRule='Answer every objection in openObjections whose status is "open" in resolutions: action "fixed" only if you changed the plan to address it (code compares the plan with the one the objection was raised on and rejects unchanged fixes), or "dismissed" with concrete evidence from the scout report, past attacks or player rules.';
    const reviseSchema=battleSchema.replace(/\}$/,', response:string, resolutions:[{objection:string, action:"fixed"|"dismissed", change:string, evidence:string}]}');
    let check;
    const audit=round=>{check=validateArmy(plan,attacker);this.emit(id,ctl,'guardrail',{round,violations:check.problems,army:{housing:check.housing,capacity:check.capacity,spellSpace:check.spellSpace,spellCapacity:check.spellCapacity,townHall:th,source:check.source,enemyTownHall:limits.enemyTownHall}});};
    const showLedger=round=>{if(ledger.items.length)this.emit(id,ctl,'objections',{round,items:ledger.public(),unresolved:ledger.unresolved().map(o=>o.id)});};
    const revise=async(instr,data,round,headline)=>{
      const revised=await ask1('tactician',instr,data,input.images);
      const {resolutions,response}=revised||{};
      plan=normalizePlan(revised);delete plan.resolutions;delete plan.response;
      ledger.answer(resolutions,plan,round);ledger.recheck(plan);
      this.emit(id,ctl,'revision',{agent:'tactician',round,headline:text(response)||headline||plan.strategy,value:plan,resolutions:list(resolutions)});
      audit(round);showLedger(round);
    };
    let plan=normalizePlan(await ask1('tactician','Propose the attack. Return '+battleSchema+'. '+armyRules+' Spell and funnel coordinates must sit on the image. Steps are timed raid callouts from deployment to the end.',
      {request:input.request,notes:input.notes,scout,pastAttacks:history,player:input.player,armyLimits:limits},input.images));
    this.emit(id,ctl,'proposal',{agent:'tactician',round:1,headline:plan.strategy,value:plan});
    audit(1);

    let critiques=[],approved=false,round=0;const allTraps=[];
    for(round=1;round<=cfg.rounds;round++){
      critiques=await Promise.all(critics.map(async role=>{
        const c=await ask1(role,'Critique the attack plan. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",area:"entry"|"funnel"|"spells"|"army"|"heroes"|"timing"|"other",issue:string,fix:string,x:number|null,y:number|null}], trapZones:[{x:number,y:number,r:number,note:string}], followUp:[{objection:string,resolved:boolean,note:string}]}. Check trap zones, Clan Castle lure, funnel and pathing, spell timing, hero ability timing, army levels and player rules. For each of your own objections in openObjections that is fixed or disputed, say in followUp whether it is really resolved. Do not repeat objections that are already listed.',
          {request:input.request,scout,plan,pastAttacks:history,armyLimits:limits,armyViolations:check.problems,openObjections:ledger.view().filter(o=>o.by===role)},input.images);
        c.issues=list(c.issues).map(i=>i&&i.x!=null?clampPoint(i):i);c.trapZones=list(c.trapZones).map(clampPoint);allTraps.push(...c.trapZones);
        const top=c.issues.find(i=>i?.severity==='high')||c.issues[0];
        this.emit(id,ctl,'critique',{agent:role,round:round+1,headline:c.approve?'Approves the plan.'+(top?' Note: '+text(top.issue):''):text(top?.issue)||'Requests changes.',value:c});
        return {role,c};
      }));
      for(const {role,c} of critiques){ledger.followUp(role,c,round+1);ledger.raise(role,round+1,c,plan);}
      critiques=critiques.map(x=>x.c);
      showLedger(round+1);
      approved=!check.problems.length&&!ledger.unresolved().length&&critiques.every(c=>c.approve===true&&!list(c.issues).some(i=>i?.severity==='high'));
      if(approved)break;
      await revise('Revise the attack to resolve the critiques and every army violation. Return '+reviseSchema+'. '+armyRules+' '+resolveRule+' In response, summarise which objections you fixed and which you dismissed.',
        {request:input.request,scout,plan,critiques,openObjections:ledger.view(),pastAttacks:history,armyLimits:limits,armyViolations:check.problems},round+1);
    }
    if(check.problems.length){
      await revise('Automated checks rejected your army. Fix every violation and keep the rest of the plan. Return '+reviseSchema+'. '+armyRules,{request:input.request,scout,plan,openObjections:ledger.view(),armyLimits:limits,armyViolations:check.problems},round+1,'Fixed army to pass automated checks.');
      if(check.problems.length){
        if(check.problems.some(p=>p.rule==='army-capacity'))throw Error('Guardrails blocked the attack: '+check.problems.map(p=>p.text).join(' '));
        const fixed=fitArmy(plan,attacker);plan=normalizePlan(fixed.plan);ledger.recheck(plan);
        this.emit(id,ctl,'guardrail',{round:round+1,autoFixed:fixed.notes,violations:[],army:null});
        audit(round+1);
        if(check.problems.length)throw Error('Guardrails blocked the attack: '+check.problems.map(p=>p.text).join(' '));
      }
    }
    const trapZones=allTraps.filter((z,i)=>allTraps.findIndex(o=>Math.hypot(o.x-z.x,o.y-z.y)<3)===i).slice(0,24);
    let verdict;
    if(cfg.reviewer){
      for(let attempt=1;attempt<=2;attempt++){
        verdict=await ask1('reviewer','Verify the final attack. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], callouts:[{time:string,call:string}], concerns:[string], objectionRulings:[{objection:string,accept:boolean,note:string}]}. The briefing is plain English for the player, under 150 words. Every high-severity objection must be fixed or dismissed with evidence; rule on each "disputed" objection in objectionRulings.',
          {request:input.request,scout,plan,critiques,objections:ledger.view(),pastAttacks:history,budgetUsed:ctl.meter,armyCheck:check,armyLimits:limits},input.images);
        ledger.rule(verdict.objectionRulings);
        const open=ledger.unresolved();
        if(verdict.approved===true&&open.length){
          // Code overrules an approval that leaves a serious objection unanswered.
          verdict={...verdict,approved:false,overruled:true,concerns:[...list(verdict.concerns),...open.map(o=>'Unresolved objection '+o.id+' from '+(roleTitle[o.by]||o.by)+': '+o.issue+(o.note?' ('+o.note+')':''))]};
        }
        this.emit(id,ctl,'verdict',{agent:'reviewer',round:round+2,headline:(verdict.overruled?'Approval overruled: '+open.length+' objection(s) unresolved. ':verdict.approved?'Approved. ':'Rejected. ')+text(verdict.overruled?open[0].issue:verdict.briefing||list(verdict.concerns)[0]),value:verdict});
        showLedger(round+2);
        if(verdict.approved===true||attempt===2)break;
        await revise('The Chief Reviewer rejected the plan. Fix the concerns. Return '+reviseSchema+'. '+armyRules+' '+resolveRule,{request:input.request,scout,plan,concerns:verdict.concerns,ruleChecks:verdict.ruleChecks,openObjections:ledger.view(),armyLimits:limits},round+2);
        if(check.problems.length&&!check.problems.some(p=>p.rule==='army-capacity')){const fixed=fitArmy(plan,attacker);plan=normalizePlan(fixed.plan);ledger.recheck(plan);this.emit(id,ctl,'guardrail',{round:round+2,autoFixed:fixed.notes,violations:[],army:null});audit(round+2);}
        if(check.problems.length)throw Error('Guardrails blocked the revised attack: '+check.problems.map(p=>p.text).join(' '));
      }
      if(ledger.unresolved().length)throw Error('Unresolved high-severity objections blocked the attack: '+ledger.summary());
      if(verdict.approved!==true)throw Error('The Chief Reviewer did not approve the attack: '+list(verdict.concerns).map(text).join('; '));
    }else{
      if(!approved)throw Error('No consensus: the critics still object after '+cfg.rounds+' rounds. Minority report: '+(ledger.unresolved().length?ledger.summary():critiques.flatMap(c=>list(c.issues)).map(i=>text(i?.issue)).filter(Boolean).slice(0,4).join('; ')));
      const brief=await ask1('tactician','Every critic approved. Write the player briefing. Return {briefing:string, callouts:[{time:string,call:string}]}. Under 150 words.',{request:input.request,plan},[]);
      verdict={approved:true,briefing:text(brief.briefing),callouts:list(brief.callouts),ruleChecks:[],consensus:critics.length+1};
    }
    const blueprint={plan,armyCheck:check,attacker:{townHall:th,armyCapacity:lim.housing,spellCapacity:lim.spellSpace,source:lim.source},objections:ledger.public(),defenses:scout.defenses,clanCastle:scout.clanCastle||null,trapZones,briefing:text(verdict.briefing),ruleChecks:list(verdict.ruleChecks),callouts:list(verdict.callouts).length?list(verdict.callouts):plan.steps,townHall:scout.townHall??null};
    this.emit(id,ctl,'blueprint',blueprint);
    this.db.prepare('INSERT INTO war_attacks(run_id,created,base,plan) VALUES(?,?,?,?)').run(id,Date.now(),text(scout.summary).slice(0,400)+(scout.townHall?' (TH'+scout.townHall+')':''),JSON.stringify(plan));
    this.council.event(id,'decision',{decision:blueprint.briefing||plan.strategy,rubric:{},mode:cfg.reviewer?'reviewed':'consensus'});
    this.council.state(id,'complete');
  }

  async callout(id,frame,note){
    const run=this.council.read(id);
    const blueprint=run.events.findLast(e=>e.kind==='blueprint')?.data;
    if(!blueprint)throw Error('Plan the attack before asking for live callouts.');
    const cfg=run.config,memory=this.memory();
    const ctl={abort:new AbortController(),paused:false,overrides:[],meter:{calls:0,tokens:0}};
    const images=frame?.data&&/^image\/(png|jpeg|webp)$/.test(frame.mime)?[frame]:[];
    const c=await this.call(id,{...cfg,budget:{maxCalls:1,maxTokens:1e9}},ctl,'tactician','This is a live raid frame. Give the single most important next action now. Return {call:string, x:number|null, y:number|null, urgency:"now"|"soon"|"later", why:string}. Keep call under 15 words.',
      {plan:blueprint.plan,callouts:blueprint.callouts,note:text(note)},{images,memory});
    if(c.x!=null)Object.assign(c,clampPoint(c));
    this.council.event(id,'callout',{agent:'tactician',headline:text(c.call),value:c,meter:ctl.meter});
    if(images.length){const idx=(this.db.prepare('SELECT MAX(idx) m FROM war_assets WHERE run_id=?').get(id).m??-1)+1;this.db.prepare('INSERT INTO war_assets VALUES(?,?,?,?)').run(id,idx,frame.mime,frame.data);}
    return c;
  }

  async village(id,cfg,input,ctl){
    const memory=this.memory(),critics=['critic','critic2','critic3','critic4'].slice(0,cfg.critics);
    let war=warWindows(memory.war);
    const village=summarizeVillage(input.village);
    // The Clash of Clans API gives every hero, troop, spell, pet and equipment level, but no buildings, builders or timers.
    const account=accountProfile(input.player);
    if(account)this.emit(id,ctl,'account',{agent:'system',source:'Clash of Clans API',...account});
    const ask1=(role,instr,data,images=[])=>this.call(id,cfg,ctl,role,instr,data,{images,memory});
    const state=await ask1('scout','Read the village state. Return {townHall:number|null, summary:string, builders:{total:number, busy:[{track:"builder1".."builderN", target:string, remainingHours:number}]}, lab:{busy:boolean,target:string,remainingHours:number}, petHouse:{exists:boolean,busy:boolean,target:string,remainingHours:number}, heroes:[{name:string,level:number,upgrading:boolean,remainingHours:number}], resources:{gold:number|null,elixir:number|null,darkElixir:number|null}, idle:[string], uncertainty:string}. Use the export summary, player API data, screenshots and notes. Do not invent levels.',
      {request:input.request,village,account,notes:input.notes},input.images);
    this.emit(id,ctl,'scout',{agent:'scout',round:1,headline:text(state.summary)||'Village read.',value:state});
    const busy=[...list(state.builders?.busy).map(b=>({track:text(b.track),target:text(b.target),remainingHours:num(b.remainingHours,0,24*60,0)})),
      ...(state.lab?.busy?[{track:'lab',target:text(state.lab.target),remainingHours:num(state.lab.remainingHours,0,24*60,0)}]:[]),
      ...(state.petHouse?.busy?[{track:'pet',target:text(state.petHouse.target),remainingHours:num(state.petHouse.remainingHours,0,24*60,0)}]:[])];
    const builderCount=num(state.builders?.total,1,7,0)||busy.filter(b=>b.track.startsWith('builder')).length;
    const townHall=Number(state.townHall||village?.townHall||memory.profile?.townHall||input.player?.townHall)||null;
    // Pet House and Blacksmith get their own lanes when the village has them (or when the Town Hall is unknown).
    const has=w=>w==='pet'&&state.petHouse?.exists===true||!townHall||townHall>=unlocks[w].th;
    const tracks=[...Array.from({length:builderCount},(_,i)=>'builder'+(i+1)),'lab',...['pet','blacksmith'].filter(has)];
    const context={request:input.request,villageState:state,tracks,village,account,notes:input.notes,warSchedule:war,nowIso:new Date().toISOString(),busyTracks:busy};
    const pack=proposal=>packSchedule(proposal,tracks,busy,war,memory.rules,{townHall});
    let proposal,schedule,violations;
    const plan=(raw,agent,round,headline,extra={})=>{
      const before=schedule;
      proposal=normalizeSchedule(raw);schedule=pack(proposal);violations=[...checkSchedule(schedule,memory.rules,war,busy,tracks),...maxedViolations(schedule.items,account)];
      const moves=scheduleMoves(before,schedule);
      this.emit(id,ctl,before?'revision':'proposal',{agent,round,headline:headline||schedule.summary,value:schedule,moves,...extra});
      this.emit(id,ctl,'guardrail',{violations,windows:war.windows,deferred:schedule.deferred});
    };
    // A war-time override changes the war window; code re-places the same upgrades immediately, no model call needed.
    const followWar=round=>{
      if(!ctl.war)return;
      const next=ctl.war;ctl.war=null;
      war=warWindows(next);context.warSchedule=war;
      plan(proposal,'scheduler',round,'War window moved by commander override. Re-placed '+schedule.items.length+' upgrades.',{override:next});
    };
    plan(await ask1('economy','Propose a prioritised upgrade plan for the next 14 days. Return '+scheduleSchema+'.'+(account?' account holds every hero, lab troop and spell, pet and equipment level with its maximum from the Clash of Clans API: only propose lab, hero, pet and equipment upgrades for items below their maximum, name them exactly as in account, and favour the heroes and units the player needs for war. Code rejects upgrades for items already at maximum.':''),context),'economy',1);
    followWar(1);
    let critiques=[],approved=false,round;
    for(round=1;round<=cfg.rounds;round++){
      critiques=await Promise.all(critics.map(async role=>{
        const c=await ask1(role,'Critique the upgrade schedule. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",item:string,issue:string,fix:string}]}. Check idle builders or lab, hero availability for war, resource and storage caps, loot efficiency, magic item use and player rules. Automated rule violations are listed in guardrailViolations; any violation is a high-severity issue. Upgrades the scheduler could not place are in schedule.deferred with the reason.',
          {...context,schedule,guardrailViolations:violations});
        const top=list(c.issues).find(i=>i?.severity==='high')||list(c.issues)[0];
        this.emit(id,ctl,'critique',{agent:role,round:round+1,headline:c.approve?'Approves the schedule.'+(top?' Note: '+text(top.issue):''):text(top?.issue)||'Requests changes.',value:c});
        return c;
      }));
      followWar(round+1);
      approved=!violations.length&&critiques.every(c=>c.approve===true&&!list(c.issues).some(i=>i?.severity==='high'));
      if(approved)break;
      const revised=await ask1('economy','Revise the upgrade plan to resolve every critique and every guardrail violation (add upgrades for idle workers, reorder priorities). Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,critiques,guardrailViolations:violations});
      plan(revised,'economy',round+1,text(revised.response));
      followWar(round+1);
    }
    if(violations.length){
      const fixed=await ask1('economy','Automated checks rejected the schedule. Fix every violation in guardrailViolations and keep the rest. Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,guardrailViolations:violations});
      plan(fixed,'economy',round+1,text(fixed.response)||'Fixed schedule to pass automated checks.');
      followWar(round+1);
      if(violations.length)throw Error('Guardrails blocked the schedule: '+violations.map(v=>v.text).join(' '));
    }
    let verdict;
    if(cfg.reviewer){
      for(let attempt=1;attempt<=2;attempt++){
        verdict=await ask1('reviewer','Verify the final upgrade schedule. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], concerns:[string]}. The briefing is plain English for the player, under 150 words, starting with what to do right now. Mention any deferred upgrade and why.',
          {...context,schedule,critiques,guardrailViolations:violations,budgetUsed:ctl.meter});
        followWar(round+1+attempt);
        if(verdict.approved===true&&violations.length)verdict={...verdict,approved:false,overruled:true,concerns:[...list(verdict.concerns),...violations.map(v=>v.text)]};
        this.emit(id,ctl,'verdict',{agent:'reviewer',round:round+1+attempt,headline:(verdict.overruled?'Approval overruled by rule checks. ':verdict.approved?'Approved. ':'Rejected. ')+text(verdict.briefing||list(verdict.concerns)[0]),value:verdict});
        if(verdict.approved===true||attempt===2)break;
        const revised=await ask1('economy','The Chief Reviewer rejected the schedule. Resolve every concern. Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,concerns:verdict.concerns,reviewerBriefing:verdict.briefing});
        plan(revised,'economy',round+1+attempt,text(revised.response));
        followWar(round+1+attempt);
        if(violations.length)throw Error('Guardrails blocked the revised schedule: '+violations.map(v=>v.text).join(' '));
      }
      if(verdict.approved!==true)throw Error('The Chief Reviewer did not approve the schedule: '+list(verdict.concerns).map(text).join('; '));
    }else{
      if(!approved)throw Error('No consensus on the schedule after '+cfg.rounds+' rounds.');
      const brief=await ask1('economy','Every critic approved. Write the player briefing. Return {briefing:string}. Under 150 words, starting with what to do right now.',{schedule});
      verdict={approved:true,briefing:text(brief.briefing),ruleChecks:[]};
    }
    const first=this.council.read(id).events.find(e=>e.kind==='proposal')?.data.value;
    this.emit(id,ctl,'schedule',{...schedule,windows:war.windows,violations,briefing:text(verdict.briefing),ruleChecks:list(verdict.ruleChecks),busy,moves:scheduleMoves(first,schedule)});
    this.council.event(id,'decision',{decision:text(verdict.briefing)||schedule.summary,rubric:{},mode:cfg.reviewer?'reviewed':'consensus'});
    this.council.state(id,'complete');
  }
}
module.exports={WarRoom,defaults,defaultRules,checkSchedule,packSchedule,scheduleMoves,parseWarOverride,warWindows,roleTitle};

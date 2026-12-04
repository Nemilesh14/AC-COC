'use strict';
// Clash of Clans AI War Room: specialised agents scout, plan, critique and verify battle and village decisions.
const {randomUUID}=require('node:crypto');
const {ask,splitSeat,nativeReasoning}=require('./providers');
const {summarizeVillage}=require('./coc');
const {validateArmy,fitArmy,armyCap,spellCap,troops:troopHousing}=require('./gamedata');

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

// Deterministic scheduler: agents choose what and in which order; code chooses when and where.
function packSchedule(schedule,tracks,busy,war,rules){
  const heroRule=rules.some(r=>r.enabled&&r.kind==='noHeroDuringWar');
  const free=new Map(tracks.map(t=>[t,busy.find(b=>b.track===t)?.remainingHours||0]));
  const inProgress=busy.map(b=>String(b.target||'').toLowerCase()).filter(Boolean);
  const items=[],deferred=[];
  const place=(item,force)=>{
    const name=item.target.toLowerCase();
    if(inProgress.some(t=>t&&(t.includes(name)||name.includes(t))))return true;
    const worker=['lab','pet','blacksmith'].includes(item.worker)?item.worker:item.category==='lab'?'lab':'builder';
    const candidates=tracks.filter(t=>worker==='builder'?t.startsWith('builder'):t===worker);
    if(!candidates.length)return true;
    let best=null,earliest=Infinity;
    for(const track of candidates){
      let start=free.get(track);earliest=Math.min(earliest,start);
      if(heroRule&&item.category==='hero'){
        for(const w of [...(war?.windows||[])].sort((a,b)=>a.start-b.start))
          if(start<w.end&&start+item.durationHours>w.start)start=w.end;
      }
      if(!best||start<best.start)best={track,start};
    }
    // A hero held back by war would leave its builder idle; let other work go first.
    if(!force&&best.start>earliest+2)return false;
    free.set(best.track,best.start+item.durationHours);
    items.push({...item,worker,track:best.track,startHours:Math.round(best.start*10)/10});
    return true;
  };
  for(const item of schedule.items)if(!place(item,false))deferred.push(item);
  for(const item of deferred)place(item,true);
  return {...schedule,items};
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
    for(const track of tracks){
      const freeAt=busy.find(b=>b.track===track)?.remainingHours||0;
      const next=Math.min(...items.filter(i=>i.track===track).map(i=>i.startHours),Infinity);
      if(next>freeAt+2)violations.push({rule:'no-idle',item:track,text:track+' is free '+(freeAt?'after '+freeAt+'h':'now')+' but '+(next===Infinity?'has nothing scheduled':'sits idle until hour '+next)+'.'});
    }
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
      const start=Math.max(0,(t-now)/36e5),end=(t-now)/36e5+days*24;
      if(end>0)windows.push({label:war.cwl?'Clan War League':'clan war',start,end});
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
  resume(id){const c=this.control(id);if(c.paused){c.paused=false;c.release();this.council.event(id,'resumed',{});this.council.state(id,'running');}}
  stop(id){const c=this.control(id);c.abort.abort(new StopError('Stopped by the player.'));if(c.paused){c.paused=false;c.release();}}
  override(id,instruction){
    const c=this.control(id),value=text(instruction).trim().slice(0,1000);
    if(!value)throw Error('Write an instruction for the agents.');
    c.overrides.push(value);this.council.event(id,'override',{text:value});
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
    const ctl={abort:new AbortController(),paused:false,overrides:[],meter:{calls:0,tokens:0}};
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
      try{return await this.ask(seat,prompt,payload,p=>this.council.keys(p),ctl.abort.signal,reasoning,{images,account,effort,onUsage:u=>{ctl.meter.tokens+=(u.input||0)+(u.output||0);}});}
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

  async battle(id,cfg,input,ctl){
    const memory=this.memory(),critics=['critic','critic2','critic3','critic4'].slice(0,cfg.critics);
    const history=this.pastAttacks(memory);
    const scout=await this.call(id,cfg,ctl,'scout','Map the enemy base. Return {townHall:number|null, summary:string, defenses:[{type:string,x:number,y:number,level:number|null,threat:"high"|"medium"|"low"}], clanCastle:{x:number,y:number,radius:number}|null, compartments:string, weaknesses:[string], uncertainty:string}. Include every Scattershot, Inferno Tower, Eagle Artillery, Air Defense, X-Bow, Monolith and the Town Hall you can see.',
      {request:input.request,notes:input.notes,hasScreenshot:input.images.length>0},{images:input.images,memory});
    scout.defenses=list(scout.defenses).map(clampPoint);if(scout.clanCastle)scout.clanCastle=clampPoint(scout.clanCastle);
    this.emit(id,ctl,'scout',{agent:'scout',round:1,headline:text(scout.summary)||'Base mapped.',value:scout});

    const ask1=(role,instr,data,images)=>this.call(id,cfg,ctl,role,instr,data,{images,memory});
    const th=Number(memory.profile?.townHall||input.player?.townHall||memory.profile?.player?.townHall||scout.townHall)||null;
    const limits=th?{townHall:th,armyHousing:armyCap[th],spellHousing:spellCap[th],housingPerTroop:troopHousing}:{housingPerTroop:troopHousing};
    const armyRules='Use only real troop and spell names. The army must fit the housing limits in armyLimits (count x housing per troop). Heroes go in heroes, never in army, and each hero appears once.';
    let check;
    const audit=round=>{check=validateArmy(plan,th);this.emit(id,ctl,'guardrail',{round,violations:check.problems,army:{housing:check.housing,capacity:check.capacity,spellSpace:check.spellSpace,spellCapacity:check.spellCapacity,townHall:th}});};
    let plan=normalizePlan(await ask1('tactician','Propose the attack. Return '+battleSchema+'. '+armyRules+' Spell and funnel coordinates must sit on the image. Steps are timed raid callouts from deployment to the end.',
      {request:input.request,notes:input.notes,scout,pastAttacks:history,player:input.player,armyLimits:limits},input.images));
    this.emit(id,ctl,'proposal',{agent:'tactician',round:1,headline:plan.strategy,value:plan});
    audit(1);

    let critiques=[],approved=false,round=0;const allTraps=[];
    for(round=1;round<=cfg.rounds;round++){
      critiques=await Promise.all(critics.map(async role=>{
        const c=await ask1(role,'Critique the attack plan. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",issue:string,fix:string,x:number|null,y:number|null}], trapZones:[{x:number,y:number,r:number,note:string}]}. Check trap zones, Clan Castle lure, funnel and pathing, spell timing, hero ability timing, army levels and player rules.',
          {request:input.request,scout,plan,pastAttacks:history,armyLimits:limits,armyViolations:check.problems},input.images);
        c.issues=list(c.issues).map(i=>i&&i.x!=null?clampPoint(i):i);c.trapZones=list(c.trapZones).map(clampPoint);allTraps.push(...c.trapZones);
        const top=c.issues.find(i=>i?.severity==='high')||c.issues[0];
        this.emit(id,ctl,'critique',{agent:role,round:round+1,headline:c.approve?'Approves the plan.'+(top?' Note: '+text(top.issue):''):text(top?.issue)||'Requests changes.',value:c});
        return c;
      }));
      approved=!check.problems.length&&critiques.every(c=>c.approve===true&&!list(c.issues).some(i=>i?.severity==='high'));
      if(approved)break;
      const revised=await ask1('tactician','Revise the attack to resolve the critiques and every army violation. Return '+battleSchema.replace(/\}$/,', response:string}')+'. '+armyRules+' In response, say which objections you accepted and which you rejected with evidence.',
        {request:input.request,scout,plan,critiques,pastAttacks:history,armyLimits:limits,armyViolations:check.problems},input.images);
      plan=normalizePlan(revised);
      this.emit(id,ctl,'revision',{agent:'tactician',round:round+1,headline:text(revised.response)||plan.strategy,value:plan});
      audit(round+1);
    }
    if(check.problems.length){
      plan=normalizePlan(await ask1('tactician','Automated checks rejected your army. Fix every violation and keep the rest of the plan. Return '+battleSchema+'. '+armyRules,{request:input.request,scout,plan,armyLimits:limits,armyViolations:check.problems},[]));
      this.emit(id,ctl,'revision',{agent:'tactician',round:round+1,headline:'Fixed army to pass automated checks.',value:plan});
      audit(round+1);
      if(check.problems.length){
        const fixed=fitArmy(plan,th);plan=normalizePlan(fixed.plan);
        this.emit(id,ctl,'guardrail',{round:round+1,autoFixed:fixed.notes,violations:[],army:null});
        audit(round+1);
        if(check.problems.length)throw Error('Guardrails blocked the attack: '+check.problems.map(p=>p.text).join(' '));
      }
    }
    const trapZones=allTraps.filter((z,i)=>allTraps.findIndex(o=>Math.hypot(o.x-z.x,o.y-z.y)<3)===i).slice(0,24);
    let verdict;
    if(cfg.reviewer){
      for(let attempt=1;attempt<=2;attempt++){
        verdict=await ask1('reviewer','Verify the final attack. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], callouts:[{time:string,call:string}], concerns:[string]}. The briefing is plain English for the player, under 150 words.',
          {request:input.request,scout,plan,critiques,pastAttacks:history,budgetUsed:ctl.meter,armyCheck:check},input.images);
        this.emit(id,ctl,'verdict',{agent:'reviewer',round:round+2,headline:(verdict.approved?'Approved. ':'Rejected. ')+text(verdict.briefing||list(verdict.concerns)[0]),value:verdict});
        if(verdict.approved===true||attempt===2)break;
        plan=normalizePlan(await ask1('tactician','The Chief Reviewer rejected the plan. Fix the concerns. Return '+battleSchema+'. '+armyRules,{request:input.request,scout,plan,concerns:verdict.concerns,ruleChecks:verdict.ruleChecks,armyLimits:limits},input.images));
        this.emit(id,ctl,'revision',{agent:'tactician',round:round+2,headline:plan.strategy,value:plan});
        audit(round+2);
        if(check.problems.length){const fixed=fitArmy(plan,th);plan=normalizePlan(fixed.plan);this.emit(id,ctl,'guardrail',{round:round+2,autoFixed:fixed.notes,violations:[],army:null});audit(round+2);}
        if(check.problems.length)throw Error('Guardrails blocked the revised attack: '+check.problems.map(p=>p.text).join(' '));
      }
      if(verdict.approved!==true)throw Error('The Chief Reviewer did not approve the attack: '+list(verdict.concerns).map(text).join('; '));
    }else{
      if(!approved)throw Error('No consensus: the critics still object after '+cfg.rounds+' rounds. Minority report: '+critiques.flatMap(c=>list(c.issues)).map(i=>text(i?.issue)).filter(Boolean).slice(0,4).join('; '));
      const brief=await ask1('tactician','Every critic approved. Write the player briefing. Return {briefing:string, callouts:[{time:string,call:string}]}. Under 150 words.',{request:input.request,plan},[]);
      verdict={approved:true,briefing:text(brief.briefing),callouts:list(brief.callouts),ruleChecks:[],consensus:critics.length+1};
    }
    const blueprint={plan,armyCheck:check,defenses:scout.defenses,clanCastle:scout.clanCastle||null,trapZones,briefing:text(verdict.briefing),ruleChecks:list(verdict.ruleChecks),callouts:list(verdict.callouts).length?list(verdict.callouts):plan.steps,townHall:scout.townHall??null};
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
    const war=warWindows(memory.war);
    const village=summarizeVillage(input.village);
    const ask1=(role,instr,data,images=[])=>this.call(id,cfg,ctl,role,instr,data,{images,memory});
    const state=await ask1('scout','Read the village state. Return {townHall:number|null, summary:string, builders:{total:number, busy:[{track:"builder1".."builderN", target:string, remainingHours:number}]}, lab:{busy:boolean,target:string,remainingHours:number}, heroes:[{name:string,level:number,upgrading:boolean,remainingHours:number}], resources:{gold:number|null,elixir:number|null,darkElixir:number|null}, idle:[string], uncertainty:string}. Use the export summary, player API data, screenshots and notes. Do not invent levels.',
      {request:input.request,village,player:input.player,notes:input.notes},input.images);
    this.emit(id,ctl,'scout',{agent:'scout',round:1,headline:text(state.summary)||'Village read.',value:state});
    const busy=[...list(state.builders?.busy).map(b=>({track:text(b.track),target:text(b.target),remainingHours:num(b.remainingHours,0,24*60,0)})),
      ...(state.lab?.busy?[{track:'lab',target:text(state.lab.target),remainingHours:num(state.lab.remainingHours,0,24*60,0)}]:[])];
    const builderCount=num(state.builders?.total,1,7,0)||busy.filter(b=>b.track.startsWith('builder')).length;
    const tracks=[...Array.from({length:builderCount},(_,i)=>'builder'+(i+1)),'lab'];
    const context={request:input.request,villageState:state,tracks,village,player:input.player,notes:input.notes,warSchedule:war,nowIso:new Date().toISOString(),busyTracks:busy};
    let schedule=packSchedule(normalizeSchedule(await ask1('economy','Propose a prioritised upgrade plan for the next 14 days. Return '+scheduleSchema+'.',context)),tracks,busy,war,memory.rules);
    let violations=checkSchedule(schedule,memory.rules,war,busy,tracks);
    this.emit(id,ctl,'proposal',{agent:'economy',round:1,headline:schedule.summary,value:schedule});
    this.emit(id,ctl,'guardrail',{violations,windows:war.windows});
    let critiques=[],approved=false,round;
    for(round=1;round<=cfg.rounds;round++){
      critiques=await Promise.all(critics.map(async role=>{
        const c=await ask1(role,'Critique the upgrade schedule. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",item:string,issue:string,fix:string}]}. Check idle builders or lab, hero availability for war, resource and storage caps, loot efficiency, magic item use and player rules. Automated rule violations are listed in guardrailViolations; any violation is a high-severity issue.',
          {...context,schedule,guardrailViolations:violations});
        const top=list(c.issues).find(i=>i?.severity==='high')||list(c.issues)[0];
        this.emit(id,ctl,'critique',{agent:role,round:round+1,headline:c.approve?'Approves the schedule.'+(top?' Note: '+text(top.issue):''):text(top?.issue)||'Requests changes.',value:c});
        return c;
      }));
      approved=!violations.length&&critiques.every(c=>c.approve===true&&!list(c.issues).some(i=>i?.severity==='high'));
      if(approved)break;
      const revised=await ask1('economy','Revise the upgrade plan to resolve every critique and every guardrail violation (add upgrades for idle workers, reorder priorities). Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,critiques,guardrailViolations:violations});
      schedule=packSchedule(normalizeSchedule(revised),tracks,busy,war,memory.rules);violations=checkSchedule(schedule,memory.rules,war,busy,tracks);
      this.emit(id,ctl,'revision',{agent:'economy',round:round+1,headline:text(revised.response)||schedule.summary,value:schedule});
      this.emit(id,ctl,'guardrail',{violations,windows:war.windows});
    }
    if(violations.length){
      const fixed=await ask1('economy','Automated checks rejected the schedule. Fix every violation in guardrailViolations and keep the rest. Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,guardrailViolations:violations});
      schedule=packSchedule(normalizeSchedule(fixed),tracks,busy,war,memory.rules);violations=checkSchedule(schedule,memory.rules,war,busy,tracks);
      this.emit(id,ctl,'revision',{agent:'economy',round:round+1,headline:text(fixed.response)||'Fixed schedule to pass automated checks.',value:schedule});
      this.emit(id,ctl,'guardrail',{violations,windows:war.windows});
      if(violations.length)throw Error('Guardrails blocked the schedule: '+violations.map(v=>v.text).join(' '));
    }
    let verdict;
    if(cfg.reviewer){
      for(let attempt=1;attempt<=2;attempt++){
        verdict=await ask1('reviewer','Verify the final upgrade schedule. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], concerns:[string]}. The briefing is plain English for the player, under 150 words, starting with what to do right now.',
          {...context,schedule,critiques,guardrailViolations:violations,budgetUsed:ctl.meter});
        this.emit(id,ctl,'verdict',{agent:'reviewer',round:round+1+attempt,headline:(verdict.approved?'Approved. ':'Rejected. ')+text(verdict.briefing||list(verdict.concerns)[0]),value:verdict});
        if(verdict.approved===true||attempt===2)break;
        const revised=await ask1('economy','The Chief Reviewer rejected the schedule. Resolve every concern. Return '+scheduleSchema.replace(/\}$/,', response:string}')+'.',{...context,schedule,concerns:verdict.concerns,reviewerBriefing:verdict.briefing});
        schedule=packSchedule(normalizeSchedule(revised),tracks,busy,war,memory.rules);violations=checkSchedule(schedule,memory.rules,war,busy,tracks);
        this.emit(id,ctl,'revision',{agent:'economy',round:round+1+attempt,headline:text(revised.response)||schedule.summary,value:schedule});
        this.emit(id,ctl,'guardrail',{violations,windows:war.windows});
        if(violations.length)throw Error('Guardrails blocked the revised schedule: '+violations.map(v=>v.text).join(' '));
      }
      if(verdict.approved!==true)throw Error('The Chief Reviewer did not approve the schedule: '+list(verdict.concerns).map(text).join('; '));
    }else{
      if(!approved)throw Error('No consensus on the schedule after '+cfg.rounds+' rounds.');
      const brief=await ask1('economy','Every critic approved. Write the player briefing. Return {briefing:string}. Under 150 words, starting with what to do right now.',{schedule});
      verdict={approved:true,briefing:text(brief.briefing),ruleChecks:[]};
    }
    this.emit(id,ctl,'schedule',{...schedule,windows:war.windows,violations,briefing:text(verdict.briefing),ruleChecks:list(verdict.ruleChecks),busy});
    this.council.event(id,'decision',{decision:text(verdict.briefing)||schedule.summary,rubric:{},mode:cfg.reviewer?'reviewed':'consensus'});
    this.council.state(id,'complete');
  }
}
module.exports={WarRoom,defaults,defaultRules,checkSchedule,packSchedule,warWindows,roleTitle};

'use strict';
const test=require('node:test'),assert=require('node:assert');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {Council}=require('../runtime/council');
const {WarRoom,checkSchedule,warWindows}=require('../runtime/warroom');
const {summarizeVillage}=require('../runtime/coc');

function setup(script){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'warroom-'));
  const council=new Council(dir,()=>null);
  const calls=[];
  const war=new WarRoom(council,{ask:async(seat,instr,input,keys,signal,reasoning,opts)=>{
    calls.push({seat,instr,input,images:opts.images?.length||0});opts.onUsage?.({input:100,output:50});
    await new Promise(r=>setTimeout(r,5));signal?.throwIfAborted();return script(instr,input,calls.length);}});
  return {council,war,calls};
}
async function finish(council,id){
  for(let i=0;i<400;i++){const r=council.read(id);if(!['running','paused'].includes(r.state))return r;await new Promise(r=>setTimeout(r,10));}
  throw Error('run did not finish');
}
const plan={strategy:'Queen charge into hybrid',army:[{unit:'Hog Rider',count:20}],heroes:[{hero:'Archer Queen',ability:'at 50%'}],spells:[{spell:'Heal',count:3,x:40,y:120,timing:'on hogs'}],entry:{x:10,y:20,direction:'top-left'},funnel:[{x:20,y:20,note:'left'}],steps:[{time:'0:00',call:'Drop Queen'}],expectedStars:3,risks:[]};

test('battle run: scout, critique, revision, reviewer, blueprint and memory',async()=>{
  let critiques=0;
  const {council,war,calls}=setup(instr=>{
    if(instr.includes('Map the enemy base'))return {townHall:15,summary:'Ring base',defenses:[{type:'Inferno Tower',x:50,y:50,threat:'high'}],clanCastle:{x:48,y:52,radius:12}};
    if(instr.includes('Critique the attack'))return ++critiques===1?{approve:false,issues:[{severity:'high',issue:'Giant bombs at 6 o clock',fix:'heal earlier'}],trapZones:[{x:50,y:80,r:5,note:'giant bombs'}]}:{approve:true,issues:[]};
    if(instr.includes('Verify the final attack'))return {approved:true,briefing:'Go hogs.',ruleChecks:[{rule:'x',ok:true}],callouts:[]};
    if(instr.includes('Revise the attack'))return {...plan,response:'Moved heals'};
    return plan;
  });
  war.remember('rules',[{kind:'text',text:'Never use Super Archer Blimp',enabled:true}]);
  const id=war.create('battle','Attack base 3',{images:[{mime:'image/jpeg',data:'AAAA'}]},{});
  const run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const kinds=run.events.map(e=>e.kind);
  for(const k of ['scout','proposal','critique','revision','verdict','blueprint','decision'])assert.ok(kinds.includes(k),k);
  const bp=run.events.find(e=>e.kind==='blueprint').data;
  assert.equal(bp.plan.spells[0].y,100,'coordinates clamped');
  assert.equal(bp.trapZones.length,1);
  assert.ok(calls[0].images===1,'scout saw the screenshot');
  assert.ok(calls.every(c=>c.input.playerRules.includes('Never use Super Archer Blimp')),'rules sent to every agent');
  assert.equal(war.asset(id,0).data,'AAAA');
  war.outcome(id,{stars:1,destruction:60,notes:'bombs'});
  const second=setup(()=>plan);
  assert.equal(war.memory().attacks[0].stars,1);
  // A second run sees the failed attack in its tactician input.
  const id2=war.create('battle','Attack base 3 again',{},{});
  await finish(council,id2);
  const tac=calls.filter(c=>c.instr.includes('Propose the attack')).at(-1);
  assert.equal(tac.input.pastAttacks[0].failed,true);
});

test('no-judge consensus fails cleanly without agreement',async()=>{
  const {council,war}=setup(instr=>instr.includes('Critique')?{approve:false,issues:[{severity:'high',issue:'bad'}]}:instr.includes('Map')?{summary:'b',defenses:[]}:plan);
  const id=war.create('battle','x',{},{reviewer:false,rounds:1,critics:2});
  const run=await finish(council,id);
  assert.equal(run.state,'blocked');
  assert.match(run.events.at(-1).data.message,/No consensus/);
});

test('village run: guardrail violations force a revision',async()=>{
  const now=Date.now();
  const bad={summary:'Queen first',items:[{id:'q',track:'builder1',target:'Archer Queen',category:'hero',startHours:0,durationHours:96}]};
  const good={summary:'Offense first',items:[{id:'w',track:'builder1',target:'Army Camp',category:'offense',startHours:0,durationHours:80},{id:'q',track:'builder1',target:'Archer Queen',category:'hero',startHours:80,durationHours:96},{id:'l',track:'lab',target:'Hog Rider',category:'lab',startHours:0,durationHours:72}],response:'Moved queen after war'};
  const {council,war}=setup(instr=>{
    if(instr.includes('Read the village'))return {summary:'TH15, lab idle',builders:{total:1,busy:[]},lab:{busy:false}};
    if(instr.includes('Propose a prioritised'))return bad;
    if(instr.includes('Revise the upgrade plan'))return good;
    if(instr.includes('Critique the upgrade'))return {approve:true,issues:[]};
    if(instr.includes('Verify the final upgrade'))return {approved:true,briefing:'Start Hog Riders in the lab now.'};
    return {};
  });
  war.remember('war',{nextWar:new Date(now+24*36e5).toISOString(),days:2});
  const id=war.create('village','Plan my week',{village:'{"tag":"#X","timestamp":'+Math.floor(now/1000)+',"buildings":[{"data":1000001,"lvl":15},{"data":1000012,"lvl":12,"timer":7200}]}'},{});
  const run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const guards=run.events.filter(e=>e.kind==='guardrail');
  assert.ok(guards[0].data.violations.length>0,'first plan left a builder idle');
  assert.ok(run.events.find(e=>e.kind==='schedule').data.items.find(i=>i.id==='q').startHours>=40,'queen held until after war');
  assert.equal(guards.at(-1).data.violations.length,0);
  assert.equal(run.events.find(e=>e.kind==='schedule').data.items.length,3);
});

test('budget stops the run',async()=>{
  const {council,war}=setup(instr=>instr.includes('Map')?{summary:'b'}:plan);
  const id=war.create('battle','x',{},{budget:{maxCalls:2,maxTokens:1e6}});
  const run=await finish(council,id);
  assert.equal(run.state,'blocked');
  assert.ok(run.events.at(-1).data.budget);
});

test('pause, override, resume and stop',async()=>{
  const {council,war,calls}=setup(instr=>instr.includes('Map')?{summary:'b'}:instr.includes('Critique')?{approve:false,issues:[{severity:'high',issue:'x'}]}:plan);
  const id=war.create('battle','x',{},{rounds:3});
  war.pause(id);
  assert.equal(council.read(id).state,'paused');
  const before=calls.length;await new Promise(r=>setTimeout(r,60));
  assert.ok(calls.length<=before+1,'no new calls while paused');
  war.override(id,'Use dragons instead');
  war.resume(id);
  await new Promise(r=>setTimeout(r,40));
  assert.ok(calls.at(-1).input.commanderOverrides?.includes('Use dragons instead'));
  war.stop(id);
  const run=await finish(council,id);
  assert.equal(run.state,'stopped');
});

test('village export summary and deterministic checks',()=>{
  const s=summarizeVillage('{"tag":"#A","buildings":[{"data":1000001,"lvl":16},{"data":1000015,"lvl":5,"cnt":6},{"data":1000027,"lvl":9,"timer":36000}],"heroes":[{"data":28000001,"lvl":90,"timer":3600}]}');
  assert.equal(s.townHall,16);assert.equal(s.builderHuts,6);
  assert.deepEqual(s.upgrading.map(u=>u.name),['Inferno Tower','Archer Queen']);
  assert.equal(summarizeVillage('lab idle, 2 builders free').format,'text');
  const war=warWindows({cwl:true,nextWar:new Date(Date.now()+48*36e5).toISOString()});
  assert.equal(Math.round(war.windows[0].end-war.windows[0].start),168);
  const v=checkSchedule({items:[{id:'w',track:'builder1',target:'Cannon',category:'defense',startHours:0,durationHours:1},{id:'o',track:'builder2',target:'Barracks',category:'offense',startHours:5,durationHours:1}]},[{kind:'offenseFirst',enabled:true}],war,[]);
  assert.equal(v[0].rule,'offense-first');
});

test('army validator rejects impossible armies and forces a fix',async()=>{
  const {validateArmy}=require('../runtime/gamedata');
  const bad=validateArmy({army:[{unit:'Hog Rider',count:100},{unit:'Grand Warden',count:40}],spells:[{spell:'Flame',count:2}],heroes:[{hero:'Royal Champion'}]},12);
  const texts=bad.problems.map(p=>p.text).join('|');
  assert.match(texts,/is a hero/);assert.match(texts,/Unknown spell "Flame"/);assert.match(texts,/500 housing/);assert.match(texts,/unlocks at Town Hall 13/);
  assert.equal(validateArmy({army:[{unit:'Hog Riders',count:30},{unit:'Healer',count:5}],spells:[{spell:'Heal',count:3},{spell:'Rage',count:2}],heroes:[{hero:'King'},{hero:'Queen'}]},13).problems.length,0);
  const huge={...plan,army:[{unit:'Hog Rider',count:100}]};
  const {council,war}=setup((instr)=>instr.includes('Map')?{townHall:13,summary:'b'}:instr.includes('Critique')?{approve:true,issues:[]}:instr.includes('Verify')?{approved:true,briefing:'ok'}:instr.includes('Revise')||instr.includes('Automated checks')?{...plan,army:[{unit:'Hog Rider',count:30}]}:huge);
  const id=war.create('battle','x',{},{});
  const run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const guards=run.events.filter(e=>e.kind==='guardrail');
  assert.ok(guards[0].data.violations.length>0);assert.equal(guards.at(-1).data.violations.length,0);
});

test('idle builders are flagged',()=>{
  const v=checkSchedule({items:[{id:'a',track:'builder1',target:'Cannon',category:'defense',startHours:31,durationHours:5}]},[{kind:'noIdle',enabled:true}],{windows:[]},[{track:'builder2',remainingHours:6}],['builder1','builder2','lab']);
  assert.deepEqual(v.map(x=>x.item),['builder1','builder2','lab']);
});

test('scheduler packs work, skips in-progress upgrades and keeps heroes out of war',()=>{
  const {packSchedule}=require('../runtime/warroom');
  const war=warWindows({nextWar:new Date(Date.now()+20*36e5).toISOString(),days:2});
  const rules=[{kind:'noHeroDuringWar',enabled:true},{kind:'noIdle',enabled:true},{kind:'noDoubleBooking',enabled:true}];
  const busy=[{track:'builder1',target:'Inferno Tower 6 to 7',remainingHours:30}];
  const tracks=['builder1','builder2','lab'];
  const out=packSchedule({items:[
    {id:'q',target:'Archer Queen 66',category:'hero',worker:'builder',durationHours:48},
    {id:'i',target:'Inferno Tower',category:'defense',worker:'builder',durationHours:10},
    {id:'a',target:'Army Camp 10',category:'offense',worker:'builder',durationHours:60},
    {id:'w',target:'Walls',category:'wall',worker:'builder',durationHours:40},
    {id:'s',target:'Spell Factory 7',category:'offense',worker:'builder',durationHours:8},
    {id:'h',target:'Hog Rider 11',category:'lab',worker:'lab',durationHours:100}]},tracks,busy,war,rules);
  assert.ok(!out.items.some(i=>i.id==='i'),'in-progress upgrade skipped');
  const q=out.items.find(i=>i.id==='q');
  assert.ok(q.startHours>=war.windows[0].end-0.1,'queen starts after war');
  assert.deepEqual(checkSchedule(out,rules,war,busy,tracks),[]);
});

test('fitArmy makes an oversized army legal without inventing units',()=>{
  const {fitArmy,validateArmy}=require('../runtime/gamedata');
  const {plan:fixed,notes}=fitArmy({army:[{unit:'Hog Rider',count:100},{unit:'Healer',count:20},{unit:'Queen',count:1},{unit:'Infernus',count:3}],spells:[{spell:'Heal',count:4},{spell:'Rage',count:4},{spell:'Flame',count:1}],heroes:[{hero:'King'}]},13);
  assert.equal(validateArmy(fixed,13).problems.length,0,JSON.stringify(validateArmy(fixed,13)));
  assert.ok(fixed.heroes.some(h=>/queen/i.test(h.hero)));
  assert.ok(fixed.army.every(a=>['Hog Rider','Healer'].includes(a.unit)));
  assert.ok(notes.some(n=>/Scaled army/.test(n)));
});

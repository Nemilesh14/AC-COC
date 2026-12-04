'use strict';
const test=require('node:test'),assert=require('node:assert');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {Council}=require('../runtime/council');
const {WarRoom,checkSchedule,warWindows}=require('../runtime/warroom');
const {summarizeVillage}=require('../runtime/coc');

function setup(script,{profile={townHall:15}}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'warroom-'));
  const council=new Council(dir,()=>null);
  const calls=[];
  const war=new WarRoom(council,{ask:async(seat,instr,input,keys,signal,reasoning,opts)=>{
    calls.push({seat,instr,input,images:opts.images?.length||0});opts.onUsage?.({input:100,output:50});
    await new Promise(r=>setTimeout(r,5));signal?.throwIfAborted();return script(instr,input,calls.length);}});
  if(profile)war.remember('profile',profile);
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
    if(instr.includes('Revise the attack'))return {...plan,spells:[{...plan.spells[0],x:30,timing:'before the bombs'}],response:'Moved heals',resolutions:[{objection:'O1',action:'fixed',change:'Heal drops earlier, before the 6 o clock bombs'}]};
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
  assert.equal(bp.objections.length,1);assert.equal(bp.objections[0].status,'fixed');assert.equal(bp.objections[0].area,'spells');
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
  const {council,war}=setup((instr)=>instr.includes('Map')?{townHall:13,summary:'b'}:instr.includes('Critique')?{approve:true,issues:[]}:instr.includes('Verify')?{approved:true,briefing:'ok'}:instr.includes('Revise')||instr.includes('Automated checks')?{...plan,army:[{unit:'Hog Rider',count:30}]}:huge,{profile:{townHall:13}});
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

// ---- army capacity: exact, and always the attacker's own ----
test('army one unit over camp or spell capacity is rejected',()=>{
  const {validateArmy}=require('../runtime/gamedata');
  const over=validateArmy({army:[{unit:'Barbarian',count:321}],spells:[{spell:'Lightning',count:12}]},15);
  assert.equal(over.problems.length,2,JSON.stringify(over.problems));
  assert.match(over.problems[0].text,/321 housing space but your camps hold 320/);
  assert.match(over.problems[1].text,/12 space but your spell factories hold 11/);
  assert.equal(validateArmy({army:[{unit:'Barbarian',count:320}],spells:[{spell:'Lightning',count:11}]},15).problems.length,0);
  // Under-upgraded camps: the player's real capacity wins over the Town Hall maximum.
  const own=validateArmy({army:[{unit:'Barbarian',count:301}],spells:[]},{townHall:15,armyCapacity:300,spellCapacity:9});
  assert.match(own.problems[0].text,/301 housing space but your camps hold 300 \(player camps\)/);
  assert.match(validateArmy({army:[],spells:[{spell:'Rage',count:5}]},{townHall:15,spellCapacity:9}).problems[0].text,/10 space .* hold 9/);
  // No capacity at all cannot be marked legal.
  assert.equal(validateArmy({army:[{unit:'Barbarian',count:1}]},null).problems[0].rule,'army-capacity');
});

test('attacker facing a higher Town Hall is sized by their own camps, not the enemy base',async()=>{
  const army300={...plan,army:[{unit:'Hog Rider',count:60}],heroes:[{hero:'Archer Queen',ability:'x'}]};
  const {council,war,calls}=setup(instr=>{
    if(instr.includes('Map the enemy base'))return {townHall:15,summary:'TH15 ring base',defenses:[]};
    if(instr.includes('Critique'))return {approve:true,issues:[]};
    if(instr.includes('Verify'))return {approved:true,briefing:'ok'};
    if(instr.includes('Revise')||instr.includes('Automated checks'))return {...army300,army:[{unit:'Hog Rider',count:56}]};
    return army300;
  },{profile:{townHall:12}});
  const id=war.create('battle','Attack up into a TH15',{},{});
  const run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const first=run.events.find(e=>e.kind==='guardrail').data;
  assert.equal(first.army.capacity,280);assert.equal(first.army.townHall,12);assert.equal(first.army.enemyTownHall,15);
  assert.match(first.violations[0].text,/300 housing space but your camps hold 280/);
  const tac=calls.find(c=>c.instr.includes('Propose the attack'));
  assert.equal(tac.input.armyLimits.armyHousing,280);assert.equal(tac.input.armyLimits.enemyTownHall,15);
  const bp=run.events.find(e=>e.kind==='blueprint').data;
  assert.equal(bp.attacker.townHall,12);assert.equal(bp.armyCheck.housing,280);
});

test('missing attacker capacity: the run asks before any model call, then continues and remembers',async()=>{
  const {council,war,calls}=setup(instr=>instr.includes('Map')?{townHall:15,summary:'b'}:instr.includes('Critique')?{approve:true,issues:[]}:instr.includes('Verify')?{approved:true,briefing:'ok'}:plan,{profile:null});
  const id=war.create('battle','x',{},{});
  await new Promise(r=>setTimeout(r,40));
  let run=council.read(id);
  assert.equal(run.state,'paused');
  assert.equal(run.events.at(-1).kind,'question');
  assert.equal(calls.length,0,'no model was called before the capacity was known');
  assert.throws(()=>war.resume(id),/Answer/);
  assert.throws(()=>war.answer(id,{townHall:99}),/Town Hall/);
  assert.throws(()=>war.answer(id,{}),/Town Hall level or your total army camp capacity/);
  war.answer(id,{townHall:14,armyCapacity:300,spellCapacity:11});
  run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  assert.equal(war.memory().profile.armyCapacity,300);
  assert.equal(calls.find(c=>c.instr.includes('Propose')).input.armyLimits.armyHousing,300);
  // Stop still works while waiting.
  const {council:c2,war:w2}=setup(()=>plan,{profile:null});
  const id2=w2.create('battle','x',{},{});
  await new Promise(r=>setTimeout(r,20));w2.stop(id2);
  assert.equal((await finish(c2,id2)).state,'stopped');
});

// ---- objection ledger ----
const entryObjection={approve:false,issues:[{severity:'high',area:'entry',issue:'Top-left entry walks the hogs into the double giant bomb gap',fix:'Enter from the bottom',x:12,y:22}]};
test('a high objection answered with the same entry plan is not published, even if the Chief approves',async()=>{
  let critiques=0;
  const {council,war}=setup(instr=>{
    if(instr.includes('Map'))return {townHall:15,summary:'b',defenses:[]};
    if(instr.includes('Critique'))return ++critiques===1?entryObjection:{approve:true,issues:[]};
    if(instr.includes('Verify'))return {approved:true,briefing:'Looks great.'};
    // The Tactician claims a fix but returns the same entry.
    if(instr.includes('Revise')||instr.includes('rejected'))return {...plan,response:'Fixed the entry',resolutions:[{objection:'O1',action:'fixed',change:'Entry adjusted'}]};
    return plan;
  });
  const id=war.create('battle','x',{},{});
  const run=await finish(council,id);
  assert.equal(run.state,'blocked');
  assert.ok(!run.events.some(e=>e.kind==='blueprint'),'no blueprint published');
  assert.match(run.events.at(-1).data.message,/Unresolved high-severity objections.*O1/);
  const verdicts=run.events.filter(e=>e.kind==='verdict');
  assert.equal(verdicts[0].data.value.overruled,true);
  const ledger=run.events.filter(e=>e.kind==='objections').at(-1).data;
  assert.equal(ledger.items[0].status,'open');
  assert.match(ledger.items[0].note,/entry is unchanged/);
});

test('a verified entry change resolves the objection and shows the old and new entry',async()=>{
  let critiques=0;
  const {council,war}=setup(instr=>{
    if(instr.includes('Map'))return {townHall:15,summary:'b',defenses:[]};
    if(instr.includes('Critique'))return ++critiques===1?entryObjection:{approve:true,issues:[],followUp:[{objection:'O1',resolved:true}]};
    if(instr.includes('Verify'))return {approved:true,briefing:'Bottom entry.'};
    if(instr.includes('Revise'))return {...plan,entry:{x:50,y:92,direction:'bottom'},resolutions:[{objection:'O1',action:'fixed',change:'Entry moved to the bottom'}]};
    return plan;
  });
  const run=await finish(council,war.create('battle','x',{},{}));
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const o=run.events.find(e=>e.kind==='blueprint').data.objections[0];
  assert.equal(o.status,'fixed');assert.deepEqual([o.before.x,o.before.y],[10,20]);
  assert.equal(o.x,12);assert.match(o.resolution.verified,/entry changed/);
});

test('a dismissal needs evidence and acceptance by the critic or the Chief Reviewer',async()=>{
  for(const acceptBy of ['critic','reviewer']){
    let critiques=0;
    const {council,war}=setup(instr=>{
      if(instr.includes('Map'))return {townHall:15,summary:'b',defenses:[]};
      if(instr.includes('Critique'))return ++critiques===1?entryObjection:{approve:true,issues:[],followUp:acceptBy==='critic'?[{objection:'O1',resolved:true}]:[]};
      if(instr.includes('Verify'))return {approved:true,briefing:'ok',objectionRulings:[{objection:'O1',accept:true,note:'Scout shows no bomb gap there.'}]};
      if(instr.includes('Revise'))return {...plan,resolutions:[{objection:'O1',action:'dismissed',evidence:'Scout report lists no trap gap at the top-left; the last two attacks from there 3-starred.'}]};
      return plan;
    });
    const run=await finish(council,war.create('battle','x',{},{rounds:acceptBy==='critic'?2:1}));
    assert.equal(run.state,'complete',acceptBy+' '+JSON.stringify(run.events.at(-1)));
    const o=run.events.find(e=>e.kind==='blueprint').data.objections[0];
    assert.equal(o.status,'dismissed');assert.equal(o.resolution.acceptedBy,acceptBy==='critic'?'Critic':'Chief Reviewer');
  }
  // A bare dismissal stays open and blocks consensus.
  const {council,war}=setup(instr=>instr.includes('Map')?{summary:'b'}:instr.includes('Critique')?entryObjection:instr.includes('Revise')?{...plan,resolutions:[{objection:'O1',action:'dismissed',evidence:'no'}]}:plan);
  const run=await finish(council,war.create('battle','x',{},{reviewer:false,rounds:1}));
  assert.equal(run.state,'blocked');assert.match(run.events.at(-1).data.message,/O1.*without evidence/);
});

// ---- village: every gap, every upgrade accounted for ----
test('an idle gap between two builder jobs is flagged',()=>{
  const v=checkSchedule({items:[{id:'a',track:'builder1',target:'Cannon',category:'defense',startHours:0,durationHours:5},{id:'b',track:'builder1',target:'Mortar',category:'defense',startHours:16,durationHours:5}]},[{kind:'noIdle',enabled:true}],{windows:[]},[],['builder1']);
  assert.equal(v.length,1);
  assert.match(v[0].text,/builder1 sits idle for 11h, from hour 5 \(after Cannon\) to hour 16 \(Mortar\)/);
  // A two-hour handover is allowed.
  assert.equal(checkSchedule({items:[{id:'a',track:'lab',target:'Hog',category:'lab',startHours:0,durationHours:5},{id:'b',track:'lab',target:'Bowler',category:'lab',startHours:7,durationHours:5}]},[{kind:'noIdle',enabled:true}],{windows:[]},[],['lab']).length,0);
});

test('Pet House and Blacksmith upgrades are scheduled or deferred with a visible reason',()=>{
  const {packSchedule}=require('../runtime/warroom');
  const items=[{id:'p',target:'L.A.S.S.I',category:'other',worker:'pet',durationHours:20},{id:'e',target:'Giant Gauntlet',category:'equipment',worker:'blacksmith',durationHours:0},{id:'c',target:'Cannon',category:'defense',worker:'builder',durationHours:4}];
  const rules=[{kind:'noIdle',enabled:true}];
  const th15=packSchedule({items},['builder1','lab','pet','blacksmith'],[],{windows:[]},rules,{townHall:15});
  assert.deepEqual(th15.items.map(i=>i.track).sort(),['blacksmith','builder1','pet']);
  assert.equal(th15.deferred.length,0);
  const th12=packSchedule({items},['builder1','lab','blacksmith'],[],{windows:[]},rules,{townHall:12});
  assert.equal(th12.deferred.length,1);
  assert.match(th12.deferred[0].reason,/Pet House yet: it unlocks at Town Hall 14 \(you are Town Hall 12\)/);
  // Nothing vanished: the accounting check passes, and catches a dropped item.
  assert.ok(!checkSchedule(th12,rules,{windows:[]},[],['builder1','blacksmith']).some(v=>v.rule==='accounted'));
  const dropped={...th12,deferred:[]};
  assert.match(checkSchedule(dropped,rules,{windows:[]},[],['builder1']).find(v=>v.rule==='accounted').text,/Proposed upgrade p was neither scheduled nor deferred/);
});

function villageSetup(propose,revise,opts){
  return setup(instr=>{
    if(instr.includes('Read the village'))return {townHall:15,summary:'TH15: lab idle, builders 1 and 2 finish in 3h',builders:{total:2,busy:[{track:'builder1',target:'Cannon 20',remainingHours:3},{track:'builder2',target:'Archer Tower 21',remainingHours:3}]},lab:{busy:false},petHouse:{exists:true,busy:false}};
    if(instr.includes('Propose a prioritised'))return propose();
    if(instr.includes('Revise the upgrade plan')||instr.includes('Automated checks rejected'))return revise(instr);
    if(instr.includes('Critique the upgrade'))return opts?.critique?.()||{approve:true,issues:[]};
    if(instr.includes('Verify the final upgrade'))return {approved:true,briefing:'Start Hog Riders in the lab now; heroes wait until the war is over.'};
    return {};
  });
}
const exampleItems=[
  {id:'q',target:'Archer Queen 91',category:'hero',worker:'builder',durationHours:48},
  {id:'k',target:'Barbarian King 86',category:'hero',worker:'builder',durationHours:40},
  {id:'a',target:'Army Camp 12',category:'offense',worker:'builder',durationHours:30},
  {id:'i',target:'Inferno Tower 10',category:'defense',worker:'builder',durationHours:70},
  {id:'h',target:'Hog Rider 13',category:'lab',worker:'lab',durationHours:100},
  {id:'p',target:'Unicorn 8',category:'other',worker:'pet',durationHours:60},
  {id:'e',target:'Eternal Tome 15',category:'equipment',worker:'blacksmith',durationHours:0}];

test("organizer's example: idle lab, two builders free in 3h, heroes needed for war",async()=>{
  const {council,war}=villageSetup(()=>({summary:'Heroes after war',items:exampleItems}),
    ()=>({summary:'Walls fill the gap',response:'Added walls on the free builder before the heroes',items:[...exampleItems.slice(0,4),{id:'w',target:'Walls x10',category:'wall',worker:'builder',durationHours:30},...exampleItems.slice(4)]}));
  war.remember('war',{nextWar:new Date(Date.now()+10*36e5).toISOString(),days:2});
  const run=await finish(council,war.create('village','Plan my week. War in 10 hours, I need my heroes.',{},{}));
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const guards=run.events.filter(e=>e.kind==='guardrail');
  assert.match(guards[0].data.violations.map(v=>v.text).join(' '),/builder1 sits idle for 25h, from hour 33 \(after Army Camp 12\) to hour 58/);
  assert.equal(guards.at(-1).data.violations.length,0);
  const s=run.events.find(e=>e.kind==='schedule').data;
  const at=id=>s.items.find(i=>i.id===id);
  assert.equal(at('h').startHours,0,'idle lab starts now');assert.equal(at('h').why,'Laboratory is free now.');
  assert.equal(at('a').startHours,3);assert.equal(at('i').startHours,3);
  assert.match(at('a').why,/Builder \d is free at hour 3 after (Cannon 20|Archer Tower 21)/);
  for(const hero of ['q','k']){assert.ok(at(hero).startHours>=57.9,hero+' after war');}
  assert.match(at('q').why,/after Walls x10|Held until clan war/);
  assert.equal(at('p').track,'pet');assert.equal(at('e').track,'blacksmith');
  assert.equal(s.items.length+s.deferred.length,8,'every proposed upgrade accounted for');
});

test('a war-time override moves the hero upgrade and says why',async()=>{
  let id,critiques=0;
  const items=[{id:'q',target:'Archer Queen 91',category:'hero',worker:'builder',durationHours:48},{id:'a',target:'Army Camp 12',category:'offense',worker:'builder',durationHours:30},{id:'h',target:'Hog Rider 13',category:'lab',worker:'lab',durationHours:100}];
  const more=[...items,{id:'w',target:'Walls x10',category:'wall',worker:'builder',durationHours:50},{id:'g',target:'Gold Mine 16',category:'resource',worker:'builder',durationHours:20}];
  const {council,war}=villageSetup(()=>({summary:'Queen first',items}),()=>({summary:'Walls before the Queen',response:'Walls keep builder busy through the war',items:more}),
    {critique:()=>{if(++critiques===1)war.override(id,'War starts in 4 hours, I need my heroes');return {approve:true,issues:[]};}});
  id=war.create('village','Plan my week',{},{});
  const run=await finish(council,id);
  assert.equal(run.state,'complete',JSON.stringify(run.events.at(-1)));
  const proposal=run.events.find(e=>e.kind==='proposal').data.value;
  assert.equal(proposal.items.find(i=>i.id==='q').startHours,3,'queen first, before the override');
  assert.ok(run.events.find(e=>e.kind==='override').data.war,'override parsed as a war window');
  const repack=run.events.find(e=>e.kind==='revision'&&e.data.agent==='scheduler');
  const move=repack.data.moves.find(m=>m.target==='Archer Queen 91');
  assert.match(move.why,/Held until clan war ends at hour 5[12](\.\d)? so the hero is ready for war/);
  const final=run.events.find(e=>e.kind==='schedule').data;
  assert.ok(final.items.find(i=>i.id==='q').startHours>=51.9);
  assert.ok(final.moves.some(m=>m.target==='Archer Queen 91'&&/Held until clan war/.test(m.why)));
  assert.ok(final.windows[0].start<4.1);
});

test('war override parser',()=>{
  const {parseWarOverride}=require('../runtime/warroom');
  const now=Date.parse('2026-12-04T00:00:00Z');
  assert.equal(parseWarOverride('war starts in 6 hours',now).nextWar,'2026-12-04T06:00:00.000Z');
  assert.equal(parseWarOverride('CWL begins in 2 days',now).cwl,true);
  assert.equal(parseWarOverride('Use dragons instead',now),null);
});

test('village with Clash of Clans API account data: agents see it, code rejects maxed upgrades', async () => {
  const h = (name, level, maxLevel) => ({name, level, maxLevel});
  const player = {name: 'Me', tag: '#2PP', townHall: 15, heroes: [h('Archer Queen', 90, 105)], troops: [h('Hog Rider', 12, 13)], spells: [h('Lightning Spell', 11, 11)], equipment: []};
  const bad = {summary: 's', items: [{id: 'l', worker: 'lab', target: 'Lightning Spell 12', category: 'lab', durationHours: 50}, {id: 'b', worker: 'builder', target: 'Cannon', category: 'defense', durationHours: 400}]};
  const good = {summary: 's', response: 'Hogs instead', items: [{id: 'h', worker: 'lab', target: 'Hog Rider 13', category: 'lab', durationHours: 400}, bad.items[1]]};
  const {council, war, calls} = setup(instr => instr.includes('Read the village') ? {townHall: 15, summary: 'x', builders: {total: 1, busy: []}, lab: {busy: false}}
    : instr.includes('Propose a prioritised') ? bad : instr.includes('Revise') || instr.includes('Automated checks') ? good
    : instr.includes('Critique') ? {approve: true, issues: []} : instr.includes('Verify') ? {approved: true, briefing: 'ok'} : {});
  const run = await finish(council, war.create('village', 'plan', {player}, {}));
  assert.equal(run.state, 'complete', JSON.stringify(run.events.at(-1)));
  assert.equal(run.events.find(e => e.kind === 'account').data.lab[0].name, 'Hog Rider');
  assert.ok(calls.find(c => c.instr.includes('Propose a prioritised')).input.account.maxed.includes('Lightning Spell'));
  assert.match(run.events.find(e => e.kind === 'guardrail').data.violations.map(v => v.text).join(' '), /Lightning Spell is already at its maximum level/);
  assert.ok(run.events.find(e => e.kind === 'schedule').data.items.some(i => i.target === 'Hog Rider 13'));
});

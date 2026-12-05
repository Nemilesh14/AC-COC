'use strict';
const {Council}=require('./council');
const {ask,nativeReasoning}=require('./providers');
const {git}=require('./workspace');
const changes=require('./review.cjs');
const {WarRoom}=require('./warroom');
const coc=require('./coc');
const keys=new Map();
const send=packet=>{if(process.connected)process.send(packet);};
const engine=new Council(process.argv[2],provider=>keys.get(provider),run=>send({event:'update',run}));
const war=require('./recorder').attachRecorder(new WarRoom(engine),process.env.WAR_ROOM_RECORD);
process.on('disconnect',()=>process.exit());
async function syncWar(clanTag,required){
 const profile=war.memory().profile,tag=clanTag||profile.clanTag||profile.player?.clanTag;
 if(!tag||!keys.get('coc')){if(required)throw Error(tag?'Add a Clash of Clans API token first: Council settings → Coding models & API keys → Manage API keys → coc (or COC_API_TOKEN in .env).':'Enter your clan tag in War Room memory, or load your player from the Clash of Clans API.');return null;}
 const summary=coc.summarizeWar(await coc.fetchCurrentWar(tag,keys.get('coc')));
 const schedule=coc.warSchedule(summary);
 if(clanTag)war.remember('profile',{...war.memory().profile,clanTag:'#'+coc.normalTag(clanTag)});
 // Only replace the saved schedule with live data; never clear a hand-entered war when the clan is between wars.
 if(schedule)war.remember('war',schedule);
 return {summary,schedule};
}
async function handle({method,args}){
 switch(method){
 case 'key':keys.set(args.provider,args.key);return true;
 case 'state':return {
  runs:engine.list(args.repo),
  otherRuns:(args.otherRepos||(args.otherRepo?[args.otherRepo]:[])).flatMap(repo=>engine.list(repo).map(run=>({...run,repo}))),
  run:args.id?engine.read(args.id):null
 };
 case 'pinChat':
  if(args.pinned)engine.db.prepare('INSERT OR IGNORE INTO chat_pins SELECT id FROM runs WHERE id=? AND repo=?').run(args.id,args.repo);
  else engine.db.prepare('DELETE FROM chat_pins WHERE run_id IN (SELECT id FROM runs WHERE id=? AND repo=?)').run(args.id,args.repo);
  return;
 case 'deleteChat':{
  const db=engine.db;
  db.exec('BEGIN IMMEDIATE');
  try{
   const run=db.prepare('SELECT state FROM runs WHERE id=? AND repo=?').get(args.id,args.repo);
   if(run){
    if(['running','paused'].includes(run.state))throw Error('Finish or stop this chat before deleting it.');
    for(const table of ['events','war_assets','war_attacks','chat_pins'])db.prepare('DELETE FROM '+table+' WHERE run_id=?').run(args.id);
    db.prepare('DELETE FROM runs WHERE id=?').run(args.id);
   }
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return;
 }
 case 'warStart':
  // Village plans use Supercell's live war times when a token and clan are known. A failed refresh keeps the saved schedule.
  if(args.kind==='village'){
   await syncWar().catch(()=>null);
   // Fresh hero, lab, pet and equipment levels from the Clash of Clans API when the player is known.
   const profile=war.memory().profile;
   if(!args.attachments?.player&&profile.playerTag&&keys.get('coc')){
    const p=await coc.fetchPlayer(profile.playerTag,keys.get('coc')).catch(()=>null);
    if(p){war.remember('profile',{...profile,townHall:p.townHall,player:p,fetched:new Date().toISOString()});args.attachments={...(args.attachments||{}),player:p};}
    else if(profile.player)args.attachments={...(args.attachments||{}),player:profile.player};
   }else if(!args.attachments?.player&&profile.player)args.attachments={...(args.attachments||{}),player:profile.player};
  }
  return war.create(args.kind,args.request,args.attachments,args.config);
 case 'warSync':return syncWar(args.clanTag,true);
 case 'warLive':{const p=war.memory().profile;return coc.summarizeWar(await coc.fetchCurrentWar(args.clanTag||p.clanTag||p.player?.clanTag,keys.get('coc')));}
 case 'warPause':return war.pause(args.id);
 case 'warResume':return war.resume(args.id);
 case 'warStop':return war.stop(args.id);
 case 'warOverride':return war.override(args.id,args.text);
 case 'warAnswer':return war.answer(args.id,args.value);
 case 'warCallout':return war.callout(args.id,args.frame,args.note);
 case 'warOutcome':return war.outcome(args.id,args);
 case 'warMemory':return war.memory();
 case 'warRemember':return war.remember(args.key,args.value);
 case 'warAsset':return war.asset(args.id,args.idx);
 case 'warPlayer':{const p=await coc.fetchPlayer(args.tag,keys.get('coc'));war.remember('profile',{...war.memory().profile,playerTag:p.tag,townHall:p.townHall,...(p.clanTag?{clanTag:p.clanTag}:{}),player:p,fetched:new Date().toISOString()});await syncWar().catch(()=>null);return p;}
 case 'repo':return (await git(args.path,'rev-parse','--show-toplevel')).trim();
 case 'branch':return (await git(args.repo,'symbolic-ref','--short','HEAD').catch(()=>git(args.repo,'rev-parse','--short','HEAD'))).trim();
 case 'review':{
  if(!args.id)return changes.workingTree(args.repo);
  const run=engine.read(args.id);
  if(run.repo!==args.repo)throw Error('Task is outside this project.');
  return changes.recorded(run);
 }
 case 'files':return (await git(args.repo,'ls-files','-z')).split('\0').filter(p=>p&&p.split('/').every(s=>!s.startsWith('.')));
 case 'start':return engine.create(args.repo,args.request,args.files,args.config);
 case 'apply':return engine.apply(args.id);
 case 'test':return ask(args.seat,'Reply with {"status":"connected"}.',{request:'Connection check'},p=>keys.get(p),undefined,await nativeReasoning(args.seat));
 default:throw Error('Unknown council operation.');
 }
}
process.on('message',async packet=>{try{send({id:packet.id,value:await handle(packet)});}catch(e){send({id:packet.id,error:e.message});}});


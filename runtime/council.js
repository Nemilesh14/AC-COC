'use strict';
const fs=require('node:fs/promises'), path=require('node:path'),{randomUUID,randomInt}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {ask,splitSeat,nativeReasoning}=require('./providers'),work=require('./workspace');
const rubric=['correctness','feasibility','security','performance','complexity'];
function required(value,label){if(typeof value!=='string'||!value.trim())throw Error('Missing '+label);return value;}
function reviewOnly(task){
 return task.kind==='review'||(!task.kind&&task.depends.length===1&&/^review the change\b/i.test(task.goal));
}
function validatePlan(plan,context){
 required(plan.decision,'decision');
 for(const key of rubric)required(plan.rubric?.[key],key+' assessment');
 if(!Array.isArray(plan.tasks)||!plan.tasks.length||plan.tasks.length>8)throw Error('Expected 1–8 tasks.');
 const tasks=new Map();for(const t of plan.tasks){
 if(!/^[a-zA-Z0-9_-]{1,32}$/.test(t.id)||tasks.has(t.id)||!['a','b'].includes(t.owner)||!Array.isArray(t.depends)||!Array.isArray(t.files)||!t.files.length)throw Error('Invalid task definition.');
 required(t.goal,'task goal');required(t.check,'acceptance check');t.files.forEach(f=>{work.validFile(f);if(!Object.hasOwn(context,f))throw Error('Task outside selected file scope: '+f);});tasks.set(t.id,t);
 }
 const done=new Set();while(done.size<tasks.size){const ready=[...tasks.values()].filter(t=>!done.has(t.id)&&t.depends.every(x=>done.has(x)));if(!ready.length)throw Error('Invalid or cyclic task dependencies.');ready.forEach(t=>done.add(t.id));}
 for(const task of tasks.values())if(reviewOnly(task)&&(!task.depends.length||task.depends.some(id=>tasks.get(id).owner===task.owner)))throw Error('Review requires a change by a different member.');
 return plan;
}
async function together(promises){const rows=await Promise.allSettled(promises);const failed=rows.find(r=>r.status==='rejected');if(failed)throw failed.reason;return rows.map(r=>r.value);}
class Council{
 constructor(storage,keys,notify=()=>{},services={}){
 this.storage=storage;this.keys=keys;this.notify=notify;this.ask=services.ask||ask;this.test=services.test||work.sandbox;
 this.db=new DatabaseSync(path.join(storage,'council.sqlite'));this.db.exec('PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, repo TEXT NOT NULL, base TEXT NOT NULL, branch TEXT NOT NULL, request TEXT NOT NULL, config TEXT NOT NULL, state TEXT NOT NULL, result TEXT);CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), kind TEXT NOT NULL, data TEXT NOT NULL);CREATE INDEX IF NOT EXISTS event_run ON events(run_id,seq);');
 for(const row of this.db.prepare("SELECT id,config FROM runs WHERE state IN ('running','paused')").all()){
   const owner=JSON.parse(row.config).hostPid;
   try{if(!owner)throw Error();process.kill(owner,0);}catch(e){if(e.code!=='EPERM')this.db.prepare("UPDATE runs SET state='interrupted' WHERE id=?").run(row.id);}
 }
 this.db.exec('CREATE TABLE IF NOT EXISTS chat_pins(run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE)');
 this.active=new Map();
 }
 list(repo){return this.db.prepare('SELECT id,request,state,EXISTS(SELECT 1 FROM chat_pins WHERE run_id=runs.id) AS pinned FROM runs WHERE repo=? ORDER BY pinned DESC,rowid DESC').all(repo);}
 read(id){const row=this.db.prepare('SELECT * FROM runs WHERE id=?').get(id);if(!row)throw Error('Unknown run.');return {...row,config:JSON.parse(row.config),events:this.db.prepare('SELECT seq,kind,data FROM events WHERE run_id=? ORDER BY seq').all(id).map(e=>({...e,data:JSON.parse(e.data)}))};}
 event(id,kind,data){this.db.prepare('INSERT INTO events(run_id,kind,data) VALUES (?,?,?)').run(id,kind,JSON.stringify(data));this.notify(id);}
 state(id,state,result=null){this.db.prepare('UPDATE runs SET state=?, result=? WHERE id=?').run(state,result,id);this.notify(id);}
 async create(repo,request,files,config){
 required(request,'request');const discussion=repo===':discussion:';
 if(!discussion&&(!files.length||files.length>24))throw Error('Select 1–24 tracked files.');
 for(const k of ['judge','a','b'])splitSeat(config.seats[k]);
 const base=discussion?'':(await work.git(repo,'rev-parse','HEAD')).trim(),branch=discussion?'':(await work.git(repo,'symbolic-ref','--short','HEAD')).trim();
 const context=discussion?{}:await work.snapshot(repo,base,files);const id=randomUUID();
 this.db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,NULL)').run(id,repo,base,branch,request,JSON.stringify({...config,files,hostPid:process.pid}),'running');
 const ctl=new AbortController();this.active.set(id,ctl);
 this.execute(id,{repo,base,request,context,...config},ctl.signal).catch(e=>{this.event(id,'error',{message:e.message});this.state(id,'blocked');}).finally(()=>this.active.delete(id));
 return id;
 }
 async execute(id,cfg,signal){
 const {repo,base,request,context,seats}=cfg,agents=['a','b'];
 const controls=Object.fromEntries(await together(Object.entries(seats).map(async ([role,seat])=>[role,await nativeReasoning(seat,signal)])));
 this.event(id,'reasoning',{level:'high',nativeSettings:controls,stages:['independent assessment','counterexample','revision','judicial assessment']});
 const call=(role,prompt,data)=>this.ask(seats[role],prompt,data,this.keys,signal,controls[role]);
 const debateRound=(kind,prompt,inputFor)=>together(agents.map(async (agent,index)=>{
   const value=await call(agent,prompt,inputFor(index));
   this.event(id,kind,{agent,value});
   return value;
 }));
 const proposals=await debateRound('proposal',
   'Compare two feasible approaches. Report your proposed solution, assumptions, alternative, risks, specific code evidence and a falsifiable verification test. Return {approach:string,assumptions:string,alternative:string,evidence:string,risks:string,test:string}.',
   ()=>({request,context}));
 const critiques=await debateRound('critique',
   'Critique the peer proposal with code evidence. Return {objection:string,alternative:string,evidence:string}.',
   i=>({request,context,own:proposals[i],peer:proposals[1-i]}));
 const revisions=await debateRound('revision',
   'Respond to the strongest objection. Retain or revise your proposal. State the decisive evidence, remaining uncertainty and the test that would resolve it. Return {revisedProposal:string,response:string,evidence:string,verification:string}.',
   i=>({request,context,proposal:proposals[i],objection:critiques[1-i]}));
 const choices=proposals.map((proposal,i)=>({proposal,peerCritique:critiques[1-i],revision:revisions[i]}));if(randomInt(2))choices.reverse();
 if(repo===':discussion:'){
   const decision=await call('judge','Answer the user directly after evaluating both revised proposals. Explain evidence, trade-offs, uncertainty and how to verify the answer. Return {decision:string,rubric:{correctness:string,feasibility:string,security:string,performance:string,complexity:string},verification:string}.',{request,choices});
   required(decision.decision,'decision');for(const key of rubric)required(decision.rubric?.[key],key);
   this.event(id,'decision',decision);this.state(id,'complete');return;
 }
 const plan=validatePlan(await call('judge','Select or combine the proposals. Return {decision:string,rubric:{correctness:string,feasibility:string,security:string,performance:string,complexity:string},tasks:[{id:string,owner:"a" or "b",goal:string,check:string,files:[exact selected paths],depends:[task IDs]}]}. List implementation tasks only. The scheduler automatically sends every patch to the other member for read-only review. Give independent changes to different owners when possible. Use only files in context.',{request,context,choices}),context);
 this.event(id,'decision',plan);plan.tasks.forEach(t=>this.event(id,'task',t));
 const folder=path.join(this.storage,'worktrees',id);await fs.mkdir(folder,{recursive:true});
 const integration=path.join(folder,'combined');await work.git(repo,'worktree','add','--detach',integration,base);
 const done=new Set();while(done.size<plan.tasks.length){
 signal.throwIfAborted();
 const ready=plan.tasks.filter(t=>!done.has(t.id)&&t.depends.every(x=>done.has(x)));
 const waveBase=(await work.git(integration,'rev-parse','HEAD')).trim();
 const commits=await together(ready.map(async task=>{
 if(reviewOnly(task)){
   await this.reviewCombined(id,integration,base,cfg,task,signal);
   return null;
 }
 const dir=path.join(folder,'task-'+task.id);await work.git(repo,'worktree','add','--detach',dir,waveBase);
 const reviewer=task.owner==='a'?'b':'a';let feedback=null;
 for(let attempt=1;attempt<=2;attempt++){
 const files=await work.snapshot(dir,(await work.git(dir,'rev-parse','HEAD')).trim(),task.files);
 const response=await call(task.owner,'Implement the task. Return {files:[{path:string,content:string}]} with COMPLETE replacement text for changed files only. Preserve unrelated code.',{request,decision:plan.decision,task,files,feedback});
 const sha=await work.writeFiles(dir,task.files,response.files);
 const diff=await work.git(dir,'diff',waveBase,sha,'--',...task.files);this.event(id,'patch',{task:task.id,attempt,author:task.owner,sha,base:waveBase,diff});
 let tests;try{tests={passed:true,output:await this.test(dir,cfg,task.files)};}catch(e){tests={passed:false,output:e.message};}
 this.event(id,'tests',{task:task.id,sha,...tests});
 const review=await call(reviewer,'Review this patch against the request and task. Return {approved:boolean,findings:[string]}. Explain blockers with file references.',{request,task,diff,tests});
 if(typeof review.approved!=='boolean'||!Array.isArray(review.findings))throw Error('Invalid peer review.');
 this.event(id,'review',{task:task.id,reviewer,sha,...review});
 if(tests.passed&&review.approved)return sha;feedback={tests,review};
 }
 throw Error('Task '+task.id+' remains blocked after revision.');
 }));
 for(let i=0;i<commits.length;i++){if(commits[i])await work.git(integration,'cherry-pick',waveBase+'..'+commits[i]);done.add(ready[i].id);}
 }
 signal.throwIfAborted();const output=await this.test(integration,cfg);
 const sha=(await work.git(integration,'rev-parse','HEAD')).trim();const diff=await work.git(integration,'diff',base,sha);
 this.event(id,'integration',{sha,base,output,diff});this.state(id,'ready',sha);
 }
 async reviewCombined(id,dir,base,cfg,task,signal){
   if((await work.git(dir,'status','--porcelain')).trim())throw Error('The integration checkout has local changes.');
   const sha=(await work.git(dir,'rev-parse','HEAD')).trim();
   const diff=await work.git(dir,'diff',base,sha);
   const output=await this.test(dir,cfg);
   this.event(id,'tests',{task:task.id,sha,passed:true,output});
   const seat=cfg.seats[task.owner];
   const review=await this.ask(seat,'Read-only code review. Verify the supplied diff and test evidence against the task. Return {approved:boolean,findings:[string]}.',{request:cfg.request,task,sha,diff,output},this.keys,signal,await nativeReasoning(seat,signal));
   if(typeof review.approved!=='boolean'||!Array.isArray(review.findings))throw Error('Invalid review response.');
   this.event(id,'review',{...review,task:task.id,reviewer:task.owner,sha});
   if(!review.approved)throw Error('Reviewer requested changes to the combined revision.');
   if((await work.git(dir,'rev-parse','HEAD')).trim()!==sha||(await work.git(dir,'status','--porcelain')).trim())throw Error('Integration checkout changed during review.');
   return {sha,base,diff,output};
 }
 async resumeReview(id){
   const r=this.read(id), tasks=r.events.find(e=>e.kind==='decision')?.data.tasks||[];
   const edits=tasks.filter(t=>!reviewOnly(t)), reviews=tasks.filter(reviewOnly);
   if(r.state!=='blocked'||edits.length!==1||reviews.length!==1)throw Error('Recovery requires a blocked implementation and peer-review pair.');
   const [edit]=edits,[review]=reviews;
   if(review.depends.length!==1||review.depends[0]!==edit.id||review.owner===edit.owner)throw Error('Invalid peer-review dependency.');
   const patch=r.events.filter(e=>e.kind==='patch'&&e.data.task===edit.id).at(-1)?.data;
   const evidence=kind=>r.events.filter(e=>e.kind===kind&&e.data.task===edit.id&&e.data.sha===patch?.sha).at(-1)?.data;
   if(!patch||patch.author!==edit.owner||!evidence('tests')?.passed||!evidence('review')?.approved||evidence('review').reviewer!==review.owner)throw Error('Missing approved and tested source patch.');
   const dir=path.join(this.storage,'worktrees',id,'combined');
   await work.git(dir,'merge-base','--is-ancestor',r.base,'HEAD');
   await work.git(dir,'diff','--exit-code',patch.sha,'HEAD');
   if(!this.db.prepare("UPDATE runs SET state='running' WHERE id=? AND state='blocked'").run(id).changes)throw Error('Run was already resumed.');
   try{
     this.event(id,'resumed',{task:review.id,message:'Resuming as read-only peer review on the approved implementation.'});
     const result=await this.reviewCombined(id,dir,r.base,{...r.config,request:r.request},review,new AbortController().signal);
     this.event(id,'integration',result);this.state(id,'ready',result.sha);
   }catch(error){this.event(id,'error',{message:error.message});this.state(id,'blocked');throw error;}
 }
 async apply(id){const r=this.read(id);if(r.state!=='ready')throw Error('A passing integrated revision is required.');
 if((await work.git(r.repo,'symbolic-ref','--short','HEAD')).trim()!==r.branch||(await work.git(r.repo,'status','--porcelain')).trim()||(await work.git(r.repo,'rev-parse','HEAD')).trim()!==r.base)throw Error('The original checkout must be clean and at the recorded branch and commit.');
 await work.git(r.repo,'merge','--ff-only',r.result);this.state(id,'applied',r.result);this.event(id,'applied',{sha:r.result});
 }
}
module.exports={Council,validatePlan};


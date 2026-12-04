'use strict';
const {fork}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const warDefaults=require('./warroom').defaults;
const SCOPES={discussion:':discussion:',battle:':battle:',village:':village:'};
const defaults={seats:{judge:'ollama/qwen3:4b',a:'ollama/qwen3:4b-instruct',b:'ollama/gemma4:e2b'},image:'node:22-alpine',command:'npm test'};
let controller;
function attach(host,context,panel){
 if(!controller)controller=createController(host,context);
 controller.attach(panel);
}
function createController(host,context){
 const storage=path.join(context.globalStorageUri.fsPath,'council');fs.mkdirSync(storage,{recursive:true});
 let proc,view,next=1,selected,scope=':discussion:',repo=null,branch='';
 const calls=new Map(),config=()=>context.globalState.get('council.settings',defaults);
 const warConfig=()=>{const c=context.globalState.get('warroom.settings',{});return {...warDefaults,...c,seats:{...warDefaults.seats,...c.seats},budget:{...warDefaults.budget,...c.budget}};};
 const scopeOf=name=>name==='project'?repo:SCOPES[name]||':discussion:';
 const post=m=>view?.webview.postMessage(m);
 function call(method,args={}){
  return new Promise((resolve,reject)=>{const id=next++;calls.set(id,{resolve,reject});proc.send({id,method,args},err=>{if(err&&calls.delete(id))reject(err);});});
 }
 async function init(){
  if(proc)return;
  proc=fork(path.join(__dirname,'service.cjs'),[storage],{execPath:process.execPath,execArgv:[],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  proc.on('message',m=>{if(m.event){void refresh().catch(notice);return;}const p=calls.get(m.id);if(p){calls.delete(m.id);m.error?p.reject(Error(m.error)):p.resolve(m.value);}});
  proc.on('exit',()=>{proc=undefined;for(const p of calls.values())p.reject(Error('Council service stopped. Reopen Workspace Home.'));calls.clear();});
  for(const provider of ['openai','anthropic','google','coc']){const key=await context.secrets.get('council.'+provider);if(key)await call('key',{provider,key});}
 }
 function notice(e){view?.webview.postMessage({type:'councilError',text:e.message});}
 let refreshVersion=0;
 let navigationVersion=0;
 async function refresh(){
  if(!view||!proc)return;
  const version=++refreshVersion;
  const otherRepos=[repo,...Object.values(SCOPES)].filter(r=>r&&r!==scope);
  const data=await call('state',{repo:scope,id:selected,otherRepos});
  if(version===refreshVersion)post({type:'councilState',...data,config:config(),warConfig:warConfig(),repo,scope,branch});
 }
 async function act(m){
  await init();
  if(m.action==='ready'){
   const folder=host.workspace.workspaceFolders?.[0];
   repo=folder&&host.workspace.isTrusted?await call('repo',{path:folder.uri.fsPath}).catch(error=>{
    if(!/not a git repository/i.test(error.message))notice(error);
    return null;
   }):null;
   branch=repo?await call('branch',{repo}).catch(()=>''):'';
   scope=':battle:';selected=null;
   const last=context.workspaceState.get('council.selection');
   if(last?.repo===repo && (Object.values(SCOPES).includes(last.scope)||(repo&&last.scope===repo)))scope=last.scope;
   const {runs}=await call('state',{repo:scope});
   if(last?.repo===repo && last.scope===scope)selected=runs.find(run=>run.id===last.id)?.id;
   else if(repo)selected=runs[0]?.id;
  }
  if(m.action==='review'){
   const request=m.value?.request;
   const id=m.value?.source==='task'?selected:null;
   const target=id?scope:repo;
   try{
    if(!target || (!id&&!host.workspace.isTrusted))throw Error('Open a trusted Git project to review its changes.');
    if(m.value?.source==='task' && !id)throw Error('Select a task to review its changes.');
    const result=await call('review',{repo:target,id});
    view?.webview.postMessage({type:'councilReview',request,result});
   }catch(error){view?.webview.postMessage({type:'councilReview',request,error:error.message});}
   return;
  }
  if(m.action==='scope'){navigationVersion++;scope=scopeOf(m.value)||':discussion:';selected=null;}
  if(m.action==='select'){
   const version=++navigationVersion;
   const id=typeof m.value==='string'?m.value:m.value?.id;
   const target=typeof m.value==='string'?scope:scopeOf(m.value?.scope);
   if(id&&target&&(await call('state',{repo:target})).runs.some(r=>r.id===id)&&version===navigationVersion){scope=target;selected=id;}
  }
  if(m.action==='configure'){
   const cfg=structuredClone(config());
   for(const role of ['judge','a','b']){const value=await host.window.showInputBox({title:'Council model for '+role,value:cfg.seats[role],validateInput:s=>/^(ollama|openai|anthropic|google)\/\S+$/.test(s)?undefined:'Use provider/model.'});if(!value)return;cfg.seats[role]=value;}
   await context.globalState.update('council.settings',cfg);
  }
  if(m.action==='sandbox'){const cfg=structuredClone(config());for(const [key,title] of [['image','Cached Docker image'],['command','Test command inside the sandbox']]){const value=await host.window.showInputBox({title,value:cfg[key]});if(!value?.trim())return;cfg[key]=value.trim();}await context.globalState.update('council.settings',cfg);}
  if(m.action==='credentials'){const provider=await host.window.showQuickPick(['openai','anthropic','google','coc'],{title:'Provider credential (coc = Clash of Clans API token)'});if(!provider)return;const key=await host.window.showInputBox({password:true,title:'Save '+provider+' API key',ignoreFocusOut:true});if(!key?.trim())return;await context.secrets.store('council.'+provider,key.trim());await call('key',{provider,key:key.trim()});}
  if(m.action==='test'){await call('test',{seat:config().seats.judge});view?.webview.postMessage({type:'councilInfo',text:'Judge connection verified.'});return;}
  if(m.action==='warSettings'){const v=m.value||{};const cur=warConfig();
   const seats={...cur.seats};for(const [role,seat] of Object.entries(v.seats||{}))if(/^(ollama|openai|anthropic|google)\/\S+$/.test(seat))seats[role]=seat;
   await context.globalState.update('warroom.settings',{seats,critics:Math.min(3,Math.max(1,Number(v.critics)||1)),reviewer:v.reviewer!==false,rounds:Math.min(3,Math.max(1,Number(v.rounds)||2)),
     reasoning:v.reasoning==='high'?'high':'standard',budget:{maxCalls:Math.min(200,Math.max(4,Number(v.budget?.maxCalls)||24)),maxTokens:Math.min(5e6,Math.max(10000,Number(v.budget?.maxTokens)||150000))}});
   post({type:'councilInfo',text:'War Room settings saved.'});}
  if(m.action==='warMemory'){post({type:'warMemory',memory:await call('warMemory')});return;}
  if(m.action==='warRemember'){post({type:'warMemory',memory:await call('warRemember',m.value)});return;}
  if(m.action==='warPlayer'){const player=await call('warPlayer',{tag:m.value});post({type:'warMemory',memory:await call('warMemory')});post({type:'councilInfo',text:'Loaded '+player.name+' (TH'+player.townHall+').'});return;}
  if(m.action==='warAsset'){const a=await call('warAsset',{id:m.value.id,idx:m.value.idx});post({type:'warAsset',id:m.value.id,idx:m.value.idx,asset:a});return;}
  if(['warPause','warResume','warStop','warOverride'].includes(m.action)&&selected){await call(m.action,{id:selected,text:m.value});}
  if(m.action==='warOutcome'&&selected){post({type:'warMemory',memory:await call('warOutcome',{id:selected,...m.value})});}
  if(m.action==='warCallout'&&selected){post({type:'councilInfo',text:'Asking the Tactician for a callout…'});const c=await call('warCallout',{id:selected,frame:m.value?.frame,note:m.value?.note});post({type:'councilInfo',text:'Callout: '+c.call});}
  if(m.action==='start'&&(scope===':battle:'||scope===':village:')){
   const v=typeof m.value==='string'?{request:m.value}:m.value||{};const request=String(v.request||'').trim();if(!request)throw Error('Describe what the War Room should decide.');
   const cfg=warConfig(),version=navigationVersion,kind=scope.slice(1,-1);
   if(Object.values(cfg.seats).some(s=>!s.startsWith('ollama/'))&&!await host.window.showWarningMessage('Share this request, screenshots and village data with the configured hosted models?',{modal:true},'Start War Room'))return;
   const started=await call('warStart',{kind,request,attachments:v.attachments||{},config:cfg});
   if(version===navigationVersion)selected=started;
   post({type:'councilStarted',request});
  }
  else if(m.action==='start'){const request=String(typeof m.value==='string'?m.value:m.value?.request||'').trim();if(!request)throw Error('Describe the problem first.');const cfg=config();let files=[];
   const target=scope, version=navigationVersion;
   if(target!==':discussion:'){if(!host.workspace.isTrusted)throw Error('Trust the workspace to run coding tasks.');files=await host.window.showQuickPick(await call('files',{repo:target}),{canPickMany:true,title:'Select committed source files to share and edit'});if(!files?.length)return;}
   if(Object.values(cfg.seats).some(s=>!s.startsWith('ollama/'))&&!await host.window.showWarningMessage('Share this request and selected code with the configured hosted models?',{modal:true},'Start council'))return;
   if(version!==navigationVersion)return;
   const started=await call('start',{repo:target,request,files,config:cfg});
   if(version===navigationVersion)selected=started;
   view?.webview.postMessage({type:'councilStarted',request});
  }
  if(m.action==='apply'&&selected&&repo===scope&&host.workspace.isTrusted){const id=selected;if(await host.window.showWarningMessage('Apply the reviewed and tested revision to the current branch?',{modal:true},'Apply revision'))await call('apply',{id});}
  if(m.action==='report'&&selected){const {run}=await call('state',{repo:scope,id:selected});const content=['# Council decision report',run.request,...run.events.map(e=>'## '+e.kind+'\n\n'+JSON.stringify(e.data,null,2))].join('\n\n');await host.window.showTextDocument(await host.workspace.openTextDocument({language:'markdown',content}));}
  if(['select','scope','start'].includes(m.action))await context.workspaceState.update('council.selection',{repo,scope,id:selected||null});
  await refresh();
 }
 context.subscriptions.push({dispose:()=>proc?.kill()});
 return {attach(panel){view=panel;panel.onDidDispose(()=>{if(view===panel)view=null;});panel.webview.onDidReceiveMessage(m=>{
  if(m.type!=='council')return;
  return act(m).catch(notice).finally(()=>{
   if(m.action==='start'&&view===panel)panel.webview.postMessage({type:'councilStartFinished'});
  });
 });}};
}
module.exports={attach};


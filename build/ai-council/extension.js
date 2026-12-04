'use strict';
const v=require('vscode'),fs=require('node:fs/promises'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {Council}=require('./council'),{git}=require('./workspace'),{ask,splitSeat}=require('./providers');
const {serve}=require('./server');
async function activate(ctx){
 await fs.mkdir(ctx.globalStorageUri.fsPath,{recursive:true});let panel,current,repo,engine,service;
 const keys=p=>ctx.secrets.get('council.'+p);
 const config=()=>{const c=v.workspace.getConfiguration('aiCouncil');return {seats:c.get('seats'),image:c.get('testImage'),command:c.get('testCommand')};};
 const refresh=()=>{if(panel&&engine)panel.webview.postMessage({type:'state',runs:repo?engine.list(repo):[],run:current?engine.read(current):null,settings:config()});};
 engine=new Council(ctx.globalStorageUri.fsPath,keys,refresh);
 const fail=e=>{void v.window.showErrorMessage('AI Council: '+e.message);};
 async function open(){
 if(!v.workspace.isTrusted)throw Error('Trust this workspace to run Council.');
 const folders=v.workspace.workspaceFolders||[];
 repo=folders.length===1?await git(folders[0].uri.fsPath,'rev-parse','--show-toplevel').then(s=>s.trim(),()=>undefined):undefined;
 if(repo&&!service)service=await serve(engine,()=>repo,config);
 if(current&&engine.read(current).repo!==repo)current=undefined;
 if(panel){panel.reveal();refresh();return;}
 panel=v.window.createWebviewPanel('aiCouncil','AI Council',v.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
 panel.onDidDispose(()=>{panel=null;});
 const nonce=randomBytes(18).toString('base64');
 const html=await fs.readFile(path.join(__dirname,'panel.html'),'utf8');
 panel.webview.html=html.replaceAll('__NONCE__',nonce);
 panel.webview.onDidReceiveMessage(async m=>{try{
 if(m.action==='ready')refresh();
 if(m.action==='select'&&engine.list(repo).some(r=>r.id===m.id)){current=m.id;refresh();}
 if(m.action==='key'){const provider=await v.window.showQuickPick(['openai','anthropic','google'],{title:'Choose the provider for this key'});if(!provider)return;const key=await v.window.showInputBox({password:true,title:'Save '+provider+' API key in IDE SecretStorage',ignoreFocusOut:true});if(key?.trim())await ctx.secrets.store('council.'+provider,key.trim());}
 if(m.action==='seats'){const c=v.workspace.getConfiguration('aiCouncil'),seats={...config().seats};for(const role of ['judge','a','b']){const value=await v.window.showInputBox({title:'Choose '+role+' provider/model',value:seats[role],prompt:'Example: ollama/qwen3:4b-instruct',validateInput:x=>{try{splitSeat(x);}catch(e){return e.message;}}});if(!value)return;seats[role]=value;}await c.update('seats',seats,v.ConfigurationTarget.Global);refresh();}
 if(m.action==='test'){const model=config().seats.judge;const result=await ask(model,'Reply with {"status":"connected"}.',{request:'Connection check'},keys);v.window.showInformationMessage(model+' replied: '+JSON.stringify(result).slice(0,200));}
 if(m.action==='start'){
 if(!repo)throw Error('Open a folder containing a Git repository with a commit, then start your request.');
 const request=String(m.request||'').trim();if(!request)throw Error('Enter a feature request.');
 const tracked=(await git(repo,'ls-files','-z')).split('\0').filter(x=>x&&x.split('/').every(p=>!p.startsWith('.')));
 const files=await v.window.showQuickPick(tracked,{canPickMany:true,title:'Choose tracked files to share with the council and permit it to edit'});if(!files?.length)return;
 const cfg=config();const go=await v.window.showWarningMessage('Share '+files.length+' selected file(s) with '+[...new Set(Object.values(cfg.seats))].join(', ')+' and run sandbox tests using '+cfg.image+'?',{modal:true},'Start council');if(!go)return;
 current=await engine.create(repo,request,files,cfg);refresh();}
 if(m.action==='apply'&&current){const id=current;if(await v.window.showWarningMessage('Apply the tested commit to the current branch?',{modal:true},'Apply commit'))await engine.apply(id);}
 if(m.action==='report'&&current){const r=engine.read(current);const report=['# AI Council decision report',r.request,'State: '+r.state,...r.events.map(e=>'## '+e.kind+'\n\n'+JSON.stringify(e.data,null,2))].join('\n\n');await v.window.showTextDocument(await v.workspace.openTextDocument({language:'markdown',content:report}));}
 if(m.action==='api'){if(!service||!repo)throw Error('Open a Git workspace to use its run API.');await v.env.clipboard.writeText(service.url+' '+service.token);v.window.showInformationMessage('Local API URL and bearer token copied.');}
 }catch(e){fail(e);} });
 }
 ctx.subscriptions.push(v.commands.registerCommand('aiCouncil.open',()=>open().catch(fail)),{dispose:()=>{service?.close();for(const ctl of engine.active.values())ctl.abort();}});
 const status=v.window.createStatusBarItem(v.StatusBarAlignment.Left,50);
 status.text='$(comment-discussion) AI Council';status.tooltip='Open the AI Council workbench';status.command='aiCouncil.open';status.show();ctx.subscriptions.push(status);
}
module.exports={activate};

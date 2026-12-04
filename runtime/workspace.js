'use strict';
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const {exec,execFile}=require('node:child_process'), {promisify}=require('node:util'), {randomUUID}=require('node:crypto');
const run=promisify(execFile);
async function cmd(bin,args,cwd,options={}) {
  try{return (await run(bin,args,{cwd,windowsHide:true,timeout:120000,maxBuffer:4*1024*1024,...options})).stdout;}
  catch(e){throw Error((e.stderr||e.stdout||e.message).toString().slice(-4000));}
}
function git(dir,...args){
 const env={...process.env};
 // Electron on Windows can drop an intentionally empty inherited Git value.
 for(const key of Object.keys(env)){
   const index=key.match(/^GIT_CONFIG_KEY_(\d+)$/i)?.[1];
   if(index!==undefined && Number(index)<Number(env.GIT_CONFIG_COUNT))env['GIT_CONFIG_VALUE_'+index]??='';
 }
 return cmd('git',['-c','core.hooksPath='+os.devNull,'-c','commit.gpgsign=false','-c','user.name=AI Council','-c','user.email=council@localhost',...args],dir,{env});
}
function validFile(name){
 if(typeof name!=='string'||name.length>240||name.split('/').some(n=>!n||n==='.'||n==='..'||n.startsWith('.')||/[\\:\x00-\x1f*?"<>|]/.test(n)||/[ .]$/.test(n)||/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(n)))throw Error('Unsupported file path: '+name);
 return name;
}
async function snapshot(repo,base,files){
 const result={}; let total=0;
 for(const name of files){validFile(name);
   const entry=await git(repo,'ls-tree',base,'--',name);
   if(!/^100(644|755) blob /.test(entry))throw Error('Select tracked regular files: '+name);
   const data=await git(repo,'show',base+':'+name);
   total+=Buffer.byteLength(data);if(total>48000||data.includes('\0'))throw Error('Choose a smaller set of text files (48 KB maximum).');
   result[name]=data;
 }
 return result;
}
async function writeFiles(dir,scope,edits){
 if(!Array.isArray(edits)||!edits.length)throw Error('Worker produced no edits.');
 const seen=new Set();
 for(const edit of edits){const name=validFile(edit.path);
 if(!scope.includes(name)||seen.has(name)||typeof edit.content!=='string'||Buffer.byteLength(edit.content)>150000)throw Error('Invalid or out-of-scope edit: '+name);
 seen.add(name);
 let part=dir;for(const segment of name.split('/')){part=path.join(part,segment);const st=await fs.lstat(part).catch(e=>{if(e.code!=='ENOENT')throw e;});if(st?.isSymbolicLink())throw Error('Cannot edit a linked path.');}
 await fs.mkdir(path.dirname(part),{recursive:true});await fs.writeFile(part,edit.content);
 }
 await git(dir,'add','--',...seen);await git(dir,'commit','-m','AI Council task');return (await git(dir,'rev-parse','HEAD')).trim();
}
async function sandbox(dir,config,files=[]){
 if(config.testAccess==='unrestricted'){
  const {stdout,stderr}=await promisify(exec)(config.command,{
   cwd:dir,windowsHide:true,timeout:120000,maxBuffer:4*1024*1024,
   env:{...process.env,AC_COUNCIL_FILES:JSON.stringify(files)}
  });
  return (stdout+stderr).slice(-8000)||'Passed';
 }
 const name='ac-test-'+randomUUID();
 if(!/^[A-Za-z0-9][A-Za-z0-9./_:@-]*$/.test(config.image)||!config.command?.trim())throw Error('Configure a local Docker image and test command.');
 let started=false;
 try{
 await cmd('docker',['create','--pull','never','--name',name,'--network','none','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','1g','--pids-limit','128','--cpus','1','-e','AC_COUNCIL_FILES='+JSON.stringify(files),'-w','/work',config.image,'sh','-c',config.command],dir);
 started=true;
 // Copy the worktree into the container. The container has no host volume or socket.
 await cmd('docker',['cp',dir+path.sep+'.',name+':/work'],dir);
 const output=await cmd('docker',['start','-a',name],dir);
 const code=(await cmd('docker',['inspect','-f','{{.State.ExitCode}}',name],dir)).trim();
 if(code!=='0')throw Error('Tests exited '+code+'\n'+output.slice(-4000));
 return output.slice(-8000)||'Passed';
 }finally{if(started)await cmd('docker',['rm','-f',name],dir).catch(()=>{});}
}
module.exports={git,validFile,snapshot,writeFiles,sandbox};


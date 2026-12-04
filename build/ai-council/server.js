'use strict';
const http=require('node:http'),{randomBytes}=require('node:crypto');
async function serve(engine,repository,config){
 const token=randomBytes(32).toString('hex');
 const server=http.createServer(async(req,res)=>{
 const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 try{
 if(req.headers.origin||req.headers.authorization!=='Bearer '+token)return reply(403,{error:'Local bearer credential required'});
 const url=new URL(req.url,'http://localhost'),parts=url.pathname.split('/').filter(Boolean);
 if(parts[0]!=='v1')return reply(404,{error:'Unknown route'});
 const repo=repository();
 if(req.method==='GET'&&url.pathname==='/v1/seats')return reply(200,config().seats);
 if(parts[1]!=='runs')return reply(404,{error:'Unknown route'});
 if(parts.length===2&&req.method==='GET')return reply(200,engine.list(repo));
 if(parts.length===2&&req.method==='POST'){
 let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536)return reply(413,{error:'Request too large'});chunks.push(chunk);}
 const data=JSON.parse(Buffer.concat(chunks));if(!Array.isArray(data.files)||typeof data.request!=='string')return reply(422,{error:'Expected request and files[]'});
 const id=await engine.create(repo,data.request,data.files,config());return reply(202,{id});}
 if(req.method!=='GET'||!engine.list(repo).some(r=>r.id===parts[2]))return reply(404,{error:'Unknown run or method'});
 const run=engine.read(parts[2]),resource=parts[3];
 if(!resource)return reply(200,{id:run.id,request:run.request,state:run.state,base:run.base,result:run.result});
 if(resource==='events'){
 const cursor=Number(req.headers['last-event-id']||0);if(!Number.isSafeInteger(cursor)||cursor<0)return reply(422,{error:'Invalid event ID'});
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.flushHeaders();let last=cursor;
 function flush(){const r=engine.read(run.id);for(const e of r.events.filter(x=>x.seq>last)){res.write('id: '+e.seq+'\ndata: '+JSON.stringify(e)+'\n\n');last=e.seq;}if(r.state!=='running'){res.end();return true;}}
 if(flush())return;const timer=setInterval(flush,750);res.on('close',()=>clearInterval(timer));return;}
 const kinds={debate:['proposal','critique','revision'],decisions:['decision'],tasks:['task'],attempts:['patch','tests'],reviews:['review'],integrations:['integration','applied'],trace:null};
 if(!Object.hasOwn(kinds,resource))return reply(404,{error:'Unknown route'});
 const rows=kinds[resource]?run.events.filter(e=>kinds[resource].includes(e.kind)):run.events;return reply(200,rows);
 }catch(e){if(!res.headersSent)reply(422,{error:e.message});else res.end();}
 });
 await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
 return {url:'http://127.0.0.1:'+server.address().port+'/v1',token,close:()=>{server.close();server.closeAllConnections();}};
}
module.exports={serve};

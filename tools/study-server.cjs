// Loopback-only study launcher. Only two fixed, read-only UE endpoints are exposed.
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const host='127.0.0.1',port=8776,origin='http://'+host+':'+port;
const files=new Map(['study.html','study.css','study-model.js','study-import.js','study-scene.js','study.js'].map(f=>['/'+f,f]));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript'};
const server=http.createServer(async(req,res)=>{
  const respond=(status,type,body)=>{
    res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY'});
    res.end(body);
  };
  if(req.headers.host!==host+':'+port || (req.headers.origin&&req.headers.origin!==origin) ||
      (req.headers['sec-fetch-site']==='cross-site' && req.url.startsWith('/api/')))return respond(403,'text/plain','Forbidden');
  if(req.method!=='GET')return respond(405,'text/plain','GET only');
  const file=files.get(req.url==='/'?'/study.html':req.url);
  try{
    if(file)return respond(200,mime[path.extname(file)],await fs.readFile(path.join(__dirname,'..','Web',file)));
    if(req.url==='/api/state'||req.url==='/api/frame?camera=primary'){
      const upstream=await fetch('http://127.0.0.1:8765'+req.url,{redirect:'error',signal:AbortSignal.timeout(1800)});
      if(!upstream.ok)return respond(503,'text/plain','UE unavailable');
      for(const header of ['X-Session-Id','X-Frame-Sequence','X-Captured-At','X-Vehicle-Id','X-Camera-Id']){
        const value=upstream.headers.get(header);
        if(value)res.setHeader(header,value);
      }
      return respond(200,req.url==='/api/state'?'application/json':'image/jpeg',Buffer.from(await upstream.arrayBuffer()));
    }
    return respond(404,'text/plain','Not found');
  }catch{return respond(503,'text/plain','Unavailable');}
});
function open(){
  console.log('SwarmCC Lab  '+origin+'/study.html');
  if(process.argv.includes('--open'))spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/study.html'],{windowsHide:true});
}
if(require.main===module){
  server.on('error',async error=>{
    if(error.code==='EADDRINUSE'){
      try{
        const response=await fetch(origin+'/study.html',{redirect:'error',signal:AbortSignal.timeout(1500)});
        if((await response.text())===await fs.readFile(path.join(__dirname,'..','Web/study.html'),'utf8'))return open();
      }catch{}
    }
    console.error('Could not start Lab',error.code);process.exitCode=1;
  });
  server.listen(port,host,()=>{open();console.log('Keep this window open. Press Ctrl+C to stop.');});
}
module.exports=server;

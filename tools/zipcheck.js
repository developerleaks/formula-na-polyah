// Serves an extracted itch.io ZIP over http inside an iframe (as itch does) and plays level 1.1.
const http=require('http'),fs=require('fs'),path=require('path');const {chromium}=require('playwright');
const root=process.argv[2];const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const srv=http.createServer((q,r)=>{let u=q.url.split('?')[0];if(u==='/frame'){r.setHeader('content-type','text/html');return r.end('<body style="margin:0"><iframe src="/index.html" width="1280" height="720" style="border:0"></iframe>');}
 const f=path.join(root,u==='/'?'index.html':u);if(!fs.existsSync(f)){r.statusCode=404;return r.end();}r.setHeader('content-type',mime[path.extname(f)]||'');r.end(fs.readFileSync(f));}).listen(0,async()=>{
 const port=srv.address().port,errs=[],reqs=[];const b=await chromium.launch();const p=await b.newPage({viewport:{width:1280,height:720}});
 p.on('console',m=>{if(m.type()==='error'||m.type()==='warning')errs.push(m.text())});p.on('pageerror',e=>errs.push(String(e)));
 p.on('response',r=>{reqs.push(r.status()+' '+r.url().replace('http://localhost:'+port,''))});
 await p.goto('http://localhost:'+port+'/frame');await p.waitForTimeout(1500);
 const fr=p.frames()[1];await p.mouse.click(640,360);
 for(const k of ['Enter','Enter','Enter','Enter']){await p.keyboard.press(k);await p.waitForTimeout(900);}
 await p.keyboard.down('KeyD');await p.waitForTimeout(600);await p.keyboard.up('KeyD');await p.waitForTimeout(1500);
 const st=await fr.evaluate(()=>({state:FNP.App.stateName,phase:FNP.Game&&FNP.Game.phase,audio:FNP.Audio._stats().state}));
 await p.screenshot({path:path.join(root,'..','zip-play.png')});
 console.log(JSON.stringify(st));console.log('requests:',reqs.join(' | '));console.log('errors:',errs.length?errs:'none');await b.close();srv.close();const ok=st.state!=='title'&&!errs.length;console.log(ok?'ZIPCHECK PASS: keyboard works inside an iframe':'ZIPCHECK FAIL');process.exit(ok?0:1);});

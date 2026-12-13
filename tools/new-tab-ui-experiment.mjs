import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { CdpSession, evaluate, listTargets } from "./lib/cdp.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const RUNTIME = join(ROOT, ".agent/runtime");
const PROFILE = join(RUNTIME, "new-tab-ui-profile");
const FEED_PORT = 8787;
const FIXTURE_PORT = 8788;
const REPORT = join(RUNTIME, "new-tab-ui-experiment.json");
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitFor(name, fn, timeout=12000){const end=Date.now()+timeout;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await sleep(120);}throw new Error(`Timed out: ${name}`)}
function serve(root,port){const types={".html":"text/html; charset=utf-8",".xml":"application/xml",".crx":"application/x-chrome-extension"};const server=createServer((req,res)=>{const pathname=new URL(req.url,`http://127.0.0.1:${port}`).pathname;const path=resolve(root,`.${pathname}`);if(!path.startsWith(resolve(root)))return res.writeHead(403).end();try{const body=readFileSync(path);res.writeHead(200,{"content-type":types[extname(path)]??"application/octet-stream"});res.end(body);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});return new Promise((ok,bad)=>{server.once("error",bad);server.listen(port,"127.0.0.1",()=>ok(server));});}
async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,"127.0.0.1",r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
function freeDisplay(){for(let n=140;n<160;n++)if(spawnSync("bash",["-lc",`test ! -e /tmp/.X11-unix/X${n}`]).status===0)return `:${n}`;throw new Error("no free display")}
async function launch(){const display=freeDisplay();const xvfb=spawn("Xvfb",[display,"-screen","0","1280x800x24","-nolisten","tcp","-ac"],{stdio:"ignore"});await sleep(250);const port=await freePort();const chrome=spawn("/usr/lib/chromium/chromium",["--no-sandbox","--disable-gpu",`--user-data-dir=${PROFILE}`,`--remote-debugging-port=${port}`,"--no-first-run","--no-default-browser-check","about:blank"],{env:{...process.env,DISPLAY:display},stdio:"ignore"});await waitFor("Chromium",async()=>{try{await listTargets(port);return true}catch{return false}},15000);return{display,xvfb,chrome,port};}
async function worker(port,id){const t=await waitFor("worker",async()=>(await listTargets(port)).find(x=>x.type==="service_worker"&&x.url.startsWith(`chrome-extension://${id}/`)),15000);const s=await new CdpSession(t.webSocketDebuggerUrl).connect();await s.send("Runtime.enable");return s;}
async function ev(s,code){return evaluate(s,`(async()=>(${code}))()`)}
async function tabs(s){return ev(s,`await chrome.tabs.query({}).then(xs=>xs.map(t=>({id:t.id,url:t.url,pendingUrl:t.pendingUrl,openerTabId:t.openerTabId,active:t.active,windowId:t.windowId,index:t.index,status:t.status})))`)}
function input(display,...args){const r=spawnSync("python3",["tools/x11_input.py","--display",display,...args.map(String)],{cwd:ROOT,encoding:"utf8",env:{...process.env,XAUTHORITY:"/dev/null"}});if(r.status!==0)throw new Error(r.stderr||r.stdout)}
async function screenshot(display,name){const path=join(RUNTIME,name);const r=spawnSync("import",["-display",display,"-window","root",path],{encoding:"utf8"});if(r.status!==0)throw new Error(r.stderr||r.stdout);return path;}
async function typeUrl(run,url){input(run.display,"combo","ctrl","l");input(run.display,"type",url);input(run.display,"key","enter")}
async function doCreate(label, run, sw, action){
  const before=await tabs(sw);const beforeIds=new Set(before.map(t=>t.id));const source=before.find(t=>t.active);
  await action();
  const after=await waitFor(`${label} new tab`,async()=>{const xs=await tabs(sw);const n=xs.find(t=>!beforeIds.has(t.id));return n?xs:null;},7000);
  const created=after.find(t=>!beforeIds.has(t.id));
  const rec={label,source,created};
  input(run.display,"combo","ctrl","w");
  await waitFor(`${label} close`,async()=>!(await tabs(sw)).some(t=>t.id===created.id),5000);
  await sleep(250);
  return rec;
}

let feed,fixtures,run,sw;const results=[];
try{
  const prep=spawnSync("bash",["tools/prepare-validation-env.sh"],{cwd:ROOT,encoding:"utf8"});if(prep.status!==0)throw new Error(prep.stderr||prep.stdout);
  const id=readFileSync(join(RUNTIME,"extension-id"),"utf8").trim();
  feed=await serve(join(RUNTIME,"extension-feed"),FEED_PORT);fixtures=await serve(join(ROOT,"fixtures"),FIXTURE_PORT);
  rmSync(PROFILE,{recursive:true,force:true});mkdirSync(PROFILE,{recursive:true});
  run=await launch();sw=await worker(run.port,id);
  await typeUrl(run,`http://127.0.0.1:${FIXTURE_PORT}/opener.html`);
  await waitFor("opener",async()=>(await tabs(sw)).find(t=>t.active&&t.url?.endsWith("/opener.html")),10000);
  results.push(await doCreate("ctrl+t",run,sw,async()=>input(run.display,"combo","ctrl","t")));
  input(run.display,"screenshot",join(RUNTIME,"new-tab-ui-before-plus.png"));
  results.push(await doCreate("tab-strip-plus",run,sw,async()=>input(run.display,"click",302,30)));
  input(run.display,"combo","alt","f");await sleep(350);
  input(run.display,"screenshot",join(RUNTIME,"new-tab-ui-menu-open.png"));
  // New Tab is the first command in Chromium's three-dot menu.
  results.push(await doCreate("menu-new-tab",run,sw,async()=>{input(run.display,"key","down");input(run.display,"key","enter");}));
  writeFileSync(REPORT,JSON.stringify({status:"PASS",chromium:"144.0.7559.96",results},null,2));
  console.log(JSON.stringify({status:"PASS",results},null,2));
}catch(error){writeFileSync(REPORT,JSON.stringify({status:"FAIL",results,error:error.stack??String(error)},null,2));console.error(error.stack??error);process.exitCode=1;}finally{
  try{sw?.close()}catch{}
  if(run){try{run.chrome.kill("SIGTERM")}catch{};try{run.xvfb.kill("SIGTERM")}catch{}}
  if(feed)await new Promise(r=>feed.close(r));if(fixtures)await new Promise(r=>fixtures.close(r));spawnSync("bash",["tools/restore-validation-env.sh"],{cwd:ROOT});
}

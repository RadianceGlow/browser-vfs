import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { CdpSession, evaluate, listTargets } from "./lib/cdp.mjs";

const ROOT=resolve(import.meta.dirname,"..");
const RUNTIME=join(ROOT,".agent/runtime");
const PROFILE=join(RUNTIME,"parent-signal-profile");
const FEED_PORT=8787, FIXTURE_PORT=8788;
const REPORT=join(RUNTIME,"parent-signal-experiment.json");
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
async function waitFor(name,fn,timeout=12000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const v=await fn();if(v)return v}catch(e){last=e}await sleep(100)}throw new Error(`Timed out: ${name}${last?`: ${last.message}`:""}`)}
function serve(root,port){const types={".html":"text/html; charset=utf-8",".xml":"application/xml",".crx":"application/x-chrome-extension"};const s=createServer((req,res)=>{const pathname=new URL(req.url,`http://127.0.0.1:${port}`).pathname;const path=resolve(root,`.${pathname}`);if(!path.startsWith(resolve(root)))return res.writeHead(403).end();try{const body=readFileSync(path);res.writeHead(200,{"content-type":types[extname(path)]??"application/octet-stream"});res.end(body)}catch{if(!res.headersSent)res.writeHead(404);res.end()}});return new Promise((ok,bad)=>{s.once("error",bad);s.listen(port,"127.0.0.1",()=>ok(s))})}
async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,"127.0.0.1",r));const p=s.address().port;await new Promise(r=>s.close(r));return p}
function freeDisplay(){for(let n=160;n<180;n++)if(spawnSync("bash",["-lc",`test ! -e /tmp/.X11-unix/X${n}`]).status===0)return `:${n}`;throw new Error("no free display")}
async function launch(){const display=freeDisplay();const xvfb=spawn("Xvfb",[display,"-screen","0","1280x800x24","-nolisten","tcp","-ac"],{stdio:"ignore"});await sleep(250);const port=await freePort();const chrome=spawn("/usr/lib/chromium/chromium",["--no-sandbox","--disable-gpu",`--user-data-dir=${PROFILE}`,`--remote-debugging-port=${port}`,"--no-first-run","--no-default-browser-check","about:blank"],{env:{...process.env,DISPLAY:display},stdio:"ignore"});await waitFor("Chromium",async()=>{try{await listTargets(port);return true}catch{return false}},15000);return{display,xvfb,chrome,port}}
async function worker(port,id){const t=await waitFor("worker",async()=>(await listTargets(port)).find(x=>x.type==="service_worker"&&x.url.startsWith(`chrome-extension://${id}/`)),15000);const s=await new CdpSession(t.webSocketDebuggerUrl).connect();await s.send("Runtime.enable");return s}
async function ev(s,code){return evaluate(s,`(async()=>(${code}))()`)}
async function tabs(s){return ev(s,`await chrome.tabs.query({}).then(xs=>xs.map(t=>({id:t.id,url:t.url,pendingUrl:t.pendingUrl,openerTabId:t.openerTabId,active:t.active,windowId:t.windowId,index:t.index,status:t.status})))`)}
async function probe(s){return ev(s,`globalThis.__browserVfsDebug.getProbeEvents()`)}
async function clearProbe(s){return ev(s,`(globalThis.__browserVfsDebug.clearProbeEvents(), true)`)}
function input(display,...args){const r=spawnSync("python3",["tools/x11_input.py","--display",display,...args.map(String)],{cwd:ROOT,encoding:"utf8",env:{...process.env,XAUTHORITY:"/dev/null"}});if(r.status!==0)throw new Error(r.stderr||r.stdout)}
async function typeUrl(run,url){input(run.display,"combo","ctrl","l");input(run.display,"type",url);input(run.display,"key","enter")}
async function ensureOpener(run,sw){await typeUrl(run,`http://127.0.0.1:${FIXTURE_PORT}/opener.html`);return waitFor("opener active",async()=>(await tabs(sw)).find(t=>t.active&&t.url?.endsWith("/opener.html")),10000)}
async function observeNewTab(label,run,sw,action){console.log(`START ${label}`);await ensureOpener(run,sw);await clearProbe(sw);await sleep(120);const before=await tabs(sw);const ids=new Set(before.map(t=>t.id));const source=before.find(t=>t.active);await action();const all=await waitFor(`${label}: new tab`,async()=>{const xs=await tabs(sw);return xs.some(t=>!ids.has(t.id))?xs:null},7000);const created=all.find(t=>!ids.has(t.id));await sleep(700);const events=(await probe(sw)).filter(e=>e.kind==="tabs.onCreated"?e.tab.id===created.id:e.details?.tabId===created.id);const result={label,source,created,events};console.log(`DONE ${label}`, JSON.stringify({created,events}));await ev(sw, `await chrome.tabs.remove(${created.id}).then(()=>true)`);await waitFor(`${label}: closed`,async()=>!(await tabs(sw)).some(t=>t.id===created.id),5000);await sleep(200);return result}

let feed,fixtures,run,sw;const results=[];
try{
 const prep=spawnSync("bash",["tools/prepare-validation-env.sh"],{cwd:ROOT,encoding:"utf8"});if(prep.status!==0)throw new Error(prep.stderr||prep.stdout);
 const id=readFileSync(join(RUNTIME,"extension-id"),"utf8").trim();
 feed=await serve(join(RUNTIME,"extension-feed"),FEED_PORT);fixtures=await serve(join(ROOT,"fixtures"),FIXTURE_PORT);
 rmSync(PROFILE,{recursive:true,force:true});mkdirSync(PROFILE,{recursive:true});
 run=await launch();sw=await worker(run.port,id);
 results.push(await observeNewTab("ordinary-ctrl-t",run,sw,async()=>input(run.display,"combo","ctrl","t")));
 results.push(await observeNewTab("ordinary-tab-strip-plus",run,sw,async()=>input(run.display,"click",302,30)));
 results.push(await observeNewTab("ordinary-menu-new-tab",run,sw,async()=>{input(run.display,"combo","alt","f");await sleep(250);input(run.display,"key","down");input(run.display,"key","enter")}));
 results.push(await observeNewTab("page-target-blank-human-enter",run,sw,async()=>{input(run.display,"key","tab");input(run.display,"key","enter")}));
 results.push(await observeNewTab("page-plain-link-ctrl-enter",run,sw,async()=>{input(run.display,"key","tab");input(run.display,"key","tab");input(run.display,"combo","ctrl","enter")}));
 results.push(await observeNewTab("browser-tab-duplicate",run,sw,async()=>{
   const source=(await tabs(sw)).find(t=>t.active);await ev(sw,`await chrome.tabs.duplicate(${source.id}).then(()=>true)`);
 }));
 writeFileSync(REPORT,JSON.stringify({status:"PASS",results},null,2));
 console.log(JSON.stringify({status:"PASS",results},null,2));
}catch(error){writeFileSync(REPORT,JSON.stringify({status:"FAIL",results,error:error.stack??String(error)},null,2));console.error(error.stack??error);process.exitCode=1}finally{
 try{sw?.close()}catch{};if(run){try{run.chrome.kill("SIGTERM")}catch{};try{run.xvfb.kill("SIGTERM")}catch{}};if(feed)await new Promise(r=>feed.close(r));if(fixtures)await new Promise(r=>fixtures.close(r));spawnSync("bash",["tools/restore-validation-env.sh"],{cwd:ROOT});
}

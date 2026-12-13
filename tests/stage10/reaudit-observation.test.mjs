// Run after build: node --test tests/stage10/reaudit-observation.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {setup} from './fixture.mjs';
import {Application} from '../../dist/application/application.js';
import {Materializer} from '../../dist/runtime/materializer.js';
import {LifecycleService} from '../../dist/lifecycle/lifecycle-service.js';
import {PresentationService} from '../../dist/observation/presentation-service.js';
import {RecoveryObservationService} from '../../dist/observation/recovery-service.js';
import {invocation} from '../../dist/cli/commands.js';
import {ROOT} from '../../dist/domain/types.js';

test('AUDIT-05: presentation observation must not stall confirmed open and unrelated user operations', {timeout:10000}, async()=>{
  const f=setup();
  const app=new Application(f.durable,f.session,new Materializer(f.durable,f.session,f.admission,new RecoveryObservationService(f.durable,f.session),new PresentationService(f.durable,f.session)),new LifecycleService(f.durable,f.session,f.admission));
  const run=async line=>(await app.dispatch({requestId:line,request:invocation(line,ROOT).request,cwd:ROOT})).result;
  assert.ok((await run('touch a')).ok);
  const attach=await run('attach a about:blank'); assert.ok(attach.ok); const id=attach.value.data.resourceId;
  const original=chrome.tabs.get; let calls=0; const entered=Promise.withResolvers(), held=Promise.withResolvers();
  chrome.tabs.get=async tabId=>{if(++calls===2){entered.resolve(tabId); await held.promise;} return original(tabId);};
  let opened=false,other=false;
  const open=run('open a').then(r=>{opened=true;return r});
  let next;
  try {
    const tabId=await entered.promise;
    // First get verified the actual binding; the second is PresentationService.refreshTab.
    assert.equal((await f.session.read()).bindings[id].chromeTabId,tabId);
    assert.ok(f.tabs.has(tabId));
    next=run('touch survivor').then(r=>{other=true;return r});
    await sleep(5200);
    const observed={opened,other,confirmedBinding:tabId,heldPresentation:true,tabGetCalls:calls};
    console.log('AUDIT-05 observed',JSON.stringify(observed));
    assert.ok(opened&&other,'presentation refresh holds the completed materialization and shared queue beyond normal runtime verification bound');
  } finally {
    held.resolve(); chrome.tabs.get=original;
    const result=await open; assert.ok(result.ok); if(next)assert.ok((await next).ok);
  }
});

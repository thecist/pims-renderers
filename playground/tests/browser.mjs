// Optional check of the shipped examples against the real, local host registry.
// No running PIMS server, session or database is involved.
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { pinOf } from '../bindings.mjs';

const { values: opt } = parseArgs({ options: Object.fromEntries(
  ['host','fingerprint','types','html','channel'].map(k => [k,{type:'string'}])
) });
if (!opt.host || !opt.fingerprint) throw Error('Supply --host PATH and --fingerprint DIGEST.');
const root = resolve(opt.host);
const { loadTypes } = await import(pathToFileURL(join(root,'host/types/tooling.js')));
const host = await loadTypes(opt.types ?? join(root,'.pims/types'),opt.fingerprint);
const file = opt.html ? pathToFileURL(resolve(opt.html)) : new URL('../../PIMS-Type-Playground.html', import.meta.url);
const browser = await chromium.launch({ headless:true, channel:opt.channel, args:['--disable-background-networking'] });
try {
  const page = await browser.newPage({ offline:true });
  page.setDefaultTimeout(6500);
  const errors=[];
  file.hash='types';
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(file.href);
  const click = selector => page.locator(selector).first().click();
  const done = status => page.waitForSelector('#result:not(.stale) .badge.'+status);
  const action = name => click('[data-action="'+name+'"]');
  const compare = async pin => {
    const events=await page.locator('.step').evaluateAll(steps=>steps.map(node=>({
      method:node.querySelector('summary code').textContent,
      values:[...node.querySelectorAll('pre')].map(n=>JSON.parse(n.textContent))
    })));
    assert.ok(events.length);
    for (const {method,values:[args,result]} of events)
      assert.deepEqual(result,host.run(pin,method,...args),method);
    return events.length;
  };
  let count=0, selectedPin;
  await done('ok');
  await action('details');
  assert.ok((await page.locator('#modal').innerText()).includes('Verified'));
  await action('dismiss');
  const packages = await page.locator('#catalog .package').count();
  assert.equal(packages,host.receipt.packages.length);
  // Look up the full ID from package details, never dispatch by displayed name.
  for (let index=0;index<packages;index++) {
    await click('[data-package="'+index+'"]');
    await action('details');
    const manifestDigest=await page.locator('#modal .info code').nth(2).textContent();
    const item=host.receipt.packages.find(p=>p.manifestDigest===manifestDigest);
    assert.ok(item);
    selectedPin=pinOf(item);
    await action('dismiss');
    await click('[data-mode=edit]'); await done('ok');
    count+=await compare(item);
    await click('[data-mode=merge]');
    await done(item.name==='duration'?'review':'ok');
    count+=await compare(item);
    await click('[data-mode=api]'); await done('ok');
    for (const name of ['describe','validate','interpret','apply','diff','merge']) {
      await page.selectOption('#method',name);
      await done('ok');
      count+=await compare(item);
    }
  }
  await action('alias');
  await page.fill('#alias','duration');
  assert.ok(await page.locator('#save-alias').isDisabled());
  await page.fill('#alias','projectTags');
  await click('#save-alias');
  await action('bindings');
  const [download]=await Promise.all([page.waitForEvent('download'),action('download')]);
  const raw=readFileSync(await download.path());
  const bindings=await import('data:text/javascript;base64,'+raw.toString('base64'));
  assert.deepEqual(bindings.projectTags,selectedPin);
  await action('dismiss');
  await page.reload();
  await done('ok');
  assert.ok((await page.locator('#catalog').innerText()).includes('projectTags'));
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
  console.log(count+' guest calls matched the host. Export, reload and mobile layout checks passed.');
} finally {
  await browser.close();
}

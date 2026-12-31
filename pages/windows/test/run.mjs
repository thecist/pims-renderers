import { mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import electron from 'electron';

const profile=process.env.PAGES_TEST_PROFILE || mkdtempSync(join(tmpdir(),'pages-test-'));
if(!/pages-test-[a-z0-9]+$/i.test(profile)) throw Error('Use a disposable test directory.');
for(const action of process.argv.length>2 ? process.argv.slice(2) : ['write','read','login']) {
  const run=spawnSync(electron,[resolve('test/native.cjs'),action],{
    windowsHide:true,stdio:'inherit',timeout:90000,
    env:{...process.env,PAGES_TEST_PROFILE:profile}
  });
  if(run.status!==0) throw run.error || Error('Failed '+action+' ('+run.status+')');
}

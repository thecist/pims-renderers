import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { replay } from '../common/text.js';

// Exercise the actual writer before the optional editor loads. Only the transport
// and the surface receiving input events are test doubles.
const writerUrl = new URL('../common/writer.js', import.meta.url).href;
const clientUrl = 'data:text/javascript,' + encodeURIComponent(
  'export const client = () => ({api:globalThis.fixtureApi, identity:true})'
);
const disabled = 'data:text/javascript,throw%20Error("Editor%20unavailable")';
const hooks = registerHooks({ resolve(name, context, next) {
  if (context.parentURL === writerUrl) {
    if (name === './client.js') return { url:clientUrl, shortCircuit:true };
    if (name === '/common/editor.js') return { url:disabled, shortCircuit:true };
  }
  return next(name, context);
}});
const { writer } = await import(writerUrl);
test.after(() => hooks.deregister());

function element(tag) {
  return { tag, children: [], append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, setAttribute() {}, focus() {}, remove() {} };
}

const examples = [
  ['remove first', 'aaa', 0, 1, '', {kind:'delete',start:0,end:1}],
  ['remove middle', 'aaa', 1, 2, '', {kind:'delete',start:1,end:2}],
  ['remove last', 'aaa', 2, 3, '', {kind:'delete',start:2,end:3}],
  ['replace selection', '🌿 Lee', 3, 6, 'Li', {kind:'replace',start:2,end:5,text:'Li'}],
  ['insert at first gap', 'aaa', 0, 0, 'a', {kind:'insert',at:0,text:'a'}],
  ['code points', '🌿 Lee', 3, 6, 'Sam', {kind:'replace',start:2,end:5,text:'Sam'}]
];

{
  const pages = true;
  const name = 'Pages';
  for (const [label, before, from, to, insert, expected] of examples) {
    test('RENDER-04 ' + name + ' startup preserves ' + label + ' through submission', async t => {
      const panel = element('section'), sent = [], errors = [];
      const api = async (path, method='GET', body) => {
        if (method === 'GET') return {version:1, state:{present:true,value:before}};
        assert.equal(method, 'POST');
        assert.equal(path, '/cell/proposals');
        sent.push(structuredClone(body));
        return {decision:null};
      };
      const overrides = {
        fixtureApi:api, addEventListener(){},
        document:{addEventListener(){}, createElement:element, getElementById(){return panel;}}
      };
      for (const [key, value] of Object.entries(overrides)) {
        const prev = Object.getOwnPropertyDescriptor(globalThis,key);
        Object.defineProperty(globalThis,key,{value,configurable:true});
        t.after(() => prev ? Object.defineProperty(globalThis,key,prev) : Reflect.deleteProperty(globalThis,key));
      }
      const app = writer({pages,render(){},changed(){},notice(msg,isError){if(isError) errors.push(msg);}});
      await app.open({id:'1',path:'/cell',access:'write',field:{id:'body',typeRef:{settings:{}}}},false);
      const input = panel.children[0];
      assert.equal(input.tag, 'textarea');
      input.selectionStart = from;
      input.selectionEnd = to;
      input.onbeforeinput({inputType: insert ? 'insertText' : 'deleteContentForward',data:insert||null});
      input.value = before.slice(0,from) + insert + before.slice(to);
      input.oninput();
      assert.equal(sent.length, 0);
      await app.save();
      assert.deepEqual(errors, []);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].baseVersion, 1);
      assert.deepEqual(sent[0].inputs, [expected]);
      assert.equal(replay(before, sent[0].inputs), input.value);
    });
  }
}

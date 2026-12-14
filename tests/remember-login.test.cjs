const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { webcrypto } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const key = 'dell7560-wol-remote-login-v1';
const configKey = 'dell7560-cloud-config-v2';
const sessionKey = 'dell7560-mqtt-session-v2';
const sessionConfig = 'wol-remote-session-config-v3';
const cfg = { host: 'broker.example.invalid', user: 'test-user', topic: 'test/device', password: 'test-only-password' };
class Storage {
  constructor() { this.data = new Map(); }
  getItem(k) { return this.data.get(k) ?? null; }
  setItem(k,v) { this.data.set(k,String(v)); }
  removeItem(k) { this.data.delete(k); }
}
function tab(local = new Storage(), session = new Storage()) {
  const fields = new Map();
  const get = id => {
    if (!fields.has(id)) fields.set(id,{value:'',checked:false,close(){}});
    return fields.get(id);
  };
  const clients = [];
  const ctx = vm.createContext({
    localStorage:local,sessionStorage:session,crypto:webcrypto,
    document:{readyState:'loading',addEventListener(){},getElementById:get},
    mqtt:{connect(url,opts){
      const c = new EventEmitter();
      c.opts=opts;c.end=()=>{c.ended=true};c.subscribe=()=>{};
      clients.push(c);return c;
    }}
  });
  const instrumented = app.replace(/\}\)\(\);\s*$/, 
    "updateState=()=>{};renderBuzzer=()=>{};log=()=>{};openSettings=()=>{globalThis.prompted=true};globalThis.api={loadConfig,saveConfig,connect,forgetLogin};})();");
  assert.notEqual(instrumented,app);
  vm.runInContext(instrumented,ctx);
  return {local,session,get,clients,ctx,api:ctx.api,fill(c=cfg,remember=false){
    for(const k of ['host','user','topic'])get(k).value=c[k];
    get('pass').value=c.password;get('remember').checked=true;get('rememberLogin').checked=remember;
  }};
}
let count = 0;
function test(name,fn){fn();count++;console.log('PASS',name);}
test('fresh browser requires credentials',()=>{const t=tab();assert.equal(t.api.loadConfig(),false);assert.equal(t.get('rememberLogin').checked,false);});
test('no password saved before successful authentication',()=>{const t=tab();t.fill(cfg,true);t.api.connect();assert.equal(t.local.getItem(key),null);assert.equal(t.session.getItem(sessionKey),null);});
test('opt-in survives new tab and auto-connects with exact credentials',()=>{const t=tab();t.fill(cfg,true);t.api.connect();t.clients[0].emit('connect');const next=tab(t.local);assert.equal(next.api.loadConfig(),true);assert.equal(next.get('rememberLogin').checked,true);next.api.connect();assert.equal(next.clients[0].opts.password,cfg.password);});
test('different browser profile remains unauthenticated',()=>{const t=tab();t.api.saveConfig(cfg,true,true);assert.equal(tab().api.loadConfig(),false);});
test('without opt-in, same tab reload works but new tab asks password',()=>{const t=tab();t.fill();t.api.connect();t.clients[0].emit('connect');assert.equal(t.local.getItem(key),null);assert.equal(tab(t.local,t.session).api.loadConfig(),true);assert.equal(tab(t.local).api.loadConfig(),false);});
test('legacy passwords deleted and never auto-restored',()=>{const t=tab();t.local.setItem(configKey,JSON.stringify(cfg));t.local.setItem('dell7560-cloud-config-v1',JSON.stringify(cfg));assert.equal(t.api.loadConfig(),false);assert.equal(JSON.parse(t.local.getItem(configKey)).password,undefined);assert.equal(JSON.parse(t.local.getItem('dell7560-cloud-config-v1')).password,undefined);});
test('credential not reused for different broker/account/topic',()=>{const t=tab();t.api.saveConfig(cfg,true,true);t.local.setItem(configKey,JSON.stringify({...cfg,host:'other.example.invalid',password:undefined}));const n=tab(t.local);assert.equal(n.api.loadConfig(),false);assert.equal(n.get('pass').value,'');});
test('forget clears password, disconnects, prompts and prevents next-tab auto-login',()=>{const t=tab();t.fill(cfg,true);t.api.connect();const c=t.clients[0];c.emit('connect');t.api.forgetLogin();assert.equal(c.ended,true);assert.equal(t.ctx.prompted,true);assert.equal(t.get('pass').value,'');assert.equal(t.session.getItem(sessionKey),null);assert.equal(t.local.getItem(key),null);assert.equal(tab(t.local).api.loadConfig(),false);c.emit('connect');assert.equal(t.local.getItem(key),null);});
test('MQTT v5 bad password removes credential and stops reconnecting',()=>{const t=tab();t.fill(cfg,true);t.api.connect();const c=t.clients[0];c.emit('connect');c.emit('error',{code:134});assert.equal(c.ended,true);assert.equal(t.local.getItem(key),null);assert.equal(t.session.getItem(sessionKey),null);assert.equal(t.ctx.prompted,true);});
test('MQTT v5 not authorized also stops reconnecting',()=>{const t=tab();t.fill(cfg,true);t.api.connect();const c=t.clients[0];c.emit('error',{code:135});assert.equal(c.ended,true);assert.equal(t.ctx.prompted,true);});
test('transient network error keeps trusted credential',()=>{const t=tab();t.fill(cfg,true);t.api.connect();const c=t.clients[0];c.emit('connect');c.emit('error',{code:'ECONNRESET'});assert.equal(c.ended,undefined);assert.ok(t.local.getItem(key));});
test('opting out removes old remembered login',()=>{const t=tab();t.api.saveConfig(cfg,true,true);t.fill(cfg,false);t.api.connect();t.clients[0].emit('connect');assert.equal(t.local.getItem(key),null);});
test('malformed persisted JSON fails closed',()=>{const t=tab();t.local.setItem(key,'{bad');assert.equal(t.api.loadConfig(),false);});
test('new controls exist uniquely and boot auto-connect path remains',()=>{for(const id of ['rememberLogin','forgetLogin'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);assert.ok(app.includes('if(loadConfig())connect()'));assert.ok(html.includes('app.js?v=24'));});
console.log(count+' tests passed');


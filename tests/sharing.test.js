import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { issueFixture, png } from './helpers.js';
import { Store } from '../server/store.js';
import { Sharing } from '../server/sharing.js';
import { sharePackage } from '../server/share-package.js';
const settings = {smtp:{host:'smtp.example.test',port:465,mode:'tls',from:'tester@example.test',user:'tester',password:'私有授权码'},ding:{appKey:'应用',appSecret:'私有密钥',robotCode:'机器人'},contacts:[{id:'c1',name:'合成同事',email:'peer@example.test',dingUserId:'员工1'}],groups:[{id:'g1',name:'合成群',openConversationId:'群1'}]};
test('发送配置私密、选择性附件、幂等与重启未知',async()=>{
 const {store,sid,issue,evidence,directory}=issueFixture();
 const hidden=store.addEvidence(sid,{mimeType:'image/png',base64:png,clientId:'隐藏截图'});
 store.markIssue(sid,{comment:'不应外传的其他问题',evidenceIds:[hidden.id]});
 store.addEvidence(sid,{mimeType:'video/webm',base64:Buffer.from('未选录像').toString('base64')});
 const pkg=sharePackage(store,sid,[issue.id],[]);assert.equal(pkg.files.filter(([n])=>n.startsWith('evidence/')).length,1);assert.ok(pkg.files.some(([n])=>n.includes(evidence.id)));
 assert.ok(!pkg.bytes.includes(Buffer.from('不应外传的其他问题')));assert.ok(!pkg.bytes.includes(Buffer.from('未选录像')));assert.ok(!pkg.bytes.includes(Buffer.from('claimToken')));
 let calls=0,release;const wait=new Promise(r=>release=r);
 const sharing=new Sharing(store,{deliver:async()=>{calls++;await wait;return [{step:'邮件及附件',status:'accepted'}];}});
 sharing.configure(settings);const publicConfig=sharing.settings();assert.equal(publicConfig.smtp.password,undefined);assert.equal(publicConfig.ding.appSecret,undefined);assert.equal(publicConfig.smtp.configured,true);
 assert.equal(fs.statSync(directory+'/store.json').mode&0o777,0o600);
 const input={sessionId:sid,issueIds:[issue.id],mediaIds:[],targets:[{channel:'email',id:'c1'}],note:'合成说明'};
 const preview=sharing.preview(input);assert.equal(preview.targets[0].address,'peer@example.test');
 const pending=sharing.send(preview.id);assert.equal(calls,1);
 const duplicate=await sharing.send(preview.id);assert.equal(duplicate.status,'pending');assert.equal(calls,1);
 release();assert.equal((await pending).status,'accepted');assert.equal((await sharing.send(preview.id)).status,'accepted');assert.equal(calls,1);
 const p2=sharing.preview(input);store.updateIssue(sid,issue.id,{revision:issue.revision,title:'已变化'});await assert.rejects(()=>sharing.send(p2.id),/重新预览/);
 store.change(s=>{s.sharing.history.push({id:'中断发送',status:'pending',results:[]});return true;});
 const restarted=new Sharing(new Store(directory));assert.equal(restarted.history().find(h=>h.id==='中断发送').status,'unknown');
});
test('部分失败与超时不重试、配置变化预览失效',async()=>{
 const {store,sid,issue}=issueFixture();let calls=0;
 const sharing=new Sharing(store,{deliver:async(config,target)=>{calls++;if(target.channel==='email')return [{step:'邮件',status:'accepted'}];const e=new Error('请求超时');e.uncertain=true;throw e;}});
 sharing.configure(settings);const p=sharing.preview({sessionId:sid,issueIds:[issue.id],targets:[{channel:'email',id:'c1'},{channel:'ding-user',id:'c1'},{channel:'ding-group',id:'g1'}]});
 const result=await sharing.send(p.id);assert.equal(result.status,'partial');assert.equal(result.results[1].steps[0].status,'unknown');await sharing.send(p.id);assert.equal(calls,3);
 const next=sharing.preview({sessionId:sid,issueIds:[issue.id],targets:[{channel:'email',id:'c1'}]});sharing.configure({...settings,smtp:{...settings.smtp,from:'other@example.test'}});await assert.rejects(()=>sharing.send(next.id),/重新预览/);
});

test('显式媒体与缺失截图，预览不默默省略证据',()=>{
 const {store,sid,issue,evidence}=issueFixture();
 const media=store.addEvidence(sid,{mimeType:'video/webm',base64:Buffer.from('显式媒体内容').toString('base64')});
 assert.ok(sharePackage(store,sid,[issue.id],[media.id]).bytes.includes(Buffer.from('显式媒体内容')));
 store.change(s=>{s.sessions[sid].evidence=s.sessions[sid].evidence.filter(e=>e.id!==evidence.id);return true;});
 assert.throws(()=>sharePackage(store,sid,[issue.id],[]),/证据/);
});

import { randomUUID, createHash } from 'node:crypto';
import { ensure, redactText } from './security.js';
import { sharePackage } from './share-package.js';
import { deliver } from './share-transports.js';
const short=(v,n=200)=>String(v??'').trim().slice(0,n);
const email=v=>/^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(v);
const stamp=()=>new Date().toISOString();
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export class Sharing {
  constructor(store, options={}) {
    this.store=store;this.deliver=options.deliver||deliver;this.previews=new Map();
    if(!store.state.sharing)store.change(s=>{s.sharing={config:{smtp:{},ding:{},contacts:[],groups:[]},history:[]};return true;});
    if(store.state.sharing.history.some(h=>h.status==='pending'))store.change(s=>{for(const h of s.sharing.history)if(h.status==='pending'){h.status='unknown';h.finishedAt=stamp();h.message='服务在发送中重启，结果未知，请核对后决定是否重新发送';}return true;});
  }
  settings() {
    const c=structuredClone(this.store.state.sharing.config);
    const password=Boolean(c.smtp.password),secret=Boolean(c.ding.appSecret);delete c.smtp.password;delete c.ding.appSecret;
    c.smtp.configured=Boolean(c.smtp.host&&c.smtp.from&&password);c.smtp.hasPassword=password;
    c.ding.configured=Boolean(c.ding.appKey&&c.ding.robotCode&&secret);c.ding.hasSecret=secret;return c;
  }
  configure(input) {
    const old=this.store.state.sharing.config, smtp=input.smtp||{},ding=input.ding||{};
    const c={smtp:{host:short(smtp.host),port:Number(smtp.port||465),mode:smtp.mode==='starttls'?'starttls':'tls',from:short(smtp.from),user:short(smtp.user),password:smtp.clearPassword?'':short(smtp.password,2000)||old.smtp.password||''},
      ding:{appKey:short(ding.appKey),robotCode:short(ding.robotCode),appSecret:ding.clearSecret?'':short(ding.appSecret,2000)||old.ding.appSecret||''},contacts:[],groups:[]};
    ensure(!c.smtp.host||(/^[a-zA-Z0-9.:-]+$/.test(c.smtp.host)&&Number.isInteger(c.smtp.port)&&c.smtp.port>0&&c.smtp.port<65536),'SMTP服务器或端口无效');
    ensure(!c.smtp.from||email(c.smtp.from),'发件邮箱格式无效');
    for(const type of ['contacts','groups']){
      ensure(Array.isArray(input[type])&&input[type].length<=100,'最多保存100个联系人或群');
      const used=new Set();
      c[type]=input[type].map(v=>{const id=short(v.id||randomUUID(),100);ensure(!used.has(id),'联系人或群编号重复');used.add(id);const name=short(v.name);ensure(name,'请填写联系人或群名');
        if(type==='groups'){const openConversationId=short(v.openConversationId,500);ensure(openConversationId,'请填写钉钉群会话标识');return{id,name,openConversationId};}
        const address=short(v.email),dingUserId=short(v.dingUserId);ensure(!address||email(address),'同事邮箱格式无效');ensure(address||dingUserId,'同事至少需要邮箱或钉钉员工ID');return{id,name,email:address,dingUserId};});
    }
    this.store.change(s=>{s.sharing.config=c;return true;});return this.settings();
  }
  history(){return structuredClone(this.store.state.sharing.history).reverse().slice(0,100);}
  resolveTargets(targets,c){
    ensure(Array.isArray(targets)&&targets.length>0&&targets.length<=20,'请选择1到20个发送目标');
    const seen=new Set();return targets.map(t=>{ensure(['email','ding-user','ding-group'].includes(t.channel),'发送渠道无效');
      const item=(t.channel==='ding-group'?c.groups:c.contacts).find(v=>v.id===t.id);ensure(item,'发送目标不存在，请重新选择');
      const address=t.channel==='email'?item.email:t.channel==='ding-user'?item.dingUserId:item.openConversationId;ensure(address,'所选目标缺少对应渠道地址');
      ensure(!seen.has(t.channel+':'+address),'发送目标重复');seen.add(t.channel+':'+address);
      ensure(t.channel==='email'?c.smtp.host&&c.smtp.from&&c.smtp.password:c.ding.appKey&&c.ding.appSecret&&c.ding.robotCode,'所选渠道尚未配置，请先保存设置');
      return{channel:t.channel,id:t.id,name:item.name,address};});
  }
  preview(input){
    for(const [id,p] of this.previews)if(p.expires<Date.now())this.previews.delete(id);
    ensure(this.previews.size<100,'预览过多，请稍后再试');
    const c=this.store.state.sharing.config, targets=this.resolveTargets(input.targets,c),pkg=sharePackage(this.store,input.sessionId,input.issueIds,input.mediaIds||[]);
    const preview={id:randomUUID(),sessionId:input.sessionId,issueIds:[...input.issueIds],mediaIds:input.mediaIds||[],targets,note:redactText(input.note,2000),fingerprint:pkg.fingerprint,configDigest:digest(c),expires:Date.now()+15*60000};
    this.previews.set(preview.id,preview);return{id:preview.id,expiresAt:new Date(preview.expires).toISOString(),targets,title:pkg.title,summary:pkg.summary,screenshots:pkg.screenshots,note:preview.note,attachments:pkg.attachments,filename:'测试留痕-交接.zip',size:pkg.bytes.length};
  }
  async send(id){
    const existing=this.store.state.sharing.history.find(h=>h.id===id);if(existing)return structuredClone(existing);
    const p=this.previews.get(id);ensure(p&&p.expires>Date.now(),'预览已过期或服务已重启，请重新预览',409);
    const config=structuredClone(this.store.state.sharing.config),pkg=sharePackage(this.store,p.sessionId,p.issueIds,p.mediaIds);
    ensure(p.fingerprint===pkg.fingerprint&&p.configDigest===digest(config),'内容或发送设置已变化，请重新预览',409);
    const record={id,createdAt:stamp(),status:'pending',title:pkg.title,sessionId:p.sessionId,issueIds:p.issueIds,results:p.targets.map(t=>({target:t,steps:[]}))};
    this.store.change(s=>{s.sharing.history.push(record);return true;});
    const update=(index,steps)=>this.store.change(s=>{s.sharing.history.find(h=>h.id===id).results[index].steps=steps;return true;});
    for(const [index,target] of p.targets.entries()){
      try{const steps=await this.deliver(config,target,{...pkg,note:p.note},steps=>update(index,steps));update(index,steps);}
      catch(error){const current=this.store.state.sharing.history.find(h=>h.id===id).results[index].steps;update(index,[...current,{step:'发送',status:error.uncertain?'unknown':'failed',message:error.publicMessage||'发送未确认成功，请检查渠道设置、权限及连接；结果未知时请先核对，勿直接重发'}]);}
    }
    return this.store.change(s=>{const h=s.sharing.history.find(h=>h.id===id),statuses=h.results.flatMap(r=>r.steps.map(v=>v.status));h.status=statuses.every(v=>v==='accepted')?'accepted':statuses.some(v=>v==='accepted')?'partial':statuses.includes('unknown')?'unknown':'failed';h.finishedAt=stamp();return h;});
  }
}

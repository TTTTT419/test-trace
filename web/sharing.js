const $=selector=>document.querySelector(selector);
const node=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
const size=bytes=>bytes>=1048576?(bytes/1048576).toFixed(2)+' MB':Math.ceil(bytes/1024)+' KB';
const labels={pending:'发送中',accepted:'服务已受理',failed:'发送失败',unknown:'结果未知',partial:'部分受理，请核对'};
const channel={email:'邮件','ding-user':'钉钉私聊','ding-group':'钉钉群'};
export function setupSharing({request,getSelection}){
 const dialog=$('#share-dialog'),form=$('#share-settings-form');let config,selection,preview,busy=false;const imageUrls=[];
 const status=(text,error=false)=>{$('#share-status').textContent=text;$('#share-status').classList.toggle('error',error);};
 const run=async fn=>{if(busy)return;busy=true;dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){preview=null;status(e.message,true);}finally{busy=false;dialog.removeAttribute('aria-busy');dialog.querySelectorAll('button').forEach(b=>b.disabled=false);$('#share-send').disabled=!preview;}};
 const invalidate=()=>{for(const url of imageUrls)URL.revokeObjectURL(url);imageUrls.length=0;$('#share-screenshots').replaceChildren();preview=null;$('#share-preview').hidden=true;$('#share-compose').hidden=false;};
 function row(type,value={}){
   const r=node('div');r.className='share-person';r.dataset.id=value.id||crypto.randomUUID();
   const fields=type==='contacts'?[['name','姓名'],['email','邮箱（选填）'],['dingUserId','钉钉员工ID（选填）']]:[['name','群名'],['openConversationId','钉钉群会话标识']];
   for(const [key,label] of fields){const l=node('label',label),input=node('input');input.dataset.field=key;input.value=value[key]||'';input.required=key==='name'||key==='openConversationId';if(key==='email')input.type='email';l.append(input);r.append(l);}
   const remove=node('button','移除');remove.type='button';remove.onclick=()=>{r.remove();invalidate();};r.append(remove);$(type==='contacts'?'#share-contact-rows':'#share-group-rows').append(r);
 }
 function settings(){
   for(const [key,value] of Object.entries({...config.smtp,...config.ding}))if(form.elements[key]&&typeof value!=='boolean')form.elements[key].value=value;
   for(const key of ['password','appSecret'])form.elements[key].value='';for(const key of ['clearPassword','clearSecret'])form.elements[key].checked=false;
   $('#share-smtp-state').textContent=config.smtp.configured?'邮件已配置；授权码不会回显':'邮件尚未配置';$('#share-ding-state').textContent=config.ding.configured?'钉钉已配置；密钥不会回显':'钉钉尚未配置';
   $('#share-contact-rows').replaceChildren();$('#share-group-rows').replaceChildren();config.contacts.forEach(c=>row('contacts',c));config.groups.forEach(g=>row('groups',g));
 }
 function targets(){
   const list=$('#share-targets');list.replaceChildren();
   for(const item of [...config.contacts,...config.groups])for(const [kind,address] of item.openConversationId?[['ding-group',item.openConversationId]]:[['email',item.email],['ding-user',item.dingUserId]]){
     if(!address)continue;const label=node('label');label.className='share-check';const check=node('input');check.type='checkbox';check.dataset.channel=kind;check.dataset.id=item.id;label.append(check,document.createTextNode(`${item.name} · ${channel[kind]} · ${address}`));list.append(label);
   }
   if(!list.childElementCount)list.append(node('p','还没有常用同事或群，请展开下方设置添加。'));
 }
 async function history(){const records=await request('/sharing/history',null,'GET');const list=$('#share-history');list.replaceChildren();for(const record of records){const r=node('div');r.className='share-history-row';r.append(node('strong',`${labels[record.status]||record.status} · ${record.title||''}`),node('p',new Date(record.createdAt).toLocaleString('zh-CN')));if(record.message)r.append(node('p',record.message));for(const result of record.results){r.append(node('p',`${result.target.name} · ${channel[result.target.channel]}：${result.steps.map(s=>`${s.step} ${labels[s.status]}${s.message?'（'+s.message+'）':''}`).join('；')||'未取得确认结果'}`));}list.append(r);}if(!records.length)list.append(node('p','还没有发送记录。'));}
 $('#share-open').onclick=()=>run(async()=>{
   selection=getSelection();if(!selection.session||!selection.issueIds.length)throw new Error('请先保存截图或备注，再选择要发送的问题');
   invalidate();$('#share-note').value='';status('');dialog.showModal();config=await request('/sharing/settings',null,'GET');settings();targets();
   $('#share-context').textContent=`${selection.session.session.title} · 本次选择 ${selection.issueIds.length} 个问题`;
   const media=$('#share-media');media.replaceChildren();for(const e of selection.session.evidence.filter(e=>['audio','video'].includes(e.type))){const l=node('label');l.className='share-check';const c=node('input');c.type='checkbox';c.dataset.media=e.id;l.append(c,document.createTextNode(`${e.type==='video'?'录像':'录音'} · ${new Date(e.occurredAt).toLocaleString('zh-CN')} · ${size(e.size)}`));media.append(l);}if(!media.childElementCount)media.append(node('p','本次没有录音或录像。'));
   $('#share-settings').open=!config.contacts.length&&!config.groups.length;await history();
 });
 $('#share-close').onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 $('#share-add-contact').onclick=()=>row('contacts');$('#share-add-group').onclick=()=>row('groups');
 form.onsubmit=event=>{event.preventDefault();run(async()=>{
   const value=Object.fromEntries(new FormData(form));const read=selector=>[...$(selector).children].map(r=>({id:r.dataset.id,...Object.fromEntries([...r.querySelectorAll('input')].map(i=>[i.dataset.field,i.value]))}));
   config=await request('/sharing/settings',{smtp:{...value,clearPassword:form.elements.clearPassword.checked},ding:{...value,clearSecret:form.elements.clearSecret.checked},contacts:read('#share-contact-rows'),groups:read('#share-group-rows')});
   invalidate();settings();targets();$('#share-settings').open=false;status('设置已保存，选择同事或群后预览。');
 });};
 $('#share-preview-button').onclick=()=>run(async()=>{
   preview=await request('/sharing/preview',{sessionId:selection.session.session.id,issueIds:selection.issueIds,targets:[...$('#share-targets').querySelectorAll('input:checked')].map(i=>({channel:i.dataset.channel,id:i.dataset.id})),mediaIds:[...$('#share-media').querySelectorAll('input:checked')].map(i=>i.dataset.media),note:$('#share-note').value});
   $('#share-compose').hidden=true;$('#share-preview').hidden=false;$('#share-preview-text').textContent=`${preview.targets.map(t=>`${t.name} · ${channel[t.channel]} · ${t.address}`).join('\n')}\n\n${preview.title}\n\n${preview.summary}\n\n${preview.note}`;
   const shots=$('#share-screenshots');shots.replaceChildren();
   for(const shot of preview.screenshots){
     const figure=node('figure'),stage=node('div'),img=node('img');stage.className='share-shot';img.alt='本次发送的截图与框选';
     const blob=await request(`/sessions/${selection.session.session.id}/evidence/${shot.evidenceId}`,null,'GET');const url=URL.createObjectURL(blob);imageUrls.push(url);img.src=url;stage.append(img);
     const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');
     for(const r of shot.rects){const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');for(const key of ['x','y','width','height'])rect.setAttribute(key,r[key]*1000);rect.setAttribute('fill','none');rect.setAttribute('stroke','#e12c45');rect.setAttribute('stroke-width','3');rect.setAttribute('vector-effect','non-scaling-stroke');svg.append(rect);}stage.append(svg);figure.append(stage,node('figcaption',shot.comment));shots.append(figure);
   }
   const files=$('#share-files');files.replaceChildren();for(const file of preview.attachments)files.append(node('li',`${file.name} · ${size(file.size)}`));$('#share-size').textContent=`交接附件 ${size(preview.size)} · 本工具上限18MB · 不包含未勾选的音视频`;status('请核对对象与附件，点击确认发送后才会对外投递。');
 });
 $('#share-edit').onclick=invalidate;
 $('#share-send').onclick=()=>run(async()=>{
   if(!preview)return;const id=preview.id;preview=null;status('正在发送，请勿重复提交…');
   try{const result=await request('/sharing/send',{previewId:id});status(`${labels[result.status]}。服务受理不代表对方已读。`,result.status!=='accepted');}
   catch(e){status(e.message+'；请先查看发送记录，结果未知时勿直接重发。',true);}
   $('#share-preview').hidden=true;$('#share-compose').hidden=false;await history();
 });
}

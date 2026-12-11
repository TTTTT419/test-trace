import nodemailer from 'nodemailer';

function failure(message, uncertain=false){const e=new Error(message);e.publicMessage=message;e.uncertain=uncertain;return e;}
export async function sendMail(config,target,pkg,{createTransport=nodemailer.createTransport}={}){
  const transport=createTransport({host:config.host,port:config.port,secure:config.mode==='tls',requireTLS:config.mode!=='tls',
    auth:{user:config.user||config.from,pass:config.password},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
    connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false});
  try{
    const result=await transport.sendMail({from:config.from,to:target.address,subject:pkg.title.replace(/[\r\n]/g,' '),text:`${pkg.summary}\n\n${pkg.note||''}\n\n截图、框选与备注见交接附件。`,attachments:[{filename:'测试留痕-交接.zip',content:pkg.bytes,contentType:'application/zip'}]});
    if(!result.accepted?.includes(target.address))throw failure('邮件服务器拒绝了收件地址，请检查地址及权限');
    return[{step:'邮件及交接附件',status:'accepted',message:'邮件服务器已受理；不代表已送达或已读'}];
  }catch(error){if(error.publicMessage)throw error;const known=['EAUTH','EENVELOPE','ETLS'].includes(error.code)||Boolean(error.responseCode);throw failure(known?'邮件发送失败，请检查SMTP授权、TLS设置及收件地址':'邮件连接中断或超时，结果未知，请先核对发件记录',!known);}
  finally{transport.close();}
}
export async function sendDing(config,target,pkg,{fetch:fetcher=fetch,onStep=()=>{}}={}){
  const steps=[];
  const request=async(url,options)=>{
    let response,data;
    try{response=await fetcher(url,{...options,signal:AbortSignal.timeout(25000),redirect:'error'});data=await response.json();}
    catch{throw failure('钉钉请求中断或超时，结果未知，请先核对会话记录',true);}
    if(!response.ok||data.errcode||data.code){const code=String(data.code||data.errcode||response.status).replace(/[^\w.-]/g,'').slice(0,80);throw failure(`钉钉拒绝请求（${code}），请检查应用权限、机器人可用范围和目标标识`,response.status>=500);}
    return data;
  };
  const auth=await request('https://api.dingtalk.com/v1.0/oauth2/accessToken',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({appKey:config.appKey,appSecret:config.appSecret})});
  if(!auth.accessToken)throw failure('钉钉未返回应用令牌，请核对应用配置');
  const form=new FormData();form.set('media',new Blob([pkg.bytes],{type:'application/zip'}),'test-trace.zip');
  const uploaded=await request(`https://oapi.dingtalk.com/media/upload?access_token=${encodeURIComponent(auth.accessToken)}&type=file`,{method:'POST',body:form});
  if(!uploaded.media_id)throw failure('钉钉未返回附件编号，请检查媒体上传权限');
  const path=target.channel==='ding-group'?'/v1.0/robot/groupMessages/send':'/v1.0/robot/oToMessages/batchSend';
  const send=async(msgKey,msgParam,step)=>{
    const body={robotCode:config.robotCode,msgKey,msgParam:JSON.stringify(msgParam),...(target.channel==='ding-group'?{openConversationId:target.address}:{userIds:[target.address]})};
    const result=await request('https://api.dingtalk.com'+path,{method:'POST',headers:{'content-type':'application/json','x-acs-dingtalk-access-token':auth.accessToken},body:JSON.stringify(body)});
    if(result.filteredStaffIdList?.length||result.invalidStaffIdList?.length||result.flowControlledStaffIdList?.length)throw failure('钉钉未受理该员工，请检查可用范围或限流状态');
    if(!result.processQueryKey)throw failure('钉钉未返回消息受理编号，结果未知，请核对会话记录',true);
    steps.push({step,status:'accepted',message:'钉钉服务已受理；不代表已读'});onStep(structuredClone(steps));
  };
  await send('sampleText',{content:`${pkg.title}\n${pkg.summary}\n${pkg.note||''}`.slice(0,8000)},'问题摘要');
  await send('sampleFile',{mediaId:uploaded.media_id,fileName:'测试留痕-交接.zip',fileType:'zip'},'交接附件');return steps;
}
export async function deliver(config,target,pkg,onStep){return target.channel==='email'?sendMail(config.smtp,target,pkg):sendDing(config.ding,target,pkg,{onStep});}

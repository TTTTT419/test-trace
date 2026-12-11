import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { deliver, sendDing, sendMail } from '../server/share-transports.js';
const pkg={title:'合成问题',summary:'仅选中问题',note:'备注',bytes:Buffer.from('合成ZIP字节')};
test('钉钉官方协议：上传原字节，群与指定员工两步发送及部分失败',async()=>{
 const calls=[];const fake=async(url,options)=>{calls.push({url,options});if(url.includes('/media/upload'))return Response.json({errcode:0,media_id:'附件1'});if(url.includes('/oauth2/'))return Response.json({accessToken:'合成token'});return Response.json({processQueryKey:'受理编号'});};
 const config={appKey:'key',appSecret:'secret',robotCode:'robot'};
 const result=await sendDing(config,{channel:'ding-user',address:'员工A'},pkg,{fetch:fake});
 assert.equal(result.length,2);assert.ok(result.every(r=>r.status==='accepted'));
 const requests=calls.filter(c=>c.url.includes('batchSend')).map(c=>JSON.parse(c.options.body));assert.equal(requests[0].userIds[0],'员工A');assert.equal(requests[1].msgKey,'sampleFile');assert.equal(JSON.parse(requests[1].msgParam).mediaId,'附件1');
 const upload=calls.find(c=>c.url.includes('/media/upload'));assert.deepEqual(Buffer.from(await upload.options.body.get('media').arrayBuffer()),pkg.bytes);
 calls.length=0;await sendDing(config,{channel:'ding-group',address:'群A'},pkg,{fetch:fake});assert.equal(JSON.parse(calls.find(c=>c.url.includes('groupMessages')).options.body).openConversationId,'群A');
 const states=[];let messages=0;
 const fail=async(url,opts)=>url.includes('groupMessages')&&++messages===2?Response.json({code:'Forbidden'}, {status:403}):fake(url,opts);
 await assert.rejects(()=>sendDing(config,{channel:'ding-group',address:'群A'},pkg,{fetch:fail,onStep:s=>states.push(s)}));assert.equal(states.at(-1)[0].status,'accepted');
});
test('SMTP隔离协议实际收件人与附件，生产配置强制TLS',async()=>{
 let raw='',recipient='';const sockets=new Set();
 const server=net.createServer(socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.write('220 合成SMTP\r\n');let buffer='',data=false;
 socket.on('data',chunk=>{buffer+=chunk.toString();while(buffer.includes('\r\n')){const i=buffer.indexOf('\r\n'),line=buffer.slice(0,i);buffer=buffer.slice(i+2);if(data){if(line==='.'){data=false;socket.write('250 已受理\r\n');}else raw+=line+'\r\n';continue;}if(/^EHLO/.test(line))socket.write('250-localhost\r\n250 8BITMIME\r\n');else if(/^RCPT TO/.test(line)){recipient=line;socket.write('250 OK\r\n');}else if(line==='DATA'){data=true;socket.write('354 继续\r\n');}else if(line==='QUIT'){socket.end('221 结束\r\n');}else socket.write('250 OK\r\n');}});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{let transportOptions;const nodemailer=(await import('nodemailer')).default;
 const result=await sendMail({host:'smtp.example.test',port:587,mode:'starttls',from:'from@example.test',user:'u',password:'s'},{address:'peer@example.test'},pkg,{createTransport:options=>{transportOptions=options;return nodemailer.createTransport({host:'127.0.0.1',port:server.address().port,secure:false,ignoreTLS:true});}});
 assert.equal(result[0].status,'accepted');assert.match(recipient,/peer@example.test/);assert.ok(raw.includes(pkg.bytes.toString('base64')));assert.equal(transportOptions.requireTLS,true);assert.equal(transportOptions.tls.rejectUnauthorized,true);assert.equal(transportOptions.disableFileAccess,true);
 }finally{for(const socket of sockets)socket.destroy();await new Promise(r=>server.close(r));}
});

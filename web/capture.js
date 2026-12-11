export function setupScreenshotCapture(save) {
  const $ = selector => document.querySelector(selector), dialog = $('#screenshot-dialog'), canvas = $('#screenshot-canvas'), ctx = canvas.getContext('2d');
  let image, original, rects = [], start, clientId, saving = false, capturedAt, target, pendingTarget;
  function error(message) { $('#capture-error').textContent = message; $('#capture-error').hidden = !message; }
  function draw(extra) {
    ctx.clearRect(0,0,canvas.width,canvas.height); ctx.drawImage(image,0,0); ctx.strokeStyle='#e12c45'; ctx.lineWidth=Math.max(3,canvas.width/350);
    for (const r of [...rects,...(extra?[extra]:[])]) ctx.strokeRect(r.x*canvas.width,r.y*canvas.height,r.width*canvas.width,r.height*canvas.height);
    $('#screenshot-count').textContent = `${rects.length}处框选`;
  }
  const point = event => {const b=canvas.getBoundingClientRect(); return {x:Math.max(0,Math.min(1,(event.clientX-b.left)/b.width)),y:Math.max(0,Math.min(1,(event.clientY-b.top)/b.height))};};
  const rectangle = (a,b) => ({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)});
  canvas.onpointerdown=event=>{if(saving||event.button!==0)return;start=point(event);canvas.setPointerCapture(event.pointerId);};
  canvas.onpointermove=event=>{if(start)draw(rectangle(start,point(event)));};
  canvas.onpointerup=event=>{if(!start)return;const r=rectangle(start,point(event));if(r.width>.005&&r.height>.005)rects.push(r);start=null;draw();};
  $('#screenshot-undo').onclick=()=>{rects.pop();draw();};
  async function open(dataUrl, destination = null, at = Date.now()) {
    if(dialog.open)throw new Error('请先保存或取消当前截图');
    const next=new Image();next.src=dataUrl;await next.decode();
    if(next.naturalWidth*next.naturalHeight>32_000_000)throw new Error('截图超过3200万像素，请先缩小图片');
    image=next;original=dataUrl;rects=[];clientId=crypto.randomUUID();capturedAt=at;target=destination;canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    $('#screenshot-target').textContent=target?`补充到“${target.title}”。备注单独保存。`:'拖动框选，填写备注后保存。';
    $('#screenshot-note').value='';$('#screenshot-error').hidden=true;error('');draw();dialog.showModal();$('#screenshot-note').focus();
  }
  async function file(blob, destination = null) {
    const at=Date.now();
    if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size>16*1024*1024)throw new Error('请选择16MB以内的PNG、JPEG或WebP截图');
    const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('图片读取失败'));r.readAsDataURL(blob);});await open(data,destination,at);
  }
  $('#screenshot-file').onchange=async event=>{const destination=pendingTarget;pendingTarget=null;try{if(event.target.files[0])await file(event.target.files[0],destination);}catch(e){error(e.message);}finally{event.target.value='';}};
  $('#screenshot-file').addEventListener('cancel',()=>pendingTarget=null);
  document.addEventListener('paste',async event=>{
    const blob=[...(event.clipboardData?.items||[])].find(item=>item.type.startsWith('image/'))?.getAsFile();if(!blob||dialog.open)return;
    event.preventDefault();try{await file(blob);}catch(e){error(e.message);}
  });
  $('#take-screenshot').onclick=async()=>{
    let stream;const button=$('#take-screenshot'),buttonContent=[...button.childNodes];button.disabled=true;button.textContent='选择画面中…';error('');
    try {
      if(!navigator.mediaDevices?.getDisplayMedia)throw new Error('当前浏览器不支持屏幕选择，请用系统截图后粘贴或导入图片');
      stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      button.textContent='正在读取截图…';
      const video=document.createElement('video');video.srcObject=stream;video.muted=true;await video.play();
      // play 已获得可用帧；后台标签页会节流画面回调，不能用回调等待截图。
      const shot=document.createElement('canvas');shot.width=video.videoWidth;shot.height=video.videoHeight;shot.getContext('2d').drawImage(video,0,0);
      stream.getTracks().forEach(t=>t.stop());await open(shot.toDataURL('image/png'));
    } catch(e){error(e.name==='NotAllowedError'?'已取消屏幕选择；仍可粘贴或导入系统截图。':e.message);}
    finally{stream?.getTracks().forEach(t=>t.stop());button.disabled=false;button.replaceChildren(...buttonContent);}
  };
  function cancel(event){if(saving){event?.preventDefault();return;}if($('#screenshot-note').value&&!confirm('放弃这张尚未保存的截图和备注？')){event?.preventDefault();return;}dialog.close();}
  $('#screenshot-cancel').onclick=cancel;dialog.addEventListener('cancel',cancel);
  $('#screenshot-form').onsubmit=async event=>{
    event.preventDefault();if(saving)return;saving=true;$('#screenshot-save').disabled=true;$('#screenshot-error').hidden=true;
    try{await save({base64:original.split(',')[1],mimeType:original.slice(5,original.indexOf(';')),comment:$('#screenshot-note').value,rects,clientId,capturedAt,target});dialog.close();}
    catch(e){$('#screenshot-error').textContent='保存失败：'+e.message+'。截图和备注已保留，请重试。';$('#screenshot-error').hidden=false;}
    finally{saving=false;$('#screenshot-save').disabled=false;}
  };
  dialog.addEventListener('close',()=>target=null);
  return { supplement(destination) { if(dialog.open)throw new Error('请先保存或取消当前截图');pendingTarget=destination;$('#screenshot-file').click(); } };
}

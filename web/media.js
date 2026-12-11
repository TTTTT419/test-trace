export function createMediaController({ request, status, transcript, saved, recovery }) {
  const recordings = new Map();
  const supportsSpeech = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  async function start(type, session, transcribe = false) {
    if (!window.MediaRecorder) throw new Error('此浏览器不支持媒体录制，文字与截图记录仍可使用');
    const method = type === 'video' ? 'getDisplayMedia' : 'getUserMedia';
    if (!navigator.mediaDevices?.[method]) throw new Error('此浏览器无法使用所需的录制能力，请使用新版 Chrome 或 Edge，文字与截图记录仍可使用');
    let stream;
    try {
      status(type === 'video' ? '请在浏览器弹窗中选择要录制的标签页或窗口；确认共享后开始录像。' : '正在请求麦克风权限，请在浏览器提示中选择是否允许。');
      stream = type === 'video' ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }) : await navigator.mediaDevices.getUserMedia({ audio: true });
      const { reservation } = await request(`/sessions/${session.id}/media-start`, { type });
      const options = type === 'video' ? ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'] : ['audio/webm', 'audio/ogg', 'audio/mp4'];
      const mimeType = options.find(m => MediaRecorder.isTypeSupported(m));
      if (!mimeType) throw new Error('浏览器没有可用的媒体编码器');
      const recorder = new MediaRecorder(stream, { mimeType }), chunks = [];
      const offsetMs = Date.now() - Date.parse(session.startedAt);
      let size = 0, speech, resolveFinished;
      const finished = new Promise(resolve => resolveFinished = resolve);
      const entry = { recorder, stream, finished, sid: session.id };
      recordings.set(type, entry);
      recorder.ondataavailable = event => {
        if (event.data.size) { chunks.push(event.data); size += event.data.size; }
        if (size > 60 * 1024 * 1024 && recorder.state !== 'inactive') { status('录制接近64MB上限，正在停止并保存。'); recorder.stop(); }
      };
      recorder.onerror = event => status('媒体录制发生错误，正在尝试保存已录内容：' + (event.error?.message || '浏览器中断'));
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop()); speech?.stop(); recordings.delete(type);
        const blob = new Blob(chunks, { type: mimeType });
        try {
          if (!blob.size) throw new Error('没有录到可保存的媒体内容');
          if (blob.size > 64 * 1024 * 1024) throw new Error('媒体文件超过64MB，请先下载原文件保留');
          status('录制已停止，正在保存媒体，请保持页面打开…');
          const base64 = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result.split(',')[1]); r.onerror = reject; r.readAsDataURL(blob); });
          const upload = () => request(`/sessions/${session.id}/evidence`, { reservation, clientId: crypto.randomUUID(), mimeType, base64, offsetMs, source: type === 'video' ? '浏览器屏幕录像（不含系统声音）' : '麦克风语音评论' });
          const evidence = await upload(); status(`${type === 'video' ? '录像' : '语音'}已保存，可在时间线查看。`); await saved(evidence, session.id);
        } catch (error) { status(`媒体未保存到服务：${error.message}。可下载原文件保留。`); recovery(blob, type); }
        finally { resolveFinished(); }
      };
      stream.getTracks().forEach(track => track.addEventListener('ended', () => { if (recorder.state !== 'inactive') recorder.stop(); }));
      recorder.start(1000);
      if (type === 'audio' && transcribe && supportsSpeech) {
        try {
          speech = new (window.SpeechRecognition || window.webkitSpeechRecognition)();
          speech.lang = 'zh-CN'; speech.continuous = true; speech.interimResults = false;
          speech.onresult = event => {
            for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i].isFinal) transcript(event.results[i][0].transcript);
          };
          speech.onerror = event => status(`语音仍在录制；转写不可用（${event.error}），结束后保留原音频。`);
          speech.start();
        } catch { status('语音正在录制；浏览器转写不可用，将保留原音频。'); }
      } else status(type === 'video' ? '屏幕录像中，内容暂存在当前页面；停止后保存。单段上限64MB，不含系统声音。' : '语音录制中；停止后保存原音频。');
      return entry;
    } catch (error) {
      stream?.getTracks().forEach(t => t.stop());
      const reasons = {
        NotAllowedError: '未授予录制权限或已取消选择',
        NotReadableError: '浏览器无法启动采集源，请重新选择标签页；录制窗口或屏幕时请检查系统屏幕录制权限',
        NotFoundError: '没有可用的麦克风或共享画面',
        AbortError: '浏览器已中断录制启动，请重试',
        InvalidStateError: '录制页面当前未处于可操作状态，请返回本页再点击录制'
      };
      const message = reasons[error.name] || error.message || '媒体启动失败';
      status(`${message}。文字与截图记录仍可使用。`);
      throw new Error(message);
    }
  }
  async function stop(type) {
    const entry = recordings.get(type); if (!entry) return;
    if (entry.recorder.state !== 'inactive') entry.recorder.stop(); await entry.finished;
  }
  return { start, stop, active: type => recordings.has(type), supportsSpeech,
    any: () => recordings.size > 0,
    async stopAll() { await Promise.all([...recordings.keys()].map(stop)); } };
}

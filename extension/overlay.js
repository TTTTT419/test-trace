globalThis.TraceOverlay = {
  create(send) {
    let host, elements, state = { active: false }, marker, busy = false, collapsed = false, failure = '', lastIssue, targetIssue;
    function mount() {
      if (host?.isConnected) return;
      host = document.createElement('div'); host.id = 'test-trace-overlay';
      // Shadow DOM 隔离页面样式；小窗内不接收配对码或服务凭据。
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>
        :host{all:initial!important;position:fixed!important;right:16px!important;bottom:16px!important;z-index:2147483647!important;display:block!important;width:min(320px,calc(100vw - 32px))!important;color:#183b34!important;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif!important;direction:ltr!important;color-scheme:light!important}
        :host([data-capturing]){display:none!important}
        *,*::before,*::after{box-sizing:border-box} [hidden]{display:none!important}
        ::selection{color:#fff;background:#176c58}
        button,textarea,select{font:inherit} select{display:block;width:100%;margin:6px 0 10px;padding:7px 9px;border:1px solid #a5bab1;border-radius:8px;background:#fff;color:#183b34} button{cursor:pointer;border:1px solid #a5bab1;border-radius:8px;min-height:36px;padding:7px 11px;background:#fff;color:#183b34;transition:background-color .15s ease}
        button:hover{background:#e8f2ed} button:active{background:#d9e9e0}
        button:focus-visible,textarea:focus-visible{outline:3px solid #287a63;outline-offset:3px}
        button:disabled{cursor:default;opacity:.55}
        .panel{background:#fff;border-radius:14px;box-shadow:0 8px 32px #173a342e;max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain;scrollbar-color:#93b6a5 #eff5f1;scrollbar-width:thin}
        header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#eff5f1;gap:8px}
        strong{font-size:15px;font-weight:650} .collapse{border:0;background:transparent;padding:4px 6px;min-height:32px;font-size:12px}
        .body{padding:14px 16px 16px} .session{margin:0 0 8px;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .state{display:flex;align-items:center;gap:7px;font-size:12px;color:#3c5b50;margin:0 0 12px}
        .dot{width:7px;height:7px;border-radius:50%;background:#176c58;flex-shrink:0}.paused .dot{background:#98651b}
        .primary{background:#176c58;color:#fff;border-color:#176c58;font-weight:600}.primary:hover{background:#115744}.primary:active{background:#0c4838}
        .mark{display:flex;width:100%;align-items:center;justify-content:center;gap:8px;min-height:42px}
        svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
        .controls{display:flex;gap:8px;margin-top:8px}.controls button{flex:1;font-size:13px}.end{color:#9d3442}
        form{margin:14px 0 0;padding-top:12px;border-top:1px solid #d8e5dd} label{display:block;font-weight:600;margin-bottom:6px}
        textarea{display:block;width:100%;min-height:86px;max-height:160px;resize:vertical;padding:9px;border:1px solid #a5bab1;border-radius:8px;background:#fff;color:#183b34;caret-color:#176c58}
        textarea::placeholder{color:#526b60;opacity:1}.actions{display:flex;gap:8px;margin-top:10px}.actions .primary{flex:1}
        .message{font-size:12px;color:#365f4b;margin:10px 0 0;overflow-wrap:anywhere}.error{color:#9d3442}.error:empty{display:none}
        .hint{font-size:11px;color:#526b60;margin:10px 0 0}.retry{margin-top:8px;width:100%;font-size:12px}
        .launcher{display:flex;align-items:center;gap:8px;margin-left:auto;border:0;background:#176c58;color:#fff;box-shadow:0 5px 18px #173a3433;padding:9px 14px;font-weight:600;min-height:42px}.launcher:hover{background:#115744}
        @media(prefers-reduced-motion:reduce){button{transition:none}}
      </style>
      <button class="launcher" aria-label="展开测试留痕小窗" hidden>测试留痕 · <span class="launcher-state">记录中</span></button>
      <section class="panel" role="region" aria-label="测试留痕小窗">
        <header><strong>测试留痕</strong><button class="collapse" aria-label="收起小窗">收起</button></header>
        <div class="body">
          <p class="session"></p><p class="state"><span class="dot"></span><span class="state-text"></span></p>
          <button class="primary mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><circle cx="12" cy="12" r="3"/></svg>标记问题</button>
          <button class="primary pick" style="width:100%;margin-top:8px">点选元素</button>
          <button class="primary region" style="width:100%;margin-top:8px">框选截图</button>
          <button class="supplement" style="width:100%;margin-top:8px" hidden>继续补图</button>
          <div class="controls"><button class="pause">暂停记录</button><button class="end">结束会话</button></div>
          <form hidden><label for="trace-page-comment">备注</label><textarea id="trace-page-comment" required maxlength="12000" placeholder="写下需要说明或修改的地方…"></textarea><div class="actions"><button class="primary submit" type="submit">保存标记</button><button class="cancel" type="button">取消</button></div><p class="hint">Ctrl / ⌘ + Enter 保存。页面可读取评论，请勿填写凭据。</p></form>
          <p class="message" role="status">点击标记会先保存当前页面截图。</p>
          <p class="message error" role="alert"></p><button class="retry" hidden>重试连接与保存</button>
        </div>
      </section>`;
      const $ = selector => shadow.querySelector(selector);
      elements = { panel: $('.panel'), launcher: $('.launcher'), launcherState: $('.launcher-state'), title: $('.session'),
        state: $('.state'), stateText: $('.state-text'), mark: $('.mark'), pause: $('.pause'), end: $('.end'),
        form: $('form'), comment: $('textarea'), submit: $('.submit'), cancel: $('.cancel'), status: $('[role=status]'), error: $('[role=alert]'), retry: $('.retry') };
      function click(selector, action) { $(selector).onclick = event => { if (event.isTrusted) action(); }; }
      click('.collapse', () => { collapsed = true; render(); elements.launcher.focus(); });
      click('.launcher', () => { collapsed = false; render(); elements.mark.focus(); });
      click('.mark', () => openMarker());
      click('.pick', () => openMarker('pick'));
      click('.region', () => openMarker(true));
      click('.supplement', () => openMarker(true, lastIssue));
      click('.pause', () => operate(() => send({ kind: 'overlay-control', action: state.status === 'paused' ? 'resume' : 'pause' })));
      click('.end', () => { if (confirm('结束当前测试会话？结束后将停止采集，已有问题仍可在工作台整理。')) operate(() => send({ kind: 'overlay-control', action: 'stop' })); });
      click('.retry', () => operate(async () => {
        await send({ kind: 'overlay-control', action: 'retry' }); elements.status.textContent = '连接已恢复，待保存事件已处理。';
      }));
      click('.cancel', () => { TraceSelection.clearLock(); marker = null; targetIssue = null; elements.form.hidden = true; elements.comment.value = ''; elements.status.textContent = '已取消这次标记。'; render(); elements.mark.focus(); });
      elements.form.onsubmit = event => { event.preventDefault(); if (event.isTrusted) saveMarker(); };
      elements.comment.onkeydown = event => {
        if (!event.isTrusted) return;
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); saveMarker(); }
        if (event.key === 'Escape') { event.preventDefault(); collapsed = true; render(); elements.launcher.focus(); }
      };
      document.documentElement.append(host);
    }
    function render() {
      if (!state.active) { host?.remove(); return; }
      mount(); elements.panel.hidden = collapsed; elements.launcher.hidden = !collapsed;
      elements.title.textContent = state.title; elements.title.title = state.title;
      const label = state.status === 'paused' ? '已暂停' : '记录中';
      elements.launcherState.textContent = label;
      elements.state.classList.toggle('paused', state.status === 'paused');
      elements.stateText.textContent = label + (state.pendingCount ? ` · ${state.pendingCount}条待保存` : ' · 仅当前标签页');
      elements.pause.textContent = state.status === 'paused' ? '继续记录' : '暂停记录';
      for (const control of [elements.mark, host.shadowRoot.querySelector('.region'), host.shadowRoot.querySelector('.pick'), host.shadowRoot.querySelector('.supplement'), elements.pause, elements.end, elements.submit, elements.retry, elements.cancel]) control.disabled = busy;
      host.shadowRoot.querySelector('.supplement').hidden = !lastIssue || Boolean(marker);
      elements.mark.disabled ||= state.status !== 'recording'; elements.submit.disabled ||= state.status !== 'recording';
      for (const selector of ['.region', '.supplement', '.pick']) host.shadowRoot.querySelector(selector).disabled ||= state.status !== 'recording';
      elements.error.textContent = state.error ? '连接或保存失败：' + state.error : failure;
      elements.retry.hidden = !elements.error.textContent;
    }
    async function operate(action) {
      if (busy || !state.active) return;
      busy = true; failure = ''; render();
      try { await action(); }
      catch (error) { failure = '操作失败：' + error.message + '。评论会保留，请恢复连接后重试。'; }
      finally { busy = false; render(); }
    }
    async function openMarker(regionMode = false, issue = null) {
      if (!state.active || state.status !== 'recording' || busy) return;
      collapsed = false; render();
      if (marker && !regionMode) { elements.form.hidden = false; elements.comment.focus(); return; }
      await operate(async () => {
        if (!marker) targetIssue = issue;
        let region, target;
        if (regionMode) {
          host.style.setProperty('visibility','hidden','important');
          try { if (regionMode === 'pick') target = await TraceSelection.pick(); else region = await TraceSelection.select(); } finally { host.style.removeProperty('visibility'); }
          if (!region && !target) { elements.status.textContent = '已取消选择，原备注保留。'; return; }
        }
        if (target) TraceSelection.lock(target); else TraceSelection.clearLock();
        elements.status.textContent = '正在保存现场截图…';
        const result = await send({ kind: 'overlay-mark', region, target }); marker = result.marker;
        elements.form.hidden = false;
        elements.status.textContent = marker.warning ? marker.warning + '。仍可保存文字标记。' : targetIssue ? `补充到“${targetIssue.title}”，写下这张图的备注。` : '截图已保存，填写备注后保存。';
        elements.comment.focus();
      });
    }
    async function saveMarker() {
      if (!marker || !elements.comment.reportValidity()) return;
      await operate(async () => {
        const result = await send({ kind: 'finish-mark', marker, issueId: targetIssue?.id, comment: elements.comment.value });
        TraceSelection.clearLock(); lastIssue = result.issue; targetIssue = null;
        marker = null; elements.comment.value = ''; elements.form.hidden = true; elements.error.textContent = ''; elements.retry.hidden = true;
        elements.status.textContent = '标记已保存，可继续测试。问题编号：' + result.issue.id.slice(0, 10); elements.mark.focus();
      });
    }
    return {
      get host() { return host; }, active: () => state.active,
      update(next) {
        if (next.sessionId !== state.sessionId || !next.active) { TraceSelection.clearLock(); marker = null; lastIssue = null; targetIssue = null; collapsed = false; host?.remove(); }
        state = next; render();
      },
      openMarker,
      connectionLost() {
        if (!state.active) return;
        failure = '扩展连接已失效，请先复制未保存的备注，再刷新网页后继续。';
        state.error = ''; collapsed = false;
        if (host && !host.isConnected) document.documentElement.append(host);
        render(); elements.error.scrollIntoView({ block: 'nearest' });
      },
      display(visible) {
        if (!state.active) return;
        collapsed = visible == null ? !collapsed : !visible; render();
        (collapsed ? elements.launcher : marker ? elements.comment : elements.mark).focus();
      },
      async captureVisibility(hidden) {
        host?.toggleAttribute('data-capturing', hidden);
        if (TraceSelection.lockedHost) { if (hidden) TraceSelection.lockedHost.style.setProperty('display','none','important'); else TraceSelection.lockedHost.style.removeProperty('display'); }
        if (hidden) {
          // 截图前移出渲染树并完成布局更新，避免浏览器取到仍含小窗的旧画面。
          host?.getBoundingClientRect();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
      }
    };
  }
};

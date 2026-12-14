globalThis.TraceOverlay = {
  create(send) {
    let host, elements, state = { active: false }, marker, busy = false, collapsed = false, failure = '', lastIssue, targetIssue, composerAnchor;
    const composerObserver = new ResizeObserver(placeComposer);
    function mount() {
      if (host?.isConnected) return;
      host = document.createElement('div'); host.id = 'test-trace-overlay';
      // Shadow DOM 隔离页面样式；小窗内不接收配对码或服务凭据。
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>
        :host{all:initial!important;position:fixed!important;right:16px!important;bottom:16px!important;z-index:2147483647!important;display:block!important;width:min(320px,calc(100vw - 32px))!important;color:#eeeef0!important;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif!important;direction:ltr!important;color-scheme:dark!important}
        :host([data-capturing]),:host([data-selecting]){display:none!important}
        *,*::before,*::after{box-sizing:border-box} [hidden]{display:none!important}
        ::selection{color:#f3f3f5;background:#55555b}
        button,textarea{font:inherit} button{cursor:pointer;border:1px solid #535356;border-radius:7px;min-height:32px;padding:5px 10px;background:#3b3b3e;color:#eeeef0;transition:background-color .15s ease}
        button:hover{background:#464649} button:active{background:#505053}
        button:focus-visible,textarea:focus-visible{outline:3px solid #e0e0e4;outline-offset:3px}
        button:disabled{cursor:default;opacity:.55}
        .panel{background:#2b2b2e;border-radius:12px;box-shadow:0 8px 32px #00000080;max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain;scrollbar-color:#68686d #2b2b2e;scrollbar-width:thin}
        header{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;gap:8px;background:#343436;border-bottom:1px solid #3e3e41}
        strong{font-size:13px;font-weight:650} .collapse{border:0;background:transparent;padding:4px 6px;min-height:32px;font-size:12px}
        .body{padding:12px 14px 14px} .session{margin:0 0 6px;font-size:13px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .state{display:flex;align-items:center;gap:7px;font-size:12px;color:#a5a5aa;margin:0 0 12px}
        .dot{width:7px;height:7px;border-radius:50%;background:#dedee2;flex-shrink:0}.paused .dot{background:#dec78f}
        .primary{background:#dedee2;color:#202022;border-color:#dedee2;font-weight:600}.primary:hover{background:#f0f0f2}.primary:active{background:#bcbcc2}
        .region{display:flex;width:100%;align-items:center;justify-content:center;gap:8px;min-height:36px}
        .capture-tools{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.capture-tools button{font-size:13px;display:flex;align-items:center;justify-content:center;gap:6px}
        .instruction{height:86px;margin-top:6px;font-size:12px;overflow-wrap:anywhere}
        svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
        .controls{display:flex;gap:12px;margin-top:10px;padding-top:8px;border-top:1px solid #3e3e41}.controls button{flex:1;font-size:13px;border-color:transparent;background:transparent;min-height:30px}.controls button:hover{background:#464649}.end{color:#ffaaaa}
        form{position:fixed;left:0;top:0;width:min(360px,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;overscroll-behavior:contain;margin:0;background:#2b2b2e;border-radius:12px;box-shadow:0 12px 40px #00000080}
        .composer-titlebar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;background:#343436;border-bottom:1px solid #3e3e41}
        .composer-titlebar h2{margin:0;font-size:14px;font-weight:600}.dismiss{border:0;background:transparent;font-size:12px;padding:4px 6px}
        .composer-body{padding:14px 16px 16px}.composer-context{margin:0 0 10px;color:#a5a5aa;font-size:12px;overflow-wrap:anywhere}
        label{display:block;font-weight:600;margin-bottom:6px;font-size:13px}
        textarea{display:block;width:100%;height:100px;min-height:64px;max-height:160px;resize:vertical;padding:9px 10px;border:1px solid #535356;border-radius:7px;background:#242426;color:#eeeef0;caret-color:#e0e0e4}
        textarea::placeholder{color:#a5a5aa;opacity:1}.actions{display:flex;gap:8px;margin-top:10px}.actions .primary{flex:1}
        .message{font-size:12px;color:#bcbcc2;margin:10px 0 0;overflow-wrap:anywhere}.error{color:#ffaaaa}.error:empty{display:none}
        .hint{font-size:12px;color:#a5a5aa;margin:10px 0 0}.retry{margin-top:8px;width:100%;font-size:13px}
        .launcher{display:flex;align-items:center;gap:8px;margin-left:auto;border:0;background:#dedee2;color:#202022;box-shadow:0 5px 18px #00000080;padding:9px 14px;font-weight:600;min-height:42px}.launcher:hover{background:#f0f0f2}
        @media(prefers-reduced-transparency:reduce){.panel{background:#2b2b2e;backdrop-filter:none}}
        @media(prefers-reduced-motion:reduce){button{transition:none}}
      </style>
      <button class="launcher" aria-label="展开测试留痕小窗" hidden>测试留痕 · <span class="launcher-state">记录中</span></button>
      <section class="panel" role="region" aria-label="测试留痕小窗">
        <header><strong>测试留痕</strong><button class="collapse" aria-label="收起小窗">收起</button></header>
        <div class="body">
          <p class="session"></p><p class="state"><span class="dot"></span><span class="state-text"></span></p>
          <button class="primary region"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><rect x="8" y="8" width="8" height="8" rx="1"/></svg>框选截图</button>
          <div class="capture-tools"><button class="pick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 3 14 10-7 1-3 7Z"/></svg>点选元素</button><button class="mark" title="截取当前可见页面">页面截图</button></div>
          <div class="capture-tools saved-tools" hidden>
            <button class="supplement">继续补图</button>
            <button class="copy-repair" title="复制后粘贴到被测项目的对话中">复制修复指令</button>
          </div>
          <textarea class="instruction" aria-label="手动复制修复指令" readonly hidden></textarea>
          <div class="controls"><button class="pause">暂停记录</button><button class="end">结束会话</button></div>
          <form role="dialog" aria-labelledby="trace-comment-title" hidden>
            <div class="composer-titlebar"><h2 id="trace-comment-title">问题描述</h2><button class="dismiss" type="button" aria-label="收起备注">收起</button></div>
            <div class="composer-body"><p class="composer-context"></p><label for="trace-page-comment">备注</label><textarea id="trace-page-comment" required maxlength="12000" placeholder="描述遇到的问题"></textarea>
              <p class="composer-status message" aria-live="polite"></p><p class="composer-error message error" aria-live="assertive"></p>
              <div class="actions"><button class="primary submit" type="submit">保存备注</button><button class="cancel" type="button">取消</button></div><p class="hint">Ctrl / ⌘ + Enter 保存。勿填写密码等敏感信息。</p></div>
          </form>
          <p class="message" role="status">选择截图区域或网页元素。</p>
          <p class="message error" role="alert"></p><button class="retry" hidden>重试连接与保存</button>
        </div>
      </section>`;
      const $ = selector => shadow.querySelector(selector);
      elements = { panel: $('.panel'), launcher: $('.launcher'), launcherState: $('.launcher-state'), title: $('.session'),
        state: $('.state'), stateText: $('.state-text'), mark: $('.mark'), region: $('.region'), pause: $('.pause'), end: $('.end'),
        form: $('form'), comment: $('#trace-page-comment'), submit: $('.submit'), cancel: $('.cancel'), context: $('.composer-context'), composerStatus: $('.composer-status'), composerError: $('.composer-error'), status: $('[role=status]'), error: $('[role=alert]'), retry: $('.retry') };
      function click(selector, action) { $(selector).onclick = event => { if (event.isTrusted) action(); }; }
      click('.collapse', () => { collapsed = true; render(); elements.launcher.focus(); });
      click('.launcher', () => { collapsed = false; render(); (marker ? elements.comment : elements.region).focus(); });
      click('.dismiss', () => { collapsed = true; render(); elements.launcher.focus(); });
      click('.mark', () => openMarker());
      click('.pick', () => openMarker('pick'));
      click('.region', () => openMarker(true));
      click('.supplement', () => openMarker(true, lastIssue));
      click('.copy-repair', async () => {
        if (busy || marker || !lastIssue) return;
        const issue = lastIssue, status = elements.status, field = $('.instruction');
        const instruction = `$test-trace 修复并验证这条留痕 sessionId=${state.sessionId} issueId=${issue.id} revision=${issue.revision}`;
        field.hidden = true;
        try {
          await navigator.clipboard.writeText(instruction);
          if (lastIssue === issue && !marker) status.textContent = '已复制，粘贴到被测项目的对话中。';
        } catch {
          if (lastIssue !== issue || marker) return;
          status.textContent = '请手动复制选中的指令。';
          field.value = instruction; field.hidden = false; field.select();
        }
      });
      click('.pause', () => operate(() => send({ kind: 'overlay-control', action: state.status === 'paused' ? 'resume' : 'pause' })));
      click('.end', () => { if (confirm('结束当前测试会话？结束后将停止采集，已有问题仍可在工作台整理。')) operate(() => send({ kind: 'overlay-control', action: 'stop' })); });
      click('.retry', () => operate(async () => {
        await send({ kind: 'overlay-control', action: 'retry' }); elements.status.textContent = '已重新连接，待保存记录已处理。';
      }));
      click('.cancel', () => { TraceSelection.clearLock(); marker = null; targetIssue = null; composerAnchor = null; elements.form.hidden = true; elements.comment.value = ''; elements.status.textContent = '已取消。'; render(); elements.mark.focus(); });
      elements.form.onsubmit = event => { event.preventDefault(); if (event.isTrusted) saveMarker(); };
      elements.comment.onkeydown = event => {
        if (!event.isTrusted) return;
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); saveMarker(); }
        if (event.key === 'Escape') { event.preventDefault(); collapsed = true; render(); elements.launcher.focus(); }
      };
      document.documentElement.append(host);
      composerObserver.disconnect(); composerObserver.observe(elements.form);
    }
    function placeComposer() {
      if (!host?.isConnected || elements.form.hidden || collapsed) return;
      const { width, height } = elements.form.getBoundingClientRect(), margin = 8, gap = 12;
      const maxX = Math.max(margin, innerWidth - width - margin), maxY = Math.max(margin, innerHeight - height - margin);
      let x = (innerWidth - width) / 2, y = (innerHeight - height) / 2;
      if (composerAnchor) {
        x = composerAnchor.x + gap; y = composerAnchor.y + gap;
        if (x > maxX) x = composerAnchor.x - width - gap;
        if (y > maxY) y = composerAnchor.y - height - gap;
      }
      Object.assign(elements.form.style, { left: Math.max(margin, Math.min(maxX, x)) + 'px', top: Math.max(margin, Math.min(maxY, y)) + 'px' });
    }
    window.addEventListener('resize', placeComposer);
    function render() {
      if (!state.active) { composerObserver.disconnect(); host?.remove(); return; }
      mount(); elements.panel.hidden = collapsed; elements.launcher.hidden = !collapsed;
      elements.title.textContent = state.title; elements.title.title = state.title;
      const label = state.status === 'paused' ? '已暂停' : '记录中';
      elements.launcherState.textContent = label;
      elements.state.classList.toggle('paused', state.status === 'paused');
      elements.stateText.textContent = label + (state.pendingCount ? ` · ${state.pendingCount}条待保存` : ' · 仅当前标签页');
      elements.pause.textContent = state.status === 'paused' ? '继续记录' : '暂停记录';
      for (const control of [elements.mark, host.shadowRoot.querySelector('.region'), host.shadowRoot.querySelector('.pick'), host.shadowRoot.querySelector('.supplement'), elements.pause, elements.end, elements.submit, elements.retry, elements.cancel]) control.disabled = busy;
      host.shadowRoot.querySelector('.saved-tools').hidden = !lastIssue || Boolean(marker);
      host.shadowRoot.querySelector('.copy-repair').disabled = busy;
      elements.mark.disabled ||= state.status !== 'recording'; elements.submit.disabled ||= state.status !== 'recording';
      for (const selector of ['.region', '.supplement', '.pick']) host.shadowRoot.querySelector(selector).disabled ||= state.status !== 'recording';
      elements.error.textContent = state.error ? '连接或保存失败：' + state.error : failure;
      elements.retry.hidden = !elements.error.textContent;
      elements.composerStatus.textContent = elements.status.textContent;
      elements.composerError.textContent = elements.error.textContent;
      placeComposer();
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
        host.shadowRoot.querySelector('.instruction').hidden = true;
        if (!marker) targetIssue = issue;
        let region, target, anchor;
        if (regionMode) {
          host.setAttribute('data-selecting', '');
          try { if (regionMode === 'pick') { target = await TraceSelection.pick(); anchor = TraceSelection.anchor; } else region = await TraceSelection.select(); } finally { host.removeAttribute('data-selecting'); }
          if (!region && !target) { elements.status.textContent = '已取消选择，备注保留。'; return; }
        }
        if (target) TraceSelection.lock(target); else TraceSelection.clearLock();
        elements.status.textContent = '正在截图…';
        const result = await send({ kind: 'overlay-mark', region, target }); marker = result.marker;
        composerAnchor = target ? anchor : null;
        elements.context.textContent = target ? (target.name ? '已选中：' + target.name : '已选中元素') : targetIssue ? '补充到：' + targetIssue.title : region ? '已截取框选区域' : '已截取当前页面';
        elements.form.hidden = false;
        elements.status.textContent = marker.warning ? marker.warning + '。可以仅保存备注。' : targetIssue ? `补充到“${targetIssue.title}”，请输入备注。` : '截图已保存，填写备注后保存。';
        elements.comment.focus();
      });
    }
    async function saveMarker() {
      if (!marker || !elements.comment.reportValidity()) return;
      await operate(async () => {
        const result = await send({ kind: 'finish-mark', marker, issueId: targetIssue?.id, comment: elements.comment.value });
        if (!state.active || marker?.sessionId !== state.sessionId) return;
        TraceSelection.clearLock(); lastIssue = result.issue; targetIssue = null;
        marker = null; composerAnchor = null; elements.comment.value = ''; elements.form.hidden = true; elements.error.textContent = ''; elements.retry.hidden = true;
        elements.status.textContent = '已保存。'; elements.region.focus();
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
        (collapsed ? elements.launcher : marker ? elements.comment : elements.region).focus();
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

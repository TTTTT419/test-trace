globalThis.TraceSelection = {
  host: null,
  select() {
    return new Promise(resolve => {
      const host = document.createElement('div'); this.host = host;
      host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>:host{color-scheme:dark}.area{position:fixed;inset:0;cursor:crosshair;touch-action:none;background:#00000030;font:14px/1.5 system-ui;color:#fff}.help{position:absolute;top:18px;left:50%;transform:translateX(-50%);padding:10px 16px;background:#2b2b2e;border-radius:8px;max-width:90vw}.box{position:absolute;border:2px solid #e12c45;background:#ffffff22;pointer-events:none;box-sizing:border-box}button{font:inherit;background:#dedee2;color:#202022;border:0;border-radius:4px;padding:3px 8px;margin-left:10px;cursor:pointer}</style><section class="area" role="region" aria-label="框选截图区域"><div class="help">拖动选择截图区域。<button>取消 · Esc</button></div><div class="box" hidden></div></section>`;
      const area = root.querySelector('.area'), box = root.querySelector('.box'); let start;
      const cleanup = result => { document.removeEventListener('keydown', onKey, true); host.remove(); this.host = null; resolve(result); };
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cleanup(null); } };
      root.querySelector('button').onclick = event => { if (event.isTrusted) cleanup(null); };
      const point = event => ({ x: Math.max(0, Math.min(innerWidth, event.clientX)), y: Math.max(0, Math.min(innerHeight, event.clientY)) });
      const rect = end => ({ x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y), viewportWidth: innerWidth, viewportHeight: innerHeight });
      area.onpointerdown = event => { if (!event.isTrusted || event.button !== 0 || event.target.closest('button')) return; event.preventDefault(); start = point(event); area.setPointerCapture(event.pointerId); };
      area.onpointermove = event => { if (!start) return; const r = rect(point(event)); box.hidden = false; Object.assign(box.style, { left: r.x+'px', top:r.y+'px', width:r.width+'px', height:r.height+'px' }); };
      area.onpointerup = event => { if (!start) return; const r = rect(point(event)); start = null; if (r.width >= 8 && r.height >= 8) cleanup(r); else box.hidden = true; };
      document.addEventListener('keydown', onKey, true); document.documentElement.append(host);
    });
  }
};

// 只查看点选节点上公开的开发标记，不读取组件实例、表单内容或页面源码。
TraceSelection.sourceHint = function (element) {
  for (const attr of ['data-v-inspector', 'data-react-source', 'data-source', 'data-source-file']) {
    const raw = element.getAttribute(attr);
    if (!raw || raw.length > 500) continue;
    const match = raw.replaceAll('\\', '/').match(/^(.+\.(?:vue|[jt]sx?|svelte|html))(?::(\d{1,7})(?::(\d{1,5}))?)?$/i);
    if (!match) continue;
    // 开发工具常给出本机绝对路径，仅保留常见项目目录后的相对路径。
    const path = match[1].replace(/^\.\//, '');
    const file = /^(?:[A-Za-z]:)?\//.test(path) ? path.replace(/^.*?\/(src|app|pages|components|views)\//, '$1/') : path;
    if (!/^(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file) || /password|token|secret|cookie|api[_-]?key|\d{9}/i.test(file)) continue;
    const hint = { file };
    if (Number(match[2]) > 0) hint.line = Number(match[2]);
    if (hint.line && Number(match[3]) > 0) hint.column = Number(match[3]);
    return hint;
  }
};

// 点选只保留公开定位属性，不读取表单值或整段页面 HTML。
TraceSelection.pick = function () {
  this.anchor = null;
  return new Promise(resolve => {
    const host = document.createElement('div'); host.id = 'test-trace-picker'; this.host = host;
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
    const root=host.attachShadow({mode:'open'});
    root.innerHTML='<style>.surface{position:fixed;inset:0;pointer-events:auto;cursor:crosshair}.highlight{position:fixed;border:3px solid #e12c45;background:#e12c4514;box-sizing:border-box;pointer-events:none}.help{position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#2b2b2e;color:#fff;padding:12px 18px;border-radius:8px;font:14px/1.5 system-ui;pointer-events:auto}button{font:inherit;margin-left:12px;padding:5px 10px;cursor:pointer;background:#dedee2;color:#202022;border:0;border-radius:7px}</style><div class="surface"></div><div class="highlight" hidden></div><div class="help">移动鼠标高亮，点击锁定。↑ 选择外层，↓ 返回内层。<button>取消 · Esc</button></div>';
    const box=root.querySelector('.highlight'); let selected, child, done=false;
    const own = event => event.composedPath().includes(root.querySelector('.help'));
    const stop = event => {event.preventDefault();event.stopImmediatePropagation();};
    const draw = () => {
      if (!selected?.isConnected) {box.hidden=true;return;}
      const r=selected.getBoundingClientRect(); box.hidden=false;
      Object.assign(box.style,{left:Math.max(0,r.left)+'px',top:Math.max(0,r.top)+'px',width:Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left))+'px',height:Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top))+'px'});
    };
    const move = event => {
      if(own(event))return;
      host.style.setProperty('display','none','important');
      let element;try{element=document.elementFromPoint(event.clientX,event.clientY);while(element?.shadowRoot){const inner=element.shadowRoot.elementFromPoint(event.clientX,event.clientY);if(!inner||inner===element)break;element=inner;}}
      finally{host.style.removeProperty('display');}
      selected=element;child=null;draw();
    };
    const selector = element => {
      if (element.getRootNode() !== document) return '';
      const unique = value => {try{return document.querySelectorAll(value).length===1;}catch{return false;}};
      if(element.id && element.id.length<100 && !/token|secret|password|@/i.test(element.id)) {const value='#'+CSS.escape(element.id);if(unique(value))return value;}
      const testid=element.getAttribute('data-testid');
      if(testid && testid.length<100 && !/token|secret|password|@/i.test(testid)){const value='[data-testid="'+CSS.escape(testid)+'"]';if(unique(value))return value;}
      const parts=[];let node=element;
      for(let i=0;node && i<8;i++,node=node.parentElement){const tag=node.localName;const siblings=node.parentElement?[...node.parentElement.children].filter(e=>e.localName===tag):[node];parts.unshift(tag+(siblings.length>1?`:nth-of-type(${siblings.indexOf(node)+1})`:''));if(unique(parts.join(' > ')))return parts.join(' > ');}
      return parts.join(' > ');
    };
    const cleanup = value => {if(done)return;done=true;for(const [name,handler] of listeners)window.removeEventListener(name,handler,true);host.remove();this.host=null;resolve(value);};
    const click = event => {
      if(own(event))return;stop(event);if(!selected)return;
      const r=selected.getBoundingClientRect(),x=Math.max(0,r.left),y=Math.max(0,r.top),w=Math.min(innerWidth,r.right)-x,h=Math.min(innerHeight,r.bottom)-y;
      if(w<=0||h<=0)return;
      const tag=selected.localName, sensitive=selected.matches('input,textarea,select,[contenteditable]') || selected.closest('[contenteditable]');
      const boundary=tag==='canvas'?'canvas（仅画布本身）':tag==='iframe'?'iframe（仅外层框架）':selected.getRootNode()!==document?'shadow（选择器限于影子树）':'dom';
      const name=sensitive?'[未采集输入原文]':TracePrivacy.text(selected.getAttribute('aria-label') || (selected.children.length===0?selected.textContent:'') || '',160);
      this.selectedElement=selected;
      // 点击位置只用于摆放备注窗，不随元素定位信息保存或外传。
      this.anchor = { x: event.clientX, y: event.clientY };
      const sourceHint = boundary === 'dom' && !sensitive ? this.sourceHint(selected) : undefined;
      cleanup({tag,role:selected.getAttribute('role')||'',name,selector:selector(selected),boundary,sourceHint,rect:{x:x/innerWidth,y:y/innerHeight,width:w/innerWidth,height:h/innerHeight},viewport:{width:innerWidth,height:innerHeight},scroll:{x:Math.max(0,scrollX),y:Math.max(0,scrollY)}});
    };
    const key = event => {if(event.key==='Escape'){stop(event);cleanup(null);}else if(event.key==='ArrowUp'&&selected?.parentElement){stop(event);child=selected;selected=selected.parentElement;draw();}else if(event.key==='ArrowDown'&&child){stop(event);selected=child;child=null;draw();}};
    const down = event => {if(!own(event))stop(event);};
    const listeners=[['pointermove',move],['pointerdown',down],['mousedown',down],['pointerup',down],['mouseup',down],['click',click],['keydown',key],['scroll',draw],['resize',draw]];
    for(const [name,handler] of listeners)window.addEventListener(name,handler,true);
    root.querySelector('button').onclick=()=>cleanup(null);document.documentElement.append(host);
  });
};

TraceSelection.clearLock = function () { this.lockedHost?.remove(); this.lockedHost=null; this.selectedElement=null; };
TraceSelection.lock = function (target) {
  this.lockedHost?.remove();this.lockedHost=null;
  if(!target)return;
  const host=document.createElement('div');host.id='test-trace-selected';
  host.style.cssText='all:initial!important;position:fixed!important;z-index:2147483646!important;pointer-events:none!important;border:3px solid #e12c45!important;box-sizing:border-box!important';
  const draw=()=>{if(!host.isConnected){window.removeEventListener('scroll',draw,true);window.removeEventListener('resize',draw);return;}
    const r=this.selectedElement?.getBoundingClientRect();if(!r)return;for(const [key,value] of Object.entries({left:r.left,top:r.top,width:r.width,height:r.height}))host.style.setProperty(key,value+'px','important');};
  this.lockedHost=host;document.documentElement.append(host);draw();window.addEventListener('scroll',draw,true);window.addEventListener('resize',draw);
};

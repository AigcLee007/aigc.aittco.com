// One action surface for classic and canvas. All quotes and parent checks come from the server.
(() => {
  const session = () => localStorage.getItem('auth-session-v1');
  const element = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function open({taskId, index = 1, uiMode, onTask}) {
    const token = session();
    const dialog = element('dialog');
    dialog.setAttribute('aria-label','Midjourney V9');
    dialog.style.cssText = 'margin:auto;width:min(94vw,600px);max-height:86vh;padding:0;border:1px solid #42424c;border-radius:18px;background:#19191e;color:#eee;box-shadow:0 18px 90px #000b';
    const host = element('div');
    dialog.append(host);
    const root = host.attachShadow({mode:'open'});
    root.append(element('style',`
      :host{font:14px/1.55 system-ui,sans-serif}
      *{box-sizing:border-box} header,footer{display:flex;gap:8px;align-items:center}
      header{position:sticky;top:0;padding:14px 18px;border-bottom:1px solid #35353f;background:#19191e;z-index:1}
      strong{flex:1;font-size:16px} main{padding:18px}
      button,a{font:inherit;color:#f4f4ff;background:#2b2b33;border:1px solid #43434f;border-radius:10px;cursor:pointer;padding:8px 12px;text-decoration:none}
      button:hover,a:hover{background:#393853;border-color:#a89bff} button:disabled{opacity:.5;cursor:wait}
      p{margin:10px 0;color:#c3c3ce;overflow-wrap:anywhere} small{display:block;color:#c4b6ff;font-size:13px}
      img{width:100%;display:block;object-fit:contain;background:#101014;border-radius:8px}
      h3{font-size:14px;margin:16px 0 8px} .price{color:#ffda79;font-weight:600;margin-top:3px}
      .detail{font-size:12px;color:#b4b4c2} .grid button:only-child{grid-column:1/-1}
      .hero{max-height:220px} .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      .strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:8px;margin-bottom:18px}
      .strip img{height:96px;margin-bottom:6px} .strip button{padding:6px;font-size:12px}
      .strip a{display:block;text-align:center;padding:5px;margin-top:4px;font-size:12px}
      .strip div{display:grid} footer{justify-content:center} .summary{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    `));
    const header = element('header');
    const main = element('main');
    main.setAttribute('aria-live','polite');
    const title = element('strong','Midjourney V9');
    root.append(header,main);
    let revision = 0;
    const valid = rev => dialog.open && revision === rev && token && token === session();
    function button(label, click) {
      const btn = element('button',label);
      btn.type = 'button';
      btn.onclick = () => run(click);
      return btn;
    }
    const historyButton = button('V9 历史', () => history(1));
    const close = element('button','关闭');
    close.onclick = () => dialog.close();
    header.append(title,historyButton,close);
    const changed = () => { if (session() !== token) dialog.close(); };
    window.addEventListener('storage',changed);
    window.addEventListener('auth-session-change',changed);
    dialog.onclose = () => {
      window.removeEventListener('storage',changed);
      window.removeEventListener('auth-session-change',changed);
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    async function run(work) {
      const rev = ++revision;
      main.replaceChildren(element('p','正在读取…'));
      try {
        if (!valid(rev)) throw new Error('请登录后再试');
        await work(rev);
      } catch (error) {
        if (dialog.open && rev === revision) main.replaceChildren(element('p',error.message || '暂时无法连接，请稍后查看 V9 历史。'));
      } finally {
        if (rev === revision) historyButton.disabled = false;
      }
    }
    async function api(path, body) {
      if (!token || token !== session()) throw new Error('登录状态已变化');
      const response = await fetch('/api/' + path, {
        headers:{'X-Auth-Session':token,'Content-Type':'application/json'},
        signal:AbortSignal.timeout(30000), cache:'no-store',
        ...(body ? {method:'POST',body:JSON.stringify(body)} : {}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '暂时无法获取任务');
      return data;
    }
    function picture(url) {
      const img = element('img');
      img.alt = 'V9 图片';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = url;
      return img;
    }
    function resultRow(record) {
      const caption = element('p',[record.action,record.size,record.prompt].filter(Boolean).join(' · '),'summary');
      caption.title = caption.textContent;
      const strip = element('div',null,'strip');
      (record.urls || []).forEach((url,i) => {
        if (!/^(https?:\/\/|\/(?!\/))/i.test(url)) return;
        const cell = element('div');
        const item = button('第 ' + (i+1) + ' 张 · 操作',rev => options(record.taskId,i+1,rev));
        item.prepend(picture(record.previews?.[i] || url));
        const link = element('a','查看原图');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.href = url;
        cell.append(item,link);
        strip.append(cell);
      });
      main.append(caption,strip);
    }
    async function history(page, id) {
      const rev = revision;
      const data = await api('mj9/history?page=' + page + (id ? '&taskId=' + encodeURIComponent(id) : ''));
      if (!valid(rev)) return;
      title.textContent = id ? '已保存的结果' : 'V9 历史';
      main.replaceChildren();
      if (!data.records.length) main.append(element('p','暂无已完成的 V9 记录'));
      data.records.forEach(resultRow);
      const footer = element('footer');
      if (page>1) footer.append(button('上一页',()=>history(page-1)));
      if (page<data.totalPages) footer.append(button('下一页',()=>history(page+1)));
      main.append(footer);
      dialog.scrollTop = 0;
    }
    async function options(id,slot,rev) {
      const quote = await api('mj9/options/' + encodeURIComponent(id) + '/' + slot);
      if (!valid(rev)) return;
      title.textContent = 'V9 · 第 ' + slot + ' 张';
      main.replaceChildren();
      if (quote.preview) {
        const img = picture(quote.preview);
        img.className = 'hero';
        main.append(img);
      }
      const groups = [
        ['高清处理', ['extract','auto_subtle','subtle','auto_creative','creative']],
        ['生成相似图片', ['low_variation','variation','high_variation','reroll']],
      ];
      const labels = { low_variation:'轻微变化', variation:'普通变化', high_variation:'大幅变化' };
      const items = new Map(quote.items.filter(item => item.action !== 'extract' || quote.hd).map(item => [item.action,item]));
      main.append(element('p',items.size ? '点击即按标价提交。已保存的结果可免费查看。' : '这张图暂无可用的后续操作。'));
      for (const [heading, actions] of groups) {
        const grid = element('div',null,'grid');
        for (const action of actions) {
          const item = items.get(action);
          if (!item) continue;
          const btn = button(labels[action] || item.label,n => item.saved ? history(1,item.saved) : submit(id,slot,item,quote.prompt,n));
          btn.append(element('small',item.saved ? '查看已保存 · 0 金币' : item.points + ' 金币','price'));
          if (item.breakdown) {
            const [extract, upscale] = item.breakdown;
            btn.append(element('small','含提取 ' + extract + ' + 放大 ' + upscale,'detail'));
          }
          grid.append(btn);
        }
        if (grid.childElementCount) main.append(element('h3',heading),grid);
      }
      dialog.scrollTop = 0;
    }
    async function submit(parentId,slot,item,prompt,rev) {
      historyButton.disabled = true;
      title.textContent = item.label;
      const status = element('p','正在提交，请勿重复操作…');
      main.replaceChildren(status);
      const job = await api('mj9/actions',{parentId,index:slot,action:item.action,uiMode,
        expectedPoints:item.points,clientRequestId:'mj9-' + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')});
      if (!valid(rev)) return;
      if (job.reused) return history(1,job.task_id);
      let id = job.task_id;
      let retries = 0;
      while (valid(rev)) {
        status.textContent = '正在处理，可关闭窗口，完成后在 V9 历史中查看。';
        if (onTask) await onTask(id,prompt).catch(()=>{});
        for (;;) {
          await new Promise(resolve=>setTimeout(resolve,2000));
          if (!valid(rev)) return;
          let task;
          try {
            task = await api('task/'+encodeURIComponent(id));
            retries = 0;
          } catch (error) {
            if (++retries < 4) continue;
            throw new Error('暂时无法查询，请稍后查看 V9 历史，避免重复提交。');
          }
          if (!valid(rev)) return;
          if (task.status === 'failed') throw new Error(task.error || '任务失败');
          if (task.status !== 'succeeded' || task.mj9Continuation?.pending) continue;
          if (uiMode === 'classic') {
            (task.images || task.results || []).forEach((url,slot) => {
              window.completeClassicLiveTask?.(id + ':output:' + slot, url, {
                taskId:id,jobId:id,outputIndex:slot,prompt,modelLabel:'Midjourney V9',routeLabel:'稳定线路',
                size:task.outputSize,ratio:task.aspectRatio,previewUrl:task.preview_urls?.[slot],
              });
            });
          }
          if (task.mj9Continuation?.error) throw new Error(task.mj9Continuation.error);
          if (task.mj9Continuation?.task_id) {
            id = task.mj9Continuation.task_id;
            title.textContent = '已提取 · 正在放大至 4K';
            break;
          }
          main.replaceChildren(element('p','生成完成，点击图片可继续操作。'));
          resultRow({taskId:id,prompt,urls:task.images || task.results,previews:task.preview_urls});
          return;
        }
      }
    }
    run(rev => taskId ? options(taskId,index,rev) : history(1));
  }
  window.MJ9 = {open};
})();

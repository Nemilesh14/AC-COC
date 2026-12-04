(() => {
  const get = id => document.getElementById('cc-review'+id);
  const pane = get(''), source = get('-source'), status = get('-status'), files = get('-files');
  let model, sequence = 0, stateKey, sourceSelection;
  function create(tag, text, cls) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function row(file) {
    const details = document.createElement('details');
    details.className = 'cc-diff-file';
    const summary = document.createElement('summary');
    const name = create('span',file.path,'cc-diff-path');
    name.title = file.status+' · '+file.path;
    summary.append(name);
    const lines = (file.diff || '').split('\n');
    let added=0, removed=0, inHunk=false;
    const preview=[];
    for (const line of lines) {
      if (line.startsWith('@@')) inHunk=true;
      if (/^(diff --git |Staged$|Unstaged$)/.test(line)) inHunk=false;
      if (!inHunk && !/^(Staged$|Unstaged$|Binary files |new file mode |deleted file mode |old mode |new mode |similarity index |rename (from|to) )/.test(line)) continue;
      let cls='cc-diff-meta';
      if(inHunk && line.startsWith('+')) {cls='cc-diff-add';added++;}
      else if(inHunk && line.startsWith('-')) {cls='cc-diff-del';removed++;}
      else if(inHunk && !line.startsWith('@@')) cls='';
      if(line && preview.length<1200)preview.push([line,cls]);
    }
    const stats=create('span','','cc-diff-stats');
    if(added || removed)stats.append(create('span','+'+added,'cc-diff-add'),' ',create('span','−'+removed,'cc-diff-del'));
    else stats.textContent=file.status;
    summary.append(stats);
    details.append(summary);
    details.ontoggle=()=>{
      if(!details.open || details.children.length>1)return;
      const content=document.createElement('div');
      content.className='cc-diff-content';
      for(const [line,cls] of preview)content.append(create('div',line,'cc-diff-line '+cls));
      for(const note of [file.note,(file.truncated || preview.length===1200) && 'Preview shortened.'])if(note)content.append(create('p',note,'cc-diff-note'));
      details.append(content);
    };
    return details;
  }
  function refresh() {
    const request=++sequence;
    files.replaceChildren();get('-count').textContent='';
    if(!model) {status.textContent='Loading project…';return;}
    if(source.value==='workspace'&&!model.repo) {status.textContent='Open a Git project to review its changes.';return;}
    status.textContent='Loading changes…';
    window.acCouncilHost.postMessage({type:'council',action:'review',value:{source:source.value,request}});
  }
  function syncSource() {
    const task=!!model?.run;
    source.options[1].disabled=!task;
    source.value=task && sourceSelection!=='workspace'?'task':'workspace';
  }
  function state(next) {
    const changed=next.run?.id!==model?.run?.id || next.repo!==model?.repo;
    if(changed) sourceSelection=undefined;
    model=next;
    syncSource();
    const latestPatch=next.run?.events?.findLast(event=>event.kind==='patch'||event.kind==='integration');
    const key=JSON.stringify([next.repo,next.run?.id,latestPatch?.seq,source.value]);
    if(key!==stateKey && !pane.hidden)refresh();
    stateKey=key;
  }
  function open() {
    pane.hidden=false;document.body.classList.add('cc-review-open');get('-toggle')?.setAttribute('aria-expanded','true');
    syncSource();refresh();get('-close').focus();
  }
  function close() {
    if(pane.hidden)return;
    ++sequence;pane.hidden=true;document.body.classList.remove('cc-review-open');
    const toggle=get('-toggle');toggle?.setAttribute('aria-expanded','false');toggle?.focus();
  }
  get('-close').onclick=close;
  get('-refresh').onclick=refresh;
  source.onchange=()=>{sourceSelection=source.value;refresh();};
  pane.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();}});
  window.addEventListener('message',({data:m})=>{
    if(m.type!=='councilReview'||m.request!==sequence||pane.hidden)return;
    if(m.error) {status.textContent=m.error;return;}
    const {files:list,total}=m.result;
    get('-count').textContent=total+' '+(total===1?'file':'files');
    status.textContent=!total?(source.value==='task'?'No code changes recorded for this task.':'Working tree is clean.'):
      total>list.length?'Showing '+list.length+' of '+total+' changed files.':'';
    files.replaceChildren(...list.map(row));
    if(files.firstElementChild)files.firstElementChild.open=true;
  });
  window.ccReview={open,close,state};
})();

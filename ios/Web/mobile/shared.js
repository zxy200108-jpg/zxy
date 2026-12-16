(() => {
  const get = async path => {
    const res = await fetch('/api/v1/'+path,{cache:'no-store'});
    const json = await res.json();
    if(!res.ok || !json.success) throw Error('读取失败');
    return json.data;
  };
  async function all(path) {
    const rows=[];
    for(let page=1;page<=1000;page++){
      const v=await get(path+(path.includes('?')?'&':'?')+'page_size=100&page='+page);
      rows.push(...(Array.isArray(v)?v:v.items||[]));
      if(page>=(v.total_pages||v.pagination?.total_pages||1))break;
    }
    return rows;
  }
  const current=()=>location.pathname.match(/^\/film\/(\d+)/)?.[1];
  const remember=id=>{if(id)try{sessionStorage.setItem('douju.project',id)}catch{}};
  function recent(){try{return sessionStorage.getItem('douju.project')}catch{return null}}
  const el=(tag,text,cls)=>{let x=document.createElement(tag);if(text)x.textContent=text;if(cls)x.className=cls;return x};
  const button=(t,fn)=>{let b=el('button',t);b.type='button';b.onclick=fn;return b};
  async function projects(){const list=await all('dramas');return list.filter(x=>Number.isInteger(+x.id)&&+x.id>0)}
  function selected(list){return list.find(x=>String(x.id)===(current()||recent()))||list[0]}
  window.openDoujuCanvas=async()=>{
    let project;
    try{project=selected(await projects())}catch{return alert('读取项目失败，请稍后重试')}
    if(!project){alert('请先新建项目，再打开画布');location.assign('/');return}
    remember(project.id);location.assign('/film/'+project.id+'/canvas');
  };
  const root=el('section',null,'dj-shared'),launch=button('模型与素材',open),panel=el('div',null,'dj-sheet');
  panel.hidden=true;root.append(launch,panel);document.body.append(root);
  let rev=0,previous='',anchor='',busy=false;
  function close(){panel.hidden=true;rev++;anchor=''}
  function open(){if(!panel.hidden){close();return}panel.hidden=false;panel.textContent='正在读取项目…';refresh()}
  function track(){
    if(previous!==location.href){document.body.classList.toggle('dj-hub-view',location.pathname==='/free-create');previous=location.href;remember(current());close()}
    const enabled=/^\/film\/\d+\/canvas\/?$|^\/free-create\/?$/.test(location.pathname);
    root.hidden=!enabled;
    if(enabled&&location.pathname.includes('canvas')&&!root.querySelector('a')){
      const link=el('a','中台');link.href='/free-create';root.insertBefore(link,launch)
    }
    if(root.querySelector('a'))root.querySelector('a').hidden=!current();
  }
  const urlOf=v=>{if(!v)return '';if(/^https:\/\//.test(v))return v;if(/^[a-z]+:|^\/\/|\.\./i.test(v))return '';return '/static/'+v.replace(/^\/?(static\/)?/,'')};
  async function refresh(){
    if(panel.hidden||busy)return;busy=true;const token=rev;
    try{
      const [list,configs,assets,images,videos]=await Promise.all([projects(),get('ai-configs'),all('assets'),all('images'),all('videos')]);
      const pick=selected(list),d=pick?await get('dramas/'+pick.id):{};
      if(token!==rev)return;
      const sig=JSON.stringify([list.map(x=>[x.id,x.title]),configs.map(c=>[c.id,c.name,c.default_model,c.model,c.is_active,c.is_default]),d,assets,images,videos]);
      if(anchor===sig)return;
      anchor=sig;const scroll=panel.scrollTop;panel.replaceChildren();
      const head=el('div',null,'dj-head');head.append(el('strong','模型与素材'),button('关闭',close));panel.append(head);
      if(list.length){
        const select=el('select');select.setAttribute('aria-label','当前项目');
        list.forEach(x=>select.add(new Option(x.title,String(x.id),false,x.id===pick.id)));
        select.onchange=()=>{remember(select.value);if(current())location.assign('/film/'+select.value+'/canvas');else{anchor='';refresh()}};
        panel.append(select);
      }
      const nav=el('div',null,'dj-head');
      nav.append(button('项目',()=>location.assign(pick?'/film/'+pick.id:'/')),button(current()?'中台':'画布',()=>current()?location.assign('/free-create'):window.openDoujuCanvas()),button('编辑配置',()=>location.assign('/ai-config')));
      panel.append(nav,el('h3','默认模型'));
      for(const [k,label] of Object.entries({text:'文本',image:'生图',storyboard_image:'分镜图',video:'视频'})){
        let pool=configs.filter(c=>c.service_type===k&&c.is_active!==false),c=pool.find(x=>x.is_default)||pool[0];
        if(!c&&k==='storyboard_image')c=configs.find(x=>x.service_type==='image'&&x.is_active!==false&&x.is_default)||configs.find(x=>x.service_type==='image'&&x.is_active!==false);
        let line=el('div',null,'dj-line');line.append(el('span',label),el('b',c?.default_model||(Array.isArray(c?.model)?c.model[0]:c?.model)||'未配置'));panel.append(line);
      }
      for(const [key,title] of [['characters','角色'],['props','道具与产品'],['scenes','场景']]){
        const rows=d[key]||[];panel.append(el('h3',title+' · '+rows.length));
        for(const item of rows){
          const name=item.location||item.name||item.title,description=[name,item.appearance,item.description||item.prompt].filter(Boolean).join('，');
          const b=button(name,()=>{const area=document.querySelector('.free-create-page textarea');if(!area){alert(description);return}
            area.value=[area.value,description].filter(Boolean).join('\n');area.dispatchEvent(new Event('input',{bubbles:true}));close();area.focus()});
          b.title=description;panel.append(b);
        }
      }
      const media=new Map();
      function add(v,type,name){const url=urlOf(v);if(url&&!media.has(url))media.set(url,{type,name})}
      for(const ep of d.episodes||[]){
        for(const s of ep.storyboards||[]){add(s.image_url,'image',s.title);add(s.video_url,'video',s.title)}
        add(ep.video_url,'video',ep.title);
      }
      for(const a of [...images,...videos,...assets]){
        if(a.drama_id&&String(a.drama_id)!==String(pick?.id))continue;
        if(a.status&&['pending','processing','failed'].includes(a.status))continue;
        add(a.image_url||a.video_url||a.url||a.local_path,a.video_url?'video':a.type||'image',a.name||a.prompt);
      }
      panel.append(el('h3','项目与共享媒体 · '+media.size));
      const grid=el('div',null,'dj-grid');
      for(const [url,{type,name}] of media){
        const video=type==='video'||/\.mp4($|\?)/i.test(url);
        const box=el('figure'),m=el(video?'video':'img');if(video){m.controls=true;m.playsInline=true;m.preload='metadata'}else{m.loading='lazy';m.alt=name||'图片'}
        m.src=url;box.append(m,el('figcaption',name||type));if(!video&&!current()&&url.startsWith('/static/'))box.append(button('用作视频首帧',()=>{if(window.doujuSelectFrame?.(url))close();else alert('无法选用这张图片')}));
        grid.append(box);
      }
      panel.append(grid);panel.scrollTop=scroll;
    }catch{if(token===rev){anchor='';panel.replaceChildren(button('关闭',close),button('读取失败，重试',refresh))}}
    finally{busy=false}
  }
  track();setInterval(track,250);setInterval(()=>{if(!document.hidden&&!panel.hidden)refresh()},2500);
  window.addEventListener('pageshow',track);
})();


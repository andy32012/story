'use strict';

window.createStoryAudio = ({prose,reader,toast,locationInChapter,go}) => {
  const P = window.StoryPerformance;
  const $ = id=>document.getElementById(id);
  const dock=$('audio-dock'), top=$('listen'), button=$('chapter-play'), toggle=$('audio-toggle');
  const seek=$('audio-seek'), select=$('speaker'), settings=$('audio-settings'), mode=$('engine');
  const store = (k,v)=>{try{localStorage.setItem('story.audio.'+k,JSON.stringify(v));}catch{}};
  const get = k=>{try{return JSON.parse(localStorage.getItem('story.audio.'+k));}catch{return null;}};
  const rates=[.8,.9,1,1.1,1.25,1.4,1.6];
  let speed=rates.includes(get('speed'))?get('speed'):1;
  $('audio-rate').textContent=speed+'×';
  $('follow').checked=get('follow')!==false;
  $('continue').checked=get('next')!==false;
  $('volume-audio').value=get('volume')??1;
  mode.value=get('engine')==='system'?'system':'cast';
  let chapter, next, jumping, paragraphs=[], lines=[], changes={}, pos=0, finished=false, fromMenu=false;
  let playing=false, active=false, revision=0, currentP, gapTimer, awaiting=0;
  let ctx, main, source, paused, speech, data, dictionary, loading, assets, downloadAbort;
  let pool=[], queued=new Map(), busy=false, waitTimer, releaseTimer;
  const json = async file=>{
    const response=await fetch('./'+file+'.json?v=1');
    if(!response.ok)throw Error(file);
    return response.json();
  };
  function prepare(){
    if(!loading) loading=Promise.all([json('cast'),json('pronunciation')]).then(([score,pronunciation])=>{
      data=score; dictionary=P.lexicon(pronunciation);
    }).catch(e=>{loading=null;throw e;});
    return loading;
  }
  function status(message=''){
    $('audio-status').hidden=!message;
    $('audio-status').textContent=message;
  }
  function buttons(){
    const label=playing?'暫停':'播放';
    const ico=playing?'#i-pause':'#i-play';
    toggle.setAttribute('aria-label',label);
    toggle.querySelector('use').setAttribute('href',ico);
    button.querySelector('use').setAttribute('href',ico);
    button.querySelector('span').textContent=label+'有聲書';
    top.setAttribute('aria-label',label+'有聲書');
    top.title=label+'有聲書';
    top.querySelector('use').setAttribute('href',playing?'#i-pause':'#i-phones');
    $('audio-prev').disabled=!pos;
    $('audio-next').disabled=!lines.length||(pos===lines.length-1&&!next);
    seek.disabled=!lines.length;
    select.disabled=!lines.length;
  }
  const actor = n=>Number.isInteger(changes[n])&&data.voices[changes[n]]?changes[n]:lines[n].role;
  function update(follow=true){
    buttons();
    if(!active||!lines.length)return;
    const line=lines[pos], who=actor(pos);
    const caption=data.voices[who][0];
    $('audio-person').textContent=caption==='我'?'隊長':caption;
    $('audio-quote').textContent=line.text;
    $('audio-count').textContent=(pos+1)+' / '+lines.length;
    seek.max=lines.length-1;seek.value=pos;
    seek.setAttribute('aria-valuetext','第 '+(pos+1)+' 句，共 '+lines.length+' 句');
    select.value=who;
    const p=paragraphs[line.pi];
    if(currentP!==p){
      currentP?.classList.remove('reading-now');
      currentP=p;p.classList.add('reading-now');
    }
    if(follow&&$('follow').checked&&!settings.matches(':focus-within')){
      const rect=p.getBoundingClientRect();
      const bottom=dock.getBoundingClientRect().top-19;
      if(rect.top<72||rect.bottom>bottom)window.scrollBy({top:rect.top-Math.max(76,(bottom-rect.height)*.4),behavior:'instant'});
    }
    store('pos.'+chapter.id,[pos,line.text]);
  }
  function showPrefs(show){
    settings.hidden=!show;
    $('audio-prefs').setAttribute('aria-expanded',String(show));
  }
  function refreshOptions(){
    const ids=[...new Set([1,0,...lines.map(l=>l.role),...Object.values(changes)])];
    const group=(title,values)=>{
      const g=document.createElement('optgroup');g.label=title;
      values.forEach(i=>{
        if(data.voices[i])g.append(new Option(i===0?'隊長（我）':data.voices[i][0],i));
      });
      return g;
    };

    select.replaceChildren(group('本章角色',ids),group('其他角色',data.voices.map((_,n)=>n).filter(n=>!ids.includes(n))));
  }
  function stopOutput(){
    revision++;
    clearTimeout(gapTimer);gapTimer=null;clearTimeout(waitTimer);
    if(source){source.onended=null;try{source.stop();}catch{} source.disconnect();source=null;}
    if(speech){speech.onend=speech.onerror=null;window.speechSynthesis?.cancel();speech=null;}
    paused=false;
  }
  function terminate(){
    clearTimeout(releaseTimer);
    downloadAbort?.abort();downloadAbort=null;
    for(const w of pool){clearTimeout(w.watch);w.worker.terminate();}
    pool=[];queued.clear();
    if(assets){URL.revokeObjectURL(assets.runtime);URL.revokeObjectURL(assets.glue);assets=null;}
    if(ctx){ctx.close().catch(()=>{});ctx=null;main=null;}
    busy=false;
  }
  function hide(){
    awaiting++;
    active=false;playing=false;
    stopOutput();queued.clear();showPrefs(false);status();
    currentP?.classList.remove('reading-now');currentP=null;
    dock.hidden=true;
    reader.classList.remove('listening');
    if(ctx&&!jumping)ctx.suspend().catch(()=>{});
    if(downloadAbort||busy)terminate();
    else {clearTimeout(releaseTimer);releaseTimer=setTimeout(terminate,45000);}
    buttons();
  }
  function report(message,error){
    if(error)console.warn('Story audio',error);
    stopOutput();playing=false;terminate();buttons();status(message);
  }
  function failed(error){
    if(!active||mode.value!=='cast')return;
    const wasPlaying=playing;
    report('配音載入失敗，可再按播放重試，或在設定切換為裝置朗讀。',error);
    if(wasPlaying&&voices().length){
      mode.value='system';settingsInfo();playing=true;
      status('多角色配音暫時無法使用，改用裝置朗讀。');
      speak();
    }
  }
  function unlock(){
    clearTimeout(releaseTimer);
    if(mode.value!=='cast')return;
    if(!ctx){
      ctx=new (window.AudioContext||window.webkitAudioContext)();
      main=ctx.createGain();main.connect(ctx.destination);main.gain.value=Number($('volume-audio').value);
    }
    if(ctx.state!=='running')ctx.resume().catch(()=>{});
  }
  function addWorker(){
    const slot={worker:new Worker('./voice-worker.js?v=1'),ready:false,job:null};
    pool.push(slot);
    const guard=()=>{
      clearTimeout(slot.watch);
      slot.watch=setTimeout(()=>{if(pool.includes(slot))failed(Error('朗讀逾時'));},90000);
    };
    slot.guard=guard;
    const crash=e=>{
      if(!pool.includes(slot))return;
      clearTimeout(slot.watch);
      if(pool.length>1 && slot!==pool[0]){
        slot.worker.terminate();pool=pool.filter(s=>s!==slot);
        if(slot.job&&queued.get(slot.job.index)===slot.job)queued.delete(slot.job.index);
        pump();
      } else failed(e);
    };
    slot.worker.onerror=crash;
    slot.worker.onmessage=({data:msg})=>{
      if(!pool.includes(slot))return;
      clearTimeout(slot.watch);
      if(msg.error)return crash(msg.error);
      slot.ready=true;
      if(msg.samples&&slot.job){
        const job=slot.job;
        if(queued.get(job.index)===job)job.samples=msg.samples;
        slot.job=null;
      }
      pump();
    };
    guard();slot.worker.postMessage({assets});
  }
  async function boot(){
    if(busy||pool.length)return;
    busy=true;
    const control=downloadAbort=new AbortController();
    const timeout=setTimeout(()=>control.abort(),155000);
    try{
      status('正在準備多角色配音…');
      const loaded=await P.download(percent=>{
        if(control===downloadAbort&&playing)status('正在準備配音 · '+percent+'%');
      },control.signal);
      if(control!==downloadAbort) {
        URL.revokeObjectURL(loaded.runtime);URL.revokeObjectURL(loaded.glue);return;
      }
      assets=loaded;busy=false;downloadAbort=null;
      if(playing)status('正在合成聲音…');
      addWorker();
      if((navigator.hardwareConcurrency||2)>=4 && (navigator.deviceMemory||4)>=4) {
        try{addWorker();}catch{} // The first worker can speak independently.
      }
      $('voice-info').textContent='多角色朗讀 · 點正文可跳段';
    }catch(e){if(control===downloadAbort||(!busy&&!pool.length&&assets))failed(e);}
    finally{clearTimeout(timeout);}
  }
  function pump(){
    if(!playing||!active||mode.value!=='cast'||!lines.length||!pool.length)return;
    for(const n of queued.keys())if(n<pos-1||n>pos+5)queued.delete(n);
    for(const w of pool){
      if(!w.ready||w.job)continue;
      let n=pos;
      while(n<lines.length&&queued.has(n))n++;
      if(n>=lines.length||n>pos+4)break;
      const params=P.parameters(lines[n],data.voices[actor(n)],speed);
      const ids=dictionary(lines[n].text);
      if(!ids.length){failed(Error('無法辨識文字'));return;}
      const job={index:n,params};
      queued.set(n,job);w.job=job;w.guard();w.worker.postMessage({...params,ids});
    }
    const current=queued.get(pos);
    if(!source&&!gapTimer&&current?.samples)playSamples(current);
  }
  function finishLine(ticket){
    if(!playing||revision!==ticket)return;
    gapTimer=setTimeout(()=>{
      gapTimer=null;
      if(revision!==ticket||!playing)return;
      if(pos+1<lines.length){pos++;speak();}
      else if(next&&$('continue').checked)advance();
      else{playing=false;finished=true;status(next?'本章播放完畢':'全書播放完畢');store('pos.'+chapter.id,null);buttons();}
    },Math.round(lines[pos].gap/speed));
  }
  function advance(){
    if(!next)return;
    stopOutput();queued.clear();playing=false;
    jumping=next.id;fromMenu=false;go(next);
  }
  function playSamples({params,samples}){
    clearTimeout(waitTimer);status();
    const ticket=revision;
    const audio=ctx.createBuffer(1,samples.length,8000);
    audio.copyToChannel(samples,0);
    const node=source=ctx.createBufferSource();
    const gain=ctx.createGain();
    const time=ctx.currentTime;
    const dur=audio.duration/params.pitch;
    const urgent=params.feel==='急喊'||params.feel==='驚愕', soft=params.feel==='低語';
    const contour=urgent?1.085:soft?.973:params.feel==='輕快'?1.06:1.018;
    node.buffer=audio;node.connect(gain);gain.connect(main);
    // Light sentence-level phrasing; leave lexical tones intact.
    node.playbackRate.setValueAtTime(params.pitch,time);
    node.playbackRate.linearRampToValueAtTime(params.pitch*contour,time+dur*(urgent?.23:.38));
    node.playbackRate.linearRampToValueAtTime(params.pitch,time+dur*.76);
    node.playbackRate.linearRampToValueAtTime(params.pitch*params.tail,time+dur*.96);
    gain.gain.setValueAtTime(.84*params.level,time);
    gain.gain.linearRampToValueAtTime(params.level,time+Math.min(.17,dur*.28));
    if(params.feel==='遲疑'||params.feel==='悲傷'){
      for(const step of [.33,.45,.57]) {
        gain.gain.linearRampToValueAtTime(params.level*.74,time+dur*step);
        gain.gain.linearRampToValueAtTime(params.level*.94,time+dur*(step+.05));
      }
    }
    gain.gain.linearRampToValueAtTime(params.level*(soft?.75:1),time+dur*.68);
    gain.gain.linearRampToValueAtTime(params.level*(params.tail<.98?.70:.94),time+dur);
    node.onended=()=>{
      node.disconnect();gain.disconnect();
      if(source!==node||ticket!==revision)return;
      source=null;finishLine(ticket);
    };
    node.start();
    if(ctx.state!=='running')status('瀏覽器暫停了聲音，請按暫停再按播放。');
  }
  function voices(){
    return (window.speechSynthesis?.getVoices()||[]).filter(v=>/^(zh|cmn)/i.test(v.lang)&&!/HK|yue|粵|粤/i.test(v.lang+v.name))
      .sort((a,b)=>Number(/TW/i.test(b.lang))-Number(/TW/i.test(a.lang)));
  }
  function deviceSpeak(ticket){
    if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)return report('裝置不支援朗讀，請改用多角色配音。');
    const line=lines[pos],row=data.voices[actor(pos)];
    const p=P.parameters(line,row,speed);
    const synth=window.speechSynthesis;
    const u=speech=new SpeechSynthesisUtterance(line.text);
    const all=voices();
    const group=all.filter(v=>row[4]?/female|hanhan|meijia|tingting|xiaoxiao|hsiao|小曉|女/i.test(v.name):/\bmale|yunjh|yunxi|yunyang|kangkang|yating-m|zhiyu|男/i.test(v.name));
    const choices=group.length?group:all;
    if(choices.length)u.voice=choices[row[1]%choices.length];
    u.lang=u.voice?.lang||'zh-TW';u.rate=Math.min(2,p.rate*.98);u.pitch=p.pitch;
    u.volume=p.level*Number($('volume-audio').value);
    u.onend=()=>{if(ticket===revision){clearTimeout(waitTimer);speech=null;finishLine(ticket);}};
    u.onerror=()=>{if(ticket===revision)report('裝置沒有可用的中文聲音，請改用多角色配音。');};
    waitTimer=setTimeout(()=>{if(ticket===revision)report('裝置朗讀沒有回應，請再按播放。');},55000);
    synth.speak(u);
  }
  function speak(){
    if(!playing||!lines.length)return;
    const ticket=revision;
    finished=false;
    update();
    if(mode.value==='system'){deviceSpeak(ticket);return;}
    if(!pool.length){boot();return;}
    clearTimeout(waitTimer);
    waitTimer=setTimeout(()=>{if(ticket===revision&&!source&&playing)status('正在合成下一句…');},750);
    pump();
  }
  function jump(n,play=true){
    if(!lines.length)return;
    stopOutput();pos=Math.min(lines.length-1,Math.max(0,n));playing=play;
    status();update();
    if(play){
      try{unlock();speak();}catch(e){failed(e);}
    }
  }
  function pause(){
    playing=false;clearTimeout(waitTimer);
    if(source&&ctx){paused=true;ctx.suspend().catch(()=>stopOutput());}
    else {stopOutput();gapTimer=null;}
    buttons();status('已暫停');
  }
  async function start(auto=false){
    if(!chapter)return;
    if(playing){pause();return;}
    if(source&&paused){
      showPrefs(false);
      paused=false;playing=true;unlock();buttons();status();pump();return;
    }
    showPrefs(false);
    const request=++awaiting;
    const first=!active;
    active=true;playing=true;dock.hidden=false;reader.classList.add('listening');buttons();
    let audioError;
    try{unlock();}catch(e){audioError=e;}
    if(!lines.length){
      status('正在準備本章…');
      try{
        await prepare();
        if(request!==awaiting||!active||!chapter)return;
        lines=P.score(paragraphs,chapter.id,data);
        if(!lines.length)throw Error('Empty');
        refreshOptions();
        const last=get('pos.'+chapter.id);
        let begin=0;
        if(!auto&&last&&lines[last[0]]?.text===last[1])begin=last[0];
        else if(!auto&&first&&scrollY>100){
          const el=prose.children[Math.floor(locationInChapter())-1];
          begin=Math.max(0,lines.findIndex(l=>l.pi>=paragraphs.indexOf(el)));
        }
        pos=begin;update();
      }catch(e){if(request===awaiting)report('本章配音資料未載入，請按播放重試。',e);return;}
    }
    if(!playing)return;
    if(audioError)return failed(audioError);
    if(finished)pos=0;
    if(!busy)status();speak();
  }
  function settingsInfo(){
    $('voice-info').textContent=mode.value==='system'?'裝置朗讀 · 聲音依系統而異':assets?'多角色朗讀 · 點正文可跳段':'多角色朗讀 · 首播需下載約 51 MB';
    $('audio-notes').textContent=(mode.value==='cast'?'多角色配音在本機合成。':'裝置朗讀使用系統的中文聲音，部分角色可能共用聲音。')+'播放時點正文可跳段，角色修改只保存在這台裝置。';
  }
  top.onclick=button.onclick=toggle.onclick=()=>start();
  $('audio-close').onclick=()=>{awaiting++;hide();top.focus({preventScroll:true});};
  $('audio-next').onclick=()=>pos===lines.length-1?advance():jump(pos+1);
  $('audio-prev').onclick=()=>jump(pos-1);
  $('rewind').onclick=()=>{showPrefs(false);jump(0);};
  $('audio-prefs').onclick=()=>{showPrefs(settings.hidden);if(!settings.hidden&&playing)pause();};
  $('audio-rate').onclick=()=>{
    speed=rates[(rates.indexOf(speed)+1)%rates.length];store('speed',speed);
    $('audio-rate').textContent=speed+'×';queued.clear();jump(pos,playing);
  };
  $('volume-audio').oninput=e=>{
    const level=Number(e.target.value);store('volume',level);
    if(main)main.gain.value=level;
  };
  $('follow').onchange=e=>{store('follow',e.target.checked);update();};
  $('continue').onchange=e=>store('next',e.target.checked);
  seek.oninput=()=>{if(playing)pause();$('audio-quote').textContent=lines[Number(seek.value)].text;};
  seek.onchange=()=>jump(Number(seek.value));
  select.onchange=()=>{
    changes[pos]=Number(select.value);store('roles.'+chapter.id,changes);queued.delete(pos);
    showPrefs(false);jump(pos);
  };
  mode.onchange=()=>{
    store('engine',mode.value);settingsInfo();stopOutput();terminate();showPrefs(false);jump(pos);
  };
  prose.addEventListener('click',e=>{
    if(!active||!lines.length||window.getSelection()?.toString())return;
    const paragraph=e.target.closest('p');
    const index=paragraphs.indexOf(paragraph);
    const n=lines.findIndex(l=>l.pi===index);
    if(n>=0){showPrefs(false);jump(n);}
  });
  document.addEventListener('keydown',e=>{
    if(!active||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'){if(!settings.hidden)showPrefs(false);else hide();}
    if(e.code==='Space'&&e.target.matches('body,#chapter-title')){e.preventDefault();start();}
  });
  window.addEventListener('pagehide',()=>{hide();terminate();});
  settingsInfo();
  return {
    request(ch){
      if(ch===chapter){if(!playing)start();return;}
      jumping=ch.id;fromMenu=true;
      try{unlock();}catch{}
      go(ch);
    },
    leave(id){
      awaiting++;hide();
      if(id!==jumping)jumping=null;
      chapter=next=null;lines=[];paragraphs=[];pos=0;finished=false;
      top.disabled=button.disabled=true;
    },
    attach(ch,following){
      chapter=ch;next=following;
      changes=get('roles.'+ch.id)||{};
      top.disabled=button.disabled=false;
      paragraphs=Array.from(prose.querySelectorAll('p'));
      const auto=ch.id===jumping;jumping=null;
      if(auto)start(!fromMenu);
      fromMenu=false;
    }
  };
};

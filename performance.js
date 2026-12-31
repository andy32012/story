'use strict';
/* Score format: voices = [character, AISHELL speaker ID, pitch, rate, feminine].
   Each dialogue character encodes a voice row, starting at U+0100. */
window.StoryPerformance = (() => {
  const resources = [
    ['runtime','ort.wasm.min.js',48327,'65e09376df69107e881b5c34d2d37aed333a366b6d941073ec518168e269b87d'],
    ['glue','ort-wasm-simd-threaded.mjs',20856,'30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8'],
    ['wasm','ort-wasm-simd-threaded.wasm',11210254,'71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4'],
    ['model','vits-aishell3.int8.onnx',39870124,'5ef667dbbe0795688da93d779828cf38e6ad8ef8e82aa7dc5804873a50556057']
  ];
  const cdn='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
  const hf='https://huggingface.co/csukuangfj/vits-zh-aishell3/resolve/ae95e353daa4b3fa413d5ec298532a1ae37300cc/';
  async function download(notify,signal) {
    const total = resources.reduce((n,entry) => n+entry[2],0);
    let loaded = 0;
    const cache = await Promise.resolve().then(()=>caches.open('story-voice-v1')).catch(()=>null);
    const entries = await Promise.all(resources.map(async ([name,file,size,hash])=>{
      const url = (name==='model'?hf:cdn) + file;
      const cached = await cache?.match(url).catch(()=>null);
      const res = cached || await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal});
      if (!res.ok) throw Error('HTTP '+res.status);
      const read = res.body.getReader();
      const bytes = new Uint8Array(size);
      let index=0;
      while(true) {
        const {done,value}=await read.read();
        if(done) break;
        bytes.set(value,index);
        index+=value.length;
        loaded+=value.length;
        notify(Math.round(loaded/total*100));
      }
      const digest = await crypto.subtle.digest('SHA-256',bytes);
      const checksum = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
      if (size!==index || checksum!==hash) {
        await cache?.delete(url).catch(()=>{});
        throw Error('Resource integrity: '+file);
      }
      const script = name==='runtime'||name==='glue';
      const blob = new Blob([bytes],{type:script?'text/javascript':name==='wasm'?'application/wasm':'application/octet-stream'});
      if (!cached) await cache?.put(url,new Response(blob)).catch(()=>{});
      return [name,blob];
    }));
    const assets=Object.fromEntries(entries);
    for(const key of ['runtime','glue']) assets[key]=URL.createObjectURL(assets[key]);
    return assets;
  }

  const reading = {'PTT':'批踢踢','Dcard':'迪卡','Threads':'脆','たすけて':'救命','Do':'多','Mi':'咪','La':'拉','〇':'零'};
  const latin = '欸 逼 西 滴 伊 艾夫 基 欸取 愛 傑 開 欸樓 欸姆 恩 歐 屁 邱 阿耳 艾絲 踢 優 微 達布溜 欸克斯 歪 賊'.split(' ');
  const digits='零一二三四五六七八九';
  function lexicon([chars,phrases]) {
    const dictionary=new Map();
    const pair=x=>x.charCodeAt(0)-0x3400;
    for(let j=0;j<chars.length;j+=3) dictionary.set(chars[j],[pair(chars[j+1]),pair(chars[j+2])]);
    for(const [text,v] of Object.entries(phrases))dictionary.set(text,Array.from(v,pair));
    return function tokens(text) {
      text=text.replace(/PTT|Dcard|Threads|たすけて|Do|Mi|La|〇|[a-zA-Z0-9]/g,s=>reading[s]||digits[s]||latin[s.toUpperCase().charCodeAt(0)-65]);
      const sounds=[];
      for(let j=0;j<text.length;) {
        let n=Math.min(6,text.length-j);
        while(n&&!dictionary.has(text.slice(j,j+n)))n--;
        if(n) {
          const v=dictionary.get(text.slice(j,j+n));
          for(let k=0;k<v.length;k+=2) sounds.push([v[k],v[k+1],text[j+k/2]]);
          j+=n;
        } else {
          if(/[，、。！？：；…—,!?]/.test(text[j])&&sounds.length&&sounds.at(-1))sounds.push(null);
          j++;
        }
      }
      const tone=v=>(v-29)%5+1;
      const ids=[0];
      sounds.forEach((s,j)=>{
        if(!s){if(j<sounds.length-1)ids.push(0);return;}
        const [onset,final,char]=s;
        const t=tone(final),next=sounds[j+1]?tone(sounds[j+1][1]):0;
        let change=t;
        if(char==='一'&&next&&next<5&&sounds[j-1]?.[2]!=='第'&&!/[零一二三四五六七八九十點]/.test(sounds[j+1][2]))change=next===4?2:4;
        else if(char==='不'&&next===4)change=2;
        else if(t===3&&next===3)change=2;
        ids.push(onset,final+change-t,3);
      });
      return ids.length>1?ids.concat(0,1):[];
    };
  }

  // pace, pitch, level, breath, duration variance, end pitch, pause (ms)
  const moods={
    敘述:[1,1,.78,.48,.39,.978,190], 交談:[1.035,1.02,.84,.53,.49,.99,140],
    低語:[.84,.946,.31,.74,.30,.947,410], 遲疑:[.88,.99,.57,.58,.65,.97,475],
    急喊:[1.17,1.113,1,.64,.5,1.05,85], 緊張:[1.09,1.045,.87,.56,.48,1.01,120],
    悲傷:[.845,.947,.53,.63,.48,.93,470], 輕快:[1.09,1.07,.86,.49,.6,1.041,125],
    疑問:[.992,1.015,.79,.55,.43,1.088,220], 詭異:[.84,.915,.5,.57,.35,.914,510],
    溫柔:[.94,1.01,.66,.49,.4,.981,285], 驚愕:[.94,1.073,.89,.61,.6,1.039,350]
  };
  function direct(text, dialogue, cue) {
    if(/低聲|小聲|輕聲|壓低|耳邊|氣音|悄悄|耳語|貼著.*耳|幾乎聽不見|不敢出聲/.test(cue))return '低語';
    if(/大喊|尖叫|吼|嘶喊|咆哮|大叫|喊破|喊著/.test(cue)||/快跑|快走|小心！|不要動！|快點！|救命！|讓開！|住手！|抓我！|放開|^不要！/.test(text))return '急喊';
    if(/哽咽|哭著|鼻音|啜泣|眼淚|嗚咽|泣不成聲/.test(cue)||/對不起|想哭|淚水|哭了|鼻子一酸|我以為那是你/.test(text))return '悲傷';
    if(/發抖|聲音.*抖|結巴|遲疑|顫抖/.test(cue)||/…/.test(text))return '遲疑';
    if(/笑著|開心|大笑|哈哈|興奮/.test(cue)||/哈哈|太好啦|太好了|笑了起來/.test(text))return '輕快';
    if(/！/.test(text))return /喊|衝|趕快|跑|別|媽！|右腳|不要|退後/.test(cue+text)?'急喊':'驚愕';
    if(/我的聲音有點抖|一直發抖|我屏住呼吸|吞了口口水/.test(text))return '遲疑';
    if(/那天晚上十一點五十三分|小琪啊，回來了|壓低了聲音|喀。|腳步聲停|深呼吸|你聽。|像怕吵醒|很小很小聲/.test(text))return '低語';
    if(/互相認親戚|還不睡喔|快了。|也說快了|好笑|好開心|笑出來|好厲害|了不起|得意|笑了笑/.test(text))return '輕快';
    if(/安靜|一片漆黑|腳步聲|沒有人|消失|什麼都沒有|滴答|燈滅|口哨|死了六年|等了很久|天花板|黑漆漆|沒有聲音|聽不見|他多說的兩個字/.test(text))return '詭異';
    if(/衝|撞|用力|拚命|來不及|一把|猛地|爆炸|摔|踩空|砰|急忙|趕快|急促|飛出去|撲|我大喊/.test(text))return '緊張';
    if(/輕輕|安慰|溫柔|笑著說|摸摸|阿公帶你去吃冰|這顆甜|留給他/.test(cue+text))return '溫柔';
    if(text.includes('？'))return '疑問';
    return dialogue?'交談':'敘述';
  }
  function chunks(s) {
    const out=[];
    for(const part of s.match(/[^。！？；…]+[。！？；…]*|[。！？；…]+/g)||[]) {
      let rest=part;
      while(rest.length>23 || (rest.length>16&&rest.slice(6,15).includes('，'))) {
        const cut=Math.max(rest.lastIndexOf('，',16),rest.lastIndexOf('、',16));
        const n=cut>=6?cut+1:20;
        out.push(rest.slice(0,n));rest=rest.slice(n);
      }
      if(rest)out.push(rest);
    }
    return out;
  }
  function score(paragraphs,chapter,data) {
    const lines=[];
    const [size,casting]=data.chapters[chapter]||[];
    let quote=0;
    const valid=size===paragraphs.length&&casting.length===paragraphs.reduce((a,p)=>a+(p.textContent.match(/「/g)||[]).length,0);
    paragraphs.forEach((p,pi)=>{
      const line=p.textContent.trim();
      const pieces=line.split(/「([^」]*)」/);
      pieces.forEach((part,j)=>{
        const spoken=j%2===1;
        const role=spoken?(valid?casting.charCodeAt(quote++)-256:1):1;
        const cue=spoken?((pieces[j-1]||'').slice(-14)+' '+(pieces[j+1]||'').split('。')[0].slice(0,16)):'';
        const mood=spoken?direct('',true,cue):'';
        const phrases=chunks(part);
        for(const raw of phrases) {
          const text=raw.trim();
          if(!/[一-鿿〇A-Za-z0-9たすけて]/.test(text)) {
            if(text.includes('…')&&lines.length)lines.at(-1).gap+=340;
            continue;
          }
          const feel=mood&&mood!=='交談'?mood:direct(text,spoken,'');
          const pause=/…$/.test(text)?525:/[，、]$/.test(text)?95:/[。！？；]$/.test(text)?moods[feel][6]:55;
          lines.push({pi,text,role,feel,gap:pause,spoken});
        }
      });
      if(lines.length)lines.at(-1).gap+=p.nextElementSibling?.tagName==='HR'?850:140;
    });
    return lines;
  }
  function parameters(line,row,speed) {
    const [,voice,timbre,cadence]=row;
    const [pace,inflection,level,energy,variation,tail]=moods[line.feel];
    const pitch=timbre*inflection;
    return {voice,level,energy,variation,pitch,tail,feel:line.feel,rate:pace*cadence*speed,
      duration:Math.min(1.45,Math.max(.61,.86*pitch/(speed*pace*cadence)))};
  }
  return {lexicon,score,download,parameters};
})();

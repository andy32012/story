// Run from the repo root with: node tests/audio.cjs
const fs = require('node:fs');
const assert = require('node:assert/strict');
global.window = global;
require('../performance.js');
const cast = require('../cast.json');
const P = window.StoryPerformance;
const tokens = P.lexicon(require('../pronunciation.json'));
const read = name => fs.readFileSync(name,'utf8');
const counts = {chapters:0,spoken:0,lines:0};
const seen = new Set();
const voices = new Set(cast.voices.map(v=>v[1]));
assert.equal(voices.size,cast.voices.length);
for(const [,file] of read('README.md').matchAll(/\(([^)]+\.md)\)/g)){
  const ch=('一二三四五'.indexOf(file[1])+1)+'/'+parseInt(file.split('/')[1],10);
  const ps=read(file).trim().split('\n').slice(1).map(l=>l.trim().replaceAll('*',''))
    .filter(l=>l&&l!=='---').map(textContent=>({textContent}));
  const lines=P.score(ps,ch,cast);
  assert.equal(ps.length,cast.chapters[ch][0],ch);
  assert.equal(ps.reduce((n,p)=>n+(p.textContent.match(/「/g)||[]).length,0),cast.chapters[ch][1].length,ch);
  counts.chapters++;
  counts.lines+=lines.length;
  for(const l of lines){
    const row=cast.voices[l.role], params=P.parameters(l,row,1);
    const ids=tokens(l.text);
    seen.add(params.voice);
    assert(ids.length>0&&ids.every(i=>Number.isInteger(i)&&i>=0&&i<=218),l.text);
    assert(params.voice>=0&&params.voice<174&&params.level<=1&&params.duration>0,ch);
    if(l.spoken)counts.spoken++;
  }
  if(ch==='1/1'){
    const find=t=>lines.find(l=>l.text.includes(t));
    for(const [t,who] of [['阿公死了','旁白'],['明天幾點','饅頭'],['你手機也設','我'],['阿公帶你','阿公']])
      assert.equal(cast.voices[find(t).role][0],who);
    assert.equal(find('你不要動').feel,'急喊');
    assert.equal(find('真的嗎').feel,'疑問');
  }
}
assert.equal(counts.chapters,86);
console.log(counts,seen.size,'distinct speaker IDs');

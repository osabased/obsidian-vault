import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root=path.resolve('vcopy-cost'); process.chdir(root);
const imp=p=>import(pathToFileURL(path.join(root,'tools/lib',p)).href);
const {lookupExcerpts}=await imp('excerpts.mjs'); const {sessionView}=await imp('reach.mjs'); const {warmIndex}=await imp('index.mjs');
const proj=path.join(root,'..','exam-proj');
const {notes}=await sessionView(undefined,proj); await warmIndex();
const probes=JSON.parse(fs.readFileSync('C:/Users/Lowle/vaults/vault/.claude/evals/model-recheck/probes.json','utf8'));
const STOP=new Set('a an the of and or to in on for with by is are was were be it its as at from that this which what how many who does do did their there'.split(' '));
const aw=a=>[...new Set(a.toLowerCase().split(/[^\p{L}\p{N}.\-_]+/u).filter(w=>w&&!STOP.has(w)))];
let tot={own:0,other:0,raw:0,n:0,secs:0,ownSecs:0,dupSec:0,answerSecChars:0,sectionsWithAnswerTok:0};
const rows=[];
for(const [page,list] of Object.entries(probes)) for(const {q,a} of list){
  const r=lookupExcerpts(notes,q,{budget:+process.env.B||6000}); const f=r[0]?.found??[];
  let own=0,other=0,raw=0,otherPages=new Set(),seen=new Set(),dup=0;
  const toks=aw(a);
  let best=0,bestKey='';
  for(const s of f){const L=s.text.length; if(s.label==='raw file')raw+=L; else if(s.key===page)own+=L; else {other+=L;otherPages.add(s.key)}
    if(seen.has(s.text))dup+=L; seen.add(s.text);
    const t=s.text.toLowerCase(); const c=toks.filter(w=>t.includes(w)).length/toks.length; if(c>best){best=c}}
  rows.push({page:page.split('/')[1],own,other,raw,np:otherPages.size,ns:f.length,dup,best:+best.toFixed(2),ownRank:f.findIndex(s=>s.key===page)});
}
console.table(rows);
const sum=k=>rows.reduce((s,r)=>s+r[k],0);
console.log('B',process.env.B,'own',sum('own')/50,'other',sum('other')/50,'raw',sum('raw')/50,'dup',sum('dup'),'ownMissing',rows.filter(r=>r.ownRank<0).length);

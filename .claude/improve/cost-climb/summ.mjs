import fs from 'node:fs';
const d=process.argv[2]||'.';
for(const f of fs.readdirSync(d).filter(f=>f.endsWith('.json')).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
 const l=fs.readFileSync(d+'/'+f,'utf8').trim().split('\n').pop(); try{const j=JSON.parse(l);console.log(f.replace('.json',''),j.metrics.pass,j.metrics.chars_per,j.metrics.ms_per)}catch{console.log(f,'bad')}}

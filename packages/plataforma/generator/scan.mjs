// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import fs from "fs"; import path from "path"; import {execSync} from "child_process";
const files = execSync(`git diff --name-only`,{encoding:"utf8",maxBuffer:1e8}).trim().split("\n").filter(f=>/\.tsx?$/.test(f));
const re=/(import|export)\s+(type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\}|\*\s+as\s+(\w+))?\s*from\s*["']([^"']+)["']/g;
const out={};
const exists=p=>[".ts",".tsx","/index.ts","/index.tsx"].some(x=>fs.existsSync(p+x))||fs.existsSync(p);
for(const f of files){const s=fs.readFileSync(f,"utf8");let m;
 while((m=re.exec(s))){const spec=m[6];
  let key;
  if(spec.startsWith("@tanmax/plataforma")) key=spec;
  else if(spec.startsWith("~/")||spec.startsWith(".")){const p=spec.startsWith("~/")?path.join(f.split("/").slice(0,2).join("/")+"/app",spec.slice(2)):path.join(path.dirname(f),spec); if(exists(p)||/\.(css|js)/.test(p))continue; key=p;} else continue;
  const e=out[key]??={default:false,names:{},ns:false};
  const typeAll=!!m[2];
  if(m[3]) e.default=true;
  if(m[5]) e.ns=true;
  if(m[4]) for(let n of m[4].split(",")){n=n.trim();if(!n)continue;let t=typeAll;if(n.startsWith("type ")){t=true;n=n.slice(5).trim();}
    const nm=n.split(/\s+as\s+/)[0].trim(); const cur=e.names[nm]; e.names[nm]= cur===undefined? (t?"type":"value") : (cur==="value"||!t?"value":"type");}
 }}
fs.writeFileSync(process.argv[2],JSON.stringify(out,null,1));
let n=0;for(const k in out)n+=Object.keys(out[k].names).length;console.log(Object.keys(out).length,n);
for(const k in out) if(!k.startsWith("@")) console.log(k, out[k].default?"D":"", JSON.stringify(out[k].names));

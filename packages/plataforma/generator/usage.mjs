// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import fs from "fs"; import {execSync} from "child_process";
const files = execSync(`git diff --name-only`,{encoding:"utf8",maxBuffer:1e8}).trim().split("\n").filter(f=>/\.tsx?$/.test(f));
const imports=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const names=new Set(); for(const e of Object.values(imports)) for(const [n,k] of Object.entries(e.names)) if(k==="value") names.add(n);
const use={}; for(const n of names) use[n]={aw:0,call:0,dest:0};
const nameRe=[...names].map(n=>n.replace(/\$/g,"\\$")).join("|");
const re=new RegExp(`(await\\s+)?(?<![\\w.$])(${nameRe})(\\s*<[^()]*>)?\\s*\\(`,"g");
for(const f of files){const s=fs.readFileSync(f,"utf8").split("\n").filter(l=>!/^\s*(import|export .* from)/.test(l)&&!/^\s*\/\//.test(l)&&!/^\s*\*/.test(l)).join("\n");let m;
 while((m=re.exec(s))){const u=use[m[2]];u.call++;if(m[1])u.aw++;}
 for(const n of names){ if(new RegExp(`\\{[^}]*\\b(data|error)\\b[^}]*\\}\\s*=\\s*await\\s+${n}\\s*[<(]`).test(s)) use[n].dest++; }
 // then/Promise.all use
 for(const n of names){ if(new RegExp(`${n}\\([^)]*\\)\\s*\\.then`).test(s)) use[n].aw++; }
}
fs.writeFileSync(process.argv[3],JSON.stringify(use));

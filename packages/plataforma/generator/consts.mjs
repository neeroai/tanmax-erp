// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import fs from "fs"; import {execSync} from "child_process";
const imports=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const over=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));
const names=new Set(); for(const e of Object.values(imports)) for(const [n,k] of Object.entries(e.names)) if(k==="value"&&/^[A-Z][A-Z0-9_]+$/.test(n)&&!over[n]) names.add(n);
const files=execSync(`git diff --name-only`,{encoding:"utf8",maxBuffer:1e8}).trim().split("\n").filter(f=>/\.tsx?$/.test(f)&&fs.existsSync(f));
const src=files.map(f=>fs.readFileSync(f,"utf8")).join("\n");
const out={};
for(const n of names){
  const arr=new RegExp(`\\b${n}\\??\\.(map|filter|flatMap|some|every|find|forEach|reduce|slice|length|indexOf|join)\\b`).test(src)||new RegExp(`\\[\\.\\.\\.${n}\\]|\\.\\.\\.${n}\\b`).test(src);
  const set=new RegExp(`\\b${n}\\.(has|add|size)\\b`).test(src);
  const rec=new RegExp(`\\b${n}\\[|Object\\.(keys|values|entries)\\(${n}\\)|\\b${n}\\.[a-z]`).test(src);
  const inc=new RegExp(`\\b${n}\\.includes\\(`).test(src);
  const numLike=/(_MS|_SCALE|_LIMIT|_CHARS|_ROWS|_DEPTH|_VERSION|_ITEMS|_BATCHES|_SLOTS|_BATCH|_TIMEOUT|_COUNT|_SIZE|_SECONDS|_RETRIES)$|^MAX_/.test(n); // keep in sync with gen.mjs NUMLIKE
  const strLike=/(_ID|_KEY|_CLASS|_DEPARTMENT|_ACCOUNT|_ENTITY_TYPE|_SOURCE_ID|_CHANNEL|_SOURCE)$/.test(n);
  out[n]=numLike?"number::0":strLike?`string::${JSON.stringify(n.toLowerCase().replace(/_/g,"-"))}`:set?"Set<string>::new Set<string>()":arr||inc?"string[]::[]":rec?"Record<string, any>::{}":"";
}
for(const [n,v] of Object.entries(out)) console.log(n,v||"(any)");
fs.writeFileSync(process.argv[4],JSON.stringify(Object.fromEntries(Object.entries(out).filter(([,v])=>v)),null,1));

// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import fs from "fs"; import path from "path";
import { fileURLToPath } from "url";
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,"../../..");
process.argv[2]??=path.join(here,"imports.json");process.argv[3]??=path.join(here,"over.json");process.argv[4]??=path.join(here,"usage.json");process.argv[5]??=path.join(here,"consts.json");
const W_HAND=path.join(here,"hand")+"/";
const imports=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const over=JSON.parse(fs.readFileSync(process.argv[3],"utf8")); // name -> expr
const HEADER="// SPDX-License-Identifier: AGPL-3.0-only\n// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,\n// including ports, remain AGPLv3; serving them over a network requires releasing their source.\n\n// Tanmax replacement written from AGPL call sites only.\n\n";
const WRITE=/^(upsert|delete|update|save|set|create|insert|add|remove|assign|unassign|patch|enable|disable|link|unlink|approve|reject|cancel|complete|submit|withdraw|mark|stop|resume|close|run|push|enqueue|claim|fail|skip|exchange|begin|start|rotate|reveal|verify|migrate|seed|deactivate|apply|post|dismiss|repair|record|void|confirm|override|serve|connect|disconnect|rename|generate|merge|write|decide|open|switch|authorize|scale|deleted|ensure|takes?)[A-Z]/;
const READ=/^(get|read|load|list|find|fetch|peek|select|resolve|evaluate|dedupe|check|pending|planMachine|suggest|search|build|subject|access|chunk|pair|flatten|everyPush|bom|assembly|external|default|created|change|paginating|page|project|strip|stop|closest|collect|derive|expand|split|format|parse|net|normalize|code|slugify|next|operations|cards|fold|truncate|available|field|reference|machineTime|kanban|autoPrint|assign)/;
function classify(name,kind,ctx){
  if(over[name]) return over[name];
  if(consts[name]) return consts[name];
  const pascal=/^[A-Z]/.test(name), screaming=/^[A-Z][A-Z0-9_]+$/.test(name);
  if(ctx.ui && pascal) return /Overlay$/.test(name)?"NullComponent":`placeholderComponent("${name}")`;
  if(/^use[A-Z]/.test(name)) return "emptyHook";
  if(/(Validator|Schema)$/.test(name)) return "looseValidator()";
  if(screaming) return "inertValue()";
  if(pascal && /Error$/.test(name)) return "class "+name+" extends Error { [key: string]: any; constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) { super(message); this.name = "+JSON.stringify(name)+"; } }";
  if(pascal) return "inertValue()";
  const us=usage[name]||{aw:0,call:0,dest:0};
  if(us.call===0) return "inertValue()";
  const plural=/(s|List|Ids|Rows|Map|Keys|Options)$/.test(name)&&!/(Status|Access|Address|Progress|Process|Class|Settings)$/.test(name);
  if(!us.aw){ // sync use
    if(/^(is|has|can|needs|uncovered|unmapped|publishNeeds|should)[A-Z]/.test(name)) return "returnFalse";
    if(/^format[A-Z]/.test(name)||/Message$/.test(name)) return "returnEmptyString";
    if(/Refusal$/.test(name)) return "returnNull";
    if(plural) return "returnEmptyArray";
    return "returnNull";
  }
  if(us.dest){ if(WRITE.test(name)) return "writeUnavailable"; return plural?"readEmptyList":"readNull"; }
  if(/Refusal$/.test(name)) return "returnNull";
  if(!WRITE.test(name)&&plural&&!/^(is|has|can)[A-Z]/.test(name)) return "readLoose";
  if(/^(is|has|can|needs|uncovered|unmapped|publishNeeds|should)[A-Z]/.test(name)) return "returnFalse";
  if(/^(format)[A-Z]/.test(name)) return "returnEmptyString";
  if(/^(ensure|notify|xero|ramp|quickbooks)[A-Z]/.test(name)&&/(^ensure|^notify|OnInstall$)/.test(name)) return "noop";
  if(/^on[A-Z]|Hooks?$/.test(name)) return "noop";
  if(WRITE.test(name)) return "writeUnavailable";
  if(/^(get|read|load|list|find|fetch|select)[A-Z]/.test(name)) return /(s|List|Ids|Rows|Map)$/.test(name)&&!/(Status|Access|Address|Progress|Process|Class)$/.test(name)?"readEmptyList":"readNull";
  return "readNull";
}
const consts=fs.existsSync(process.argv[5]||"")?JSON.parse(fs.readFileSync(process.argv[5],"utf8")):{};
const usage=JSON.parse(fs.readFileSync(process.argv[4],"utf8"));
const used=new Set();
const handNames=(rel)=>{const p=W_HAND+rel+".ts";const strip=(t)=>t.replace(/^(?:\/\/[^\n]*\n|\n)*?\/\/ Tanmax replacement written from AGPL call sites only\.\n/,"");return fs.existsSync(p)?{text:strip(fs.readFileSync(p,"utf8")),names:new Set([...fs.readFileSync(p,"utf8").matchAll(/export\s+(?:declare\s+)?(?:async\s+)?(?:type|const|function|class|interface|enum)\s+(\w+)/g)].map(m=>m[1]))}:{text:"",names:new Set()};};
const NUMLIKE=/(_MS|_SCALE|_LIMIT|_CHARS|_ROWS|_DEPTH|_VERSION|_ITEMS|_BATCHES|_SLOTS|_BATCH|_TIMEOUT|_COUNT|_SIZE|_SECONDS|_RETRIES)$|^MAX_/; // keep in sync with consts.mjs
const missingNumbers=[];
for(const [key,e] of Object.entries(imports)){
  const rel=key.startsWith("@tanmax/plataforma")?(key==="@tanmax/plataforma"?"index":key.slice("@tanmax/plataforma/".length)):key;
  const hand=handNames(rel);
  for(const [name,kind] of Object.entries(e.names)){
    if(name==="default" || !/^[A-Za-z_$][\w$]*$/.test(name) || kind==="type" || hand.names.has(name)) continue;
    // A numeric constant needs a real value: never "number::0" from consts.json or over.json, and never
    // inertValue() (coerces to 0) for a SCREAMING name that reads as a number.
    const typed=typeof consts[name]==="string"?consts[name]:"";
    const zeroOver=typeof over[name]==="string"&&/^number::\s*0+\s*$/.test(over[name]);
    const fromConsts=!over[name]&&typed.startsWith("number::");
    const untyped=!over[name]&&!typed&&/^[A-Z][A-Z0-9_]+$/.test(name)&&NUMLIKE.test(name);
    if(zeroOver||fromConsts||untyped) missingNumbers.push(`${rel}: ${name}`);
  }
}
if(missingNumbers.length){
  console.error(missingNumbers.join("\n"));
  console.error("Add a hand value for each numeric constant.");
  process.exit(1);
}
const files={};
for(const [key,e] of Object.entries(imports)){
  const isPkg=key.startsWith("@tanmax/plataforma");
  const rel=isPkg?(key==="@tanmax/plataforma"?"index":key.slice("@tanmax/plataforma/".length)):key;
  const ui=!isPkg;
  let body=""; const helpers=new Set();
  const lines=[];
  const names=Object.entries(e.names).filter(([n])=>n!=="default");
  const hand=handNames(rel);
  const hasDefault=e.default||e.names.default;
  for(const [n,k] of names){
    if(!/^[A-Za-z_$][\w$]*$/.test(n)||hand.names.has(n)) continue;
    const pascal=/^[A-Z]/.test(n);
    if(k==="type"){lines.push(over["type:"+n]?`export type ${n} = ${over["type:"+n]};`:`export type ${n} = any;`);continue;}
    const expr=classify(n,k,{ui});
    for(const h of ["noop","readEmptyList","readNull","writeUnavailable","writeEnvelope","returnFalse","returnTrue","returnNull","returnEmptyString","returnEmptyArray","inertValue","looseValidator","placeholderComponent","NullComponent","emptyHook","UNAVAILABLE_MESSAGE","unavailableThrow","unavailableError","InertResult","readArray","readLoose","unavailableClient"]) if(new RegExp("\\b"+h+"\\b").test(expr)) helpers.add(h);
    if(expr.startsWith("class ")){lines.push(`export ${expr}`);continue;}
    if(expr.startsWith("function ")){lines.push(`export ${expr}`);continue;}
    const fnLike=/^(readLoose|readArray|noop|readEmptyList|readNull|writeUnavailable|returnFalse|returnTrue|returnNull|returnEmptyString|returnEmptyArray|emptyHook|unavailableThrow)$/.test(expr);
    const ti=expr.indexOf("::");
    if(ti>0){const t=expr.slice(0,ti),ex=expr.slice(ti+2);lines.push(`export const ${n}: ${t} = ${ex};`);}
    else lines.push(fnLike?`export const ${n} = ${expr};`:`export const ${n}: any = ${expr};`);
    if(pascal&&!/^[A-Z][A-Z0-9_]+$/.test(n)&&!expr.startsWith("class ")) lines.push(`export type ${n} = any;`);
  }
  if(hasDefault){const dn=path.basename(rel).replace(/[^A-Za-z0-9]/g,"_");
    const pr=over["props:"+dn];const ex=/Overlay$/.test(dn)?"NullComponent":`placeholderComponent${pr?"<"+pr+">":""}("${dn}")`;
    helpers.add(/Overlay$/.test(dn)?"NullComponent":"placeholderComponent");
    lines.push(`const Default = ${ex};\nexport default Default;`);}
  if(e.ns&&!lines.length){}
  const imp=helpers.size?`import { ${[...helpers].sort().join(", ")} } from "${isPkg?"./"+"../".repeat(rel.split("/").length-1)+"_inert":"@tanmax/plataforma/_inert"}";\n\n`:"";
  files[rel]={isPkg,text:HEADER+imp+lines.join("\n")+"\n"+(hand.text?"\n"+hand.text+"\n":"")};
}
const exp={};
for(const [rel,f] of Object.entries(files)){
  if(f.isPkg){
    const out=path.join(root,"packages/plataforma/src",rel+".ts");
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,f.text.replace('"./'+"../".repeat(rel.split("/").length-1)+"_inert\"",'"'+"../".repeat(rel.split("/").length-1||0).replace(/^$/,"./")+"_inert\""));
    exp[rel==="index"?".":"./"+rel]="./src/"+rel+".ts";
  } else {
    const hasUi=/placeholderComponent|NullComponent/.test(f.text);
    const out=path.join(root,rel+(hasUi?".tsx":".ts")); fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,f.text);
  }
}
exp["./_inert"]="./src/_inert.tsx";
const pj=path.join(root,"packages/plataforma/package.json");
const j=JSON.parse(fs.readFileSync(pj,"utf8")); j.exports=Object.fromEntries(Object.entries(exp).sort(([a],[b])=>a.localeCompare(b))); fs.writeFileSync(pj,JSON.stringify(j,null,2)+"\n");
console.log(Object.keys(files).length);

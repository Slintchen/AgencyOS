import type { FastifyInstance } from 'fastify';
import type { Db } from 'mongodb';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ApiError, type AuthUser, type CharacterDoc } from './domain.js';

type Track = 'competency'|'reality'|'anomaly';
type Unit = {id:string;book:string;code:string|null;title:string;original_source:string;line_start:number;line_end:number;printed_pages:string|null};
type RuleDocument = {_id:string;title:string;sourceCommit:string;sections:{sourceId:string;printedPages:string|null;markdown:string}[]};
const trackNames:Record<Track,string>={competency:'公司职能',reality:'现实身份',anomaly:'异常共鸣'};
const rootFile=(relative:string)=>fileURLToPath(new URL('../../../'+relative,import.meta.url));
const codeSchema=z.string().regex(/^[A-Z]\d{1,2}$/);

export async function createRuleDocuments(db:Db){
  // Development sources stay on the server. Neither the index nor the complete book is a public asset.
  const [indexText,manifestText,rulesText,book]=await Promise.all([
    readFile(rootFile('knowledge-base/data/source-index.json'),'utf8'),
    readFile(rootFile('knowledge-base/data/source-manifest.json'),'utf8'),
    readFile(rootFile('knowledge-base/data/core-rules.json'),'utf8'),
    readFile(rootFile('sources/triangle-agency-zh/最终交付_v22/triangle_agency_zh.md')),
  ]);
  const index=JSON.parse(indexText) as {commit:string;units:Unit[]};
  const manifest=JSON.parse(manifestText);
  if(index.commit!==manifest.commit||createHash('sha256').update(book).digest('hex')!==manifest.books.find((b:{id:string})=>b.id==='TA')?.sha256)throw new Error('Rule document source baseline mismatch; validate the knowledge base before importing.');
  const rules=JSON.parse(rulesText);
  const tracks:Record<Track,Record<string,string>>={competency:rules.competency_track_code_positions,reality:rules.reality_track_code_positions,anomaly:rules.anomaly_track_code_positions};
  const lines=book.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/);
  const imported=new Map<string,RuleDocument>();
  for(const u of index.units){
    if(u.book!=='TA'||!u.original_source.startsWith('07_playwalled_documents/')||!u.code||!codeSchema.safeParse(u.code).success)continue;
    const doc=imported.get(u.code)??{_id:u.code,title:u.title,sourceCommit:index.commit,sections:[]};
    // Slice only this source unit. A neighbouring document on the same printed page is never included.
    doc.sections.push({sourceId:u.id,printedPages:u.printed_pages,markdown:lines.slice(u.line_start-1,u.line_end).join('\n').replace(/<!--[^]*?-->/g,'').trim()});
    imported.set(u.code,doc);
  }
  for(const code of ['A1',...Object.values(tracks).flatMap(t=>Object.values(t))])if(!imported.has(code))throw new Error('Missing track document '+code);
  const collection=db.collection<RuleDocument>('ruleDocuments');
  await collection.bulkWrite([...imported.values()].map(doc=>({replaceOne:{filter:{_id:doc._id},replacement:doc,upsert:true}})));
  const valid=(codes:string[])=>[...new Set(codes.filter(c=>imported.has(c)))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  function markedCodes(workLife:CharacterDoc['workLife']){
    return (Object.keys(tracks) as Track[]).flatMap(track=>Object.entries(tracks[track]).filter(([position])=>workLife?.[track]?.[Number(position)-1]==='marked').map(([,code])=>code));
  }
  function currentCodes(card:CharacterDoc){return valid(['A1',...(card.unlockedCodes??[]),...markedCodes(card.workLife)]);}
  function nextCodes(card:CharacterDoc,updates:{workLife?:unknown;unlockedCodes?:string[]}){
    if(updates.unlockedCodes?.some(code=>!imported.has(code)))throw new ApiError(400,'INVALID_DOCUMENT_CODE','授权列表包含不存在的文档代码。');
    // Previously granted access persists. A GM can explicitly correct grants, but a currently marked code still grants access.
    return valid(['A1',...(updates.unlockedCodes??currentCodes(card)),...markedCodes((updates.workLife??card.workLife) as CharacterDoc['workLife'])]);
  }
  async function registerRoutes(app:FastifyInstance,ensureCard:(user:AuthUser)=>Promise<CharacterDoc>){
    app.addHook('onSend',async(req,reply,payload)=>{
      if(req.url.startsWith('/api/v1/documents')||/^\/api\/v1\/gm\/characters\/[^/]+\/documents/.test(req.url))reply.header('Cache-Control','private, no-store').header('Vary','Authorization');
      return payload;
    });
    function accessView(card:CharacterDoc,gm:boolean){
      const codes=currentCodes(card);const access=new Set(codes);
      return{
        characterId:card._id,version:card.version,unlockedCodes:codes,
        documents:codes.map(code=>({code,title:imported.get(code)!.title})),
        tracks:(Object.keys(tracks) as Track[]).map(track=>({id:track,name:trackNames[track],milestones:Object.entries(tracks[track]).map(([position,code])=>({position:Number(position),code,unlocked:access.has(code),...(access.has(code)||gm?{title:imported.get(code)!.title}:{})}))})),
      };
    }
    app.get('/api/v1/documents',async req=>{
      if(req.user.role!=='player')throw new ApiError(403,'PLAYER_REQUIRED','请从指定员工档案管理文档权限。');
      return{data:accessView(await ensureCard(req.user),false)};
    });
    app.get('/api/v1/gm/characters/:id/documents',async req=>{
      if(req.user.role!=='gm')throw new ApiError(403,'GM_REQUIRED','需要总经理权限。');
      const {id}=z.object({id:z.string().uuid()}).parse(req.params);
      const card=await db.collection<CharacterDoc>('characters').findOne({_id:id});
      if(!card)throw new ApiError(404,'CHARACTER_NOT_FOUND','未找到特工档案。');
      return{data:accessView(card,true)};
    });
    app.get('/api/v1/documents/:code',async req=>{
      const {code}=z.object({code:codeSchema}).parse(req.params);
      if(req.user.role!=='gm'&&!currentCodes(await ensureCard(req.user)).includes(code))throw new ApiError(403,'DOCUMENT_LOCKED','该文档尚未解锁。请按成长轨道或由总经理核定的授权阅读。');
      const doc=await collection.findOne({_id:code,sourceCommit:index.commit},{projection:{_id:0,title:1,sourceCommit:1,sections:1}});
      if(!doc)throw new ApiError(404,'DOCUMENT_NOT_FOUND','未找到该文档。');
      return{data:{code,...doc}};
    });
  }
  return{nextCodes,registerRoutes};
}

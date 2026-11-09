import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookOpen, LockKeyhole, Plus, X } from 'lucide-react';
import { Empty, Loading, Modal, Notice } from './App';
import { useResource } from './Missions';
import { WorkLife } from './WorkLife';
import type { WorkLifeValue } from './WorkLife';

type Milestone={position:number;code:string;unlocked:boolean;title?:string};
type Access={characterId:string;version:number;unlockedCodes:string[];documents:{code:string;title:string}[];tracks:{id:string;name:string;milestones:Milestone[]}[]};
type Document={code:string;title:string;sourceCommit:string;sections:{sourceId:string;printedPages:string|null;markdown:string}[]};

function DocumentReader({code,gm,onClose}:{code:string;gm:boolean;onClose:()=>void}){
  const resource=useResource<Document>(`/documents/${encodeURIComponent(code)}`);
  return <Modal title={`文档 ${code}`} onClose={onClose}>{resource.loading?<Loading label="正在调阅授权文档…"/>:resource.error?<Notice>{resource.error}<button className="inline-action" onClick={()=>resource.reload()}>重试</button></Notice>:resource.data&&<div className="rule-document-reader">
    {gm&&<Notice kind="info">GM 预览。阅读不会改变员工授权，也不会自动执行文档内的成长或退休效果。</Notice>}
    {resource.data.sections.map(section=><section className="rule-document-section" key={section.sourceId}>
      <div className="rule-document-source">{section.sourceId}{section.printedPages?` · 印刷页 ${section.printedPages}`:''}</div>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']} components={{
        a:({children})=><span>{children}</span>,
        table:({children})=><div className="rule-document-table"><table>{children}</table></div>,
      }}>{section.markdown}</Markdown>
    </section>)}
    <p className="rule-document-attribution">非官方中文译稿 · 原作 Haunted Table / Caleb Zane Huett / Sean Ireland。中文来源：p33333333333333l/triangle-agency-zh（v22），基线 {resource.data.sourceCommit.slice(0,7)}。仅展示当前代码的已授权片段；译稿遮挡与待核说明保持原样。授权范围沿用项目所保留的上游 LICENSE 与 NOTICE。</p>
  </div>}</Modal>;
}

export function WorkLifeDocuments({value,onChange,readOnly,characterId,version,permissions,onPermissionsChange,dirty,onReloadCard}:{value:WorkLifeValue;onChange:(value:WorkLifeValue)=>void;readOnly:boolean;characterId?:string;version:number;permissions:string[];onPermissionsChange:(codes:string[])=>void;dirty:boolean;onReloadCard:()=>Promise<void>}){
  const resource=useResource<Access>(readOnly?'/documents':`/gm/characters/${characterId}/documents`);
  const previousVersion=useRef(version);const [reading,setReading]=useState('');const [grant,setGrant]=useState('');const [grantError,setGrantError]=useState('');
  useEffect(()=>{if(previousVersion.current!==version){previousVersion.current=version;void resource.reload();}},[version,resource.reload]);
  useEffect(()=>{if(resource.data&&resource.data.version>version&&!dirty)void onReloadCard();},[resource.data,version,dirty,onReloadCard]);
  const codes=resource.data?.unlockedCodes??[];
  const currentTrackCodes=new Set(resource.data?.tracks.flatMap(track=>track.milestones.filter(m=>value?.[track.id]?.[m.position-1]==='marked').map(m=>m.code))??[]);
  const addGrant=()=>{const code=grant.trim().toUpperCase();if(!/^[A-Z]\d{1,2}$/.test(code)){setGrantError('请输入文档代码，例如 H4。');return;}onPermissionsChange([...new Set([...permissions,code])]);setGrant('');setGrantError('');};
  return <>
    <WorkLife value={value} onChange={onChange} readOnly={readOnly} unlockedCodes={codes} onReadDocument={setReading}/>
    <section className="character-documents" aria-label="个人授权文档">
      <div className="section-title"><div><h2><BookOpen size={22}/>个人授权文档</h2><p>标记代码格才解锁，划去不算；A1 初始开放。文档中的其他解锁条件由总经理核定。</p></div><button className="button secondary small" onClick={()=>resource.reload()}>刷新文档</button></div>
      {resource.error&&<Notice>{resource.error}</Notice>}
      {dirty&&resource.data&&resource.data.version>version&&<Notice kind="info">总经理已更新档案与文档权限。当前未保存内容已保留，请先处理修改，再重新载入最新档案。</Notice>}
      {resource.loading?<Loading label="正在核验阅读权限…"/>:resource.data&&<>
        <h3>已开放阅读 · {codes.length} 份</h3>
        <div className="unlocked-document-list">{resource.data.documents.map(doc=><button className="document-entry" key={doc.code} onClick={()=>setReading(doc.code)}><span>{doc.code}</span><div>{doc.title}<small>点击阅读全文</small></div><BookOpen size={18}/></button>)}</div>
        {!codes.length&&<Empty title="暂无已授权文档"/>}
        <h3>轨道解锁门槛</h3>
        <div className="document-milestones">{resource.data.tracks.map(track=><section key={track.id}><h4>{track.name}</h4>{track.milestones.map(m=><button key={m.code} disabled={readOnly&&!m.unlocked} className={`document-milestone ${m.unlocked?'is-unlocked':''}`} onClick={()=>setReading(m.code)} aria-label={`${m.unlocked?'阅读':readOnly?'未解锁':'GM预览'} ${m.code}，${track.name}第${m.position}格`}><span>第 {m.position} 格</span><b>{m.code}</b><small>{m.unlocked?<BookOpen size={14}/>:<LockKeyhole size={14}/>} {m.unlocked?'已解锁':readOnly?'待解锁':'GM 预览'}</small></button>)}</section>)}</div>
      </>}
      {!readOnly&&<div className="document-grants"><h3>文档授权管理</h3><p className="muted">用于能力问答、任务或其他条件满足后的授权，保存档案后生效。A1 与当前已标记代码格始终保留。误授时，先纠正轨道标记，再移除对应授权。</p>
        <div className="document-grant-input"><label>文档代码<input value={grant} maxLength={3} placeholder="例如 H4" onChange={e=>setGrant(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addGrant();}}}/></label><button className="button secondary small" onClick={addGrant}><Plus size={14}/>添加授权</button></div>
        {grantError&&<Notice>{grantError}</Notice>}
        <div className="document-grant-list">{permissions.map(code=><span key={code}>{code}<button className="icon-button" disabled={code==='A1'||currentTrackCodes.has(code)} aria-label={`移除 ${code} 授权`} onClick={()=>onPermissionsChange(permissions.filter(c=>c!==code))}><X size={13}/></button></span>)}</div>
      </div>}
    </section>
    {reading&&<DocumentReader key={reading} code={reading} gm={!readOnly} onClose={()=>setReading('')}/>}
  </>;
}

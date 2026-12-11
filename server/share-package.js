import { createHash } from 'node:crypto';
import { ensure } from './security.js';
import { handoffDocument, zipFiles } from './export.js';

export const SHARE_LIMIT = 18 * 1024 * 1024;
export function sharePackage(store, sid, issueIds, mediaIds = []) {
  const original = store.getSession(sid);
  ensure(Array.isArray(issueIds) && issueIds.length > 0 && issueIds.length <= 200, '请至少选择一个问题');
  ensure(Array.isArray(mediaIds), '媒体选择无效');
  const issues = [...new Set(issueIds)].map(id => { const issue=original.issues.find(i=>i.id===id); ensure(issue,'所选问题不存在');return issue; });
  ensure(mediaIds.every(id=>original.evidence.some(e=>e.id===id && ['audio','video'].includes(e.type))), '所选录音或录像不存在');
  const observationIds=new Set(issues.flatMap(i=>i.observationIds));
  const observations=original.observations.filter(o=>observationIds.has(o.id));
  const referenced=[...issues.flatMap(i=>i.evidenceIds),...observations.flatMap(o=>o.evidenceIds)];
  ensure(referenced.every(id=>original.evidence.some(e=>e.id===id)), '问题引用的证据缺失',409);
  const evidenceIds=new Set([...issues.flatMap(i=>i.evidenceIds),...observations.flatMap(o=>o.evidenceIds)].filter(id=>original.evidence.find(e=>e.id===id)?.type==='image').concat(mediaIds));
  const evidence=original.evidence.filter(e=>evidenceIds.has(e.id));
  ensure([...evidenceIds].every(id=>evidence.some(e=>e.id===id)), '所选证据缺失',409);
  // 文档只看本次允许分享的视图，不携带整会话、任务、历史和凭据。
  const view={...original,session:{title:original.session.title,site:original.session.site,startedAt:original.session.startedAt},evidence,
    observations:observations.map(o=>({...o,evidenceIds:o.evidenceIds.filter(id=>evidenceIds.has(id))})),
    issues:issues.map(i=>({...i,evidenceIds:i.evidenceIds.filter(id=>evidenceIds.has(id)),history:[],deliveries:[]})),aiDrafts:[]};
  ensure(evidence.reduce((sum,e)=>sum+e.size,0)<=SHARE_LIMIT, '所选附件超过本工具18MB上限，请减少截图或媒体',413);
  const files=evidence.map(e=>[`evidence/${e.id}.${e.path.split('.').at(-1)}`,store.readEvidence(sid,e.id).bytes]);
  const document=handoffDocument({getSession:()=>view,readEvidence:(_,id)=>store.readEvidence(sid,id)},sid,issueIds);
  const locations=observations.filter(o=>o.target).map(o=>({comment:o.comment,intent:o.intent,target:o.target,evidenceIds:o.evidenceIds,offsetMs:o.offsetMs}));
  files.push(['交接文档.html',document.html],['交接文档.md',document.markdown],['元素定位.json',JSON.stringify(locations,null,2)]);
  const bytes=zipFiles(files);ensure(bytes.length<=SHARE_LIMIT,'生成的交接附件超过本工具18MB上限，请减少所选内容',413);
  const screenshots=view.issues.flatMap(i=>i.evidenceIds.filter(id=>view.evidence.find(e=>e.id===id)?.type==='image').map(id=>({evidenceId:id,rects:i.annotations[id]||[],comment:view.observations.filter(o=>i.observationIds.includes(o.id)&&o.evidenceIds.includes(id)).map(o=>o.comment).join('\n')})));
  const fullSummary=issues.map((i,n)=>`${n+1}. ${i.title}\n${i.actual}`).join('\n\n');
  const summary=fullSummary.length>5000?fullSummary.slice(0,5000)+'\n（摘要已截短，完整截图与备注见附件）':fullSummary;
  return {bytes,files,screenshots,title:`测试留痕：${original.session.title}（${issues.length}个问题）`,summary,
    fingerprint:createHash('sha256').update(bytes).update(JSON.stringify(issues.map(i=>i.revision))).digest('hex'),
    attachments:files.map(([name,value])=>({name,size:Buffer.byteLength(value)}))};
}

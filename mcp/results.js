import { nearbyEvents, eventDescription, offsetLabel } from '../web/timeline.js';

export function evidenceMetadata(evidence, session) {
  const { id, type, mimeType, size, sha256, source, offsetMs, captureStatus } = evidence;
  return { id, type, mimeType, size, sha256, source, offsetMs, time: offsetLabel(offsetMs), captureStatus,
    annotations: session.issues.filter(i => i.annotations?.[id]?.length).map(i => ({ issueId: i.id, rects: i.annotations[id] })) };
}

export function testResults(session, offset, limit) {
  if (!session) return { session: null, summary: { issueCount: 0 }, issues: [], evidence: [],
    page: { offset, limit, total: 0, nextOffset: null }, message: '尚无测试记录，请先在工作台或扩展保存记录。' };
  const start = Date.parse(session.session.startedAt), total = session.issues.length;
  const issues = session.issues.slice(offset, offset + limit).map(issue => ({
    id: issue.id, title: issue.title, revision: issue.revision, actual: issue.actual, expected: issue.expected,
    expectedSource: issue.expectedSource, steps: issue.steps, acceptanceCriteria: issue.acceptanceCriteria, questions: issue.questions,
    confirmationStatus: issue.confirmationStatus, workStatus: issue.workStatus, evidenceIds: issue.evidenceIds,
    observations: session.observations.filter(o => issue.observationIds.includes(o.id)).map(o => ({
      id: o.id, target: o.target || null, intent: o.intent || 'issue', comment: o.comment, source: o.source, url: o.url, evidenceIds: o.evidenceIds, offsetMs: o.offsetMs,
      time: offsetLabel(o.offsetMs), occurredAt: new Date(start + o.offsetMs).toISOString(), savedAt: o.occurredAt,
      nearbyEvents: nearbyEvents(session, [o]).map(event => ({ id: event.id, type: event.type,
        occurredAt: event.occurredAt, offsetMs: Date.parse(event.occurredAt) - start,
        time: offsetLabel(Date.parse(event.occurredAt) - start), description: eventDescription(event) }))
    }))
  }));
  return { session: session.session, status: session.status, synthetic: session.synthetic,
    summary: { issueCount: total, observationCount: session.observations.length, evidenceCount: session.evidence.length,
      screenshotCount: session.evidence.filter(e => e.type === 'image').length },
    issues, evidence: session.evidence.map(e => evidenceMetadata(e, session)),
    page: { offset, limit, total, nextOffset: offset + limit < total ? offset + limit : null },
    message: total ? '附近操作仅按时间关联，需结合截图核实；用read_screenshot读取原图及框选坐标。' : '本次记录尚无已保存的问题；已有附件仍列在evidence中。' };
}

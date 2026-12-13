// test helper (owner 9 Dec template flow): HoD shell -> lead's point edits -> finalised; returns the template id
export async function readyTemplate(H, L, leadId, body, points) {
  const r = await H('POST', '/api/templates', { ...body, lead: leadId }); if (r.status !== 200) throw new Error('template: ' + JSON.stringify(r.j));
  const id = r.j.id;
  if (points) { const p = await L('PUT', `/api/templates/${id}/points`, points); if (p.status !== 200) throw new Error('points: ' + JSON.stringify(p.j)); }
  const f = await L('POST', `/api/templates/${id}/finalise`, {}); if (f.status !== 200) throw new Error('finalise: ' + JSON.stringify(f.j));
  return id;
}
// owner 13 Dec 2026 (2nd rule): an internal audit comes from the template's lead auditor: Finalise creates it, or his
// "Create audit" on a finalised template. A template without that lead gets him from the HoD first (shell edit).
export async function leadAudit(H, L, leadId, tid, name) {
  const ok = (r, what) => { if (r.status !== 200) throw new Error(what + ': ' + JSON.stringify(r.j)); return r; };
  let t = (await H('GET', '/api/templates/' + tid)).j;
  if (t.lead_id !== leadId) {
    if (t.status === 'final' && t.lead_id) ok(await H('POST', `/api/templates/${tid}/reopen`, { reason: 'test: other lead' }), 'reopen');
    ok(await H('PUT', '/api/templates/' + tid, { name: t.name, config: t.config, lead: leadId }), 'lead');
    t = (await H('GET', '/api/templates/' + tid)).j;
  }
  const r = ok(t.status === 'final' ? await L('POST', `/api/templates/${tid}/audit`, { name }) : await L('POST', `/api/templates/${tid}/finalise`, { name }), 'audit');
  return r.j.audit_id;
}

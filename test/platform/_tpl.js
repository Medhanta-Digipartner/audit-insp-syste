// test helper (owner 9 Dec template flow): HoD shell -> lead's point edits -> finalised; returns the template id
export async function readyTemplate(H, L, leadId, body, points) {
  const r = await H('POST', '/api/templates', { ...body, lead: leadId }); if (r.status !== 200) throw new Error('template: ' + JSON.stringify(r.j));
  const id = r.j.id;
  if (points) { const p = await L('PUT', `/api/templates/${id}/points`, points); if (p.status !== 200) throw new Error('points: ' + JSON.stringify(p.j)); }
  const f = await L('POST', `/api/templates/${id}/finalise`, {}); if (f.status !== 200) throw new Error('finalise: ' + JSON.stringify(f.j));
  return id;
}

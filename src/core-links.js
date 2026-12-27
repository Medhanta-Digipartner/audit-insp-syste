// Reading core (platform PL-07, PL-08): identity's employee_v1 and master_data's room_v1, equipment_v1, product_v1 (and
// qms document_text_v1 for the SOP finder, round 2; qms capa_v1 for the CAPAs sent to QMS, 14 Dec),
// ONLY through the report.*_v1 views, with the product's own login on a second connection pool per provider.
// No local copy (D-02). A cut link (42501 grant gone, 28000 login off, or no connection) stops the feature with
// "Connection to <provider> is off. Ask your administrator." and nothing stale is served.
// Without a link (URL unset: standalone, or link not switched on) values are TYPED by the user.
import postgres from 'postgres';

export class ConnectionOff extends Error {
  constructor(provider) { super(`Connection to ${provider} is off. Ask your administrator.`); this.code = 503; }
}
const CUT = ['42501', '28000', '57P01', '3D000', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED'];
export const isCut = (e) => { const c = String(e?.code ?? ''); return CUT.includes(c) || c.startsWith('08'); };

// kind -> provider, view, columns kept as at saving
export const KINDS = {
  employee: { provider: 'identity', label: 'person', view: 'employee_v1' },
  room: { provider: 'master data', label: 'room / area', view: 'room_v1' },
  equipment: { provider: 'master data', label: 'equipment', view: 'equipment_v1' },
  product: { provider: 'master data', label: 'product', view: 'product_v1' },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => typeof s === 'string' && UUID.test(s);

export function coreLinks({ identityUrl, masterDataUrl, qmsUrl }) {
  const opt = { max: 3, onnotice: () => {}, connection: { TimeZone: 'UTC' }, connect_timeout: 5 };
  const pools = { identity: identityUrl ? postgres(identityUrl, opt) : null, 'master data': masterDataUrl ? postgres(masterDataUrl, opt) : null,
    QMS: qmsUrl ? postgres(qmsUrl, { ...opt, max: 1 }) : null };
  const read = async (provider, q) => {
    try { return await q(pools[provider]); } catch (e) { if (isCut(e)) throw new ConnectionOff(provider); throw e; }
  };
  const norm = (kind, r) => (kind === 'employee'
    ? { id: r.id, login: r.login, name: r.full_name, active: r.active }
    : { id: r.id, code: r.code, name: r.name, version: r.version, active: r.active });
  async function query(kind, { q = '', ids = null, activeOnly = true, limit = 30 } = {}) {
    const k = KINDS[kind]; const pv = k.provider;
    return read(pv, async (sql) => {
      const v = sql('report.' + k.view);
      const like = '%' + String(q).slice(0, 60).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
      const rows = kind === 'employee'
        ? await sql`select id::text, login, full_name, active from ${v} where ${ids ? sql`id = any(${ids}::uuid[])` : sql`(full_name ilike ${like} or login ilike ${like})`}
            ${activeOnly ? sql`and active` : sql``} order by full_name limit ${ids ? 1000 : limit}`
        : await sql`select id::text, code, name, version, active from ${v} where ${ids ? sql`id = any(${ids}::uuid[])` : sql`(code ilike ${like} or name ilike ${like})`}
            ${activeOnly ? sql`and active` : sql``} order by code limit ${ids ? 1000 : limit}`;
      return rows.map((r) => norm(kind, r));
    });
  }
  // People holding this product's codes (identity report.permission_grant_v1 + employee_v1, the Recruitment pattern):
  // [{ id, login, name, active, codes }]. ids = only these employees (also inactive ones, for the write-time check).
  async function holders({ ids = null, activeOnly = true } = {}) {
    if (!pools.identity) throw new ConnectionOff('identity');
    return read('identity', async (sql) => (await sql`select e.id::text, e.login, e.full_name, e.active,
        coalesce(array_agg(g.code order by g.code) filter (where g.code is not null), '{}') as codes
      from report.employee_v1 e left join report.permission_grant_v1 g on g.employee_id = e.id and g.product = 'audit'
      where ${ids ? sql`e.id = any(${ids}::uuid[])` : sql`exists (select from report.permission_grant_v1 x where x.employee_id = e.id and x.product = 'audit')`}
        ${activeOnly ? sql`and e.active` : sql``}
      group by e.id, e.login, e.full_name, e.active order by e.full_name limit 2000`)
      .map((r) => ({ id: r.id, login: r.login, name: r.full_name, active: r.active, codes: r.codes })));
  }
  // The SOP pool of the SOP finder (round 2, lead 10 Dec): the QMS documents in force, by section (qms
  // report.document_text_v1, QMS D-33; the manifest's read). One row per section; order as the view's contract says.
  async function documents() {
    if (!pools.QMS) return [];
    return read('QMS', async (sql) => (await sql`select number, revision, title, type, status, effective_date::text, section_no, section_title, section_text,
        section_position from report.document_text_v1 order by number, filename, section_position limit 50000`).map((r) => ({ ...r })));
  }
  // Owner 14 Dec 2026: the QMS CAPAs filed from CLEAR's sent CAPAs (qms report.capa_v1, QMS D-23; matched by its
  // source_ref = the CLEAR reference). Read only; no link -> ConnectionOff (the caller says QMS is not connected).
  async function capas(refs) {
    if (!pools.QMS) throw new ConnectionOff('QMS');
    if (!refs.length) return [];
    return read('QMS', async (sql) => (await sql`select capa_number, status, status_text, source_ref from report.capa_v1
      where source_ref = any(${refs}::text[]) order by capa_number`).map((r) => ({ ...r })));
  }
  // Part B (D59, D61): External / Vendor audit and Gap assessment run their own read-only queries on a linked
  // provider's report views (qms capa_v1 + capa_extension_v1 + supplier_approval_v1, master data supplier_v1); no link ->
  // ConnectionOff, a cut link -> ConnectionOff (the caller shows the local values and says so).
  const raw = (provider, q) => (pools[provider] ? read(provider, q) : Promise.reject(new ConnectionOff(provider)));
  return {
    holders, documents, capas, raw,
    linked: (kind) => !!pools[kind === 'qms' ? 'QMS' : KINDS[kind].provider],
    status: () => ({ identity: !!pools.identity, master_data: !!pools['master data'], ...(pools.QMS ? { qms: true } : {}) }),
    search: (kind, q) => query(kind, { q }),
    // PL-08 write-time check: the current rows for these ids (also inactive ones, so the caller can refuse them).
    byIds: (kind, ids) => query(kind, { ids, activeOnly: false }),
    async close() { for (const p of Object.values(pools)) await p?.end({ timeout: 5 }); },
  };
}

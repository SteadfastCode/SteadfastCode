// Every /api/client route: a live private link (not expired, not revoked) for one project. The
// token comes as a bearer header; image GETs may carry it as ?t= because an <img> can't send headers.
// Writes only from this site's own pages. Not behind Cloudflare Access: the link is the login.
import { hashToken, LINK_DAYS, verifyViewPass } from '../../../server/client.js';
import { findPerson } from '../../../server/people.js';

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.INTAKE) return json({ error: 'Not available right now.' }, 503);
  const url = new URL(request.url);
  const bearer = (request.headers.get('authorization') || '').match(/^Bearer\s+(\S+)$/)?.[1];
  // ?t= only where an <img> needs it; every other route sends the header, so the token stays out of URLs and logs.
  const token = bearer || (request.method === 'GET' && url.pathname.startsWith('/api/client/uploads/') ? url.searchParams.get('t') : null);
  if (!token || token.length < 20 || token.length > 100) return json({ error: 'This link isn’t valid. Ask Daniel for a new one.' }, 401);
  const link = await env.INTAKE.prepare('SELECT * FROM client_links WHERE token_hash = ?').bind(await hashToken(token)).first();
  const now = new Date().toISOString();
  if (!link || link.revoked_at) return json({ error: 'This link has been turned off. Get a new one at steadfastcode.tech/client.' }, 401);
  // A care client's link keeps working while their plan is on (2026-11-04): an expired one is renewed
  // on use. Anyone else's expires as before, and a new one is an email away on /client.
  if (link.expires_at < now) {
    const care = await env.INTAKE.prepare("SELECT status FROM care_plans WHERE project_id = ? AND status IN ('signed', 'active', 'past_due')").bind(link.project_id).first().catch(() => null);
    if (!care) return json({ error: 'This link has expired. Get a new one at steadfastcode.tech/client.' }, 401);
    link.expires_at = new Date(Date.now() + LINK_DAYS * 86400_000).toISOString();
    await env.INTAKE.prepare('UPDATE client_links SET expires_at = ? WHERE id = ?').bind(link.expires_at, link.id).run();
  }
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.get('origin') !== url.origin) return json({ error: 'Changes only from your project page.' }, 403);
  // Daniel viewing as the client (server/client.js signViewPass): a header, or ?as= beside ?t= on an image.
  const pass = request.headers.get('x-admin-view') || (bearer ? null : url.searchParams.get('as'));
  const adminView = !!pass && (await verifyViewPass(env, link.id, pass));
  if (pass && !adminView) return json({ error: 'This view-as-the-client pass has run out. Open it again from the admin.' }, 401);
  if (adminView && request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'You’re viewing as the client, so nothing here can be changed. Make changes from the admin.' }, 403);
  const project = await env.INTAKE.prepare('SELECT * FROM projects WHERE id = ?').bind(link.project_id).first();
  if (!project || project.status === 'closed') return json({ error: 'This project isn’t open anymore.' }, 404);
  // Mark the link used at most once a minute (never for Daniel's own look), so a page polling for build progress isn't a write every 3 s.
  if (!adminView && (!link.last_used_at || Date.parse(now) - Date.parse(link.last_used_at) > 60_000)) {
    await env.INTAKE.prepare('UPDATE client_links SET last_used_at = ? WHERE id = ?').bind(now, link.id).run();
  }
  // A link that is one person's (2026-12-03, server/people.js): who they are rides along, so their
  // messages carry their name. A removed person's links were turned off when they were removed.
  context.data.person = link.person_id ? await findPerson(env, project.id, link.person_id) : null;
  context.data.link = link;
  context.data.adminView = adminView;
  context.data.project = project;
  // Planning is open before the contract is signed (Daniel, 2026-11-02). Building never comes from
  // here: the box updates the preview from the client's edits once a first version exists, and the
  // first build is Daniel's, which checks for the signature.
  try {
    return await context.next();
  } catch (err) {
    return json({ error: 'Something went wrong on our side. Try again in a minute.' }, 500);
  }
}

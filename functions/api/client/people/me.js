// PATCH /api/client/people/me { email }: a person adds or changes their own email, so "Email me my
// link" on /client can send them their own link.
import { json } from '../_middleware.js';
import { checkPerson, changePerson } from '../../../../server/people.js';

export async function onRequestPatch({ request, env, data }) {
  if (!data.person) return json({ error: 'Choose your name first.' }, 400);
  const body = await request.json().catch(() => null);
  const { person, error } = checkPerson({ email: body?.email }, { partial: true });
  if (error) return json({ error }, 400);
  await changePerson(env, data.project.id, data.person.id, { email: person.email ?? null });
  return json({ me: { id: data.person.id, name: data.person.name, email: person.email ?? null, role: data.person.role } });
}

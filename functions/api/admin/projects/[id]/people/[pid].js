// PATCH /api/admin/projects/:id/people/:pid { name?, email?, role? }: change a person.
// DELETE /api/admin/projects/:id/people/:pid: take them off the project; their own links stop working.
import { json } from '../../../_middleware.js';
import { checkPerson, listPeople, findPerson, changePerson, removePerson } from '../../../../../../server/people.js';
import { logEvent } from '../../../../../../server/view.js';

const peopleOf = async (env, projectId) => (await listPeople(env, projectId)).map((person) => ({ id: person.id, name: person.name, email: person.email, role: person.role }));

export async function onRequestPatch({ request, env, params }) {
  const existing = await findPerson(env, params.id, params.pid);
  if (!existing) return json({ error: 'No such person on this project.' }, 404);
  const { person, error } = checkPerson(await request.json().catch(() => null), { partial: true, mayChooseRole: true });
  if (error) return json({ error }, 400);
  await changePerson(env, params.id, existing.id, person);
  return json({ people: await peopleOf(env, params.id) });
}

export async function onRequestDelete({ env, params, data }) {
  const existing = await findPerson(env, params.id, params.pid);
  if (!existing) return json({ error: 'No such person on this project.' }, 404);
  await removePerson(env, params.id, existing.id);
  await logEvent(env, params.id, data.email, `Removed ${existing.name} from the client's people`);
  return json({ people: await peopleOf(env, params.id) });
}

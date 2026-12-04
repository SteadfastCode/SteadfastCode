// PATCH /api/admin/projects/:id/people/:pid { name?, email?, role? }: change a person.
// DELETE /api/admin/projects/:id/people/:pid: take them off the project; their own links stop working.
import { json } from '../../../_middleware.js';
import { checkPerson, findPerson, changePerson, removePerson, peopleForDaniel } from '../../../../../../server/people.js';
import { logEvent } from '../../../../../../server/view.js';

/** The list as the Client links card shows it, each person with their own addresses. */
async function peopleOf(env, projectId) {
  const project = await env.INTAKE.prepare('SELECT answers FROM projects WHERE id = ?').bind(projectId).first();
  return peopleForDaniel(env, projectId, project ? JSON.parse(project.answers).labUrl : null);
}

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

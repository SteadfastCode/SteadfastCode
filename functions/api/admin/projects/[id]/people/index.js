// GET /api/admin/projects/:id/people: the people on the client's side of this project.
// POST /api/admin/projects/:id/people { name, email?, role? }: add one (server/people.js).
import { json } from '../../../_middleware.js';
import { checkPerson, listPeople, addPerson, peopleForDaniel, MAX_PEOPLE } from '../../../../../../server/people.js';
import { logEvent } from '../../../../../../server/view.js';

/** The list as the Client links card shows it, each person with their own addresses. */
async function peopleOf(env, projectId) {
  const project = await env.INTAKE.prepare('SELECT answers FROM projects WHERE id = ?').bind(projectId).first();
  return peopleForDaniel(env, projectId, project ? JSON.parse(project.answers).labUrl : null);
}

export async function onRequestGet({ env, params }) {
  return json({ people: await peopleOf(env, params.id) });
}

export async function onRequestPost({ request, env, params, data }) {
  const project = await env.INTAKE.prepare('SELECT id FROM projects WHERE id = ?').bind(params.id).first();
  if (!project) return json({ error: 'No such project.' }, 404);
  const { person, error } = checkPerson(await request.json().catch(() => null), { mayChooseRole: true });
  if (error) return json({ error }, 400);
  const people = await listPeople(env, project.id);
  if (people.length >= MAX_PEOPLE) return json({ error: `A project can list up to ${MAX_PEOPLE} people.` }, 400);
  if (people.some((existing) => existing.name.toLowerCase() === person.name.toLowerCase())) return json({ error: `${person.name} is already on the list.` }, 409);
  await addPerson(env, project.id, person);
  await logEvent(env, project.id, data.email, `Added ${person.name} to the client's people`);
  return json({ people: await peopleOf(env, project.id) }, 201);
}

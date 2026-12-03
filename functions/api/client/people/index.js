// GET /api/client/people: the people on this project, for "Who's here?" and the People card:
// { people: [{ id, name }], me, canAdd }.
// POST /api/client/people { name, email? }: add someone. Only for a person whose role is admin.
import { json } from '../_middleware.js';
import { checkPerson, listPeople, addPerson, MAX_PEOPLE } from '../../../../server/people.js';
import { logEvent } from '../../../../server/view.js';

const answerFor = async (env, data) => ({
  people: (await listPeople(env, data.project.id)).map((person) => ({ id: person.id, name: person.name })),
  me: data.person ? { id: data.person.id, name: data.person.name, email: data.person.email ?? null, role: data.person.role } : null,
  canAdd: data.person?.role === 'admin',
});

export async function onRequestGet({ env, data }) {
  return json(await answerFor(env, data));
}

export async function onRequestPost({ request, env, data }) {
  if (data.person?.role !== 'admin') return json({ error: 'Only an admin on your team can add people. Ask one of them, or ask Daniel.' }, 403);
  const { person, error } = checkPerson(await request.json().catch(() => null));
  if (error) return json({ error }, 400);
  const people = await listPeople(env, data.project.id);
  if (people.length >= MAX_PEOPLE) return json({ error: `A project can list up to ${MAX_PEOPLE} people.` }, 400);
  if (people.some((existing) => existing.name.toLowerCase() === person.name.toLowerCase())) return json({ error: `${person.name} is already on the list.` }, 409);
  await addPerson(env, data.project.id, person);
  await logEvent(env, data.project.id, 'client', `${data.person.name} added ${person.name} to the team`);
  return json(await answerFor(env, data), 201);
}

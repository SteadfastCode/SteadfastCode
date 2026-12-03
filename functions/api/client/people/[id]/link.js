// POST /api/client/people/:id/link: "I'm this person". Answers with that person's own link, which
// the page then opens: { url }. Any link to the project may ask for any of its people; it is a name
// tag, not a login (server/people.js).
import { json } from '../../_middleware.js';
import { findPerson, tokenForPerson } from '../../../../../server/people.js';

export async function onRequestPost({ request, env, params, data }) {
  const person = await findPerson(env, data.project.id, params.id);
  if (!person) return json({ error: 'That name isn’t on this project anymore.' }, 404);
  const token = await tokenForPerson(env, data.project.id, person.id);
  return json({ url: `${new URL(request.url).origin}/client#${token}`, token });
}

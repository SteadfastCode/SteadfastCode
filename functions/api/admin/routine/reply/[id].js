// GET /api/admin/routine/reply/<id>: the box's answer to a queue edit the page sent, once it lands.
import { json } from '../../_middleware.js';
import { callRoutineApi } from '../../../../../server/routine-api.js';

const WAIT_SECONDS = 8;

export async function onRequestGet({ params, env }) {
  const id = String(params.id ?? '');
  if (!/^[a-f0-9]{24}$/.test(id)) return json({ error: 'That is not a message id.' }, 400);
  return callRoutineApi(env, `/bridge/routine/reply/${id}?wait=${WAIT_SECONDS}`);
}

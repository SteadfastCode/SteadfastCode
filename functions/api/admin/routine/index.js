// GET /api/admin/routine: everything the box last told the Kol Emet server about the routine, for
// /admin/routine. The page polls this every 15 seconds while it's open.
import { callRoutineApi } from '../../../../server/routine-api.js';

export async function onRequestGet({ env }) {
  return callRoutineApi(env, '/bridge/routine');
}

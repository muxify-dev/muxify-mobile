import { number, object } from '@/topics/json-shape';

/** The `index` of the Host's answer to `say`: `{ index }`, or `{}` when the Agent does not know it yet. */
export function parseSaid(json: unknown): number | null {
  const said = object(json, 'answer');
  return said.index === undefined || said.index === null ? null : number(said.index, 'answer.index');
}

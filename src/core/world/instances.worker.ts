import '../fetchagain';
import { fetchInstances, prepareInstances } from './instances';
onmessage = async (e: MessageEvent<string>) => {
  const post = postMessage as (m: unknown, t?: Transferable[]) => void;
  try { const d = await fetchInstances(e.data); post({ ok: d }, d ? (prepareInstances(d) as Transferable[]) : []); }
  catch (err) { post({ error: (err as Error).message }); }
};

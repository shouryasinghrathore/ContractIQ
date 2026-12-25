import { redirect } from 'next/navigation';
import { getToken, requestBackend } from '@/lib/backend';
import {
  strategies,
  type ContractDocument,
  type Strategy,
} from '@/lib/contracts';
import { Workspace } from '@/components/workspace';

export default async function Page() {
  const token = await getToken();
  if (!token) redirect('/login');

  const response = await requestBackend(
    '/documents',
    { signal: AbortSignal.timeout(5000) },
    token,
  ).catch(() => null);
  if (response?.status === 401) redirect('/login?expired=1');

  const strategy = process.env.CONTRACTIQ_DEFAULT_STRATEGY as
    Strategy | undefined;
  return (
    <Workspace
      initialDocuments={
        response?.ok ? ((await response.json()) as ContractDocument[]) : []
      }
      initialError={
        response?.ok
          ? ''
          : 'Could not load your library. Refresh the list to try again.'
      }
      initialStrategy={
        strategy && strategies.includes(strategy) ? strategy : 'keyword'
      }
    />
  );
}

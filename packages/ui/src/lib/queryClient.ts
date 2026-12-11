import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { isRetryable, type ProblemStore } from './problems'

/**
 * Queries report failures to `problems` and clear it when one succeeds. A mutation with
 * `meta.inline` shows its own refusal where the user typed (a folder the core will not watch).
 */
export function createQueryClient(problems: ProblemStore): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError: problems.report, onSuccess: problems.clear }),
    mutationCache: new MutationCache({
      onError: (err, _vars, _ctx, mutation) => {
        if (mutation.meta?.inline !== true) problems.report(err)
      },
      onSuccess: problems.clear,
    }),
    defaultOptions: {
      queries: {
        // Events say when data changes, so nothing is refetched on a timer or on window focus.
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: (count, err) => isRetryable(err) && count < 2,
      },
      mutations: { retry: false },
    },
  })
}

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { tenantKeys, useApiMutation } from './query';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, wrapper };
}

describe('useApiMutation', () => {
  it('runs onSuccess first, then refreshes the keys it names', async () => {
    const { client, invalidate, wrapper } = setup();
    const order: string[] = [];
    invalidate.mockImplementation((filters) => {
      order.push(`invalidate ${JSON.stringify(filters?.queryKey)}`);
      return Promise.resolve();
    });
    const { result } = renderHook(
      () =>
        useApiMutation({
          mutationFn: (id: string) => Promise.resolve({ id }),
          onSuccess: (data, vars, queryClient) => {
            expect(queryClient).toBe(client);
            order.push(`success ${data.id} ${vars}`);
          },
          invalidates: [tenantKeys.customers('org-1')],
          alsoInvalidates: [{ queryKey: tenantKeys.dashboard('org-1'), refetchType: 'none' }],
        }),
      { wrapper },
    );

    await act(() => result.current.mutateAsync('c-1'));

    expect(order).toEqual([
      'success c-1 c-1',
      'invalidate ["org","org-1","dashboard"]',
      'invalidate ["org","org-1","customers"]',
    ]);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['org', 'org-1', 'dashboard'],
      refetchType: 'none',
    });
  });

  it('builds the keys from the answer when given a function', async () => {
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(
      () =>
        useApiMutation({
          mutationFn: (vars: { projectId: string }) => Promise.resolve({ id: vars.projectId }),
          invalidates: (data) => [['org', 'org-1', 'projects', data.id]],
        }),
      { wrapper },
    );

    await act(() => result.current.mutateAsync({ projectId: 'p-9' }));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org', 'org-1', 'projects', 'p-9'] });
  });

  it('refreshes nothing when the request fails', async () => {
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(
      () =>
        useApiMutation({
          mutationFn: () => Promise.reject(new Error('nope')),
          invalidates: [tenantKeys.finance('org-1')],
        }),
      { wrapper },
    );

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('nope');
    });

    expect(invalidate).not.toHaveBeenCalled();
  });
});

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { noSelectionView } from '../shipments-new';

type Result = { data?: unknown; error?: ApiError; loading: boolean; reload: () => void };
const state = vi.hoisted(() => ({ search: '' as string, results: {} as Record<string, unknown> }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('../api')>()),
  api: async () => ({}),
  useApi: (path: string) => state.results[path] ?? { loading: true, reload: () => undefined },
}));

const item = (group: string) => ({ id: group, display: { group } });
const ok = (items: unknown[]): Result => ({ data: { items }, loading: false, reload: () => undefined });
const ERROR_TITLE = 'Something went wrong';

async function render() {
  const { default: Page } = await import('@/app/account/shipments/new/page');
  return renderToString(createElement(Page));
}

beforeEach(() => {
  state.search = '';
  state.results = { '/me/addresses': ok([]) };
});

describe('noSelectionView', () => {
  it('maps the locker items to a view', () => {
    expect(noSelectionView({ loading: true })).toBe('loading');
    expect(noSelectionView({ loading: false, data: { items: [] } })).toBe('empty');
    expect(noSelectionView({ loading: false, data: { items: [item('progress'), item('history')] } })).toBe('empty');
    expect(noSelectionView({ loading: false, data: { items: [item('ready')] } })).toBe('choose');
    expect(noSelectionView({ loading: false, error: new ApiError(500, 'ERROR', 'boom') })).toBe('error');
  });
});

describe('/account/shipments/new/ with nothing selected (BUG-004)', () => {
  it('empty locker: friendly empty state with links, and no error banner', async () => {
    state.results['/me/locker/items'] = ok([]);
    const html = await render();
    expect(html).toContain('Nothing to ship yet. Items appear here once they arrive at your locker.');
    expect(html).toMatch(/href="\/account\/locker\/?"/);
    expect(html).toMatch(/href="\/account\/packages\/new\/?"/);
    expect(html).toContain('Register an expected package');
    expect(html).not.toContain(ERROR_TITLE);
  });

  it('locker with items ready: asks you to choose them in My Locker, no error banner', async () => {
    state.results['/me/locker/items'] = ok([item('ready')]);
    const html = await render();
    expect(html).toContain('Choose the packages to ship together');
    expect(html).toMatch(/href="\/account\/locker\/?\?ship=1"/);
    expect(html).not.toContain('Nothing to ship yet');
    expect(html).not.toContain(ERROR_TITLE);
  });

  it('API failure (500): the error banner is still shown', async () => {
    state.results['/me/locker/items'] = { error: new ApiError(500, 'ERROR', 'Server exploded'), loading: false, reload: () => undefined };
    const html = await render();
    expect(html).toContain(ERROR_TITLE);
    expect(html).toContain('Server exploded');
    expect(html).not.toContain('Nothing to ship yet');
  });

  it('with ?items= selected the normal flow runs: no empty state and no error', async () => {
    state.search = 'items=a,b';
    const html = await render();
    expect(html).not.toContain('Nothing to ship yet');
    expect(html).not.toContain(ERROR_TITLE);
  });
});

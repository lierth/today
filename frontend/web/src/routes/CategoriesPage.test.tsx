import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '@/components/Confirm';
import CategoriesPage from './CategoriesPage';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      categories: () => new Promise(() => {}),
      saveCategory: vi.fn(),
      deleteCategory: vi.fn(),
    },
  };
});

describe('CategoriesPage skeleton state', () => {
  it('shows shimmer skeleton while loading instead of flashing empty state', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <MemoryRouter>
            <CategoriesPage />
          </MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('status', { name: '正在加载列表' })).toBeTruthy();
    expect(screen.queryByText('还没有分类')).toBeNull();
  });
});

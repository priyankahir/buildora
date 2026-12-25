import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SortingState } from '@tanstack/react-table';
import { expectNoA11yViolations } from '@/test/a11y';
import { DataTable, dataTableColumns } from '../data-table/data-table';

interface Row {
  id: string;
  name: string;
  price: string;
}

const helper = dataTableColumns<Row>();
const columns = helper.columns([
  helper.accessor('name', { header: 'Name' }),
  helper.accessor('price', { header: 'Price', meta: { align: 'right' } }),
]);
const rows: Row[] = [
  { id: '1', name: 'A-101', price: '100' },
  { id: '2', name: 'A-102', price: '200' },
];

describe('DataTable', () => {
  it('renders rows with an accessible caption', () => {
    render(<DataTable caption="Units" columns={columns} data={rows} getRowId={(r) => r.id} />);
    const table = screen.getByRole('table', { name: 'Units' });
    expect(within(table).getAllByRole('row')).toHaveLength(3); // header + 2
    expect(screen.getByText('A-102')).toBeInTheDocument();
  });

  it('asks the server to sort (manual sorting) and announces sort state', async () => {
    const user = userEvent.setup();
    const onSortingChange = vi.fn<(s: SortingState) => void>();
    const { rerender } = render(
      <DataTable
        caption="Units"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        sorting={[]}
        onSortingChange={onSortingChange}
      />,
    );
    const nameHeader = screen.getByRole('columnheader', { name: /name/i });
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');

    await user.click(within(nameHeader).getByRole('button'));
    expect(onSortingChange).toHaveBeenCalledWith([{ id: 'name', desc: false }]);

    rerender(
      <DataTable
        caption="Units"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        sorting={[{ id: 'name', desc: false }]}
        onSortingChange={onSortingChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    // Row order is the server's: the table never re-sorts data itself.
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('A-101');
  });

  it('is not sortable without an onSortingChange handler', () => {
    render(<DataTable caption="Units" columns={columns} data={rows} getRowId={(r) => r.id} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('shows loading, empty and error states', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <DataTable caption="Units" columns={columns} data={[]} getRowId={(r) => r.id} isLoading />,
    );
    expect(screen.getByLabelText('Loading')).toBeInTheDocument();

    rerender(<DataTable caption="Units" columns={columns} data={[]} getRowId={(r) => r.id} />);
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();

    const onRetry = vi.fn();
    rerender(
      <DataTable
        caption="Units"
        columns={columns}
        data={[]}
        getRowId={(r) => r.id}
        error={{ requestId: 'req-123', onRetry }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('req-123');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('opens rows with mouse or keyboard', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn<(r: Row) => void>();
    render(
      <DataTable
        caption="Units"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        onRowClick={onRowClick}
      />,
    );
    const second = screen.getAllByRole('row')[2]!;
    await user.click(second);
    expect(onRowClick).toHaveBeenLastCalledWith(rows[1]);

    screen.getAllByRole('row')[1]!.focus();
    await user.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[0]);
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = render(
      <DataTable
        caption="Units"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        sorting={[]}
        onSortingChange={vi.fn()}
      />,
    );
    await expectNoA11yViolations(container);
  });
});

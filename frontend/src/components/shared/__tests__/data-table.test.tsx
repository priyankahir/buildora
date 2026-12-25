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
interface SortRow {
  id: string;
  name: string;
  price: string;
  listedAt: string | null;
}
const sortHelper = dataTableColumns<SortRow>();
const sortColumns = sortHelper.columns([
  sortHelper.accessor('name', { header: 'Name' }),
  sortHelper.accessor('price', { header: 'Price', meta: { align: 'right' } }),
  sortHelper.accessor('listedAt', { header: 'Listed', cell: (i) => i.getValue() ?? '—' }),
]);
const sortRows: SortRow[] = [
  { id: '1', name: 'b-10', price: '100.5', listedAt: '2026-03-01T00:00:00.000Z' },
  { id: '2', name: 'A-2', price: '20', listedAt: null },
  { id: '3', name: 'c-1', price: '35.25', listedAt: '2025-12-31T23:00:00.000Z' },
];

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

  it('is not sortable when sorting is disabled', () => {
    render(
      <DataTable
        caption="Units"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        enableSorting={false}
      />,
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('columnheader', { name: /name/i })).not.toHaveAttribute('aria-sort');
  });

  it('sorts rows itself (client mode): strings, numbers, dates; asc, desc, none', async () => {
    const user = userEvent.setup();
    render(
      <DataTable caption="Units" columns={sortColumns} data={sortRows} getRowId={(r) => r.id} />,
    );
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => (r as HTMLTableRowElement).cells[0]?.textContent);

    const nameHeader = screen.getByRole('columnheader', { name: /name/i });
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(names()).toEqual(['b-10', 'A-2', 'c-1']); // original order

    await user.click(within(nameHeader).getByRole('button'));
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
    expect(names()).toEqual(['A-2', 'b-10', 'c-1']); // case-insensitive

    await user.click(within(nameHeader).getByRole('button'));
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
    expect(names()).toEqual(['c-1', 'b-10', 'A-2']);

    await user.click(within(nameHeader).getByRole('button'));
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(names()).toEqual(['b-10', 'A-2', 'c-1']);

    // Decimal strings sort numerically ('100.5' > '20'), ascending first.
    const priceHeader = screen.getByRole('columnheader', { name: /price/i });
    await user.click(within(priceHeader).getByRole('button'));
    expect(priceHeader).toHaveAttribute('aria-sort', 'ascending');
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(names()).toEqual(['A-2', 'c-1', 'b-10']);

    // ISO dates; the row with no date stays last in both directions.
    const dateHeader = screen.getByRole('columnheader', { name: /listed/i });
    await user.click(within(dateHeader).getByRole('button'));
    expect(names()).toEqual(['c-1', 'b-10', 'A-2']);
    await user.click(within(dateHeader).getByRole('button'));
    expect(names()).toEqual(['b-10', 'c-1', 'A-2']);
  });

  it('sorts with the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <DataTable caption="Units" columns={sortColumns} data={sortRows} getRowId={(r) => r.id} />,
    );
    await user.tab();
    expect(
      within(screen.getByRole('columnheader', { name: /name/i })).getByRole('button'),
    ).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('paginates on the client: page size, next/last page, summary', async () => {
    const user = userEvent.setup();
    const many: Row[] = Array.from({ length: 23 }, (_, i) => ({
      id: String(i + 1),
      name: `U-${String(i + 1).padStart(2, '0')}`,
      price: String((i + 1) * 10),
    }));
    render(
      <DataTable
        caption="Units"
        columns={columns}
        data={many}
        getRowId={(r) => r.id}
        itemLabel="units"
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Pagination' });
    expect(nav).toHaveTextContent('Showing 1–10 of 23 units');
    expect(nav).toHaveTextContent('Page 1 of 3');
    expect(screen.getAllByRole('row')).toHaveLength(11);
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(nav).toHaveTextContent('Showing 11–20 of 23 units');
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('U-11');

    await user.click(screen.getByRole('button', { name: 'Last page' }));
    expect(nav).toHaveTextContent('Showing 21–23 of 23 units');
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    // Sorting returns to the first page.
    await user.click(
      within(screen.getByRole('columnheader', { name: /name/i })).getByRole('button'),
    );
    expect(nav).toHaveTextContent('Showing 1–10 of 23 units');

    // Changing the page size shows more rows and resets to page 1.
    await user.click(screen.getByRole('combobox', { name: 'Rows per page' }));
    await user.click(await screen.findByRole('option', { name: '25' }));
    expect(screen.getAllByRole('row')).toHaveLength(24);
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('returns to page 1 when the data changes (e.g. a search filter)', async () => {
    const user = userEvent.setup();
    const many: Row[] = Array.from({ length: 30 }, (_, i) => ({
      id: String(i + 1),
      name: `U-${String(i + 1).padStart(2, '0')}`,
      price: '1',
    }));
    const { rerender } = render(
      <DataTable caption="Units" columns={columns} data={many} getRowId={(r) => r.id} />,
    );
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('U-11');
    const filtered = many.slice(0, 15);
    rerender(
      <DataTable caption="Units" columns={columns} data={filtered} getRowId={(r) => r.id} />,
    );
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('U-01');
  });

  it('hides the pager when everything fits, and when the caller paginates', () => {
    const many: Row[] = Array.from({ length: 30 }, (_, i) => ({
      id: String(i + 1),
      name: `U-${i}`,
      price: '1',
    }));
    const { rerender } = render(
      <DataTable caption="Units" columns={columns} data={rows} getRowId={(r) => r.id} />,
    );
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();

    rerender(
      <DataTable
        caption="Units"
        columns={columns}
        data={many}
        getRowId={(r) => r.id}
        footer={<span>Server pager</span>}
      />,
    );
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(31);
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

  it('has no accessibility violations with client sorting and the pager', async () => {
    const many: Row[] = Array.from({ length: 30 }, (_, i) => ({
      id: String(i + 1),
      name: `U-${String(i)}`,
      price: String(i),
    }));
    const { container } = render(
      <DataTable caption="Units" columns={columns} data={many} getRowId={(r) => r.id} />,
    );
    expect(screen.getByRole('navigation', { name: 'Pagination' })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});

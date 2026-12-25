import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SearchInput } from '../search-input';

function Harness({ onSearch }: { onSearch: (q: string) => void }) {
  const [q, setQ] = useState('');
  return (
    <SearchInput
      value={q}
      debounceMs={20}
      onChange={(next) => {
        setQ(next);
        onSearch(next);
      }}
    />
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SearchInput', () => {
  it('keeps a typed space when the user pauses after it (the trimmed query comes back)', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    render(<Harness onSearch={onSearch} />);
    const input = screen.getByRole('searchbox', { name: 'Search' });

    await user.type(input, 'Sky ');
    await pause(60); // debounce fires: the parent now holds "Sky"
    expect(onSearch).toHaveBeenLastCalledWith('Sky');
    await user.type(input, 'Tower');
    expect(input).toHaveValue('Sky Tower');
    await pause(60);
    expect(onSearch).toHaveBeenLastCalledWith('Sky Tower');
  });

  it('follows a reset from the parent and honours maxLength', async () => {
    const user = userEvent.setup();
    function Resettable() {
      const [q, setQ] = useState('');
      return (
        <>
          <SearchInput value={q} onChange={setQ} debounceMs={20} maxLength={5} />
          <button type="button" onClick={() => setQ('')}>
            Reset
          </button>
        </>
      );
    }
    render(<Resettable />);
    const input = screen.getByRole('searchbox', { name: 'Search' });
    await user.type(input, 'abcdefgh');
    expect(input).toHaveValue('abcde');
    await pause(60);
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(input).toHaveValue('');
  });
});

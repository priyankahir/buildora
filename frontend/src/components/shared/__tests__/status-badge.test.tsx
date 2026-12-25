import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge, statusTone } from '../status-badge';

describe('StatusBadge', () => {
  it('shows a human label, not just a colour', () => {
    render(<StatusBadge status="ON_HOLD" />);
    expect(screen.getByText('On hold')).toBeInTheDocument();
  });

  it('maps statuses consistently across modules', () => {
    expect(statusTone('AVAILABLE')).toBe('success');
    expect(statusTone('ON_HOLD')).toBe('warning');
    expect(statusTone('OVERDUE')).toBe('danger');
    expect(statusTone('SOMETHING_NEW')).toBe('neutral');
  });

  it('accepts a custom label', () => {
    render(<StatusBadge status="BOOKED" label="Booked (token paid)" />);
    expect(screen.getByText('Booked (token paid)')).toBeInTheDocument();
  });
});

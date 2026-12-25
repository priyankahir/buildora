import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createOrganizationSchema, type CreateOrganizationInput } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import { ConfirmationDialog } from '../confirmation-dialog';
import { FormDialog } from '../form/form-dialog';
import { TextField } from '../form/form-fields';
import { applyServerFieldErrors, useYupForm } from '../form/use-yup-form';

/** Uses the REAL shared schema — the same one the API validates with. */
function CreateOrganizationForm({
  onSave,
  serverError,
}: {
  onSave: (v: CreateOrganizationInput) => void;
  serverError?: { field: string; message: string }[];
}) {
  const form = useYupForm(createOrganizationSchema, { defaultValues: { name: '', slug: '' } });
  return (
    <FormDialog
      open
      onOpenChange={() => undefined}
      title="Create organization"
      onSubmit={form.handleSubmit((values) => {
        if (serverError) applyServerFieldErrors(form, serverError);
        else onSave(values);
      })}
    >
      <TextField control={form.control} name="name" label="Name" required />
      <TextField
        control={form.control}
        name="slug"
        label="Address"
        required
        hint="Lowercase letters and hyphens"
      />
    </FormDialog>
  );
}

describe('forms', () => {
  it('validates with the shared Yup schema and links errors to fields', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<CreateOrganizationForm onSave={onSave} />);

    await user.type(screen.getByLabelText(/address/i), 'admin');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const slug = screen.getByLabelText(/address/i);
    await waitFor(() => {
      expect(slug).toHaveAttribute('aria-invalid', 'true');
    });
    expect(screen.getByText('This address is reserved')).toBeInTheDocument();
    expect(slug).toHaveAccessibleDescription('This address is reserved');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('submits cleaned values when valid', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<CreateOrganizationForm onSave={onSave} />);
    await user.type(screen.getByLabelText(/name/i), '  Sunrise Builders ');
    await user.type(screen.getByLabelText(/address/i), 'Sunrise-Builders');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      name: 'Sunrise Builders',
      slug: 'sunrise-builders',
      currency: 'INR',
    });
  });

  it('shows server-side field errors (e.g. 409 slug taken) on the right field', async () => {
    const user = userEvent.setup();
    render(
      <CreateOrganizationForm
        onSave={vi.fn()}
        serverError={[{ field: 'slug', message: 'Already taken. Try another.' }]}
      />,
    );
    await user.type(screen.getByLabelText(/name/i), 'Sunrise');
    await user.type(screen.getByLabelText(/address/i), 'sunrise');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Already taken. Try another.')).toBeInTheDocument();
  });

  it('form dialog has no detectable accessibility violations', async () => {
    render(<CreateOrganizationForm onSave={vi.fn()} />);
    await expectNoA11yViolations(document.body);
  });
});

function ConfirmHarness({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmationDialog
      open={open}
      onOpenChange={setOpen}
      tone="danger"
      title="Cancel booking?"
      description="This cannot be undone."
      confirmLabel="Cancel booking"
      confirmText="BKG-2026-00042"
      onConfirm={onConfirm}
    />
  );
}

describe('ConfirmationDialog', () => {
  it('requires typing the exact confirmation text for high-impact actions', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve());
    render(<ConfirmHarness onConfirm={onConfirm} />);

    const confirm = screen.getByRole('button', { name: 'Cancel booking' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/type/i), 'BKG-2026-0004');
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/type/i), '2');
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });
});

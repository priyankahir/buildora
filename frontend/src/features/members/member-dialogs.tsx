'use client';

import { useState } from 'react';
import { Controller } from 'react-hook-form';
import { toast } from 'sonner';
import {
  createInvitationSchema,
  setMemberRolesSchema,
  type MemberDto,
  type RoleDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { FieldShell, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { MultiSelect } from '@/components/shared/multi-select';
import { useInviteMember, useSetMemberRoles } from '@/features/organizations/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';

/**
 * Multi-select of roles (shared MultiSelect). Roles granting permissions you lack are disabled
 * (the API enforces too); the chosen roles' descriptions are listed under the field.
 */
export function RolePicker({
  roles,
  value,
  onChange,
  error,
}: {
  roles: RoleDto[];
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string | undefined;
}) {
  const { permissions } = useWorkspace();
  const grantable = (role: RoleDto) => role.permissions.every((p) => permissions.has(p));
  const options = roles.map((role) => ({
    value: role.id,
    label: role.name,
    disabled: !grantable(role) && !value.includes(role.id),
  }));
  const someLocked = options.some((o) => o.disabled);
  const chosen = roles.filter((role) => value.includes(role.id));
  return (
    <FieldShell
      id="roles"
      label="Roles"
      required
      error={error}
      hint={
        someLocked
          ? 'Members can hold several roles. Roles with permissions you do not have are greyed out.'
          : 'Members can hold several roles.'
      }
    >
      <MultiSelect
        id="roles"
        aria-label="Roles"
        options={options}
        value={value}
        onChange={onChange}
        placeholder="Choose roles…"
        searchPlaceholder="Search roles…"
        emptyText="No role matches."
        invalid={Boolean(error)}
        describedBy={error ? 'roles-error' : 'roles-hint'}
      />
      {chosen.some((role) => role.description) ? (
        <ul
          className="grid gap-1 rounded-md bg-muted/50 px-3 py-2 text-xs"
          aria-label="Chosen roles"
        >
          {chosen.map((role) => (
            <li key={role.id}>
              <span className="font-medium">{role.name}</span>
              {role.description ? (
                <span className="text-muted-foreground"> — {role.description}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </FieldShell>
  );
}

export function InviteMemberDialog({
  open,
  onOpenChange,
  roles,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: RoleDto[];
}) {
  const { context } = useWorkspace();
  const invite = useInviteMember(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(createInvitationSchema, { defaultValues: { email: '', roleIds: [] } });

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          form.reset();
          setFormError(null);
        }
      }}
      title="Invite a member"
      description="They get an email with a link to join. Invitations expire after 7 days."
      submitLabel="Send invitation"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await invite.mutateAsync(values);
          toast.success(`Invitation sent to ${values.email}`);
          onOpenChange(false);
          form.reset();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(e instanceof ApiError ? e.message : 'Could not send the invitation.');
          }
        }
      })}
    >
      <TextField control={form.control} name="email" label="Email" type="email" required />
      <Controller
        control={form.control}
        name="roleIds"
        render={({ field, fieldState }) => (
          <RolePicker
            roles={roles}
            value={field.value}
            onChange={field.onChange}
            error={fieldState.error?.message}
          />
        )}
      />
    </FormDialog>
  );
}

export function MemberRolesDialog({
  member,
  onClose,
  roles,
}: {
  member: MemberDto | null;
  onClose: () => void;
  roles: RoleDto[];
}) {
  const { context } = useWorkspace();
  const setRoles = useSetMemberRoles(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(setMemberRolesSchema, { values: { roleIds: member?.roleIds ?? [] } });

  return (
    <FormDialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          setFormError(null);
        }
      }}
      title={`Roles for ${member?.fullName ?? ''}`}
      description="Changes take effect on their next action."
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async ({ roleIds }) => {
        if (!member) return;
        setFormError(null);
        try {
          await setRoles.mutateAsync({ memberId: member.id, roleIds });
          toast.success('Roles updated');
          onClose();
        } catch (e) {
          setFormError(e instanceof ApiError ? e.message : 'Could not update roles.');
        }
      })}
    >
      <Controller
        control={form.control}
        name="roleIds"
        render={({ field, fieldState }) => (
          <RolePicker
            roles={roles}
            value={field.value}
            onChange={field.onChange}
            error={fieldState.error?.message}
          />
        )}
      />
    </FormDialog>
  );
}

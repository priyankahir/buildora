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
import { Checkbox } from '@/components/ui/checkbox';
import { useInviteMember, useSetMemberRoles } from '@/features/organizations/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';

/** Checkbox list of roles. Roles granting permissions you lack are disabled (the API enforces too). */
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
  return (
    <FieldShell
      id="roles"
      label="Roles"
      required
      error={error}
      hint="Members can hold several roles."
    >
      <div
        id="roles"
        role="group"
        aria-label="Roles"
        className="grid max-h-64 gap-1 overflow-y-auto rounded-md border p-2"
      >
        {roles.map((role) => {
          const checked = value.includes(role.id);
          const allowed = grantable(role);
          return (
            <label
              key={role.id}
              className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-50"
            >
              <Checkbox
                checked={checked}
                disabled={!allowed && !checked}
                onCheckedChange={(next) => {
                  onChange(
                    next === true ? [...value, role.id] : value.filter((id) => id !== role.id),
                  );
                }}
                className="mt-0.5"
              />
              <span>
                <span className="block text-[13px] font-medium">{role.name}</span>
                {role.description ? (
                  <span className="block text-xs text-muted-foreground">{role.description}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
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

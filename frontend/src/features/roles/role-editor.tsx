'use client';

import { useMemo, useState } from 'react';
import { Controller } from 'react-hook-form';
import { toast } from 'sonner';
import {
  ALL_PERMISSION_KEYS,
  PERMISSIONS,
  roleInputSchema,
  type PermissionKey,
  type PermissionModule,
  type RoleDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { FieldShell, TextField, TextareaField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { useCreateRole, useUpdateRole } from '@/features/organizations/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';

export const MODULE_LABELS: Record<PermissionModule, string> = {
  organization: 'Organization',
  projects: 'Projects',
  properties: 'Properties & inventory',
  crm: 'CRM & leads',
  customers: 'Customers',
  bookings: 'Bookings & sales',
  finance: 'Finance & accounting',
  procurement: 'Procurement',
  inventory: 'Materials inventory',
  construction: 'Construction',
  vendors: 'Vendors & contractors',
  hr: 'HR',
  legal: 'Legal & compliance',
  documents: 'Documents',
  reports: 'Reports',
  tasks: 'Tasks & approvals',
};

/** Permission catalogue grouped by module, in catalogue order. */
const GROUPS: { module: PermissionModule; keys: PermissionKey[] }[] = (() => {
  const map = new Map<PermissionModule, PermissionKey[]>();
  for (const key of ALL_PERMISSION_KEYS) {
    const group = PERMISSIONS[key].module;
    map.set(group, [...(map.get(group) ?? []), key]);
  }
  return [...map].map(([group, keys]) => ({ module: group, keys }));
})();

/**
 * Checkbox matrix of permissions. Permissions the editor does not hold are disabled
 * (the API refuses them anyway: you cannot grant what you do not have).
 */
function PermissionPicker({
  value,
  onChange,
  readOnly,
  error,
}: {
  value: string[];
  onChange: (keys: string[]) => void;
  readOnly: boolean;
  error?: string | undefined;
}) {
  const { permissions: mine } = useWorkspace();
  const selected = useMemo(() => new Set(value), [value]);
  const toggle = (keys: PermissionKey[], on: boolean) => {
    const next = new Set(selected);
    for (const key of keys) {
      if (!mine.has(key)) continue;
      if (on) next.add(key);
      else next.delete(key);
    }
    onChange([...next]);
  };

  return (
    <FieldShell
      id="permissions"
      label={`Permissions (${value.length} selected)`}
      error={error}
      hint="Greyed-out permissions are ones you do not have yourself, so you cannot grant them."
    >
      <div
        id="permissions"
        role="group"
        aria-label="Permissions"
        className="max-h-[50vh] space-y-4 overflow-y-auto rounded-md border p-3"
      >
        {GROUPS.map(({ module, keys }) => {
          const count = keys.filter((k) => selected.has(k)).length;
          const grantable = keys.filter((k) => mine.has(k));
          const all = count === keys.length;
          return (
            <fieldset key={module} className="space-y-1.5">
              <legend className="flex w-full items-center gap-2 text-[13px] font-semibold">
                <Checkbox
                  aria-label={`All ${MODULE_LABELS[module]} permissions`}
                  checked={all ? true : count > 0 ? 'indeterminate' : false}
                  disabled={readOnly || grantable.length === 0}
                  onCheckedChange={(v) => toggle(keys, v === true)}
                />
                {MODULE_LABELS[module]}
                <span className="font-normal text-muted-foreground">
                  {count}/{keys.length}
                </span>
              </legend>
              <div className="grid gap-1 pl-6 sm:grid-cols-2">
                {keys.map((key) => {
                  const def = PERMISSIONS[key];
                  const disabled = readOnly || !mine.has(key);
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 hover:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-50"
                    >
                      <Checkbox
                        checked={selected.has(key)}
                        disabled={disabled}
                        onCheckedChange={(v) => toggle([key], v === true)}
                        className="mt-0.5"
                      />
                      <span className="text-[13px] leading-snug">
                        {def.description}
                        {'sensitive' in def ? (
                          <Badge variant="outline" className="ml-1.5 align-middle text-[10px]">
                            Sensitive
                          </Badge>
                        ) : null}
                        <span className="block font-mono text-[11px] text-muted-foreground">
                          {key}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
    </FieldShell>
  );
}

/** Create a custom role (role = null) or edit an existing one. */
export function RoleEditorDialog({
  open,
  role,
  onClose,
}: {
  open: boolean;
  role: RoleDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateRole(orgId);
  const update = useUpdateRole(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const isOwnerRole = role?.systemKey === 'ORG_OWNER';
  const isSystem = role?.isSystem ?? false;
  const form = useYupForm(roleInputSchema, {
    values: {
      name: role?.name ?? '',
      description: role?.description ?? null,
      permissions: role?.permissions ?? [],
    },
  });

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
          form.reset();
        }
      }}
      title={role ? (isOwnerRole ? role.name : `Edit ${role.name}`) : 'New role'}
      description={
        isOwnerRole
          ? 'The Owner role always has every permission and cannot be changed.'
          : role
            ? 'Changes apply to everyone with this role on their next action.'
            : 'Combine permissions into a role, then assign it to members.'
      }
      submitLabel={role ? 'Save role' : 'Create role'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (isOwnerRole) {
          onClose();
          return;
        }
        setFormError(null);
        try {
          if (role) {
            await update.mutateAsync({ roleId: role.id, input: values });
            toast.success('Role saved');
          } else {
            await create.mutateAsync(values);
            toast.success(`Role "${values.name}" created`);
          }
          onClose();
          form.reset();
        } catch (e) {
          if (e instanceof ApiError && e.status === 422 && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(e instanceof ApiError ? e.message : 'Could not save the role.');
          }
        }
      })}
    >
      <TextField
        control={form.control}
        name="name"
        label="Name"
        required
        disabled={isSystem}
        hint={isSystem ? 'Built-in roles keep their name.' : undefined}
      />
      <TextareaField
        control={form.control}
        name="description"
        label="Description"
        disabled={isSystem}
      />
      <Controller
        control={form.control}
        name="permissions"
        render={({ field, fieldState }) => (
          <PermissionPicker
            value={field.value}
            onChange={field.onChange}
            readOnly={isOwnerRole}
            error={fieldState.error?.message}
          />
        )}
      />
    </FormDialog>
  );
}

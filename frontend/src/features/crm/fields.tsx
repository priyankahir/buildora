'use client';

import { useId } from 'react';
import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import type { PermissionKey } from '@buildora/shared';
import { FieldShell } from '@/components/shared/form/form-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useProjects } from '@/features/projects/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { useCrmAccess } from './permissions';
import { QUICK_PICKS, isoToZonedLocal, zonedLocalToIso } from './time';

/** Radix Select items cannot have an empty value; this stands for "nothing chosen". */
const NONE = '__none__';

function describedBy(id: string, error?: string, hint?: string) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

interface BaseProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  hint?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

export interface Option {
  value: string;
  label: string;
}

/**
 * Select whose value may be empty (stored as null, as the shared schemas expect).
 * `noneLabel` adds a first option that clears the choice ("No project", "Me" …);
 * without it the field shows `placeholder` until something is picked.
 */
export function NullableSelectField<T extends FieldValues>({
  control,
  name,
  label,
  hint,
  required,
  disabled,
  className,
  options,
  noneLabel,
  placeholder = 'Select…',
}: BaseProps<T> & { options: Option[]; noneLabel?: string; placeholder?: string }) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message;
        const raw = (field.value as string | null | undefined) ?? '';
        const value = raw === '' ? (noneLabel ? NONE : '') : raw;
        return (
          <FieldShell
            id={id}
            label={label}
            hint={hint}
            error={error}
            required={required}
            className={className}
          >
            <Select
              value={value}
              onValueChange={(v) => {
                field.onChange(v === NONE ? null : v);
              }}
              disabled={disabled}
              name={field.name}
            >
              <SelectTrigger
                id={id}
                ref={field.ref}
                onBlur={field.onBlur}
                className="w-full"
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(id, error, hint)}
              >
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {noneLabel ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldShell>
        );
      }}
    />
  );
}

/**
 * Date and time picker that reads and writes ISO instants (what the API takes) while
 * showing the organization's local time. `quickPicks` adds one-click shortcuts.
 */
export function DateTimeField<T extends FieldValues>({
  control,
  name,
  label,
  hint,
  required,
  disabled,
  className,
  timeZone,
  quickPicks = false,
}: BaseProps<T> & { timeZone: string; quickPicks?: boolean }) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message;
        return (
          <FieldShell
            id={id}
            label={label}
            hint={hint}
            error={error}
            required={required}
            className={className}
          >
            <Input
              id={id}
              ref={field.ref}
              name={field.name}
              type="datetime-local"
              step={60}
              disabled={disabled}
              value={isoToZonedLocal(field.value as string | null | undefined, timeZone)}
              onChange={(e) => {
                const local = e.target.value;
                field.onChange(local ? (zonedLocalToIso(local, timeZone) ?? '') : '');
              }}
              onBlur={field.onBlur}
              aria-invalid={error ? true : undefined}
              aria-required={required || undefined}
              aria-describedby={describedBy(id, error, hint)}
            />
            {quickPicks ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Quick ${label}`}>
                {QUICK_PICKS.map((pick) => (
                  <Button
                    key={pick.label}
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={disabled}
                    onClick={() => {
                      field.onChange(pick.resolve(timeZone));
                    }}
                  >
                    {pick.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </FieldShell>
        );
      }}
    />
  );
}

/**
 * Project picker for CRM forms: the projects the member can see where they also hold
 * `permission` (e.g. crm.lead.create). `current` stays selectable even when it is not in
 * that list (archived, or access removed) so editing does not silently move the lead.
 * Render it only for members who may list projects (project.view somewhere).
 */
export function CrmProjectField<T extends FieldValues>({
  control,
  name,
  label = 'Project',
  hint,
  required,
  disabled,
  permission,
  current,
  noneLabel,
}: Omit<BaseProps<T>, 'label' | 'className'> & {
  label?: string;
  permission: PermissionKey;
  current?: { id: string; name: string; code: string } | null | undefined;
  noneLabel?: string | undefined;
}) {
  const { context } = useWorkspace();
  const access = useCrmAccess();
  const projects = useProjects(context.organization.id);
  const options: Option[] = (projects.data?.data ?? [])
    .filter((p) => p.archivedAt === null && access.inProject(p.id, permission))
    .map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }));
  if (current && !options.some((o) => o.value === current.id)) {
    options.unshift({ value: current.id, label: `${current.name} (${current.code})` });
  }
  return (
    <NullableSelectField
      control={control}
      name={name}
      label={label}
      hint={projects.isError ? 'Could not load projects.' : hint}
      required={required}
      disabled={disabled || projects.isPending}
      options={options}
      placeholder={projects.isPending ? 'Loading projects…' : 'Choose a project'}
      {...(noneLabel ? { noneLabel } : {})}
    />
  );
}

'use client';

import { yupResolver } from '@hookform/resolvers/yup';
import {
  useForm,
  type FieldPath,
  type FieldValues,
  type UseFormProps,
  type UseFormReturn,
} from 'react-hook-form';
import type { ApiFieldError } from '@buildora/shared';
import type { AnyObjectSchema, InferType } from 'yup';

/**
 * React Hook Form + the SAME Yup schema the API uses (from @buildora/shared).
 * Client validation is for fast feedback only; the server always re-validates.
 */
export function useYupForm<TSchema extends AnyObjectSchema>(
  schema: TSchema,
  options: Omit<UseFormProps<InferType<TSchema>>, 'resolver'> = {},
): UseFormReturn<InferType<TSchema>> {
  return useForm<InferType<TSchema>>({
    // The resolver's generics cannot express "values inferred from this schema".
    resolver: yupResolver(schema) as unknown as UseFormProps<InferType<TSchema>>['resolver'],
    mode: 'onTouched',
    ...options,
  });
}

/**
 * Show server-side validation errors (422 `details`) next to the matching fields.
 * Returns the messages that did not match any field, to show in a form-level alert.
 */
export function applyServerFieldErrors<T extends FieldValues>(
  form: UseFormReturn<T>,
  details: ApiFieldError[] | undefined,
): string[] {
  const unmatched: string[] = [];
  for (const detail of details ?? []) {
    const fieldName = detail.field as FieldPath<T>;
    if (detail.field && fieldName in form.getValues()) {
      form.setError(fieldName, { type: 'server', message: detail.message });
    } else {
      unmatched.push(detail.message);
    }
  }
  return unmatched;
}

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One titled card on the My profile page (title, optional description and actions, body). */
export function SettingsCard({
  title,
  description,
  actions,
  headingLevel: Heading = 'h3',
  className,
  bodyClassName,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 'h2' | 'h3';
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('min-w-0 rounded-lg border bg-card', className)}>
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0 space-y-1">
          <Heading id={id} className="text-base font-medium">
            {title}
          </Heading>
          {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className={cn('px-4 py-4 sm:px-5', bodyClassName)}>{children}</div>
    </section>
  );
}

/** A group of cards under one heading ("Profile", "Security"). */
export function SettingsGroup({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className="scroll-mt-20 space-y-4" id={id}>
      <div className="space-y-1">
        <h2 id={`${id}-heading`} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        {description ? <p className="text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

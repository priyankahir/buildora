import { useId, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/utils';

/**
 * A titled section of a detail page: heading (+ description and actions), body and an
 * optional footer for actions. Borders, not shadows (docs/DESIGN_SYSTEM.md §4).
 */
export function DetailCard({
  title,
  description,
  actions,
  footer,
  className,
  headingRef,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Lets the page move focus to this section (the heading gets tabIndex -1). */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('min-w-0 rounded-lg border bg-card', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <h2
            id={id}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className="text-base font-medium focus-visible:outline-none"
          >
            {title}
          </h2>
          {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className="px-4 py-4 sm:px-5">{children}</div>
      {footer ? (
        <div className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-3 sm:px-5">{footer}</div>
      ) : null}
    </section>
  );
}

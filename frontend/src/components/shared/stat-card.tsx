import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StatCardProps {
  label: string;
  value: string;
  icon?: LucideIcon;
  /** e.g. "+12%" with direction; "up" is not always good (overdue going up is bad). */
  delta?: { value: string; direction: 'up' | 'down'; positive: boolean };
  hint?: string;
  className?: string;
}

/** KPI tile for dashboards. Borders, not shadows (docs/DESIGN_SYSTEM.md §4). */
export function StatCard({ label, value, icon: Icon, delta, hint, className }: StatCardProps) {
  const DeltaIcon = delta?.direction === 'down' ? ArrowDownRight : ArrowUpRight;
  return (
    <div className={cn('rounded-lg border bg-card p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span className="flex size-8 items-center justify-center rounded-md bg-secondary text-primary">
            <Icon aria-hidden className="size-4" />
          </span>
        ) : null}
      </div>
      <p className="tabular mt-2 text-2xl font-semibold tracking-tight">{value}</p>
      {delta || hint ? (
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          {delta ? (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 font-medium',
                delta.positive ? 'text-success-text' : 'text-danger-text',
              )}
            >
              <DeltaIcon aria-hidden className="size-3.5" />
              {delta.value}
            </span>
          ) : null}
          {hint ? <span>{hint}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

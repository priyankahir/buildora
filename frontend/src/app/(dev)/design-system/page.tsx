import { Banknote, Building2, Plus, Trash2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/shared/states';
import { STATUS_TONES, StatusBadge } from '@/components/shared/status-badge';
import { BuildoraMark } from '@/components/layout/brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatArea, formatDate, formatMoney } from '@/lib/format';
import { assertDevelopmentOnly } from '../dev-only';

export const metadata: Metadata = { title: 'Design system' };

const COLORS = [
  { name: 'Primary', token: 'bg-primary', hex: '#117C59' },
  { name: 'Light green', token: 'bg-secondary', hex: '#E8F5EE' },
  { name: 'Deep forest', token: 'bg-foreground', hex: '#183B2F' },
  { name: 'Workspace', token: 'bg-background', hex: '#F7FAF8' },
  { name: 'Surface', token: 'bg-card', hex: '#FFFFFF' },
  { name: 'Border', token: 'bg-border', hex: '#DDE8E1' },
  { name: 'Success', token: 'bg-success', hex: '#16A36A' },
  { name: 'Warning', token: 'bg-warning', hex: '#D99A36' },
  { name: 'Danger', token: 'bg-danger', hex: '#DC5757' },
  { name: 'Info', token: 'bg-info', hex: '#4285D4' },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="rounded-lg border bg-card p-5">{children}</div>
    </section>
  );
}

/** Living reference for docs/DESIGN_SYSTEM.md (development only). */
export default function DesignSystemPage() {
  assertDevelopmentOnly();
  return (
    <main className="mx-auto max-w-5xl space-y-8 p-6">
      <div className="flex items-center gap-3">
        <BuildoraMark className="size-9" />
        <PageHeader
          title="Buildora design system"
          description="Tokens and building blocks. Every module uses these — no one-off styles."
          actions={
            <Button asChild variant="outline">
              <Link href="/preview/workspace">Open workspace preview</Link>
            </Button>
          }
          className="flex-1"
        />
      </div>

      <Section title="Colour tokens">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {COLORS.map((c) => (
            <div key={c.name} className="space-y-1.5">
              <div className={`h-12 rounded-md border ${c.token}`} />
              <p className="text-[13px] font-medium">{c.name}</p>
              <p className="font-mono text-xs text-muted-foreground">{c.hex}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Status colours are for fills and icons. Text uses darker <code>*-text</code> variants that
          meet WCAG AA contrast.
        </p>
      </Section>

      <Section title="Typography (Inter, 14px base)">
        <div className="space-y-2">
          <p className="text-2xl font-semibold tracking-tight">
            ₹ 4,82,50,000.00 — dashboard figure
          </p>
          <p className="text-xl font-semibold tracking-tight">Page title</p>
          <p className="text-base font-medium">Section heading</p>
          <p>Body text for forms, descriptions and tables.</p>
          <p className="text-[13px] text-muted-foreground">Secondary text and labels</p>
          <p className="tabular text-[13px]">
            Formatting: {formatMoney('12500000.00')} ·{' '}
            {formatMoney('48250000', 'INR', { compact: true })} · {formatArea('1050')} ·{' '}
            {formatDate('2026-12-25T10:00:00Z')}
          </p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>
            <Plus aria-hidden /> Primary
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Soft destructive</Button>
          <Button variant="danger">
            <Trash2 aria-hidden /> Danger
          </Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Status badges (one mapping for every module)">
        <div className="flex flex-wrap gap-2">
          {Object.keys(STATUS_TONES).map((status) => (
            <StatusBadge key={status} status={status} />
          ))}
        </div>
      </Section>

      <Section title="Inputs">
        <div className="grid max-w-md gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="ds-name">Organization name</Label>
            <Input id="ds-name" placeholder="Sunrise Builders" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ds-gstin">GSTIN</Label>
            <Input
              id="ds-gstin"
              aria-invalid
              defaultValue="24AAAC"
              aria-describedby="ds-gstin-error"
            />
            <p id="ds-gstin-error" className="text-xs text-danger-text">
              GSTIN format is invalid
            </p>
          </div>
        </div>
      </Section>

      <Section title="Stat cards">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Available units" value="128" icon={Building2} hint="across 3 projects" />
          <StatCard
            label="Collections this month"
            value={formatMoney('18450000', 'INR', { compact: true })}
            icon={Banknote}
            delta={{ value: '+8.2%', direction: 'up', positive: true }}
          />
          <CardSkeleton />
        </div>
      </Section>

      <Section title="Empty and error states">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-md border">
            <EmptyState
              title="No leads yet"
              description="Leads you capture or import appear here."
              action={<Button size="sm">Add lead</Button>}
            />
          </div>
          <div className="rounded-md border">
            <ErrorState requestId="7f3c2a9e-1b4d-4e8a-9c21-5d6f7a8b9c0d" />
          </div>
        </div>
      </Section>
    </main>
  );
}

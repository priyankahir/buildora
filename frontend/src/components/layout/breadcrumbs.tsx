import type { Route } from 'next';
import Link from 'next/link';
import { Fragment } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';

export interface BreadcrumbEntry {
  label: string;
  href?: Route;
}

/** Where am I? The last entry is the current page (not a link). */
export function Breadcrumbs({ items }: { items: BreadcrumbEntry[] }) {
  if (items.length === 0) return null;
  return (
    <Breadcrumb className="hidden min-w-0 lg:block">
      <BreadcrumbList className="flex-nowrap">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <Fragment key={`${item.label}-${index}`}>
              <BreadcrumbItem className={last ? 'min-w-0' : 'min-w-0 shrink-0 max-w-40'}>
                {last ? (
                  <BreadcrumbPage className="truncate font-medium">{item.label}</BreadcrumbPage>
                ) : !item.href ? (
                  <span className="truncate">{item.label}</span>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={item.href} className="truncate">
                      {item.label}
                    </Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {last ? null : <BreadcrumbSeparator />}
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

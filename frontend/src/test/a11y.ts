import axe from 'axe-core';
import { expect } from 'vitest';

/**
 * Automated accessibility check (WCAG 2.x A/AA rules that can run in jsdom).
 * Colour contrast cannot be measured in jsdom; tokens were chosen for AA instead
 * (see globals.css). Manual checks remain necessary for full WCAG conformance.
 */
export async function expectNoA11yViolations(container: Element): Promise<void> {
  const results = await axe.run(container, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
  expect(summary).toEqual([]);
}

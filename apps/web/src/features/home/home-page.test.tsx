import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HomePage } from './home-page';

afterEach(cleanup);

describe('HomePage', () => {
  it('has one h1 and every section heading from the design', () => {
    render(<HomePage />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Sell roles. Cast fans. Make money.',
    ]);
    for (const title of [
      'From fan to cast member.',
      'Your video. Your rules.',
      'What could you earn?',
      'Six steps. One casting call.',
      'Give your fans the best seat in the house. On screen.',
      'The gift with a plot twist.',
      'More creating. Less admin.',
      "Everything you need. Nothing you don't.",
      'Create with confidence.',
      'You keep 90%.',
      'Made for AI video creators.',
      'Ready to cast your fans?',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeTruthy();
    }
  });

  it('anchors the header links to their sections', () => {
    const { container } = render(<HomePage />);
    expect(container.querySelector('#how-it-works')).not.toBeNull();
    expect(container.querySelector('#pricing')).not.toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.querySelector('a[href="/#pricing"]')).not.toBeNull();
  });

  it('recomputes the earnings estimate as the creator types', () => {
    render(<HomePage />);
    expect(screen.getByTestId('potential-sales').textContent).toBe('$1,000');
    expect(screen.getByTestId('estimated-earnings').textContent).toBe('$900');

    fireEvent.change(screen.getByLabelText('Avg. price ($)'), { target: { value: '75' } });
    expect(screen.getByTestId('potential-sales').textContent).toBe('$1,500');
    expect(screen.getByTestId('estimated-earnings').textContent).toBe('$1,350');

    fireEvent.change(screen.getByLabelText('Roles'), { target: { value: 'abc' } });
    expect(screen.getByTestId('estimated-earnings').textContent).toBe('$0');
  });

  it('links the footer to every legal document', () => {
    render(<HomePage />);
    const legal = screen.getByRole('navigation', { name: 'Legal' });
    expect([...legal.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/legal/terms',
      '/legal/privacy',
      '/legal/refunds',
      '/legal/guidelines',
    ]);
  });
});

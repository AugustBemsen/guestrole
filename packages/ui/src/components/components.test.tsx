import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, ButtonLink, CopyButton, Icon, Section, SectionIntro, TextField } from '../index';

afterEach(cleanup);

describe('Button / ButtonLink', () => {
  it('defaults buttons to type=button so they never submit forms by accident', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('button');
  });
  it('renders links as anchors with the same pill styling', () => {
    render(<ButtonLink href="/signup">Start</ButtonLink>);
    const link = screen.getByRole('link', { name: 'Start' });
    expect(link.getAttribute('href')).toBe('/signup');
    expect(link.className).toContain('rounded-full');
  });
});

describe('Icon', () => {
  it('is hidden from screen readers unless labelled', () => {
    const { container } = render(<Icon name="lock" />);
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    render(<Icon name="lock" label="Locked" />);
    expect(screen.getByRole('img', { name: 'Locked' })).toBeTruthy();
  });
});

describe('TextField', () => {
  it('ties the label, hint and error to the input', () => {
    render(<TextField label="Roles" error="Too many" defaultValue="10" />);
    const input = screen.getByLabelText('Roles');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const note = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toBe('Too many');
  });
});

describe('Section', () => {
  it('uses h1 only when asked', () => {
    render(
      <Section>
        <SectionIntro title="Page" level={1} />
        <SectionIntro title="Part" />
      </Section>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Page' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Part' })).toBeTruthy();
  });
});

describe('CopyButton', () => {
  it('copies the value and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<CopyButton value="help@example.com" aria-label="Copy support email" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy support email' }));
    });
    expect(writeText).toHaveBeenCalledWith('help@example.com');
    expect(screen.getByText('Copied')).toBeTruthy();
  });
});

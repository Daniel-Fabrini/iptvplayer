import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Channel, Programme } from '@nexus/core';
import { ReminderControl } from './ProgrammeDetails';
import { reminders } from '../../state/reminders';

/**
 * "Remind me" replaces the button that had focus at every step (the lead times, the reminder set, the cancel
 * confirmation, a cancelled reminder): focus moves to the new step, so the remote is never left with nothing focused.
 */
const H = 3_600_000;
const now = Date.now();
const channel = { key: 'c1', name: 'Mock One', url: 'http://h/1.m3u8', epgId: 'one', group: 'News' } as Channel;
const programme = { channelId: 'one', title: 'Late Movie', start: now + 3 * H, stop: now + 4 * H } as Programme;

describe('ReminderControl keeps focus through its steps', () => {
  afterEach(() => reminders.replace([]));

  it('Remind me → the lead time in use → Change → Cancel reminder → Keep it → Cancel reminder → Remind me', async () => {
    const user = userEvent.setup();
    render(<ReminderControl programme={programme} channel={channel} now={now} />);
    await user.click(screen.getByRole('button', { name: 'Remind me' }));
    const leads = screen.getByRole('radiogroup', { name: 'When to remind you' });
    expect(within(leads).getByRole('radio', { name: '5 min before' })).toHaveFocus();
    await user.click(within(leads).getByRole('radio', { name: '15 min before' }));
    expect(screen.getByRole('status')).toHaveTextContent('Reminder set · 15 min before');
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(within(screen.getByRole('radiogroup')).getByRole('radio', { name: '15 min before' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel reminder' }));
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Cancel reminder' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel reminder' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel reminder' }));
    expect(screen.getByRole('button', { name: 'Remind me' })).toHaveFocus();
    expect(reminders.list()).toHaveLength(0);
  });

  it('does not take focus it did not have (a touch elsewhere, a sheet opening)', () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    const { rerender } = render(<ReminderControl programme={programme} channel={channel} now={now} />);
    rerender(<ReminderControl programme={programme} channel={channel} now={now + 1000} />);
    expect(outside).toHaveFocus();
    outside.remove();
  });
});

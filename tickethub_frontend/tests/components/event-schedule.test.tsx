import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSearchParams } from 'next/navigation';
import { EventCard } from '@/features/catalog/event-card';
import { SessionPicker } from '@/features/catalog/session-picker';
import { PublicConfigProvider } from '@/features/auth/session';
import { RequestForm } from '@/features/requests/request-form';
import { api } from '@/lib/api/client';
import { authApi, requestApi } from '@/lib/api/endpoints';
import type { ScheduledEvent } from '@/lib/schedule';
import ru from '@/messages/ru.json';
import { ids, profile, renderApp } from './support';

vi.mock('@/lib/api/client', async () => ({ ...await vi.importActual<typeof import('@/lib/api/client')>('@/lib/api/client'), api: vi.fn() }));
vi.mock('@/lib/api/endpoints', () => ({ authApi: { me: vi.fn(), update: vi.fn() }, requestApi: { create: vi.fn() } }));
vi.mock('next/navigation', () => ({
    useSearchParams: vi.fn(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/ru/request'
}));

const event = {
    id: ids.event, title_ru: 'Балет «Щелкунчик»', slug: 'evening', status: 'SCHEDULED',
    venue: { name_ru: 'Большой театр', city: 'Москва', timezone: 'Europe/Moscow' },
    category: { name_ru: 'Театр', kind: 'OTHER' }, start_at: '2028-12-23T16:00:00Z',
    local_date: '2028-12-23', session_count: 2, sessions: [
        { id: 'other', slug: 'matinee', start_at: '2028-12-23T09:00:00Z' },
        { id: ids.event, slug: 'evening', start_at: '2028-12-23T16:00:00Z' }
    ]
} as ScheduledEvent;

beforeEach(() => {
    vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams('event=evening') as ReturnType<typeof useSearchParams>);
    vi.mocked(authApi.me).mockResolvedValue(profile);
    vi.mocked(authApi.update).mockResolvedValue(profile);
    vi.mocked(requestApi.create).mockReset().mockResolvedValue({ id: ids.order } as Awaited<ReturnType<typeof requestApi.create>>);
    vi.mocked(api).mockReset().mockResolvedValue(event);
});

function form() {
    renderApp(<PublicConfigProvider initial={{ public_forms_enabled: true, legal_versions: {} }}><RequestForm/></PublicConfigProvider>);
}

it('links to two separate showtimes on the same day', () => {
    renderApp(<><EventCard event={event}/><SessionPicker event={event}/></>);
    expect(screen.getByText('ещё 1 сеанс')).toBeInTheDocument();
    expect(screen.getByText('12:00').closest('a')).toHaveAttribute('href', '/ru/events/matinee');
    expect(screen.getByText('19:00').closest('a')).toHaveAttribute('href', '/ru/events/evening');
});

it('carries the exact occurrence and venue date to the submitted request', async () => {
    form();
    const date = await screen.findByLabelText(ru.sessionDate);
    expect(date).toHaveValue('2028-12-23');
    expect(date).toHaveAttribute('readonly');
    expect(screen.getByText(/19:00/)).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Москва')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: ru.requestSubmit }));
    await waitFor(() => expect(requestApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ event_id: ids.event, desired_date: '2028-12-23', city: 'Москва' })));
});

it('leaves the date editable and optional for an open-date attraction', async () => {
    vi.mocked(api).mockResolvedValue({ ...event, start_at: null, local_date: null, open_date: true, sessions: [] });
    form();
    await screen.findByText(ru.openDateHint);
    const date = screen.getByLabelText(ru.desiredDate);
    expect(date).not.toHaveAttribute('readonly');
    expect(date).not.toBeRequired();
    expect(date).toHaveValue('');
    await userEvent.click(await screen.findByRole('button', { name: ru.requestSubmit }));
    await waitFor(() => expect(requestApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ event_id: ids.event, desired_date: null })));
});

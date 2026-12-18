import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api/client';
import type { BulkEditInput, EditorSnapshot } from '@/lib/api/editor';
import { SeatEditor } from '@/features/staff/seat-editor';
import { duplicateKeys, numberConflicts, pointGroups, seatDrafts } from '@/lib/seat-editor';
import { ids, renderApp, seat } from './support';

vi.mock('@/lib/api/client', async () => ({ ...await vi.importActual<typeof import('@/lib/api/client')>('@/lib/api/client'), api: vi.fn() }));
let snapshot: EditorSnapshot;
let writes: BulkEditInput[];
beforeEach(() => {
    snapshot = {
        plan: { id: ids.event, venue: ids.user, name: 'Зал', image: '', rights_source: '', rights_confirmed: false, status: 'DRAFT', version: 7 },
        seats: []
    };
    writes = [];
    vi.mocked(api).mockReset().mockImplementation(async (path, options) => {
        if (path.endsWith('/preview/')) return structuredClone(snapshot);
        if (!path.endsWith('/bulk-edit/')) throw new Error(path);
        const payload = options?.body as BulkEditInput;
        writes.push(payload);
        snapshot.seats = snapshot.seats.filter(s => !payload.delete.includes(s.id)).map(s => ({ ...s, ...payload.update.find(u => u.id === s.id) }));
        snapshot.plan.version++;
        return { version: 8, created_ids: [], created: 0, updated: payload.update.length, deleted: payload.delete.length };
    });
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
async function save() {
    expect(writes).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Сохранить изменения' })[0]);
    await waitFor(() => expect(writes).toHaveLength(1));
    return writes[0];
}

it('moves 55 places, shows only the collision against a hidden place, and never picks a number', async () => {
    snapshot.seats = Array.from({ length: 55 }, (_, i) => ({ ...seat, id: 'a' + i, number: String(i + 1), x: String(i / 100) }));
    snapshot.seats.push({ ...seat, id: 'occupied', sector: 'Партер', number: '7', x: '0.99' });
    renderApp(<SeatEditor id={ids.event} />);
    change(await screen.findByLabelText('Сектор'), 'A');
    click('Выбрать все видимые (55)');
    fireEvent.click(screen.getByText('Переименовать / перенумеровать'));
    change(screen.getByLabelText(/Новый сектор/), 'Партер');
    click('Применить к 55 местам');
    const dialog = within(await screen.findByRole('dialog', { name: 'Проверьте номера мест' }));
    const input = dialog.getByRole('textbox');
    expect(input).toHaveValue('7');
    const apply = dialog.getByRole('button', { name: 'Применить изменения' });
    expect(apply).toBeDisabled();
    change(input, '  ');
    expect(apply).toBeDisabled();
    change(input, ' 8 ');
    expect(apply).toBeDisabled();
    change(input, '7А');
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    const payload = await save();
    expect(payload.update).toHaveLength(55);
    expect(payload.delete).toEqual([]);
    expect(payload.update.map(s => s.number)).toEqual(Array.from({ length: 55 }, (_, i) => i === 6 ? '7А' : String(i + 1)));
    expect(payload.update.every(s => s.sector === 'Партер' && s.id !== 'occupied')).toBe(true);
});


it('renames the sector of imported points with unknown row and number without inventing labels', async () => {
    snapshot.seats = Array.from({ length: 53 }, (_, i) => ({
        ...seat, id: `unknown-${i}`, sector: '', row: '', number: '', x: String(i / 100), y: '0.5'
    }));
    renderApp(<SeatEditor id={ids.event} />);
    click('Выбрать все видимые (53)');
    fireEvent.click(screen.getByText('Переименовать / перенумеровать'));
    change(screen.getByLabelText(/Новый сектор/), 'Партер');
    click('Применить к 53 местам');

    expect(screen.queryByRole('dialog', { name: 'Проверьте номера мест' })).toBeNull();
    const payload = await save();
    expect(payload.update).toHaveLength(53);
    expect(payload.create).toEqual([]);
    expect(payload.delete).toEqual([]);
    expect(payload.update.every(item => item.sector === 'Партер' && item.row === '' && item.number === '')).toBe(true);
});

it('shows both selected collisions, allows cancellation and keeps the original seats', async () => {
    snapshot.seats = [seat, { ...seat, id: 'b', sector: 'B', x: '.7' }];
    renderApp(<SeatEditor id={ids.event} />);
    await screen.findByText('Выбрать все видимые (2)');
    click('Выбрать все видимые (2)');
    fireEvent.click(screen.getByText('Переименовать / перенумеровать'));
    change(screen.getByLabelText(/Новый сектор/), 'Партер');
    click('Применить к 2 местам');
    const dialog = within(await screen.findByRole('dialog', { name: 'Проверьте номера мест' }));
    expect(dialog.getAllByRole('textbox')).toHaveLength(2);
    change(dialog.getAllByRole('textbox')[1], '6');
    expect(dialog.getByRole('button', { name: 'Применить изменения' })).toBeEnabled();
    fireEvent.click(dialog.getByText('Отмена'));
    expect(screen.getByRole('button', { name: 'Сохранить изменения' })).toBeDisabled();
    expect(writes).toHaveLength(0);
});

it('reviews the whole draft, chooses a keeper, skips one group, undoes and redoes before saving', async () => {
    snapshot.seats = [seat, { ...seat, id: 'b', sector: 'B', x: '0.500000' }, { ...seat, id: 'c', sector: 'C' },
        { ...seat, id: 'close', x: '0.500001', number: '6' }, { ...seat, id: 'd', y: '0', number: '7' },
        { ...seat, id: 'e', y: '0', number: '8' }];
    renderApp(<SeatEditor id={ids.event} />);
    change(await screen.findByLabelText('Сектор'), 'A');
    click('Найти дубли по координатам');
    const dialog = within(await screen.findByRole('dialog', { name: 'Дубли по координатам' }));
    const fields = dialog.getAllByRole('combobox');
    expect(fields).toHaveLength(2);
    change(fields[0], 'b');
    change(fields[1], '');
    fireEvent.click(dialog.getByText('Убрать дубли (2)'));
    click('Отменить изменение');
    expect(screen.getByRole('button', { name: 'Сохранить изменения' })).toBeDisabled();
    click('Повторить изменение');
    expect(await save()).toEqual({ expected_version: 7, create: [], update: [], delete: [seat.id, 'c'] });
});

it('ignores invalid geometry, protects external seats and respects the batch limit', () => {
    const raw = ['a', 'b', 'c', 'd'].map((id, i) => ({ ...seat, id, number: id, external_point_key: i === 2 ? 'locked' : '' }));
    const draft = seatDrafts([...raw, { ...seat, id: 'bad1', x: '' }, { ...seat, id: 'bad2', x: '' }]);
    const groups = pointGroups(draft);
    expect(groups).toHaveLength(1);
    expect(groups[0].keeper).toBe('c');
    expect([...duplicateKeys(groups, new Map(), 2)]).toEqual(['a', 'b']);
    expect([...duplicateKeys(groups, new Map())]).toEqual(['a', 'b', 'd']);
    expect(duplicateKeys(groups, new Map([[groups[0].position, 'a']])).size).toBe(0);
    draft[0].external = true;
    expect(duplicateKeys(pointGroups(draft), new Map()).size).toBe(0);
});

it('keeps equal numbers in different rows and allows a simultaneous swap', () => {
    const draft = seatDrafts([seat, { ...seat, id: 'b', number: '6' }, { ...seat, id: 'c', row: '2' }]);
    const next = draft.map((s, i) => ({ ...s, number: i ? '5' : '6' }));
    expect(numberConflicts(next, new Set([seat.id, 'b'])).size).toBe(0);
});

it('changes only the sector for a selection with no conflicts', async () => {
    snapshot.seats = [seat, { ...seat, id: 'b', number: '16Б', x: '.7' }];
    renderApp(<SeatEditor id={ids.event} />);
    await screen.findByText('Выбрать все видимые (2)');
    click('Выбрать все видимые (2)');
    fireEvent.click(screen.getByText('Переименовать / перенумеровать'));
    change(screen.getByLabelText(/Новый сектор/), 'Партер');
    click('Применить к 2 местам');
    expect(screen.queryByRole('dialog')).toBeNull();
    const payload = await save();
    expect(payload.update.map(s => [s.sector, s.row, s.number])).toEqual([['Партер', '1', '5'], ['Партер', '1', '16Б']]);
});

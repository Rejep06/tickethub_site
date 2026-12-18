'use client';
import { useMemo, useState } from 'react';
import { Alert, Button, ErrorState, Field, Input, Modal, Pagination, Select } from '@/components/ui';
import { duplicateKeys, EDITOR_BATCH_LIMIT, numberConflicts, pointGroups, type DraftSeat } from '@/lib/seat-editor';

interface ReviewProps {
    seats: DraftSeat[];
    disabled: boolean;
    onClose: () => void;
    onApply: (next: DraftSeat[]) => void;
}

const pageSize = 8;
function label(seat: DraftSeat) {
    return `${seat.sector || '—'}, ряд ${seat.row || '—'}, место ${seat.number || '—'}`;
}

export function NumberReview({ seats, proposed, conflicts, disabled, onClose, onApply }: ReviewProps & {
    proposed: DraftSeat[];
    conflicts: ReadonlySet<string>;
}) {
    const [page, setPage] = useState(1);
    const [numbers, setNumbers] = useState(new Map<string, string>());
    const [error, setError] = useState<unknown>(null);
    const original = useMemo(() => new Map(seats.map(seat => [seat.key, seat])), [seats]);
    // Keep the original list stable while typing. A new collision with any other seat
    // remains visible on the edited field, even when its peer is outside this dialog.
    const fields = useMemo(() => proposed.filter(seat => conflicts.has(seat.key)), [proposed, conflicts]);
    const next = proposed.map(seat => numbers.has(seat.key) ? { ...seat, number: numbers.get(seat.key)!.trim() } : seat);
    const peers = numberConflicts(next, conflicts);
    const invalid = fields.filter(seat => {
        const value = (numbers.get(seat.key) ?? seat.number).trim();
        return !value || value.length > 30 || peers.has(seat.key);
    });
    const firstInvalidPage = Math.floor(fields.indexOf(invalid[0]) / pageSize) + 1;
    return <Modal open title="Проверьте номера мест" onClose={onClose}>
        <div className="stack">
            <p>Показаны только места с конфликтами. Введите свободные номера вручную. Остальные места сохранят заданные номера.</p>
            <strong aria-live="polite">Осталось исправить {invalid.length} из {fields.length}</strong>
            {!!invalid.length && page !== firstInvalidPage && <Button variant="ghost" onClick={() => setPage(firstInvalidPage)}>К первому конфликту</Button>}
            {fields.slice((page - 1) * pageSize, page * pageSize).map(seat => {
                const before = original.get(seat.key)!;
                const peer = peers.get(seat.key);
                const value = numbers.get(seat.key) ?? seat.number;
                const message = !value.trim() ? 'Укажите номер.' : value.trim().length > 30 ? 'Максимум 30 символов.'
                    : peer ? `Номер занят. Второе место до правок — «${label(original.get(peer.key)!)}».` : undefined;
                return <div key={seat.key} style={{ overflowWrap: 'anywhere' }}>
                    <small>Было — {label(before)} · X {before.x} / Y {before.y}</small>
                    <Field label={`${seat.sector}, ряд ${seat.row} — новый номер`} error={message}>
                        <Input maxLength={30} value={value} onChange={event => {
                            setNumbers(new Map(numbers).set(seat.key, event.target.value));
                            setError(null);
                        }} />
                    </Field>
                </div>;
            })}
            <Pagination count={fields.length} page={page} pageSize={pageSize} onChange={setPage} />
            {error ? <ErrorState error={error} /> : null}
            {disabled && <Alert>Схема изменилась или недоступна для редактирования. Закройте окно и проверьте версию.</Alert>}
            <div className="actions">
                <Button variant="secondary" onClick={onClose}>Отмена</Button>
                <Button disabled={disabled || !!invalid.length} onClick={() => {
                    try { onApply(next); } catch (e) { setError(e); }
                }}>Применить изменения</Button>
            </div>
        </div>
    </Modal>;
}

export function PointReview({ seats, disabled, onClose, onApply }: ReviewProps) {
    const groups = useMemo(() => pointGroups(seats), [seats]);
    const [choices, setChoices] = useState(new Map<string, string>());
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(String(EDITOR_BATCH_LIMIT));
    const [error, setError] = useState<unknown>(null);
    const valid = Number.isInteger(Number(limit)) && Number(limit) > 0 && Number(limit) <= EDITOR_BATCH_LIMIT;
    const removed = duplicateKeys(groups, choices, valid ? Number(limit) : 0);
    const total = groups.reduce((sum, group) => sum + group.members.length - 1, 0);
    return <Modal open title="Дубли по координатам" onClose={onClose}>
        <div className="stack">
            {!groups.length ? <p>На схеме нет точек с одинаковыми X и Y.</p> : <>
                <p>Проверена вся схема, включая скрытые фильтрами места. Групп совпадений — {groups.length}, лишних точек — {total}.</p>
                <p>Выберите, какое место оставить в каждой группе. Сначала редактор предлагает сохранить защищённое место. Если его нет, выбирает первое сохранённое или первое новое.</p>
                {groups.slice((page - 1) * pageSize, page * pageSize).map(group => {
                    const chosen = choices.get(group.position) ?? group.keeper;
                    const count = group.members.filter(seat => removed.has(seat.key)).length;
                    return <Field key={group.position} label={`X / Y  ${group.position} · оставить`}
                        hint={group.locked && !group.keeper ? 'Несколько защищённых мест. Группа пропущена.' : `Точек в группе — ${group.members.length}, к удалению — ${count}.`}>
                        <Select value={chosen} disabled={group.locked && !group.keeper} onChange={event => {
                            setChoices(new Map(choices).set(group.position, event.target.value));
                            setError(null);
                        }}>
                            <option value="">Пропустить группу</option>
                            {group.members.map(seat => <option key={seat.key} value={seat.key} disabled={group.locked && seat.key !== group.keeper}>
                                {label(seat)}{seat.external ? ' · защищено' : !seat.id ? ' · новое' : ''}
                            </option>)}
                        </Select>
                    </Field>;
                })}
                <Pagination count={groups.length} page={page} pageSize={pageSize} onChange={setPage} />
                <Field label="Максимум удалений за один раз" hint="При превышении лимита сохраните изменения и повторите поиск. В лимит входят и изменения групп соседства.">
                    <Input type="number" min={1} max={EDITOR_BATCH_LIMIT} step={1} value={limit} onChange={event => { setLimit(event.target.value); setError(null); }} />
                </Field>
                {!valid && <Alert tone="bad">Укажите целое число от 1 до {EDITOR_BATCH_LIMIT}.</Alert>}
                <p>До сохранения удаление можно отменить. Группы соседства затронутых мест будут сброшены.</p>
            </>}
            {error ? <ErrorState error={error} /> : null}
            {disabled && <Alert>Схема больше не доступна для редактирования. Проверьте версию.</Alert>}
            <div className="actions">
                <Button variant="secondary" onClick={onClose}>{groups.length ? 'Отмена' : 'Закрыть'}</Button>
                {!!groups.length && <Button variant="danger" disabled={disabled || !removed.size} onClick={() => {
                    try { onApply(seats.filter(seat => !removed.has(seat.key))); } catch (e) { setError(e); }
                }}>Убрать дубли ({removed.size})</Button>}
            </div>
        </div>
    </Modal>;
}

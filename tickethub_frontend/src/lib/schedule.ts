import type { Event, Request } from './api/generated';
import type { Locale } from './money';
import { eventTime } from './datetime';
import { localized, text } from './safe';

export interface Session { id: string; slug: string; start_at: string }
export type ScheduledEvent = Event & {
    open_date?: boolean;
    session_count?: number;
    sessions?: Session[];
    local_date?: string | null;
};

function openLabel(lang: Locale) {
    return lang === 'ru' ? 'Без фиксированной даты' : 'Open date';
}

export function eventWhen(event: Pick<ScheduledEvent, 'start_at' | 'venue' | 'open_date'>, lang: Locale) {
    return event.open_date ? openLabel(lang) : eventTime(event.start_at, event.venue.timezone, lang);
}

export function snapshotWhen(info: Record<string, unknown>, lang: Locale) {
    return info.open_date === true ? openLabel(lang) : eventTime(text(info.start_at), text(info.timezone), lang);
}

type RequestInfo = Pick<Request, 'desired_date'> & { event_info?: Record<string, unknown> | null };
export function requestSession(request: RequestInfo, lang: Locale) {
    const info = request.event_info;
    const when = info?.start_at ? snapshotWhen(info, lang) :
        request.desired_date || (info ? snapshotWhen(info, lang) : '');
    return { title: info ? localized(info, 'title', lang) : '', when };
}

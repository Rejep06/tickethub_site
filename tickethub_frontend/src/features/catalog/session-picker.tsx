'use client';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useLang, useT } from '@/i18n/use-t';
import type { ScheduledEvent } from '@/lib/schedule';
import { eventTime } from '@/lib/datetime';
import './session-picker.css';

export function SessionPicker({ event }: { event: ScheduledEvent }) {
    const lang = useLang(), t = useT();
    const selected = useRef<HTMLAnchorElement>(null);
    const sessions = event.sessions ?? [];
    useEffect(() => {
        const link = selected.current;
        const list = link?.parentElement;
        if (link && list && list.scrollHeight > list.clientHeight) {
            list.scrollTop = link.offsetTop - (list.clientHeight - link.clientHeight) / 2;
        }
    }, [event.id]);
    if (!sessions.length || (sessions.length === 1 && sessions[0].id === event.id)) return null;
    const locale = lang === 'ru' ? 'ru-RU' : 'en-GB';
    const timeZone = event.venue.timezone;
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', weekday: 'short', timeZone });
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone });
    return <nav id="sessions" className="show-schedule" aria-label={t('chooseSession')}>
        <div className="show-schedule-heading">{t('chooseSession')}<span>{sessions.length}</span></div>
        <div className="show-times">{sessions.map(session => {
            const active = session.id === event.id;
            const start = new Date(session.start_at);
            return <Link key={session.id} href={`/${lang}/events/${encodeURIComponent(session.slug)}`}
                scroll={false} prefetch={false} ref={active ? selected : undefined}
                aria-current={active ? 'page' : undefined} aria-label={eventTime(session.start_at, timeZone, lang)}>
                <time dateTime={session.start_at}><span>{day.format(start)}</span>
                    <strong>{time.format(start)}{active && <Check size={16} aria-hidden="true"/>}</strong>
                </time>
            </Link>;
        })}</div>
    </nav>;
}

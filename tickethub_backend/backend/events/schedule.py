"""Public series are projections only. Stock and checkout always use one Event."""
from zoneinfo import ZoneInfo
from django.db.models import Case, CharField, Count, F, Q, Value, When, Window
from django.db.models.functions import Cast, Concat, Lower, RowNumber, Trim
from django.utils import timezone
from .services import public_events


def local_date(event):
    return timezone.localdate(event.start_at, ZoneInfo(event.venue.timezone)) if event.start_at else None


def with_series(events):
    # Separate namespaces avoid a manual code accidentally matching a provider id.
    return events.annotate(series=Case(
        When(start_at__isnull=True, then=Concat(Value('single:'), Cast('pk', CharField()))),
        When(~Q(series_key=''), then=Concat(Value('code:'), Lower(Trim('series_key')))),
        When(external_date__isnull=False,
             then=Concat(Value('source:'), Cast('external_date__external_event_id', CharField()))),
        default=Concat(Value('title:'), Lower(Trim('title_ru'))), output_field=CharField(),
    ))


def upcoming(events):
    # A session with no direct inventory can still accept a manager request.
    now = timezone.now()
    return (events.filter(Q(status='SCHEDULED') | Q(status='POSTPONED', date_tba=True))
            .filter(Q(start_at__gt=now) | Q(start_at__isnull=True))
            .filter(Q(sale_deadline__gt=now) | Q(sale_deadline__isnull=True))
            .exclude(external_date__source_active=False))


def grouped_catalog(events, params):
    # Apply public filters BEFORE row numbering and DRF pagination. The card
    # links to the first matching occurrence, including in a narrow date search.
    events = events.select_related(None).select_related('venue', 'category')
    if not params.get('status'):
        events = upcoming(events)
    ordering = params.get('ordering', 'start_at')
    field = F(ordering.lstrip('-'))
    order = [field.desc(nulls_last=True) if ordering.startswith('-') else field.asc(nulls_last=True),
             F('pk').asc()]
    group = [F('venue_id'), F('category_id'), F('series')]
    return (with_series(events).annotate(
        session_count=Window(Count('pk'), partition_by=group),
        session_rank=Window(RowNumber(), partition_by=group, order_by=order),
    ).filter(session_rank=1).order_by(*order))


def sessions_for(event):
    if not event.start_at:
        return []
    return (with_series(upcoming(public_events()))
            .filter(venue_id=event.venue_id, category_id=event.category_id, series=event.series,
                    status='SCHEDULED', start_at__isnull=False)
            .select_related(None).prefetch_related(None).only('id', 'slug', 'start_at')
            .order_by('start_at', 'pk'))

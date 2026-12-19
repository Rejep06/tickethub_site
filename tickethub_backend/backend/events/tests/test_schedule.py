from datetime import datetime, timedelta, timezone as tz
from uuid import uuid4
from django.utils import timezone
from rest_framework.test import APITestCase
from events.models import Category, Event
from external_events.models import ExternalDate, ExternalEvent
from tests.factories import buyer, event_fixture, manager, stock
from ticket_requests.models import TicketRequest


class ScheduleTests(APITestCase):
    def setUp(self):
        self.day = datetime(timezone.now().year + 1, 1, 5, 9, tzinfo=tz.utc)
        self.first = self.create(title_ru='Балет «Щелкунчик»')
        self.first.venue.timezone = 'Europe/Moscow'
        self.first.venue.save()

    def create(self, **kw):
        if hasattr(self, 'first'):
            kw.setdefault('venue', self.first.venue)
            kw.setdefault('title_ru', self.first.title_ru)
        start = kw.setdefault('start_at', self.day)
        kw.setdefault('sale_deadline', start - timedelta(hours=2) if start else None)
        return event_fixture(**kw)

    def bind(self, event, source, active=True):
        ExternalDate.objects.create(event=event, external_event=source, source_active=active,
                                    external_date_id=event.slug[:20], last_seen_at=timezone.now())

    def catalog(self, **params):
        response = self.client.get('/api/v1/events/', params)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def details(self, event):
        response = self.client.get(f'/api/v1/events/{event.slug}/')
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def request(self, event, **params):
        self.client.force_login(buyer(), backend='users.backends.CustomerOTPBackend')
        return self.client.post('/api/v1/ticket-requests/', {'event_id': str(event.pk), 'quantity': 1, **params},
                                format='json', HTTP_IDEMPOTENCY_KEY=str(uuid4()))

    def test_group_before_pagination_with_correct_day_filter(self):
        other = self.create(start_at=self.day + timedelta(hours=7))
        later = self.create(start_at=self.day + timedelta(days=1))
        different = self.create(title_ru='Другой спектакль', start_at=self.day + timedelta(days=3))
        data = self.catalog(page_size=1)
        self.assertEqual(data['count'], 2)
        self.assertEqual(data['results'][0]['session_count'], 3)
        self.assertEqual(data['results'][0]['slug'], self.first.slug)
        self.assertEqual(self.catalog(page_size=1, page=2)['results'][0]['slug'], different.slug)
        found = self.catalog(q='Щелкунчик', date_from=later.start_at.isoformat())
        self.assertEqual(found['count'], 1)
        self.assertEqual(found['results'][0]['slug'], later.slug)
        self.assertEqual([x['slug'] for x in self.details(other)['sessions']],
                         [self.first.slug, other.slug, later.slug])
        self.assertEqual(self.catalog(ordering='-start_at')['results'][1]['slug'], later.slug)
        self.client.force_login(manager(), backend='users.backends.StaffPasswordBackend')
        self.assertEqual(self.client.get('/api/v1/staff/events/').data['count'], 4)

    def test_source_groups_even_renamed_sessions_and_excludes_inactive_dates(self):
        source = ExternalEvent.objects.create(external_event_id='294221', title='Балет')
        self.bind(self.first, source)
        second = self.create(title_ru='Другая редакция заголовка', start_at=self.day + timedelta(days=1))
        self.bind(second, source)
        self.bind(self.create(), source, False)
        self.bind(self.create(), ExternalEvent.objects.create(external_event_id='999', title=source.title))
        self.assertEqual(self.catalog()['count'], 2)
        self.assertEqual([x['slug'] for x in self.details(self.first)['sessions']], [self.first.slug, second.slug])

    def test_venue_category_and_manual_codes_separate_unrelated_events(self):
        event_fixture(title_ru=self.first.title_ru)
        self.create(series_key='a')
        self.create(series_key='b')
        self.create(series_key='A', title_ru='Другая подпись')
        self.create(category=Category.objects.create(slug='new', name_ru='А', name_en='A', kind='OTHER'))
        self.assertEqual(self.catalog()['count'], 5)
        self.assertEqual(len(self.details(self.first)['sessions']), 1)

    def test_no_expired_cancelled_or_private_sessions(self):
        for params in [dict(status='CANCELLED'), dict(status='FINISHED'), dict(visibility='UNLISTED'),
                       dict(is_published=False), dict(start_at=timezone.now()-timedelta(days=2)),
                       dict(sale_deadline=timezone.now()-timedelta(hours=1))]:
            self.create(**params)
        self.assertEqual(self.catalog()['results'][0]['session_count'], 1)
        self.assertEqual([s['slug'] for s in self.details(self.first)['sessions']], [self.first.slug])

    def test_selected_id_price_and_calendar_date_survive_midnight(self):
        late = self.create(start_at=self.day.replace(hour=22))
        stock(1, event=late, price=80000)
        self.assertEqual(self.details(late)['price_from_minor'], 80000)
        self.assertIsNone(self.details(self.first)['price_from_minor'])
        date = (self.day + timedelta(days=1)).date()
        self.assertEqual(self.details(late)['local_date'], date.isoformat())
        response = self.request(late)
        self.assertEqual(response.status_code, 201, response.data)
        saved = TicketRequest.objects.get()
        self.assertEqual((saved.event_id, saved.desired_date), (late.pk, date))
        self.assertEqual(response.data['event_info']['timezone'], 'Europe/Moscow')
        self.assertEqual(self.request(late, desired_date=self.day.date().isoformat()).status_code, 400)

    def test_open_date_is_distinct_from_tba_and_accepts_optional_preference(self):
        self.client.force_login(manager(), backend='users.backends.StaffPasswordBackend')
        data = dict(slug='ice-rink', title_ru='Каток', title_en='Rink', description_ru='Каток зимой',
                    description_en='Winter skating', category=str(self.first.category_id),
                    venue=str(self.first.venue_id), open_date=True, start_at=None, fan_id_required=False)
        response = self.client.post('/api/v1/staff/events/', data, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        pk = response.data['id']
        endpoint = f'/api/v1/staff/events/{pk}/'
        for change in [dict(start_at=self.day.isoformat()), dict(date_tba=True)]:
            self.assertEqual(self.client.patch(endpoint, dict(expected_version=1, **change), format='json').status_code, 400)
        self.assertEqual(self.client.post(endpoint+'publish/', {'expected_version': 1}, format='json').status_code, 200)
        rink = Event.objects.get(pk=pk)
        self.assertTrue(self.details(rink)['open_date'])
        self.assertFalse(rink.date_tba)
        self.assertIsNone(rink.sale_deadline)
        self.assertEqual(self.catalog()['count'], 2)
        self.assertEqual(self.catalog(date_from=self.day.isoformat())['count'], 1)
        self.assertIsNone(self.request(rink).data['desired_date'])
        preferred = self.day.date().isoformat()
        self.assertEqual(self.request(rink, desired_date=preferred).data['desired_date'], preferred)

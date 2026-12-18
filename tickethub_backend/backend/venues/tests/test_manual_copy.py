from decimal import Decimal
from django.db import IntegrityError, transaction
from rest_framework.test import APITestCase

from core.errors import BusinessError
from tests.factories import event_fixture, manager, stock
from venues.editor_services import edit_seats
from venues.import_geometry import point_key
from venues.models import Seat, SeatingPlan
from venues.services import clone_plan, publish_plan


class ManualCopyTests(APITestCase):
    def setUp(self):
        self.client.force_login(manager(), backend='users.backends.StaffPasswordBackend')
        self.original = SeatingPlan.objects.create(
            venue=event_fixture().venue, name='Imported', external_provider='portalbilet',
            external_layout_id='16541', external_geometry=[[.1, .2], [.3, .4]])
        for x, y in self.original.external_geometry:
            Seat.objects.create(plan=self.original, x=x, y=y, external_point_key=point_key(x, y))

    def test_existing_double_copy_with_53_sector_changes(self):
        # Build a pre-upgrade draft without going through the new clone code.
        coords = [[i / 2000, .3] for i in range(1615)]
        plan = SeatingPlan.objects.create(venue=self.original.venue, name='Legacy',
                                         external_geometry=coords)
        points = [Seat(plan=plan, x=x, y=y, external_point_key=point_key(x, y))
                  for x, y in coords[:1597]]
        numbered = [Seat(plan=plan, x=x, y=y, sector='Партер', row='1', number=str(i + 1))
                    for i, (x, y) in enumerate(coords[1597:])]
        Seat.objects.bulk_create(points + numbered)
        path = f'/api/v1/staff/plans/{plan.pk}/'
        changes = [{'id': str(s.id), 'sector': 'Партер', 'row': '', 'number': '',
                    'x': f'{s.x:.6f}', 'y': '0.300000', 'adjacency_group': '',
                    'adjacency_position': None} for s in points[:53]]
        response = self.client.post(path + 'bulk-edit/', dict(expected_version=1, create=[],
                                    update=changes, delete=[]), format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data, dict(version=2, created_ids=[], created=0, updated=53, deleted=0))
        self.assertEqual(plan.seats.filter(sector='Партер', row='', number='', manual_point=True,
                                           external_point_key='').count(), 53)
        self.assertEqual(plan.seats.exclude(external_point_key='').count(), 1544)
        self.assertEqual(plan.seats.count(), 1615)
        preview = self.client.get(path + 'preview/').data
        self.assertEqual(preview['plan']['labels_unknown'], 1597)
        self.assertFalse(any(s['external_point_key'] for s in preview['seats']))
        self.assertEqual(sum(s['sector'] == 'Партер' for s in preview['seats']), 71)
        with self.assertRaises(BusinessError):
            publish_plan(plan.id, 2)
        with self.assertRaises(BusinessError) as err:
            edit_seats(plan.id, expected_version=1, update=changes)
        self.assertEqual(err.exception.business_code, 'VERSION_CONFLICT')

    def test_new_copy_and_recopy_sector_then_manual_numbers(self):
        plan = clone_plan(clone_plan(self.original.id).id)
        a, b = plan.seats.all()
        self.assertEqual(plan.seats.filter(external_point_key='', manual_point=True).count(), 2)
        edit_seats(plan.pk, expected_version=1, update=[{'id': s.id, 'sector': 'Партер'} for s in (a, b)])
        self.assertEqual(clone_plan(plan.pk).seats.filter(sector='Партер', manual_point=True).count(), 2)
        with self.assertRaises(BusinessError) as err:
            edit_seats(plan.pk, expected_version=2,
                       update=[{'id': s.id, 'row': 'A', 'number': '1'} for s in (a, b)])
        self.assertEqual(err.exception.business_code, 'DUPLICATE_SEAT')
        self.assertEqual(plan.seats.filter(row='', number='').count(), 2)
        edit_seats(plan.pk, expected_version=2, update=[{'id': a.id, 'row': 'A', 'number': '1'},
                                                      {'id': b.id, 'row': 'A', 'number': '2'}])
        self.assertFalse(plan.seats.filter(manual_point=True).exists())
        self.assertEqual(publish_plan(plan.pk, 3).status, 'PUBLISHED')
        self.assertEqual(self.original.seats.filter(sector='').count(), 2)

    def test_protected_sources_and_ticketed_draft(self):
        seat = self.original.seats.first()
        for op in [dict(update=[{'id': seat.pk, 'sector': 'A'}]), dict(delete=[seat.pk])]:
            with self.assertRaises(BusinessError) as err:
                edit_seats(self.original.pk, expected_version=1, **op)
            self.assertEqual(err.exception.business_code, 'EXTERNAL_GEOMETRY_READONLY')
        event, _, units, _ = stock(1, seated=True)
        SeatingPlan.objects.filter(pk=event.seating_plan_id).update(status='DRAFT')
        plan = SeatingPlan.objects.get(pk=event.seating_plan_id)
        with self.assertRaises(BusinessError) as err:
            edit_seats(plan.pk, expected_version=plan.version, update=[{'id': units[0].seat_id, 'sector': 'B'}])
        self.assertEqual(err.exception.business_code, 'PLAN_IN_USE')

    def test_duplicate_removal_in_legacy_copy_does_not_change_source(self):
        plan = SeatingPlan.objects.create(venue=self.original.venue, name='Old',
                                         external_geometry=self.original.external_geometry)
        a = Seat.objects.create(plan=plan, x='.1', y='.2', external_point_key=point_key(.1, .2))
        keep = Seat.objects.create(plan=plan, x='.1', y='.2', sector='A', row='1', number='4')
        edit_seats(plan.pk, expected_version=1, delete=[a.id])
        self.assertEqual(plan.seats.get().pk, keep.pk)
        self.assertEqual(self.original.seats.count(), 2)

    def test_partial_input_is_not_a_general_validation_bypass(self):
        plan = clone_plan(self.original.pk)
        seat = plan.seats.first()
        for values in [dict(sector='A', x='.9'), dict(sector='A', row='1'),
                       dict(sector='A', number='7'), dict(sector=' '), dict(sector='B' * 51),
                       dict(manual_point=True), dict(external_point_key='forged')]:
            with self.assertRaises(BusinessError):
                edit_seats(plan.id, expected_version=1, update=[{'id': seat.id, **values}])
        with self.assertRaises(BusinessError):
            edit_seats(plan.id, expected_version=1, create=[dict(x='.1', y='.2', sector='A')])
        with self.assertRaises(IntegrityError), transaction.atomic():
            Seat.objects.create(plan=plan, x=Decimal('.1'), y=Decimal('.2'), sector='A')
        self.assertEqual(plan.seats.filter(sector='').count(), 2)

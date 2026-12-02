import unittest
from decimal import Decimal
from datetime import date
from django.conf import settings
if not settings.configured:
    settings.configure(DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': ':memory:'}},
                       INSTALLED_APPS=[], SECRET_KEY='search-tests')
import django
django.setup()
from django.db import connection, models, transaction
from search_toolkit import SearchError
from search_toolkit.django import DjangoSearchIndex


class Fruit(models.Model):
    name = models.CharField(max_length=100)
    owner = models.IntegerField()
    class Meta:
        app_label = 'search_tests'


class DjangoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with connection.schema_editor() as editor:
            editor.create_model(Fruit)

    @classmethod
    def tearDownClass(cls):
        with connection.schema_editor() as editor:
            editor.delete_model(Fruit)

    def setUp(self):
        Fruit.objects.all().delete()

    def test_queryset_scope_commit_and_rollback(self):
        apple = Fruit.objects.create(name='apple tree', owner=1)
        Fruit.objects.create(name='pear tree', owner=2)
        with DjangoSearchIndex(lambda: Fruit.objects.filter(owner=1), ['name'], scope_key='user:1') as index:
            self.assertEqual([m['id'] for m in index.logicalSearch('tree')['matches']], [str(apple.pk)])
            self.assertEqual(index.logicalSearch('tree', {'allowedIds': []})['matches'], [])
            with transaction.atomic():
                peach = Fruit.objects.create(name='peach tree', owner=1)
                index.refresh_on_commit()
                self.assertEqual(index.logicalSearch('peach')['matches'], [])
            self.assertEqual(index.logicalSearch('peach')['matches'][0]['id'], str(peach.pk))
            revision = index.metadata['revision']
            try:
                with transaction.atomic():
                    Fruit.objects.create(name='plum tree', owner=1)
                    index.refresh_on_commit()
                    raise ValueError('rollback')
            except ValueError:
                pass
            self.assertEqual(index.metadata['revision'], revision)
            self.assertEqual(index.logicalSearch('plum')['matches'], [])
            Fruit.objects.filter(pk=apple.pk).update(owner=2)
            index.refresh()
            self.assertEqual(index.logicalSearch('apple')['matches'], [])

    def test_big_ids_values_and_failed_refresh(self):
        rows = [{'pk': 9007199254740993, 'name': 'apple', 'price': Decimal('3.50'), 'day': date(2026, 1, 1)}]
        with DjangoSearchIndex(lambda: rows, ['name', 'price', 'day'], scope_key='orchard') as index:
            match = index.logicalSearch('apple')['matches'][0]
            self.assertEqual(match['id'], '9007199254740993')
            self.assertEqual(match['item']['price'], '3.50')
            self.assertEqual(match['item']['day'], '2026-01-01')
            rows.append(dict(rows[0]))
            with self.assertRaises(SearchError):
                index.refresh()
            self.assertEqual(len(index.logicalSearch('apple')['matches']), 1)
            self.assertEqual(index.metadata['revision'], 1)
        with self.assertRaises(SearchError):
            index.logicalSearch('apple')

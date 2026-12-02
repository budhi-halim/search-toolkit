"""QuerySet loading and transaction-aware refresh for a scoped search index.

Install the optional Django dependency to use this module.
"""
import json
import os
import threading

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction

from . import SearchError, SearchIndex


class DjangoSearchIndex:
    """Reuse a native index for one authorization scope within a server process.

    loader must return the currently authorized QuerySet or rows for scope_key.
    Refresh when those rows or their permissions change. Create instances after
    server workers fork.
    """
    def __init__(self, loader, fields, *, scope_key, id_key='pk', options=None, timeout=30):
        if not callable(loader):
            raise TypeError('loader must be a callable returning authorized rows')
        if not isinstance(scope_key, str) or not scope_key:
            raise ValueError('scope_key must identify the authorization scope')
        self._loader = loader
        self._fields = list(fields)
        self._scope_key = scope_key
        self._id_key = id_key
        self._options = dict(options or {})
        self._timeout = timeout
        self._lock = threading.RLock()
        self._pid = os.getpid()
        self._index = None
        self._revision = 0
        self._closed = False
        self.refresh()

    def _check(self):
        if os.getpid() != self._pid:
            raise SearchError('PROCESS_CHANGED', 'Create DjangoSearchIndex after forking')
        if self._closed:
            raise SearchError('DISPOSED', 'Search index has been closed')

    def refresh(self):
        """Load a complete authorized snapshot and swap only after it prepares."""
        self._check()
        with self._lock:
            self._check()
            rows = self._loader()
            if hasattr(rows, 'values'):
                keys = [self._id_key] + [field if isinstance(field, str) else field['key'] for field in self._fields]
                rows = rows.values(*dict.fromkeys(keys))
            rows = [dict(row) for row in rows]
            # String IDs preserve database integers beyond JavaScript's exact range.
            for row in rows:
                if self._id_key not in row or row[self._id_key] is None:
                    raise SearchError('INVALID_ARGUMENT', 'Every row requires a stable non-null primary key')
                row[self._id_key] = str(row[self._id_key])
            rows = json.loads(json.dumps(rows, cls=DjangoJSONEncoder, allow_nan=False))
            options = dict(self._options, fields=self._fields, idKey=self._id_key,
                           scopeKey=self._scope_key, revision=self._revision + 1)
            if self._index is None:
                self._index = SearchIndex(rows, options, timeout=self._timeout)
            else:
                self._index.replace(rows, options)
            self._revision += 1
            return self._index.metadata

    def refresh_on_commit(self, *, using=None):
        """Refresh after a successful commit. A rollback discards the callback."""
        self._check()
        transaction.on_commit(self.refresh, using=using)

    @property
    def metadata(self):
        self._check()
        with self._lock:
            self._check()
            return dict(self._index.metadata, revision=self._revision, scopeKey=self._scope_key)

    def _search(self, method, query, options):
        self._check()
        with self._lock:
            self._check()
            return getattr(self._index, method)(query, options)

    def fuzzySearch(self, query, options=None):
        return self._search('fuzzySearch', query, options)

    def logicalSearch(self, query, options=None):
        return self._search('logicalSearch', query, options)

    def combinedSearch(self, query, options=None):
        return self._search('combinedSearch', query, options)

    fuzzy_search = fuzzySearch
    logical_search = logicalSearch
    combined_search = combinedSearch

    def close(self):
        if os.getpid() != self._pid:
            return
        with self._lock:
            if not self._closed:
                self._closed = True
                if self._index is not None:
                    self._index.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

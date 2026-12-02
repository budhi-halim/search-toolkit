"""In-process Python search using the shared native Rust engine."""
import json
import math
import os
import threading

from .errors import SearchError

__version__ = '1.0.0'


class SearchIndex:
    """Own one prepared catalog. Close it explicitly or use a context manager.

    Native execution is the default. backend='node' retains the subprocess
    adapter for existing applications that explicitly request it.
    """
    def __init__(self, catalog, options=None, *, backend=None, node=None, timeout=30):
        if not isinstance(timeout, (int, float)) or not math.isfinite(timeout) or not 0 < timeout <= 86400:
            raise ValueError('timeout must be positive, finite, and at most 86400 seconds')
        backend = backend or ('node' if node is not None else 'native')
        if backend not in ('native', 'node'):
            raise ValueError("backend must be 'native' or 'node'")
        self.backend = backend
        self.timeout = timeout
        self._pid = os.getpid()
        self._closed = False
        self._lock = threading.RLock()
        self._busy = False
        self._native = None
        self._node = None
        if backend == 'node':
            from .node import SearchIndex as NodeIndex
            self._node = NodeIndex(catalog, options, node=node or 'node', timeout=timeout)
            self.metadata = self._node.metadata
            return
        from ._native import NativeIndex
        self._native = NativeIndex()
        try:
            self.metadata = self._call('prepare', catalog=catalog, options=options if options is not None else {})
        except BaseException:
            self.close()
            raise

    def _call(self, method, **arguments):
        # Check before acquiring a lock that may have been held during fork.
        if os.getpid() != self._pid:
            raise SearchError('PROCESS_CHANGED', 'Create SearchIndex after forking the server worker')
        with self._lock:
            if self._closed:
                raise SearchError('DISPOSED', 'Search index has been closed')
            if self._node is not None:
                return self._node._call(method, **arguments)
            if self._busy:
                raise SearchError('REENTRANT_CALL', 'Input policies must not call the same search index')
            policy_callback = None
            if method == 'prepare' and isinstance(arguments.get('options'), dict):
                config = dict(arguments['options'])
                policy = config.get('inputPolicy')
                if isinstance(policy, dict):
                    if any(key not in ('query', 'value') or not callable(fn) for key, fn in policy.items()):
                        raise SearchError('INVALID_INPUT_POLICY', 'inputPolicy accepts only query/value callables')
                    callbacks = dict(policy)
                    def policy_callback(kind, text, context):
                        value = callbacks[kind](text, json.loads(context))
                        return json.dumps(value, ensure_ascii=True, allow_nan=False)
                    config.pop('inputPolicy')
                    config['__pythonPolicyKeys'] = list(callbacks)
                arguments['options'] = config
            try:
                payload = json.dumps(dict(method=method, **arguments), ensure_ascii=True, allow_nan=False)
            except (TypeError, ValueError) as error:
                raise SearchError('INVALID_ARGUMENT', 'Arguments must contain finite JSON data') from error
            try:
                self._busy = True
                response = json.loads(self._native.call(payload, self.timeout, policy_callback))
            except RuntimeError as error:
                self._busy = False
                self.close()
                code = 'TIMEOUT' if str(error).startswith('TIMEOUT:') else 'ENGINE_ERROR'
                raise SearchError(code, str(error)) from error
            finally:
                self._busy = False
            if not response['ok']:
                error = response['error']
                raise SearchError(error['code'], error['message'])
            return response['result']

    def fuzzySearch(self, query, options=None):
        return self._call('fuzzySearch', query=query, options=options if options is not None else {})

    def logicalSearch(self, query, options=None):
        return self._call('logicalSearch', query=query, options=options if options is not None else {})

    def combinedSearch(self, query, options=None):
        return self._call('combinedSearch', query=query, options=options if options is not None else {})

    fuzzy_search = fuzzySearch
    logical_search = logicalSearch
    combined_search = combinedSearch

    def replace(self, catalog, options=None):
        """Prepare and swap atomically. Supply the complete configuration."""
        if os.getpid() != self._pid:
            raise SearchError('PROCESS_CHANGED', 'Create SearchIndex after forking the server worker')
        with self._lock:
            self.metadata = self._call('prepare', catalog=catalog, options=options if options is not None else {})
            return self.metadata

    def close(self):
        if os.getpid() != self._pid:
            return
        with self._lock:
            if self._closed:
                return
            if self._busy:
                raise SearchError('REENTRANT_CALL', 'Input policies must not close the same search index')
            self._closed = True
            if self._node is not None:
                self._node.close()
            if self._native is not None:
                self._native.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

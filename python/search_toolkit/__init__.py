"""Search Toolkit: persistent bridge to the shared JavaScript/Rust-WASM runtime.

Python 3.10+ and Node.js 22+ are required. No alternate Python scorer is used.
One SearchIndex owns one process; use it as a context manager or call close().
"""
import json
import os
from pathlib import Path
import queue
import subprocess
import threading

__version__ = '1.0.0'

class SearchError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

class SearchIndex:
    def __init__(self, catalog, options=None, *, node='node', timeout=30):
        if not isinstance(timeout, (int, float)) or timeout <= 0:
            raise ValueError('timeout must be positive')
        self.timeout = timeout
        self._lock = threading.RLock()
        self._closed = False
        self._pid = os.getpid()
        self._responses = queue.Queue()
        self._process = subprocess.Popen(
            [node, str(Path(__file__).with_name('bridge.mjs'))],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding='utf-8', bufsize=1,
        )
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()
        try:
            self.metadata = self._call('prepare', catalog=catalog, options=options or {})
        except BaseException:
            self.close()
            raise

    def _read(self):
        try:
            for line in self._process.stdout:
                self._responses.put(line)
        finally:
            self._responses.put(None)

    def _call(self, method, **arguments):
        with self._lock:
            if os.getpid() != self._pid:
                raise SearchError('PROCESS_CHANGED', 'Create SearchIndex after forking the server worker')
            if self._closed:
                raise SearchError('DISPOSED', 'Search index has been closed')
            try:
                payload = json.dumps(dict(method=method, **arguments), ensure_ascii=True, allow_nan=False)
            except (TypeError, ValueError) as error:
                raise SearchError('INVALID_ARGUMENT', 'Arguments must contain finite JSON data') from error
            try:
                self._process.stdin.write(payload + '\n')
                self._process.stdin.flush()
                line = self._responses.get(timeout=self.timeout)
                if line is None:
                    raise SearchError('ENGINE_ERROR', 'Search runtime exited; verify Node.js 22+ and the installed package')
                response = json.loads(line)
            except queue.Empty as error:
                self.close()
                raise SearchError('TIMEOUT', 'Search runtime exceeded the timeout and was closed') from error
            except (BrokenPipeError, OSError, json.JSONDecodeError) as error:
                self.close()
                raise SearchError('ENGINE_ERROR', 'Search runtime communication failed') from error
            if not response['ok']:
                error = response['error']
                raise SearchError(error['code'], error['message'])
            return response['result']

    def fuzzySearch(self, query, options=None):
        return self._call('fuzzySearch', query=query, options=options or {})

    def logicalSearch(self, query, options=None):
        return self._call('logicalSearch', query=query, options=options or {})

    def combinedSearch(self, query, options=None):
        return self._call('combinedSearch', query=query, options=options or {})

    fuzzy_search = fuzzySearch
    logical_search = logicalSearch
    combined_search = combinedSearch

    def replace(self, catalog, options=None):
        """Prepare a new snapshot atomically; failure retains the previous index.

        Supply the complete configuration, including fields and scopeKey.
        """
        self.metadata = self._call('prepare', catalog=catalog, options=options or {})
        return self.metadata

    def close(self):
        with self._lock:
            if self._closed:
                return
            self._closed = True
            if os.getpid() != self._pid:
                return  # Never kill the parent's runtime from a forked child.
            if self._process.poll() is None:
                self._process.terminate()
                try:
                    self._process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self._process.kill()
                    self._process.wait()
            self._process.stdin.close()
            self._reader.join(timeout=2)
            self._process.stdout.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from search_toolkit import SearchIndex, SearchError


class NativeTests(unittest.TestCase):
    def test_no_subprocess_and_stable_ties(self):
        with patch('subprocess.Popen', side_effect=AssertionError('Node must not start')):
            with SearchIndex(['canvas dispatch north', 'quartz walnut station', 'canvass',
                              'portable canvas dispatch refill', 'dispatch receipt', 'canvas',
                              'canvas canvass dispatch shared', 'canvass dispatch east',
                              'portable canvass dispatch reserve']) as index:
                self.assertEqual(index.metadata['engine'], 'Rust/native')
                matches = index.combinedSearch('cangvas')['matches']
                self.assertEqual([m['index'] for m in matches], [5, 0, 3, 6, 2, 7, 8])
                self.assertEqual(matches[1]['score'], matches[2]['score'])

    def test_python_policies_originals_and_failed_replacement(self):
        policy = {key: lambda text, context: text.replace('orchard', 'apple')
                  for key in ('query', 'value')}
        with SearchIndex(['orchard tree'], {'inputPolicy': policy}) as index:
            result = index.logicalSearch('orchard')
            self.assertEqual(result['originalQuery'], 'orchard')
            self.assertEqual(result['query'], 'apple')
            self.assertEqual(result['matches'][0]['item'], 'orchard tree')
            with self.assertRaises(SearchError):
                index.replace(['bad'], {'inputPolicy': {'value': lambda *_: 42}})
            self.assertEqual(len(index.logicalSearch('orchard')['matches']), 1)
            index.replace(['pear'])
            self.assertEqual(index.logicalSearch('orchard')['query'], 'orchard')

    def test_policy_reentry_does_not_deadlock(self):
        with SearchIndex(['apple']) as index:
            index.replace(['apple'], {'inputPolicy': {'query': lambda *_: index.logicalSearch('apple')}})
            with self.assertRaises(SearchError) as raised:
                index.logicalSearch('apple')
            self.assertEqual(raised.exception.code, 'INPUT_POLICY_ERROR')

    def test_threads_and_atomic_replacement(self):
        with SearchIndex(['apple tree']) as index:
            def read(_):
                for _ in range(20):
                    matches = index.logicalSearch('tree')['matches']
                    self.assertEqual(len(matches), 1)
                    self.assertIn(matches[0]['item'], ('apple tree', 'pear tree'))
            def replace(_):
                for n in range(20):
                    index.replace(['apple tree' if n % 2 else 'pear tree'])
            with ThreadPoolExecutor(max_workers=5) as pool:
                list(pool.map(read, range(4)))
                futures = [pool.submit(read, 0), pool.submit(replace, 0)]
                for future in futures:
                    future.result(timeout=30)

    def test_timeout_disposes_index(self):
        with SearchIndex(['apple']) as index:
            index.timeout = 1e-9
            with self.assertRaises(SearchError) as raised:
                index.logicalSearch('apple')
            self.assertEqual(raised.exception.code, 'TIMEOUT')
            with self.assertRaises(SearchError) as raised:
                index.logicalSearch('apple')
            self.assertEqual(raised.exception.code, 'DISPOSED')
        for invalid in (0, -1, float('inf'), float('nan'), 86401):
            with self.assertRaises(ValueError):
                SearchIndex([], timeout=invalid)

    @unittest.skipUnless(hasattr(os, 'fork'), 'fork is Unix only')
    def test_fork_rejects_inherited_index_before_lock(self):
        with SearchIndex(['apple']) as index:
            ready, release = threading.Event(), threading.Event()
            def locked():
                with index._lock:
                    ready.set()
                    release.wait(10)
            thread = threading.Thread(target=locked)
            thread.start()
            ready.wait(10)
            pid = os.fork()
            if pid == 0:
                try:
                    index.logicalSearch('apple')
                except SearchError as error:
                    os._exit(0 if error.code == 'PROCESS_CHANGED' else 2)
                os._exit(3)
            release.set()
            thread.join(10)
            self.assertEqual(os.waitpid(pid, 0)[1], 0)
            self.assertEqual(len(index.logicalSearch('apple')['matches']), 1)

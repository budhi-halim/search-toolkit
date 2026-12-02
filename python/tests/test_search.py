import sys
from pathlib import Path
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from search_toolkit import SearchIndex, SearchError

class SearchTests(unittest.TestCase):
    def test_modes_and_permissions(self):
        with SearchIndex(['cheese seasoning', 'bbq seasoning', 'creamy cheese seasoning']) as search:
            self.assertEqual([m['index'] for m in search.logicalSearch('(cheese OR bbq) seasoning NOT creamy')['matches']], [0, 1])
            self.assertTrue(search.fuzzySearch('cheees seasoning')['matches'])
            self.assertEqual(search.combinedSearch('NOT creamy', {'allowedIds': []})['matches'], [])
            self.assertEqual(search.logicalSearch('cheese OR')['status'], 'incomplete')
    def test_errors_and_replacement(self):
        with SearchIndex(['old']) as search:
            with self.assertRaises(SearchError) as cm:
                search.fuzzySearch('old', {'threshold': 2})
            self.assertEqual(cm.exception.code, 'INVALID_OPTION')
            with self.assertRaises(SearchError):
                search.replace([{'id': 'same', 'text': 'one'}, {'id': 'same', 'text': 'two'}])
            self.assertEqual(len(search.logicalSearch('old')['matches']), 1)
            search.replace(['new'])
            self.assertEqual(search.logicalSearch('old')['matches'], [])
        with self.assertRaises(SearchError) as cm:
            search.fuzzySearch('new')
        self.assertEqual(cm.exception.code, 'DISPOSED')
    def test_unicode_and_disabled_policy(self):
        with SearchIndex(['café', 'A  B'], {'inputPolicy': False}) as search:
            self.assertEqual(len(search.logicalSearch('cafe\u0301')['matches']), 1)
            self.assertEqual(len(search.logicalSearch('A  B')['matches']), 1)
            self.assertEqual(search.logicalSearch('A B')['matches'], [])

if __name__ == '__main__':
    unittest.main()

"""Compare native Python with the complete language oracle and frozen WASM cases."""
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time

root = Path(__file__).resolve().parents[2]
from search_toolkit import SearchIndex


def compare(actual, expected, path='result'):
    if isinstance(expected, float):
        assert math.isclose(actual, expected, rel_tol=1e-12, abs_tol=1e-12), (path, actual, expected)
    elif isinstance(expected, dict):
        assert actual.keys() == expected.keys(), (path, actual.keys(), expected.keys())
        for key in expected:
            compare(actual[key], expected[key], path + '.' + key)
    elif isinstance(expected, list):
        assert len(actual) == len(expected), (path, len(actual), len(expected))
        for i, (a, b) in enumerate(zip(actual, expected)):
            compare(a, b, path + '[' + str(i) + ']')
    else:
        assert actual == expected, (path, actual, expected)


def main():
    started = time.monotonic()
    count = 0
    index = None
    process = subprocess.Popen([os.environ.get('SEARCH_TOOLKIT_NODE', 'node'),
        'scripts/python-parity-cases.mjs'], cwd=root, stdout=subprocess.PIPE, text=True, encoding='utf-8')
    try:
        for line in process.stdout:
            case = json.loads(line)
            if 'prepare' in case:
                if index is None:
                    index = SearchIndex(case['prepare'], case['options'], timeout=120)
                else:
                    index.replace(case['prepare'], case['options'])
                continue
            if 'done' in case:
                assert case['done'] == count
                continue
            result = getattr(index, case['method'])(case['query'], case['options'])
            result.pop('timings')
            try:
                compare(result, case['expected'])
            except AssertionError as error:
                raise AssertionError((case['name'], case['query'], error)) from error
            count += 1
            if count % 500 == 0:
                print(f'Native/WASM parity {count}, elapsed {time.monotonic()-started:.1f}s', flush=True)
        assert process.wait() == 0, 'WASM case generator failed'
        assert count > 10000, 'Incomplete parity suite'
        print(json.dumps({'passed': count, 'failed': 0, 'elapsed_seconds': time.monotonic()-started}))
    finally:
        if index:
            index.close()
        process.stdout.close()
        if process.poll() is None:
            process.terminate()
            process.wait()


if __name__ == '__main__':
    main()

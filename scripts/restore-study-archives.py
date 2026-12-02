"""Restore byte-identical historical archives from transport-sized Git parts."""
from pathlib import Path
import json,hashlib
root=Path(__file__).resolve().parents[1]
manifest=root/'studies/archive-parts.json'
if manifest.exists():
    for entry in json.loads(manifest.read_text()):
        destination=root/entry['path']
        if destination.exists() and hashlib.sha256(destination.read_bytes()).hexdigest()==entry['sha256']:
            continue
        parts=[root/name for name in entry['parts']]
        if not any(p.exists() for p in parts):
            continue  # Standalone source ZIPs omit raw observation archives.
        data=b''.join(p.read_bytes() for p in parts)
        if hashlib.sha256(data).hexdigest()!=entry['sha256']:
            raise RuntimeError('Historical archive integrity failure: '+entry['path'])
        destination.write_bytes(data)
        print('Restored '+entry['path'])

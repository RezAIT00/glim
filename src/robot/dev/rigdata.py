# Writes src/robot/rigdata.ts from public/robot/glim-rig.json
import json, pathlib
root = pathlib.Path(__file__).resolve().parents[3]
r = json.loads((root / 'public/robot/glim-rig.json').read_text('utf8'))
p = root / 'src/robot/rigdata.ts'; s = p.read_text('utf8')
i = s.index('{'); j = s.index(' as {')
p.write_text(s[:i] + json.dumps({k: r[k] for k in ('bones', 'lengths', 'struts', 'points')}, separators=(',', ':')) + s[j:], 'utf8', newline='\n')

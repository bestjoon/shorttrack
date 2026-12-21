# -*- coding: utf-8 -*-
"""kssf_collect.js 가 내려받은 kssf_bundle_*.json 을 import_kssf.py 입력 폴더(txt 묶음)로 바꾼다.
사용: python bundle_from_json.py kssf_bundle_20261222.json <출력 폴더>"""
import sys, json, os
b = json.load(open(sys.argv[1], encoding='utf-8')); o = sys.argv[2]; os.makedirs(o, exist_ok=True)
open(os.path.join(o, 'info.txt'), 'w', encoding='utf-8').write('\n'.join(b['info']) + '\n')
open(os.path.join(o, 'comps.txt'), 'w', encoding='utf-8').write('\n'.join(f'{k}|{v}' for k, v in b['comps'].items()) + '\n')
open(os.path.join(o, 'dict.txt'), 'w', encoding='utf-8').write('\n'.join(f'{k}:' + '^'.join(v) for k, v in b['dict'].items()) + '\n')
open(os.path.join(o, 'rows1.txt'), 'w', encoding='utf-8').write('\n'.join(b['rows']) + '\n')
print('ok', len(b['info']), len(b['rows']))

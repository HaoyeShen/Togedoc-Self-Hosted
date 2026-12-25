import math
import re


def number(value,limit=10000000):
    return type(value) in (float,int) and math.isfinite(value) and abs(value)<=limit


def validate(content):
    objects=content.get('objects') if isinstance(content,dict) else None
    if not isinstance(objects,list) or len(objects)>20000:raise ValueError('Invalid whiteboard')
    ids=set()
    for item in objects:
        if not isinstance(item,dict):raise ValueError('Invalid object')
        key=item.get('id')
        if not isinstance(key,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',key) or key in ids:raise ValueError('Invalid whiteboard ID')
        ids.add(key)
        if not all(number(item.get(k)) for k in ('x','y')) or not number(item.get('time'),1e15):raise ValueError('Invalid coordinates')
        if not re.fullmatch('#[0-9a-fA-F]{6}',str(item.get('color'))) or not number(item.get('size'),120) or item['size']<=0:raise ValueError('Invalid style')
        if item.get('kind')=='pen':
            points=item.get('points')
            if not isinstance(points,list) or not points or len(points)>200000 or not all(isinstance(p,list) and len(p)==2 and all(number(n) for n in p) for p in points):raise ValueError('Invalid stroke')
        elif item.get('kind')!='text' or not isinstance(item.get('text'),str) or len(item['text'])>30000:raise ValueError('Invalid label')
    return content

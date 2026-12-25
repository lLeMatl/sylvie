#!/usr/bin/env python3
"""One synthetic image inference using the Workers Free quota; never logs input or output."""
import base64
import json
import os
import re
import struct
import urllib.error
import urllib.request
import zlib

account=os.environ.get('CLOUDFLARE_ACCOUNT_ID','')
token=os.environ.get('CLOUDFLARE_API_TOKEN','')
result='invalid'
if re.fullmatch(r'[a-fA-F0-9]{32}',account) and re.fullmatch(r'[A-Za-z0-9_-]{20,200}',token):
    def chunk(t,data):
        return struct.pack('>I',len(data))+t+data+struct.pack('>I',zlib.crc32(t+data)&0xffffffff)
    rows=b''.join(b'\x00'+b'\xff\x00\x00'*32 for _ in range(32))
    image=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',32,32,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
    uri='data:image/png;base64,'+base64.b64encode(image).decode('ascii')
    body=json.dumps({'messages':[{'role':'user','content':[{'type':'text','text':'What color is the image? Answer in one word.'},{'type':'image_url','image_url':{'url':uri}}]}], 'max_tokens':24}).encode()
    request=urllib.request.Request('https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/run/@cf/meta/llama-3.2-11b-vision-instruct',data=body,method='POST',headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
    try:
        with urllib.request.urlopen(request,timeout=60) as response:
            data=json.load(response)
        output=data.get('result') if isinstance(data,dict) else None
        text=str(output.get('response') or '') if isinstance(output,dict) else ''
        result='pass_red' if text and re.search(r'\bred\b',text,re.I) else 'pass_other' if text else 'empty'
    except urllib.error.HTTPError as exc:
        result='http'+str(exc.code) if exc.code in (400,401,403,404,408,413,422,429,500,502,503,504) else 'httpother'
        if exc.code == 403:
            try:
                data=json.loads(exc.read(65536))
                codes={x.get('code') for x in data.get('errors',[]) if isinstance(x,dict)}
                for code in (10000,5016,5018,5035,3023,3041):
                    if code in codes:
                        result += '_c'+str(code)
                        break
            except (ValueError,TypeError,OSError): pass
    except (OSError,ValueError,TypeError,urllib.error.URLError): result='error'
print('cf_vision_probe='+result)

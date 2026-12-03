"""Decode browser-owned WebSocket/polling frames without platform connections."""
import sys,json,base64,gzip
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from worker import message_event,ProtocolDiagnostics
from protobuf.douyin import PushFrame,Response,Message
diagnostics=ProtocolDiagnostics()
def emit(kind,**data):
 sys.stdout.write(json.dumps({'kind':kind,**data},ensure_ascii=False)+'\n');sys.stdout.flush()
def decode_frame(data,polling=False):
 if polling:
  if not data:return None
  if data[:2]==bytes([31,139]):data=gzip.decompress(data)
  if data.lstrip().startswith(b'{'):
   envelope=json.loads(data);body=envelope.get('data',envelope)
   if not isinstance(body,dict):return None
   items=body.get('messages',body.get('messages_list',[]))
   if not isinstance(items,list):return None
   result=Response()
   for item in items[:2000]:
    if not isinstance(item,dict):continue
    method=item.get('method','');payload=item.get('payload',b'')
    if isinstance(payload,str):payload=base64.b64decode(payload,validate=True)
    elif isinstance(payload,list):payload=bytes(payload)
    elif isinstance(payload,dict)and payload.get('type')=='Buffer':payload=bytes(payload.get('data',[]))
    if isinstance(method,str)and isinstance(payload,bytes):result.messages_list.append(Message(method=method,payload=payload,msg_id=int(item.get('msg_id',item.get('msgId',0)))))
   return result
  return Response().parse(data)
 frame=PushFrame().parse(data)
 if not frame.payload:return None
 payload=gzip.decompress(frame.payload)if frame.payload[:2]==b'\x1f\x8b'else frame.payload
 return Response().parse(payload)
def handle(packet):
 data=base64.b64decode(packet['payload'],validate=True)
 if len(data)>4*1024*1024:raise ValueError('frame too large')
 response=decode_frame(data,packet.get('polling',False))
 if response is None:return
 for item in response.messages_list:
  diagnostics.packet(item.method)
  try:
   event=message_event(item.method,item.payload,item.msg_id,str(packet.get('room','')))
   diagnostics.parsed(event)
   if event:emit('event',event=event)
  except Exception as e:
   diagnostics.failed(item.method,e);emit('warning',message='消息解析失败：'+item.method+' / '+type(e).__name__)
 emit('health',protocol=diagnostics.view())
if __name__=='__main__' and '--check' in sys.argv:
 emit('ready',decoder=True)
elif __name__=='__main__':
 for line in sys.stdin:
  try:handle(json.loads(line))
  except Exception as e:emit('warning',message='直播数据帧解析失败：'+type(e).__name__)

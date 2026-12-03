import unittest,gzip,base64,io,json,contextlib
from decode import decode_frame,handle,diagnostics
from protobuf.douyin import PushFrame,Response,Message,GiftMessage,Common,User,GiftStruct,ChatMessage
class BrowserFrameTests(unittest.TestCase):
 def response(self):
  gift=GiftMessage(common=Common(msg_id=9007199254740993),user=User(id=9,nick_name='小明'),gift_id=19,gift=GiftStruct(name='玫瑰',combo=True),group_id=88,repeat_count=3)
  chat=ChatMessage(common=Common(msg_id=9007199254740994),user=User(id=9,nick_name='小明'),content='你好吗')
  return Response(messages_list=[Message(method='WebcastGiftMessage',payload=bytes(gift),msg_id=9007199254740993),Message(method='WebcastChatMessage',payload=bytes(chat),msg_id=9007199254740994)])
 def test_browser_socket_and_polling(self):
  response=self.response();socket=bytes(PushFrame(payload=gzip.compress(bytes(response))))
  self.assertEqual(len(decode_frame(socket).messages_list),2);self.assertEqual(len(decode_frame(bytes(response),True).messages_list),2)
  out=io.StringIO()
  with contextlib.redirect_stdout(out):handle({'payload':base64.b64encode(socket).decode(),'room':'123'})
  messages=[json.loads(x)for x in out.getvalue().splitlines()];events=[x['event']for x in messages if x['kind']=='event'];self.assertEqual(events[0]['giftName'],'玫瑰');self.assertEqual(events[0]['repeatCount'],3);self.assertEqual(events[0]['id'],'9007199254740993');self.assertEqual(events[1]['text'],'你好吗')
 def test_json_polling_and_empty_body(self):
  original=self.response();body={'data':{'messages':[{'method':x.method,'payload':base64.b64encode(x.payload).decode(),'msg_id':str(x.msg_id)}for x in original.messages_list]}}
  response=decode_frame(json.dumps(body).encode(),True);self.assertEqual(response.messages_list[0].msg_id,9007199254740993);self.assertEqual(len(response.messages_list),2);self.assertIsNone(decode_frame(b'',True));self.assertEqual(len(decode_frame(b'{"data":{}}',True).messages_list),0)
 def test_bad_gift_does_not_drop_following_chat(self):
  response=self.response();response.messages_list[0].payload=bytes([58,3,26,1,255]);out=io.StringIO()
  with contextlib.redirect_stdout(out):handle({'payload':base64.b64encode(bytes(response)).decode(),'polling':True,'room':'123'})
  messages=[json.loads(x)for x in out.getvalue().splitlines()];self.assertTrue(any(x['kind']=='warning'for x in messages));self.assertTrue(any(x['kind']=='event'and x['event']['type']=='comment'for x in messages));self.assertGreater(diagnostics.gift_errors,0)
if __name__=='__main__':unittest.main()

import unittest
from worker import message_event
from protobuf.douyin import Common,RoomUserSeqMessage,ControlMessage,SocialMessage,User

class SmartLiveProtocolTests(unittest.TestCase):
 def test_stats(self):
  m=RoomUserSeqMessage(common=Common(msg_id=1),total=123,total_user=456)
  e=message_event('WebcastRoomUserSeqMessage',bytes(m),1,'target')
  self.assertEqual(e['type'],'room_stats');self.assertEqual(e['online'],123);self.assertEqual(e['totalViewers'],456)
 def test_live_end(self):
  m=ControlMessage(common=Common(msg_id=2),status=3)
  self.assertEqual(message_event('WebcastControlMessage',bytes(m),2,'target')['type'],'live_end')
  m.status=1;self.assertIsNone(message_event('WebcastControlMessage',bytes(m),2,'target'))
 def test_share(self):
  m=SocialMessage(common=Common(msg_id=3),user=User(id=1,nick_name='甲'),action=3)
  self.assertEqual(message_event('WebcastSocialMessage',bytes(m),3,'target')['type'],'share')

if __name__=='__main__':unittest.main()

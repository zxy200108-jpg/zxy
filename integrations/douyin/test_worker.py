import unittest
from worker import message_event
from protobuf.douyin import ChatMessage,GiftMessage,GiftStruct,LikeMessage,Common,User,SocialMessage,Image,FansclubMessage,Text,TextPiece,TextPieceGift,PatternRef
class ProtocolTests(unittest.TestCase):
 def test_fan_join(self):
  m=FansclubMessage(common_info=Common(msg_id=123),type=2,user=User(id=9,nick_name='小明'))
  e=message_event('WebcastFansclubMessage',bytes(m),0,'123');self.assertEqual(e['type'],'member');self.assertEqual(e['id'],'123');self.assertEqual(e['name'],'小明')
  m.type=1;self.assertEqual(message_event('WebcastFansclubMessage',bytes(m),0,'123')['memberAction'],'upgrade')
 def test_chat(self):
  m=ChatMessage(common=Common(msg_id=9007199254740993,create_time=1793180000),user=User(id=9007199254740995,nick_name='测试观众'),content='你叫什么名字')
  e=message_event('WebcastChatMessage',bytes(m),0,'123');self.assertEqual(e['id'],'9007199254740993');self.assertEqual(e['userId'],'9007199254740995');self.assertEqual(e['text'],'你叫什么名字')
 def test_gift(self):
  m=GiftMessage(common=Common(msg_id=77),user=User(id=9,nick_name='小明'),gift_id=19,gift=GiftStruct(name='真好看',combo=True,image=Image(url_list_list=['https://p3-webcast.douyinpic.com/gift.png'])),group_id=51,repeat_count=5,repeat_end=1)
  e=message_event('WebcastGiftMessage',bytes(m),77,'123');self.assertEqual(e['giftName'],'真好看');self.assertEqual(e['giftIconUrl'],'https://p3-webcast.douyinpic.com/gift.png');self.assertEqual(e['repeatCount'],5);self.assertTrue(e['combo']);self.assertEqual(e['groupId'],'51')
 def test_likes(self):
  m=LikeMessage(user=User(id=9,nick_name='小明'),count=10)
  self.assertEqual(message_event('WebcastLikeMessage',bytes(m),8,'123')['count'],10)
 def test_sparse_gift_name_from_display_text(self):
  m=GiftMessage(common=Common(msg_id=901,display_text=Text(pieces_list=[TextPiece(gift_value=TextPieceGift(gift_id=91001,name_ref=PatternRef(default_pattern='鲜花')))])),user=User(id=8,nick_name='小明'),gift_id=91001,gift=GiftStruct(combo=True),repeat_count=1)
  e=message_event('WebcastGiftMessage',bytes(m),901,'123');self.assertEqual(e['giftName'],'鲜花');self.assertEqual(e['groupId'],'0');self.assertTrue(e['combo'])
  m.common=Common(msg_id=902);e=message_event('WebcastGiftMessage',bytes(m),902,'123');self.assertEqual(e['giftName'],'鲜花')
 def test_sparse_gift_name_from_description(self):
  m=GiftMessage(common=Common(msg_id=903,describe='小明送出玫瑰×1'),user=User(id=8,nick_name='小明'),gift_id=91002)
  e=message_event('WebcastGiftMessage',bytes(m),903,'123');self.assertEqual(e['giftName'],'玫瑰');self.assertEqual(e['repeatCount'],1)
 def test_follow(self):
  m=SocialMessage(common=Common(msg_id=22),user=User(id=9,nick_name='小明'),action=1)
  e=message_event('WebcastSocialMessage',bytes(m),22,'123');self.assertEqual(e['type'],'follow');self.assertEqual(e['name'],'小明')
if __name__=='__main__':unittest.main()

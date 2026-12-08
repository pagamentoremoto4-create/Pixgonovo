import os,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('BOT_TOKEN','123456:LOCAL_TEST_TOKEN_ONLY');os.environ.setdefault('DATA_DIR',tempfile.mkdtemp(prefix='mirror-test-'))
import bot as store
from pixgo_mirror import Mirror
class MirrorTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.old=(store.DB,store.bot);store.DB=str(Path(self.tmp.name)/'test.db');store.init_db();store.bot=SimpleNamespace(send_message=lambda *a,**k:None,answer_callback_query=lambda *a:None);store.criar_usuario(101,'Adriano')
  with store.db() as c:c.execute('UPDATE usuarios SET saldo=50 WHERE user_id=101');c.execute("INSERT INTO produtos(nome,categoria,preco,ativo,fonte) VALUES('Antigo','ESIM',15,1,'local')")
  with patch.dict(os.environ,{'PIXGO_MIRROR_URL':'http://127.0.0.1:10000','PIXGO_MIRROR_KEY':'secret','PIXGO_MIRROR_ADMIN':'101'}):self.m=Mirror(store)
  self.calls=[];self.catalog=[dict(key='esim:7',name='TIM PRE',category='COMPRA ESIM',price=25,stock=8,callback='esim_7')]
  def req(method,path,body=None,params=None):self.calls.append((path,body));return dict(ok=True,products=self.catalog,balance=12,sales=[])
  self.m.request=req
 def tearDown(self):store.DB,store.bot=self.old;self.tmp.cleanup()
 def call(self,data='mx_product_2',uid=101):return SimpleNamespace(from_user=SimpleNamespace(id=uid,first_name='Adriano',username=''),id='callback1',data=data,message=SimpleNamespace(message_id=7,chat=SimpleNamespace(id=uid,type='private')))
 def test_catalog_idempotence_and_wallet_isolation(self):
  self.m.sync();self.m.sync()
  with store.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM produtos').fetchone()[0],2);self.assertEqual(c.execute('SELECT ativo FROM produtos WHERE id=1').fetchone()[0],0);self.assertEqual(c.execute('SELECT saldo FROM usuarios WHERE user_id=101').fetchone()[0],50)
  self.assertEqual(self.m.balance(101),12)
 def test_checkout_routes_to_native_core_no_local_debit(self):
  self.m.sync();self.m.consume(self.call());self.assertEqual(self.calls[-1][1]['data'],'esim_7');eid=self.calls[-1][1]['eventId'];self.m.consume(self.call());self.assertEqual(self.calls[-1][1]['eventId'],eid)
  with store.db() as c:self.assertEqual(c.execute('SELECT saldo FROM usuarios WHERE user_id=101').fetchone()[0],50)
 def test_admin_local_wallet_blocked(self):self.assertTrue(self.m.consume(self.call('saldoadmin_remove')));self.assertEqual(self.calls,[])
 def test_test_mode_blocks_nonadmin(self):self.assertTrue(self.m.consume(self.call(uid=102)));self.assertEqual(self.calls,[])
 def test_campaign_alias_preserved(self):
  self.m.sync()
  with store.db() as c:c.execute('INSERT INTO mirror_product_alias VALUES(1,2)')
  self.m.product(self.call(),1);self.assertEqual(self.calls[-1][1]['data'],'esim_7')
 def test_sales_feed_never_debits_wallet_or_duplicates_order(self):
  self.m.sync();sales=[dict(event='pedido:33',user_id='101',key='esim:7',name_product='TIM PRE',price=25,status='entregue',paid=True)];self.m.request=lambda *a,**k:dict(ok=True,sales=sales)
  with patch.object(store,'publicar_venda'):self.m.sales();self.m.sales()
  with store.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM mirror_native_orders').fetchone()[0],1);self.assertEqual(c.execute('SELECT saldo FROM usuarios WHERE user_id=101').fetchone()[0],50)

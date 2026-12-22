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
 def test_campaign_live_stock(self):
  self.catalog.extend([dict(key='servico:8',name='Combo',category='Premium',price=25,stock=8),
                       dict(key='servico:9',name='Manual',category='Serviços',price=25,stock=None)])
  self.m.sync()
  with store.db() as c:products=c.execute("SELECT * FROM produtos WHERE fonte='pixgo_mirror' ORDER BY id").fetchall()
  self.m.request=lambda *args,**kwargs:dict(stock=0)
  self.assertEqual(self.m.ad_stock(products[0]),0)
  self.assertEqual(self.m.ad_stock(products[1]),0)
  self.assertIsNone(self.m.ad_key(products[2]))
  self.assertEqual(self.m.ad_stock(products[2]),1)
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

 def start_message(self,text,message_id=50,uid=101):
  return SimpleNamespace(text=text,message_id=message_id,from_user=SimpleNamespace(id=uid,first_name='Cliente',username=''),chat=SimpleNamespace(id=uid,type='private'))
 def test_ad_link_reopens_product_with_unique_event_per_start(self):
  self.m.sync()
  with patch.object(self.m,'home') as home:
   self.m.consume(self.start_message('/start produto_2',50));first=self.calls[-1][1]
   self.m.consume(self.start_message('/start produto_2',51));second=self.calls[-1][1]
   self.assertEqual(first['data'],'esim_7');self.assertEqual(second['data'],'esim_7')
   self.assertNotEqual(first['eventId'],second['eventId']);home.assert_not_called()
   self.m.consume(self.start_message('/start produto_2',51));self.assertEqual(self.calls[-1][1]['eventId'],second['eventId'])
 def test_ad_command_with_bot_username_refreshes_stale_catalog(self):
  self.m.mode='all'
  with patch.object(self.m,'home') as home,patch.object(self.m,'sync',wraps=self.m.sync) as sync:
   self.m.consume(self.start_message('/start@CentralConnect_bot   produto_2',uid=102))
   sync.assert_called_once();home.assert_not_called();self.assertEqual(self.calls[-1][1]['data'],'esim_7')
 def test_ad_failure_is_reported_without_home_or_new_purchase(self):
  self.m.sync()
  with patch.object(self.m,'home') as home,patch.object(self.m,'request',side_effect=RuntimeError('Conexão indisponível')),patch.object(store.bot,'send_message') as send:
   self.m.consume(self.start_message('/start produto_2'));home.assert_not_called()
   self.assertIn('Conexão indisponível',send.call_args.args[1])
  with store.db() as c:self.assertEqual(c.execute('SELECT saldo FROM usuarios WHERE user_id=101').fetchone()[0],50)
 def test_bad_or_unavailable_ad_does_not_fall_back_to_home(self):
  self.m.sync()
  with patch.object(self.m,'home') as home,patch.object(store.bot,'send_message') as send:
   self.m.consume(self.start_message('/start produto_invalid'));self.assertIn('inválido',send.call_args.args[1])
   self.m.consume(self.start_message('/start produto_999'));self.assertIn('indisponível',send.call_args.args[1]);home.assert_not_called()
 def test_plain_start_still_shows_home(self):
  with patch.object(self.m,'home') as home:self.m.consume(self.start_message('/start'));home.assert_called_once()

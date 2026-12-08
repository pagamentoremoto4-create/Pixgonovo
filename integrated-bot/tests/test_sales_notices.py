import os,sys,sqlite3,tempfile,unittest,threading
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from telebot import types
from sales_notices import SalesNotices,masked_name

class Bot:
    def __init__(self):self.messages=[];self.fail=None
    def get_me(self):return SimpleNamespace(username='SegundoLoja_bot')
    def send_message(self,destination,text,**kwargs):
        if self.fail:raise self.fail
        self.messages.append((destination,text,kwargs));return SimpleNamespace(message_id=len(self.messages))

class NoticesTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.file=os.path.join(self.temp.name,'test.db');self.bot=Bot();self.now=1000
        with self.db() as c:
            c.executescript("CREATE TABLE configs(chave TEXT PRIMARY KEY,valor TEXT); CREATE TABLE usuarios(user_id INTEGER PRIMARY KEY,nome TEXT,saldo REAL); CREATE TABLE produtos(id INTEGER PRIMARY KEY,nome TEXT); CREATE TABLE pedidos(id INTEGER PRIMARY KEY,user_id INTEGER,produto_id INTEGER,status TEXT,tipo_pagamento TEXT,pago_em TEXT,valor REAL);")
            c.execute("INSERT INTO usuarios VALUES(10,'Adriano Silva',50)");c.execute("INSERT INTO produtos VALUES(7,'Serviço <teste>')")
            c.execute("INSERT INTO configs VALUES('canal_vendas_id','-1009876543210')")
        self.service=self.make()
    def tearDown(self):self.temp.cleanup()
    def db(self):
        c=sqlite3.connect(self.file,timeout=5);c.row_factory=sqlite3.Row;return c
    def cfg(self,k,default=''):
        with self.db() as c:r=c.execute('SELECT valor FROM configs WHERE chave=?',(k,)).fetchone()
        return r[0] if r else default
    def make(self):return SalesNotices(self.db,self.cfg,self.bot,types,clock=lambda:self.now)
    def order(self,id=1,status='entregue',kind='saldo',paid='2026-12-07'):
        with self.db() as c:c.execute('INSERT INTO pedidos VALUES(?,10,7,?,?,?,999)',(id,status,kind,paid))
    def state(self,id=1):
        with self.db() as c:return c.execute('SELECT state FROM sales_notice_outbox WHERE pedido_id=?',(id,)).fetchone()[0]
    def test_notice_masks_name_omits_price_and_links_to_origin_bot(self):
        self.order();self.assertTrue(self.service.queue(1));self.service.drain();self.assertEqual(self.state(),'sent')
        dest,text,options=self.bot.messages[0];self.assertEqual(dest,'-1009876543210');self.assertIn('Ad*** Si***',text);self.assertNotIn('Adriano',text);self.assertNotIn('999',text);self.assertNotIn('R$',text);self.assertIn('&lt;teste&gt;',text)
        buttons=options['reply_markup'].to_dict()['inline_keyboard'];self.assertEqual(buttons[0][0]['url'],'https://t.me/SegundoLoja_bot?start=produto_7')
        self.assertNotIn('https://',text)
    def test_duplicate_calls_and_parallel_workers_send_once(self):
        self.order();self.service.queue(1);self.service.queue(1);other=self.make();workers=[threading.Thread(target=x.drain) for x in [self.service,other]]
        for w in workers:w.start()
        for w in workers:w.join()
        self.assertEqual(len(self.bot.messages),1)
    def test_cancelled_pending_unpaid_and_deposit_never_announce(self):
        for id,status,kind,paid in [(1,'cancelado','saldo','date'),(2,'pendente','pix',None),(3,'entregue','deposito','date'),(4,'entregue','saldo',None),(5,'aguardando_envio','pix','date')]:
            self.order(id,status,kind,paid);self.assertFalse(self.service.queue(id))
        self.service.drain();self.assertFalse(self.bot.messages)
    def test_old_purchases_do_not_replay_after_upgrade(self):
        self.order();
        with self.db() as c:c.execute("DELETE FROM configs WHERE chave='sales_notice_start_order'")
        upgraded=self.make();self.assertFalse(upgraded.queue(1));self.order(2);self.assertTrue(upgraded.queue(2))
    def test_timeout_is_not_automatically_repeated_even_after_restart(self):
        self.order();self.service.queue(1);self.bot.fail=TimeoutError();self.service.drain();self.assertEqual(self.state(),'uncertain');self.bot.fail=None;self.make().drain();self.assertFalse(self.bot.messages)
    def test_rate_limit_waits_then_retries(self):
        self.order();self.service.queue(1);self.bot.fail=SimpleError(429);self.service.drain();self.assertEqual(self.state(),'pending');self.bot.fail=None;self.service.drain();self.assertFalse(self.bot.messages);self.now+=61;self.service.drain();self.assertEqual(len(self.bot.messages),1)
    def test_bad_destination_stops_retries(self):
        self.order();self.service.queue(1);self.bot.fail=SimpleError(403);self.service.drain();self.assertEqual(self.state(),'failed');self.bot.fail=None;self.service.drain();self.assertFalse(self.bot.messages)
    def test_disabled_destination_never_queues_history(self):
        with self.db() as c:c.execute("UPDATE configs SET valor='' WHERE chave='canal_vendas_id'")
        self.order();self.assertFalse(self.service.queue(1));self.assertFalse(self.bot.messages)
    def test_balances_and_order_values_remain_unchanged(self):
        self.order();self.service.queue(1);self.service.drain()
        with self.db() as c:
            self.assertEqual(c.execute('SELECT saldo FROM usuarios').fetchone()[0],50)
            self.assertEqual(c.execute('SELECT valor FROM pedidos').fetchone()[0],999)
    def test_cancelled_while_queued_is_suppressed(self):
        self.order();self.service.queue(1)
        with self.db() as c:c.execute("UPDATE pedidos SET status='cancelado' WHERE id=1")
        self.service.drain();self.assertEqual(self.state(),'suppressed');self.assertFalse(self.bot.messages)
    def test_crash_during_send_marks_uncertain_without_replay(self):
        self.order();self.service.queue(1)
        with self.db() as c:c.execute("UPDATE sales_notice_outbox SET state='sending' WHERE pedido_id=1")
        self.make().drain();self.assertEqual(self.state(),'uncertain');self.assertFalse(self.bot.messages)

class SimpleError(Exception):
    def __init__(self,code):self.error_code=code;self.result_json={'parameters':{'retry_after':60}}

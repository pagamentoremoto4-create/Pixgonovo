import os,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('BOT_TOKEN','123456:LOCAL_TEST_TOKEN_ONLY')
os.environ.setdefault('DATA_DIR',tempfile.mkdtemp(prefix='sales-hook-import-'))
import bot as store
from sales_notices import SalesNotices

class FakeBot:
    def __init__(self):self.messages=[];self.photos=[]
    def get_me(self):return SimpleNamespace(username='SegundoLoja_bot')
    def send_message(self,chat,text,**options):self.messages.append((chat,text,options));return SimpleNamespace(message_id=len(self.messages))
    def send_photo(self,chat,photo,**options):self.photos.append((chat,photo,options));return SimpleNamespace(message_id=99)

class DeliveryHooks(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.old=(store.DB,store.bot,store.sales_notices,store.ggsoma_request)
        store.DB=str(Path(self.tmp.name)/'bot.db');store.init_db();store.bot=FakeBot();store.set_cfg('canal_vendas_id','-1009999999');store.sales_notices=SalesNotices(store.db,store.cfg,store.bot,store.types)
        store.criar_usuario(101)
        with store.db() as c:
            c.execute("INSERT INTO produtos(nome,categoria,preco,entrega_tipo,ativo,fonte,api_service_id) VALUES('Produto teste','SERVICOS',25,'manual',1,'auto','test')");self.product=c.execute('SELECT last_insert_rowid()').fetchone()[0]
            c.execute("INSERT INTO pedidos(user_id,produto_id,valor,tipo_pagamento,status,pago_em) VALUES(101,?,25,'saldo','aguardando_envio',CURRENT_TIMESTAMP)",(self.product,));self.order=c.execute('SELECT last_insert_rowid()').fetchone()[0]
    def tearDown(self):
        store.entrega_manual.clear();store.DB,store.bot,store.sales_notices,store.ggsoma_request=self.old;self.tmp.cleanup()
    def queued(self):
        with store.db() as c:return c.execute('SELECT COUNT(*) FROM sales_notice_outbox WHERE pedido_id=?',(self.order,)).fetchone()[0]
    def test_manual_text_delivery_queues_notice(self):
        store.entrega_manual[store.ADMIN_ID]=self.order
        msg=SimpleNamespace(from_user=SimpleNamespace(id=store.ADMIN_ID),chat=SimpleNamespace(id=store.ADMIN_ID),text='Entrega teste')
        store.texto_entrega_handler(msg);self.assertEqual(self.queued(),1);store.sales_notices.drain();self.assertEqual(sum(1 for chat,text,_ in store.bot.messages if str(chat)=='-1009999999'),1)
    def test_manual_photo_delivery_queues_notice(self):
        store.entrega_manual[store.ADMIN_ID]=self.order
        msg=SimpleNamespace(from_user=SimpleNamespace(id=store.ADMIN_ID),chat=SimpleNamespace(id=store.ADMIN_ID),photo=[SimpleNamespace(file_id='local-test-file')])
        store.foto_handler(msg);self.assertEqual(self.queued(),1);self.assertEqual(len(store.bot.photos),1)
    def test_local_stock_delivery_queues_notice(self):
        with store.db() as c:
            c.execute("UPDATE produtos SET entrega_tipo='automatico' WHERE id=?",(self.product,));c.execute("INSERT INTO estoque(produto_id,conteudo,tipo_conteudo,status) VALUES(?,'access-test','texto','disponivel')",(self.product,))
        self.assertTrue(store.entregar_automatico(self.order));self.assertEqual(self.queued(),1)
    def test_ggsoma_completion_queues_notice(self):
        with store.db() as c:c.execute("UPDATE produtos SET fonte='ggsoma',entrega_tipo='automatico' WHERE id=?",(self.product,))
        store.ggsoma_request=lambda *a,**k:{'ok':True,'status':'COMPLETED','orderCode':'local-test','delivery':'access-test'}
        self.assertTrue(store.ggsoma_criar_execucao(self.order));self.assertEqual(self.queued(),1)

import os
import sys
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ['BOT_TOKEN'] = '123456:LOCAL_TEST_TOKEN_ONLY'
os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='tg-hero-import-')
import bot as store
from hero_sms_shared import HeroSMS, verify_payment_record

class FakeBot:
    def __init__(self): self.sent=[]; self.edits=[]
    def send_message(self, chat, text, **options):
        self.sent.append((chat,text,options));return SimpleNamespace(message_id=1000+len(self.sent))
    def edit_message_text(self, text, chat, message, **options): self.edits.append((chat,message,text,options))
    def answer_callback_query(self,*a,**k): pass

class Response:
    def __init__(self, data, status=200): self.data=data;self.status_code=status
    def json(self): return deepcopy(self.data)

class Central:
    def __init__(self): self.orders={};self.creates=0;self.actions=0;self.timeout_after_create=False;self.fail=False;self.catalog=[{'country':'73','name':'Brasil','stock':100},{'country':'52','name':'México','stock':50}];self.calls=[]
    def request(self, method, url, json=None, params=None, **kw):
        self.calls.append((method,url,json,params))
        if self.fail: raise TimeoutError()
        endpoint=url.split('/api/shared-herosms/')[1]
        if endpoint=='health': return Response({'ok':True})
        if endpoint=='catalog': return Response({'ok':True,'countries':self.catalog})
        if endpoint=='orders' and method=='POST':
            ext=json['external_order_id']
            if ext not in self.orders:
                self.creates+=1; self.orders[ext]={'external_order_id':ext,'central_order_id':self.creates,'country':json['country'],'sale_price_brl':json['sale_price_brl'],'phone':'5511999999999','status':'number_received','expires_at':'2099-01-01T00:00:00Z','has_sms':False,'messages':[],'actions':{'replace':True,'cancel':True,'finish':False},'refund':{'state':'none'}}
            if self.timeout_after_create: raise TimeoutError()
            return Response({'ok':True,'order':self.orders[ext]})
        ext=endpoint.split('/')[1]
        if ext not in self.orders: return Response({'ok':False,'error':'ORDER_NOT_FOUND','definitive':False},404)
        order=self.orders[ext]
        if endpoint.endswith('/actions'):
            self.actions+=1
            if json['action']=='finish': order.update(status='finished',actions={})
            if json['action']=='replace': order['phone']='5511888888888'
            if json['action']=='cancel':
                order.update(status='canceled',actions={},refund={'state':'confirmed','reference':'HERO-SHARED-REFUND-'+str(order['central_order_id']),'amount_brl':order['sale_price_brl']})
            order['action_state']='completed'
        if endpoint.endswith('/refund-ack'): order['refund']['state']='acknowledged'
        return Response({'ok':True,'order':order})

class HeroTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();store.DB=str(Path(self.temp.name)/'test.db');store.init_db()
        self.bot=FakeBot();self.old_bot=store.bot;store.bot=self.bot
        for key,value in {'shared_esim_ativo':'1','shared_esim_api_url':'https://central.test','shared_esim_api_key':'test-key','shared_esim_source':'TELEGRAMESIM','hero_sms_enabled':'1'}.items():store.set_cfg(key,value)
        self.central=Central();self.pix=[]
        self.hero=HeroSMS(store.db,store.cfg,store.set_cfg,store.shared_esim_config,self.central,self.bot,store.types,store.get_saldo,store.dinheiro,lambda:{'padrao':'mercadopago','ativos':['mercadopago']},lambda *args:self.pix.append(args))
        store.hero_sms=self.hero;self.hero.sync_catalog();store.criar_usuario(101)
        with store.db() as c:
            c.execute('UPDATE usuarios SET saldo=50 WHERE user_id=101')
            self.product=c.execute("SELECT * FROM produtos WHERE fonte='herosms' AND api_service_id='73'").fetchone()
    def tearDown(self): store.bot=self.old_bot;self.temp.cleanup()
    def call(self,data='',uid=101,chat=None,message=9):return SimpleNamespace(id='cb',data=data,from_user=SimpleNamespace(id=uid,first_name='Cliente'),message=SimpleNamespace(chat=SimpleNamespace(id=uid if chat is None else chat),message_id=message))
    def checkout(self,method='saldo'):
        self.hero.offer(self.call(),self.product['id'])
        with store.db() as c: token=c.execute('SELECT token FROM hero_sms_checkout ORDER BY created_at DESC').fetchone()['token']
        return self.hero.checkout(self.call(),token,method),token
    def row(self,pedido):
        with store.db() as c:return c.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?',(pedido,)).fetchone()
    def test_sale_hook_runs_for_paid_number_but_not_cancellation(self):
        events=[];self.hero.on_sale=events.append
        pedido,_=self.checkout();self.assertEqual(events,[pedido])
        snapshot=json.loads(self.row(pedido)['snapshot']);snapshot['status']='canceled'
        self.hero.apply_snapshot(pedido,snapshot);self.assertEqual(events,[pedido])

    def test_wallet_purchase_double_click_uses_one_debit_one_central_order(self):
        pedido,token=self.checkout();self.hero.checkout(self.call(),token,'saldo');self.assertEqual(self.central.creates,1);self.assertEqual(store.get_saldo(101),25)
        self.assertEqual(len(self.bot.sent),1);text=self.bot.sent[0][1];self.assertIn('5511999999999',text);self.assertNotIn('Saldo',text);self.assertNotIn('Pago com',text)
    def test_catalog_sync_preserves_custom_price_and_hides_removed_countries(self):
        with store.db() as c:c.execute('UPDATE produtos SET preco=31 WHERE id=?',(self.product['id'],))
        self.hero.sync_catalog()
        with store.db() as c:self.assertEqual(c.execute('SELECT preco FROM produtos WHERE id=?',(self.product['id'],)).fetchone()['preco'],31)
        self.central.catalog=[];self.hero.sync_catalog();self.assertEqual(self.hero.stock(self.product),0)
    def test_pix_uses_default_gateway_and_waits_for_paid_before_purchase(self):
        pedido,token=self.checkout('pix');self.assertEqual(self.central.creates,0);self.assertEqual(store.get_saldo(101),50);self.assertEqual(self.pix[0][-1],'mercadopago')
        self.hero.fulfill(pedido);self.assertEqual(self.central.creates,0)
        with store.db() as c:c.execute("UPDATE pedidos SET status='pago',pago_em=CURRENT_TIMESTAMP WHERE id=?",(pedido,))
        self.hero.fulfill(pedido);self.assertEqual(self.central.creates,1)
    def test_connection_timeout_recovers_existing_order_without_another_purchase(self):
        self.central.timeout_after_create=True;pedido,_=self.checkout();self.assertEqual(self.central.creates,1)
        self.central.timeout_after_create=False;self.hero.worker_once();self.hero.worker_once();self.assertEqual(self.central.creates,1);self.assertIn('5511999999999',self.row(pedido)['snapshot'])
    def test_missing_remote_order_after_uncertainty_never_posts_a_new_order(self):
        self.central.fail=True
        # Offer validation needs a confirmed stock snapshot first.
        self.central.fail=False;self.hero.offer(self.call(),self.product['id'])
        with store.db() as c:token=c.execute('SELECT token FROM hero_sms_checkout ORDER BY created_at DESC').fetchone()['token']
        original=self.central.request
        def fail_post(method,url,**kw):
            if method=='POST' and url.endswith('/orders'):raise TimeoutError()
            return original(method,url,**kw)
        self.central.request=fail_post;pedido=self.hero.checkout(self.call(),token,'saldo');self.central.request=original
        self.hero.worker_once();self.assertEqual(self.central.creates,0);self.assertEqual(self.row(pedido)['submitted'],1);self.assertEqual(store.get_saldo(101),25)
    def test_manual_central_cancel_waits_for_refund_and_credits_only_local_wallet_once(self):
        pedido,_=self.checkout();row=self.row(pedido);remote=self.central.orders[row['external_id']];remote.update(status='canceled',actions={},refund={'state':'awaiting_confirmation'})
        self.hero.refresh(pedido);self.assertEqual(store.get_saldo(101),25)
        remote['refund']={'state':'confirmed','reference':'HERO-SHARED-REFUND-1','amount_brl':25}
        self.hero.refresh(pedido);self.hero.refresh(pedido);self.assertEqual(store.get_saldo(101),50);self.assertEqual(self.row(pedido)['refund_acked'],1)
        with store.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM hero_sms_refunds').fetchone()[0],1)
    def test_wrong_refund_amount_is_rejected_without_wallet_credit(self):
        pedido,_=self.checkout();row=self.row(pedido);self.central.orders[row['external_id']]['refund']={'state':'confirmed','reference':'HERO-SHARED-REFUND-1','amount_brl':50}
        with self.assertRaises(ValueError):self.hero.refresh(pedido)
        self.assertEqual(store.get_saldo(101),25)
    def test_all_codes_edit_same_message_and_only_finish_remains(self):
        pedido,_=self.checkout();row=self.row(pedido);remote=self.central.orders[row['external_id']]
        remote.update(status='sms_received',has_sms=True,messages=[{'sequence':1,'code':'123456','received_at':'2026-11-15T14:00:00Z'},{'sequence':2,'code':'654321','received_at':'2026-11-15T14:01:00Z'}],actions={'finish':True})
        self.hero.refresh(pedido);self.assertEqual(len(self.bot.sent),1);self.assertEqual(self.bot.edits[-1][1],row['message_id']);text=self.bot.edits[-1][2];self.assertIn('Código 1: 123456',text);self.assertIn('Código 2: 654321',text)
        buttons=json.dumps(self.bot.edits[-1][3]['reply_markup'].to_dict(),ensure_ascii=False);self.assertIn('Finalizar',buttons);self.assertNotIn('Trocar',buttons);self.assertNotIn('Cancelar',buttons)
    def test_finish_confirmation_and_buy_another_button(self):
        pedido,_=self.checkout();row=self.row(pedido);remote=self.central.orders[row['external_id']];remote.update(status='sms_received',has_sms=True,messages=[{'code':'123456'}],actions={'finish':True});self.hero.refresh(pedido)
        row=self.row(pedido);revision=self.hero.revision(row,json.loads(row['snapshot']));self.hero.callback(self.call(f'hs_confirmfinish_{pedido}_{revision}'))
        self.assertEqual(self.central.actions,1);self.assertIn('Comprar outro número',json.dumps(self.bot.edits[-1][3]['reply_markup'].to_dict(),ensure_ascii=False))
    def test_other_user_cannot_open_or_act_on_order(self):
        pedido,_=self.checkout();self.hero.callback(self.call(f'hs_open_{pedido}',uid=202));self.assertEqual(self.central.actions,0);self.assertIn('Pedido não encontrado',self.bot.sent[-1][1])
    def test_animated_home_does_not_duplicate_whatsapp_sms_category(self):
        markup=store.menu_cliente(101).to_dict();buttons=[b for row in markup['inline_keyboard'] for b in row];self.assertEqual(sum(b.get('callback_data')=='hs_menu' for b in buttons),1)
    def test_failed_card_edit_does_not_send_repeated_fallback_messages(self):
        pedido,_=self.checkout();before=len(self.bot.sent);self.hero.error(pedido,'temporary')
        self.bot.edit_message_text=lambda *a,**k:(_ for _ in ()).throw(RuntimeError('network offline'))
        with self.assertRaises(RuntimeError):self.hero.render(pedido)
        self.assertEqual(len(self.bot.sent),before)
    def test_default_price_is_25_and_panel_requires_authentication_and_csrf(self):
        self.assertEqual(self.product['preco'],25);client=store.app.test_client();self.assertIn(client.get('/admin/herosms').status_code,(200,401))
        self.assertEqual(client.post('/admin/herosms?senha='+store.senha_painel(),data={'acao':'salvar','enabled':'1'}).status_code,403)
    def test_payment_verification_requires_provider_id_amount_and_paid_status(self):
        p={'pixgo_id':'p1','gateway':'pixgo','valor':25}
        self.assertTrue(verify_payment_record(p,lambda *a:('completed',{'data':{'payment_id':'p1','amount':25}})))
        for status,body in [('pending',{'payment_id':'p1','amount':25}),('completed',{'payment_id':'wrong','amount':25}),('completed',{'payment_id':'p1','amount':1}),('completed',{'payment_id':'p1'})]:self.assertFalse(verify_payment_record(p,lambda *a:(status,{'data':body})))
    def test_forged_pix_webhook_does_not_credit_wallet_deposit(self):
        with store.db() as c:pedido=c.execute("INSERT INTO pedidos(user_id,valor,tipo_pagamento,status,pixgo_id,gateway) VALUES(101,50,'deposito','pendente','pay-1','pixgo')").lastrowid
        original=store.consultar_status_pagamento;store.consultar_status_pagamento=lambda *a:('pending',{'data':{'payment_id':'pay-1','amount':50}})
        try:
            store.app.test_client().post('/webhook/pixgo',json={'event':'payment.completed','external_id':str(pedido),'payment_id':'pay-1'})
            self.assertEqual(store.get_saldo(101),50)
        finally:store.consultar_status_pagamento=original

    def test_refund_ack_timeout_recovers_after_restart_without_second_credit(self):
        pedido,_=self.checkout();row=self.row(pedido);self.central.orders[row['external_id']].update(status='canceled',actions={},refund={'state':'confirmed','reference':'HERO-SHARED-REFUND-1','amount_brl':25})
        original=self.central.request
        def fail_ack(method,url,**kw):
            if url.endswith('/refund-ack'):raise TimeoutError()
            return original(method,url,**kw)
        self.central.request=fail_ack;self.hero.refresh(pedido);self.assertEqual(store.get_saldo(101),50);self.assertEqual(self.row(pedido)['refund_acked'],0)
        self.central.request=original
        restarted=HeroSMS(store.db,store.cfg,store.set_cfg,store.shared_esim_config,self.central,self.bot,store.types,store.get_saldo,store.dinheiro,lambda:{'padrao':'pixgo','ativos':['pixgo']},lambda *a:None)
        restarted.worker_once();self.assertEqual(store.get_saldo(101),50);self.assertEqual(self.row(pedido)['refund_acked'],1)
    def test_hiding_new_sales_does_not_stop_refunds_for_already_paid_orders(self):
        pedido,_=self.checkout();row=self.row(pedido);self.central.orders[row['external_id']].update(status='canceled',actions={},refund={'state':'confirmed','reference':'HERO-SHARED-REFUND-1','amount_brl':25})
        store.set_cfg('hero_sms_enabled','0');self.assertFalse(self.hero.enabled());self.hero.worker_once();self.assertEqual(store.get_saldo(101),50)
    def test_new_country_is_25_and_existing_disabled_product_remains_disabled(self):
        with store.db() as c:c.execute('UPDATE produtos SET ativo=0 WHERE id=?',(self.product['id'],))
        self.central.catalog.append({'country':'0','name':'País zero','stock':5});self.hero.sync_catalog()
        with store.db() as c:
            self.assertEqual(c.execute('SELECT ativo FROM produtos WHERE id=?',(self.product['id'],)).fetchone()['ativo'],0)
            self.assertEqual(c.execute("SELECT preco FROM produtos WHERE fonte='herosms' AND api_service_id='0'").fetchone()['preco'],25)

if __name__=='__main__':unittest.main()

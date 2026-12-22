"""Thin Telegram storefront. Every NEW purchase and wallet operation runs in Pix Go."""
import hashlib
import json
import os
import re
import threading
import time
from types import SimpleNamespace
import requests
from telebot import types
from telebot.handler_backends import BaseMiddleware, CancelUpdate


class Mirror:
    def __init__(self, store):
        self.s=store
        self.url=os.environ['PIXGO_MIRROR_URL'].rstrip('/')
        self.key=os.environ['PIXGO_MIRROR_KEY']
        self.mode=os.environ.get('PIXGO_MIRROR_MODE','test')
        self.admin=str(os.environ.get('PIXGO_MIRROR_ADMIN',''))
        self.last_sync=0
        self.sync_lock=threading.RLock()
        self.original_balance=store.get_saldo
        self.original_hero=store.hero_sms
        self.price_cache={}
        with store.db() as c:
            if 'tipo' not in {r[1] for r in c.execute('PRAGMA table_info(pedidos)')}:c.execute("ALTER TABLE pedidos ADD COLUMN tipo TEXT DEFAULT ''")
            c.execute('CREATE TABLE IF NOT EXISTS mirror_catalog(product_id INTEGER PRIMARY KEY,central_key TEXT NOT NULL UNIQUE,body TEXT NOT NULL,present INTEGER NOT NULL DEFAULT 1)')
            c.execute('CREATE TABLE IF NOT EXISTS mirror_product_alias(legacy_id INTEGER PRIMARY KEY,product_id INTEGER NOT NULL)')
            c.execute('CREATE TABLE IF NOT EXISTS mirror_native_orders(event_key TEXT PRIMARY KEY,local_order_id INTEGER NOT NULL UNIQUE,body TEXT NOT NULL)')
            c.execute('CREATE TABLE IF NOT EXISTS mirror_runtime_state(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
            c.execute("INSERT OR IGNORE INTO mirror_runtime_state VALUES('catalog_at','0')")

    def request(self, method, endpoint, body=None, params=None):
        try:
            r=requests.request(method,self.url+'/api/integrated-bot/'+endpoint,headers={'x-mirror-key':self.key},json=body,params=params,timeout=45,allow_redirects=False)
            j=r.json()
            if r.status_code>=400 or not j.get('ok'):
                raise RuntimeError(j.get('error') or 'Pix Go temporariamente indisponível.')
            return j
        except (requests.RequestException,ValueError):
            raise RuntimeError('Conexão com o Pix Go indisponível. Não pague nem compre novamente até conferir o pedido.') from None

    def user(self, u):
        return {'id':str(u.id),'first_name':getattr(u,'first_name','') or 'Cliente','last_name':getattr(u,'last_name','') or '', 'username':getattr(u,'username','') or ''}

    def ensure_local(self,u):
        self.s.criar_usuario(int(u.id),getattr(u,'first_name','') or '',getattr(u,'username','') or '')

    def balance(self,uid):
        result=self.request('POST','wallet',{'user':{'id':str(uid)}})
        return result['balance']

    def sync(self):
        with self.sync_lock:
            data=self.request('GET','catalog')['products']
            if not isinstance(data,list):raise RuntimeError('Catálogo incompleto; atualização adiada.')
            keys=set()
            for p in data:
                if not p.get('key') or p['key'] in keys:raise RuntimeError('Catálogo inválido; atualização adiada.')
                keys.add(p['key'])
                if not isinstance(p.get('price'),(float,int)) or p['price']<0:raise RuntimeError('Preço central inválido.')
            with self.s.db() as c:
                c.execute('BEGIN IMMEDIATE')
                c.execute('UPDATE mirror_catalog SET present=0')
                # Preserve legacy rows/history, but do not sell from the old catalog.
                c.execute("UPDATE produtos SET ativo=0 WHERE fonte!='pixgo_mirror' OR fonte IS NULL")
                for p in data:
                    old=c.execute('SELECT product_id FROM mirror_catalog WHERE central_key=?',(p['key'],)).fetchone()
                    if old:pid=old['product_id']
                    else:
                        r=c.execute("INSERT INTO produtos(nome,categoria,preco,entrega_tipo,ativo,fonte,api_service_id) VALUES(?,?,?, ?,1,'pixgo_mirror',?)",(p['name'],p['category'],p['price'],p.get('delivery','automatico'),p['key']))
                        pid=r.lastrowid
                    c.execute("UPDATE produtos SET nome=?,categoria=?,descricao=?,preco=?,entrega_tipo=?,ativo=1,fonte='pixgo_mirror',api_service_id=? WHERE id=?",(p['name'],p['category'],p.get('description',''),p['price'],p.get('delivery','automatico'),p['key'],pid))
                    c.execute('INSERT INTO mirror_catalog(product_id,central_key,body,present) VALUES(?,?,?,1) ON CONFLICT(central_key) DO UPDATE SET body=excluded.body,present=1',(pid,p['key'],json.dumps(p,ensure_ascii=False)))
                c.execute("UPDATE produtos SET ativo=0 WHERE fonte='pixgo_mirror' AND id IN (SELECT product_id FROM mirror_catalog WHERE present=0)")
                c.execute("UPDATE mirror_runtime_state SET value=? WHERE key='catalog_at'",(str(time.time()),))
            self.last_sync=time.time()

    def main_panel(self):
        kb=types.InlineKeyboardMarkup();base=os.environ.get('MIRROR_PUBLIC_URL','').rstrip('/')
        if base:kb.add(types.InlineKeyboardButton('Abrir painel Pix Go',url=base+'/admin/bot-telegram-integrado'))
        return kb

    def fresh(self):
        with self.s.db() as c:r=c.execute("SELECT value FROM mirror_runtime_state WHERE key='catalog_at'").fetchone()
        return bool(r and time.time()-float(r[0])<180)

    def products(self):
        with self.s.db() as c:rows=c.execute('SELECT m.product_id,m.body FROM mirror_catalog m WHERE present=1 ORDER BY product_id').fetchall()
        return [{**json.loads(r['body']),'local_id':r['product_id']} for r in rows]

    def stock(self,product):
        with self.s.db() as c:r=c.execute('SELECT body,present FROM mirror_catalog WHERE product_id=?',(product['id'],)).fetchone()
        if not self.fresh() or not r or not r['present']:return None
        item=json.loads(r['body'])
        return item.get('stock') if item.get('stock') is not None else 1

    def ad_key(self,product):
        if not product or product['fonte']!='pixgo_mirror':return None
        with self.s.db() as c:
            row=c.execute('SELECT body FROM mirror_catalog WHERE product_id=?',(product['id'],)).fetchone()
        if not row:return None
        item=json.loads(row['body'])
        key=item['key']
        if key.startswith('esim:') or (key.startswith('servico:') and item.get('stock') is not None):
            return key
        return None

    def ad_stock(self,product):
        key=self.ad_key(product)
        if not key:return self.stock(product)
        try:
            return max(0,int(self.request('GET','ad-stock',params={'key':key})['stock']))
        except (RuntimeError,ValueError,TypeError,KeyError):
            return None

    def section(self,p):
        key=p['key'];cat=str(p.get('category','')).upper()
        if key.startswith('esim:'):return 'ESIM GLOBAL' if any(t in str(p.get('subcategory','')).upper() for t in ('GLOBAL','INTERNACIONAL')) else 'COMPRA ESIM'
        if key.startswith('hero:'):return 'WHATSAPP SMS'
        if key.startswith('consulta'):return 'ALUGAR BOT'
        if 'IPTV' in cat:return 'COMPRA IPTV'
        if 'RECARGA' in cat:return 'RECARGA'
        if 'COMPATIBILIDADE' in cat:return 'COMPATIBILIDADE'
        if cat.startswith('PRODUTOS DIGITAIS') or 'PREMIUM' in cat:return 'ASSINATURA PREMIUM'
        return 'PRODUTOS'

    def markup(self,uid,page=0):
        # Keep the original store categories, icons, order and row arrangement.
        kb=types.InlineKeyboardMarkup(row_width=2)
        kb.row(self.s._btn_inline('📲 COMPRA ESIM','mx_esim','primary','btn_icon_esim'))
        kb.row(self.s._btn_inline('📱 WHATSAPP SMS','mx_sms','primary','btn_icon_whatsapp_sms'))
        with self.s.db() as c:cats=c.execute("SELECT * FROM categorias WHERE ativo=1 ORDER BY ordem,id").fetchall()
        seen={'ESIM','COMPRA ESIM','WHATSAPP SMS'};line=[]
        for c in cats:
            text=' '.join((c['nome'] or '').split());name=text.upper()
            if not name or name in seen:continue
            seen.add(name);emoji=(c['emoji'] or '📦').strip();icon=c['icon_custom_emoji_id'] or '';style=c['estilo'] or 'primary'
            kwargs={'text':text if icon else emoji+' '+text,'callback_data':'mx_section_'+str(c['id'])}
            if style in ('primary','success','danger'):kwargs['style']=style
            if icon:kwargs['icon_custom_emoji_id']=icon
            try:button=types.InlineKeyboardButton(**kwargs)
            except (TypeError,ValueError):button=types.InlineKeyboardButton(emoji+' '+text,callback_data=kwargs['callback_data'])
            if len(text)>=16:
                if line:kb.row(*line);line=[]
                kb.row(button)
            else:
                line.append(button)
                if len(line)==2:kb.row(*line);line=[]
        if line:kb.row(*line)
        kb.row(self.s._btn_inline('💰 Conta / Saldo','mx_wallet','success','btn_icon_carteira'),self.s._btn_inline('📦 Meus pedidos','mx_orders','success','btn_icon_pedidos'))
        kb.row(self.s._btn_inline('👨‍💻 SUPORTE','mx_support','danger','btn_icon_suporte'),self.s._btn_inline('📋 TERMOS','mx_terms','danger','btn_icon_conta'))
        if str(uid)==self.admin:kb.row(self.s._btn_inline('🔐 ADMINISTRAÇÃO','menu_admin','success','btn_icon_admin'))
        return kb

    def section_menu(self,call,name,page=0):
        if name=='ASSINATURA PREMIUM':return self.forward(call,'callback','menu_premium')
        items=[p for p in self.products() if self.section(p)==name or str(p.get('category','')).upper()==name]
        # Keep supplier categories inside the submenu, with short labels and paging.
        cats=sorted({p['category'] for p in items},key=str.casefold)
        if len(cats)<=1:return self.category(call,cats[0] if cats else name,0,items=items)
        page=max(0,min(page,(len(cats)-1)//10));kb=types.InlineKeyboardMarkup()
        with self.s.db() as c:r=c.execute('SELECT id FROM categorias WHERE UPPER(TRIM(nome))=?',(name.upper(),)).fetchone()
        sid=r[0] if r else 0
        for cat in cats[page*10:(page+1)*10]:
            code=hashlib.sha256(cat.encode()).hexdigest()[:12];label=cat.removeprefix('Produtos digitais / ').strip()
            kb.add(types.InlineKeyboardButton(label[:48],callback_data='mx_cat_'+code+'_0'))
        nav=[]
        if page>0:nav.append(types.InlineKeyboardButton('Anterior',callback_data=f'mx_sectionpage_{sid}_{page-1}'))
        if (page+1)*10<len(cats):nav.append(types.InlineKeyboardButton('Próxima',callback_data=f'mx_sectionpage_{sid}_{page+1}'))
        if nav:kb.row(*nav)
        kb.add(types.InlineKeyboardButton('⬅️ Voltar ao início',callback_data='mx_home_0'))
        self.s.bot.send_message(call.message.chat.id,'📂 '+name+'\nEscolha uma categoria:',reply_markup=kb)

    def home(self,msg,page=0):
        self.ensure_local(msg.from_user)
        if not self.fresh():
            try:self.sync()
            except Exception as exc:
                self.s.bot.send_message(msg.chat.id,str(exc));return
        self.s.menu_cliente=lambda uid=None:self.markup(uid or msg.from_user.id,page)
        self.s.enviar_start(msg.chat.id,msg.from_user.id)

    def category(self,call,category,page=0,items=None):
        if items is None:items=[p for p in self.products() if p['category']==category]
        page=max(0,min(page,max(0,(len(items)-1)//10)))
        kb=types.InlineKeyboardMarkup(row_width=1)
        for p in items[page*10:(page+1)*10]:kb.add(types.InlineKeyboardButton(p['name'][:45]+' • '+self.s.dinheiro(p['price']),callback_data='mx_product_'+str(p['local_id'])))
        code=hashlib.sha256(category.encode()).hexdigest()[:12]
        nav=[]
        if page>0:nav.append(types.InlineKeyboardButton('Anterior',callback_data=f'mx_cat_{code}_{page-1}'))
        if (page+1)*10<len(items):nav.append(types.InlineKeyboardButton('Próxima',callback_data=f'mx_cat_{code}_{page+1}'))
        if nav:kb.row(*nav)
        kb.add(types.InlineKeyboardButton('⬅️ Voltar',callback_data='mx_home_0'))
        self.s.bot.send_message(call.message.chat.id,f'📂 {category}\n\nEscolha uma opção:',reply_markup=kb)

    def product(self,call,pid):
        with self.s.db() as c:alias=c.execute('SELECT product_id FROM mirror_product_alias WHERE legacy_id=?',(pid,)).fetchone()
        if alias:pid=alias[0]
        p=next((p for p in self.products() if p['local_id']==pid),None)
        if not p:return self.s.bot.send_message(call.message.chat.id,'Produto antigo ou indisponível. Abra o menu para escolher no catálogo Pix Go.')
        # Native core validates customer-specific price and stock before any debit or charge.
        callback=p.get('callback')
        return self.forward(call,'callback' if callback else 'open',callback or p['key'])

    def forward(self,obj,kind,data=None):
        user=obj.from_user;self.ensure_local(user)
        callback=hasattr(obj,'data');msg=obj.message if callback else obj
        # Links /start do not have a Telegram callback ID. Use their message ID
        # so opening the same advertisement again is a new navigation event.
        event=f'cb:{obj.id}' if callback and getattr(obj,'id','') else f'msg:{user.id}:{msg.message_id}'
        event=hashlib.sha256((event+':'+kind+':'+str(data or '')).encode()).hexdigest()
        payload={'user':self.user(user),'eventId':event,'kind':kind,'messageId':msg.message_id,'messageKind':'photo' if getattr(msg,'photo',None) else 'text'}
        if callback:payload['callbackId']=obj.id
        if kind=='message':
            payload['text']=getattr(msg,'text',None) or getattr(msg,'caption',None) or ''
            photo=getattr(msg,'photo',None)
            if photo:payload['photos']=[{'file_id':p.file_id,'file_size':getattr(p,'file_size',None)} for p in photo[-3:]]
            doc=getattr(msg,'document',None)
            if doc:payload['document']={'file_id':doc.file_id,'file_name':getattr(doc,'file_name',''),'mime_type':getattr(doc,'mime_type',''),'file_size':getattr(doc,'file_size',0)}
        else:payload['data']=data if data is not None else obj.data
        return self.request('POST','event',payload)

    def consume(self,obj):
        if self.s.campaign_creatives.handle(obj):return True
        callback=hasattr(obj,'data');user=obj.from_user
        msg=obj.message if callback else obj
        if getattr(msg.chat,'type','private')!='private':return False
        if self.mode=='test' and str(user.id)!=self.admin:
            self.s.bot.send_message(msg.chat.id,'⏳ Loja em manutenção. Seus dados estão preservados.');return True
        data=str(obj.data or '') if callback else ''
        text=str(getattr(msg,'text','') or '').strip()
        if str(user.id)==self.admin:
            if (callback and data.startswith(('admin_saldo','saldoadmin_'))) or (not callback and (text=='💰 Saldos' or re.match(r'^/(addsaldo|removersaldo|saldo_cliente)(?:\s|$)',text,re.I))):
                self.s.bot.send_message(msg.chat.id,'Administre as carteiras desta loja no Pix Go.',reply_markup=self.main_panel());return True
            if callback and data in ('admin_produtos','admin_categorias','admin_addestoque','admin_saldos','admin_config_pagamento'):
                self.s.bot.answer_callback_query(obj.id);self.s.bot.send_message(msg.chat.id,'Produtos, estoque e carteiras são administrados no Pix Go.',reply_markup=self.main_panel());return True
            if callback and (data.startswith(('admin_','autoad_','visual_','broadcast_','reenvmsg_','entregar_','recuperaresim_')) or data=='menu_admin'):return False
            states=['entrega_manual','add_estoque_state','banner_state','animacao_state','broadcast_foto_state','broadcast_texto_state','broadcast_legenda_state','senha_painel_state','edit_categoria_state','edit_produto_state','novo_produto_state','nova_categoria_state','capturar_emoji_categoria_state','capturar_emoji_botao_state','produto_foto_state','autoad_destino_state','autoad_search_state']
            if not callback and any(user.id in getattr(self.s,k,{}) for k in states):return False
            if not callback and re.match(r'^/(restaurarbackup)(?:\s|$)',text,re.I):
                self.s.bot.send_message(msg.chat.id,'Importe o backup pelo painel integrado para preservar as carteiras.');return True
            if not callback and re.match(r'^/(admin|backup|setcanalvendas|comandos|entregar|recuperaresim|pedidos)(?:\s|$)',text,re.I):return False
            if callback and data.startswith('admin_saldo') or not callback and re.match(r'^/(addsaldo|removersaldo|saldo_cliente)(?:\s|$)',text,re.I):
                self.s.bot.send_message(msg.chat.id,'Administre as carteiras desta loja em Pix Go → Bot Telegram integrado.');return True
        try:
            if callback and (data.startswith('mx_home_') or data in ('menu_voltar','menu_inicio','menu_principal','menu_home')):
                self.s.bot.answer_callback_query(obj.id);self.home(SimpleNamespace(from_user=user,chat=msg.chat),int(data.split('_')[-1]) if data.startswith('mx_home_') else 0);return True
            if not callback and (text.lower() in ('menu','/menu','iniciar') or re.match(r'^/start(?:@[A-Za-z0-9_]+)?(?:\s|$)',text,re.I)):
                parts=text.split(maxsplit=1)
                payload=parts[1].strip() if len(parts)>1 else ''
                if payload.startswith('produto_'):
                    match=re.fullmatch(r'produto_([1-9]\d*)',payload)
                    if not match:
                        self.s.bot.send_message(msg.chat.id,'⚠️ O link deste produto é inválido. Abra o catálogo ou solicite um novo anúncio.')
                    else:
                        # Refresh stale catalog before resolving the advertised item.
                        # Any failure is reported below; never hide it with the home menu.
                        if not self.fresh():self.sync()
                        self.product(SimpleNamespace(from_user=user,message=msg,id='',data=''),int(match[1]))
                else:self.home(msg)
                return True
            if callback and data.startswith(('mx_section_','mx_sectionpage_')):
                parts=data.split('_');sid=int(parts[2]);page=int(parts[3]) if len(parts)>3 else 0
                with self.s.db() as c:row=c.execute('SELECT nome FROM categorias WHERE id=? AND ativo=1',(sid,)).fetchone()
                self.s.bot.answer_callback_query(obj.id)
                if row:self.section_menu(obj,' '.join(row[0].upper().split()),page)
                return True
            if callback and data=='mx_esim':self.s.bot.answer_callback_query(obj.id);self.section_menu(obj,'COMPRA ESIM');return True
            if callback and data=='mx_sms':self.forward(obj,'callback','hero_sms_apps');return True
            if callback and data.startswith('mx_cat_'):
                code,page=data[len('mx_cat_'):].rsplit('_',1);cat=next((p['category'] for p in self.products() if hashlib.sha256(p['category'].encode()).hexdigest()[:12]==code),None)
                self.s.bot.answer_callback_query(obj.id)
                if cat:self.category(obj,cat,int(page))
                return True
            if callback and data.startswith('mx_product_'):self.product(obj,int(data.rsplit('_',1)[1]));return True
            if callback and data.startswith('mirror_subscribe_'):self.forward(obj,'subscription',('grupo:' if '_g_' in data else 'individual:')+data.rsplit('_',1)[1]);return True
            if callback and data in ('mx_wallet','menu_carteira'):self.forward(obj,'callback','menu_conta');return True
            if callback and data in ('mx_orders','menu_pedidos'):
                self.s.bot.answer_callback_query(obj.id)
                kb=types.InlineKeyboardMarkup()
                for label,action in [('🛠 Serviços e produtos','menu_historico'),('📱 Meus eSIMs','esim_after_list_0'),('📩 Números e SMS','hero_sms_orders'),('📚 Pedidos anteriores à integração','mx_legacy')]:kb.add(types.InlineKeyboardButton(label,callback_data=action))
                self.s.bot.send_message(msg.chat.id,'📦 MEUS PEDIDOS\nEscolha o tipo:',reply_markup=kb);return True
            if callback and data=='mx_legacy':
                self.s.bot.answer_callback_query(obj.id)
                with self.s.db() as c:rows=c.execute("SELECT id,status,valor FROM pedidos WHERE user_id=? AND COALESCE(tipo,'')!='mirror_native' ORDER BY id DESC LIMIT 20",(user.id,)).fetchall()
                self.s.bot.send_message(msg.chat.id,'📚 Pedidos anteriores\n\n'+('\n'.join(f'#{r["id"]} • {r["status"]} • {self.s.dinheiro(r["valor"])}' for r in rows) or 'Nenhum pedido anterior.'));return True
            if callback and data in ('mx_support','menu_suporte'):self.forward(obj,'callback','menu_suporte');return True
            if callback and data=='mx_terms':
                self.s.bot.answer_callback_query(obj.id);self.s.bot.send_message(msg.chat.id,self.s.cfg('termos_texto','Consulte as condições de cada serviço antes de pagar.'));return True
            if callback and data.startswith(('prod_','produto_')):
                self.product(obj,int(data.rsplit('_',1)[1]));return True
            if callback:self.forward(obj,'callback',data)
            else:self.forward(obj,'message')
            return True
        except Exception as exc:
            if callback:
                try:self.s.bot.answer_callback_query(obj.id)
                except Exception:pass
            self.s.bot.send_message(msg.chat.id,'⚠️ '+str(exc)[:350]);return True

    def sales(self):
        data=self.request('GET','sales')['sales']
        with self.s.db() as c:
            for item in data:
                if not item.get('paid'):continue
                mapped=c.execute('SELECT product_id FROM mirror_catalog WHERE central_key=?',(item.get('key'),)).fetchone()
                old=c.execute('SELECT local_order_id FROM mirror_native_orders WHERE event_key=?',(item['event'],)).fetchone()
                pid=mapped['product_id'] if mapped else None
                if old:local=old['local_order_id']
                else:
                    if not pid:
                        r=c.execute("INSERT INTO produtos(nome,categoria,preco,entrega_tipo,ativo,fonte,api_service_id) VALUES(?,'HISTÓRICO',?,'automatico',0,'pixgo_mirror',?)",(item['name_product'],item['price'],item.get('key') or item['event']));pid=r.lastrowid
                    r=c.execute("INSERT INTO pedidos(user_id,produto_id,valor,status,tipo,tipo_pagamento,pago_em,entregue_em) VALUES(?,?,?,?,'mirror_native','mirror',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",(int(item['user_id']),pid,item['price'],item['status']));local=r.lastrowid
                    c.execute('INSERT INTO mirror_native_orders VALUES(?,?,?)',(item['event'],local,json.dumps(item)))
                c.execute('UPDATE pedidos SET status=? WHERE id=?',(item['status'],local))
        for item in data:
            with self.s.db() as c:r=c.execute('SELECT local_order_id FROM mirror_native_orders WHERE event_key=?',(item['event'],)).fetchone()
            if r and item.get('status')=='entregue':self.s.publicar_venda(r[0])

    def legacy_wallets(self):
        with self.s.db() as c:rows=c.execute('SELECT user_id,saldo FROM usuarios WHERE saldo>0').fetchall()
        for r in rows:
            result=self.request('POST','legacy-wallet',{'user_id':str(r['user_id']),'balance':r['saldo']})
            if result.get('review'):print('MIRROR_LEGACY_WALLET_REVIEW:',r['user_id'])

    def worker(self):
        while True:
            try:
                if time.time()-self.last_sync>60:self.sync()
                self.sales();self.legacy_wallets()
            except Exception as exc:print('MIRROR_WORKER:',type(exc).__name__)
            time.sleep(20)


class MirrorMiddleware(BaseMiddleware):
    def __init__(self,mirror):
        self.mirror=mirror;self.update_types=['message','callback_query']
    def pre_process(self,message,data):
        if self.mirror.consume(message):return CancelUpdate()
    def post_process(self,message,data,exception):pass


def attach(store):
    mirror=Mirror(store)
    store.bot.setup_middleware(MirrorMiddleware(mirror))
    original_stock=store.qtd_estoque_para_produto
    original_campaign_stock=store.status_estoque_campanha
    store.qtd_estoque_para_produto=lambda p:(mirror.stock(p) or 0) if p and p['fonte']=='pixgo_mirror' else original_stock(p)
    store.estoque_obrigatorio=mirror.ad_key
    store.status_estoque_campanha=lambda p:mirror.ad_stock(p) if p and p['fonte']=='pixgo_mirror' else None
    store.get_saldo=mirror.balance
    store.menu_cliente=lambda uid=None:mirror.markup(uid)
    original_send_ad=store.enviar_anuncio_produto
    def send_ad(pid):
        with store.db() as c:p=c.execute('SELECT fonte FROM produtos WHERE id=?',(pid,)).fetchone()
        if p and p['fonte']=='pixgo_mirror' and not mirror.fresh():return False,'Catálogo Pix Go indisponível; anúncio adiado.'
        return original_send_ad(pid)
    store.enviar_anuncio_produto=send_ad
    @store.app.before_request
    def mirror_admin_routes():
        from flask import request,redirect
        if request.path=='/admin/backup' and request.method=='POST' and request.form.get('acao')=='restaurar':return redirect(os.environ.get('MIRROR_PUBLIC_URL','').rstrip('/')+'/admin/bot-telegram-integrado')
        if request.path.startswith(('/admin/produtos','/admin/categorias','/admin/estoque','/admin/ggsoma','/admin/herosms','/admin/pagamentos','/admin/clientes')):
            return redirect(os.environ.get('MIRROR_PUBLIC_URL','').rstrip('/')+'/admin/bot-telegram-integrado')
    threading.Thread(target=mirror.worker,daemon=True).start()
    return mirror

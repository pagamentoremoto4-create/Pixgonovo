"""Hero SMS via CENTRALUNLOCKER. No provider credentials in this bot.
Each paid order has one durable external ID; uncertainty never creates a new ID.
"""
import os
import hashlib
import html
import json
import math
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from urllib.parse import quote


def cents(value):
    from decimal import Decimal, ROUND_HALF_UP
    return int((Decimal(str(value)) * 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def iso_seconds(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).replace(tzinfo=timezone.utc).timestamp() if not re.search(r'(Z|[+-]\d\d:\d\d)$', str(value)) else datetime.fromisoformat(str(value).replace('Z', '+00:00')).timestamp()
    except (ValueError, TypeError):
        return None


class HeroSMS:
    def __init__(self, db, cfg, set_cfg, connection, http, bot, types, saldo, money, pix_config, start_pix, confirm_payment=None, on_sale=None):
        self.db, self.cfg, self.set_cfg, self.connection = db, cfg, set_cfg, connection
        self.http, self.bot, self.types = http, bot, types
        self.saldo, self.money, self.pix_config, self.start_pix = saldo, money, pix_config, start_pix
        self.confirm_payment = confirm_payment
        self.on_sale = on_sale
        self.locks, self.guard = {}, threading.Lock()
        self.init()

    def init(self):
        with self.db() as conn:
            conn.executescript('''
            CREATE TABLE IF NOT EXISTS hero_sms_catalog(country TEXT PRIMARY KEY,name TEXT NOT NULL,stock INTEGER NOT NULL DEFAULT 0,present INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
            CREATE TABLE IF NOT EXISTS hero_sms_checkout(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL,product_id INTEGER NOT NULL,price REAL NOT NULL,created_at REAL NOT NULL,pedido_id INTEGER);
            CREATE TABLE IF NOT EXISTS hero_sms_orders(pedido_id INTEGER PRIMARY KEY,external_id TEXT UNIQUE NOT NULL,user_id INTEGER NOT NULL,country TEXT NOT NULL,source TEXT NOT NULL,central_url TEXT NOT NULL,submitted INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'NEW',snapshot TEXT NOT NULL DEFAULT '{}',message_id INTEGER,fingerprint TEXT,display_page INTEGER DEFAULT -1,action_generation INTEGER NOT NULL DEFAULT 0,refund_acked INTEGER NOT NULL DEFAULT 0,error TEXT,last_poll REAL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS hero_sms_refunds(pedido_id INTEGER PRIMARY KEY,reference TEXT UNIQUE NOT NULL,amount REAL NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
            ''')
        if not self.cfg('hero_sms_instance', ''):
            self.set_cfg('hero_sms_instance', uuid.uuid4().hex)
        if not self.cfg('hero_sms_admin_token', ''):
            self.set_cfg('hero_sms_admin_token', uuid.uuid4().hex)

    def lock(self, pedido):
        with self.guard:
            return self.locks.setdefault(int(pedido), threading.RLock())

    def enabled(self):
        c = self.connection()
        return self.cfg('hero_sms_enabled', '0') == '1' and c['ativo'] and bool(c['url'] and c['key'])

    def request(self, method, endpoint, payload=None, params=None):
        c = self.connection()
        if not c['ativo'] or not c['url'] or not c['key']:
            return {'ok': False, 'error': 'CENTRAL_NOT_CONFIGURED', 'definitive': False}
        try:
            response = self.http.request(method, c['url'] + '/api/shared-herosms/' + endpoint, headers={'x-shared-esim-key': c['key']}, json=payload, params=params, timeout=35, allow_redirects=False)
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError('invalid response')
            if response.status_code >= 400:
                return {'ok': False, 'error': data.get('error', 'TEMPORARY'), 'definitive': data.get('definitive') is True, 'http_status': response.status_code}
            return data
        except Exception:
            # Do not log connection URLs/headers, which may contain credentials.
            return {'ok': False, 'error': 'TEMPORARY', 'definitive': False}

    def sync_catalog(self):
        response = self.request('GET', 'catalog')
        if not response.get('ok') or not isinstance(response.get('countries'), list):
            return response
        offers = response['countries']
        for offer in offers:
            if not re.fullmatch(r'\d{1,3}', str(offer.get('country', ''))) or not isinstance(offer.get('stock'), int) or offer['stock'] < 0:
                return {'ok': False, 'error': 'INVALID_CATALOG'}
        conn = self.db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            conn.execute('UPDATE hero_sms_catalog SET present=0,stock=0')
            conn.execute("INSERT OR IGNORE INTO categorias(nome,ativo,emoji,ordem) VALUES('WhatsApp SMS',1,'📱',15)")
            for offer in offers:
                country, name = str(offer['country']), str(offer.get('name') or offer['country'])[:120]
                conn.execute('INSERT INTO hero_sms_catalog(country,name,stock,present) VALUES(?,?,?,1) ON CONFLICT(country) DO UPDATE SET name=excluded.name,stock=excluded.stock,present=1,updated_at=CURRENT_TIMESTAMP', (country, name, offer['stock']))
                product = conn.execute("SELECT id FROM produtos WHERE fonte='herosms' AND api_service_id=? ORDER BY id LIMIT 1", (country,)).fetchone()
                if not product:
                    conn.execute("INSERT INTO produtos(nome,categoria,descricao,preco,validade,entrega_tipo,ativo,fonte,api_service_id) VALUES(?,'WhatsApp SMS',?,25,'Prazo informado pelo fornecedor','automatico',1,'herosms',?)", ('WhatsApp — ' + name, 'Recebimento de códigos por SMS. Brasil: DDD aleatório.' if country == '73' else 'Recebimento de códigos por SMS.', country))
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        self.set_cfg('hero_sms_last_sync', str(time.time()))
        return {'ok': True, 'count': len(offers)}

    def stock(self, product):
        with self.db() as conn:
            row = conn.execute('SELECT stock,present FROM hero_sms_catalog WHERE country=?', (str(product['api_service_id']),)).fetchone()
        return int(row['stock']) if row and row['present'] else 0

    def validate(self, product):
        if not self.enabled():
            return False, '⚠️ Números temporariamente indisponíveis.'
        result = self.sync_catalog()
        if not result.get('ok'):
            return False, '⚠️ Não foi possível conferir o estoque no Central. Tente novamente.'
        return (True, '') if self.stock(product) > 0 else (False, '⚠️ País desativado ou sem estoque.')

    def identity(self, row):
        return {'external_order_id': row['external_id'], 'source': row['source'], 'customer_id': str(row['user_id'])}

    def ensure_order(self, pedido_id):
        conn = self.db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            p = conn.execute("SELECT p.*,pr.fonte,pr.api_service_id FROM pedidos p JOIN produtos pr ON pr.id=p.produto_id WHERE p.id=?", (pedido_id,)).fetchone()
            if not p or p['fonte'] != 'herosms':
                raise ValueError('Pedido não é Hero SMS')
            c = self.connection()
            ext = 'tg-' + self.cfg('hero_sms_instance', '') + '-' + str(pedido_id)
            conn.execute('INSERT OR IGNORE INTO hero_sms_orders(pedido_id,external_id,user_id,country,source,central_url) VALUES(?,?,?,?,?,?)', (pedido_id, ext, p['user_id'], str(p['api_service_id']), c['source'], c['url']))
            conn.commit()
            return conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?', (pedido_id,)).fetchone()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def fulfill(self, pedido_id):
        with self.lock(pedido_id):
            row = self.ensure_order(pedido_id)
            with self.db() as conn:
                p = conn.execute('SELECT * FROM pedidos WHERE id=?', (pedido_id,)).fetchone()
            if p['status'] == 'cancelado' or not p['pago_em']:
                return False
            if row['central_url'] != self.connection()['url']:
                self.error(pedido_id, 'URL central alterada; conferir pedido antes de reconectar.')
                return False
            if row['submitted']:
                return self.refresh(pedido_id)
            with self.db() as conn:
                conn.execute("UPDATE hero_sms_orders SET submitted=1,state='SUBMITTED' WHERE pedido_id=? AND submitted=0", (pedido_id,))
            payload = {**self.identity(row), 'country': row['country'], 'sale_price_brl': float(p['valor'])}
            response = self.request('POST', 'orders', payload)
            if not response.get('ok'):
                if response.get('definitive') and response.get('error') in ('OUT_OF_STOCK', 'INVALID_OFFER'):
                    self.credit(pedido_id, 'LOCAL-HERO-NOT-CREATED-' + row['external_id'], p['valor'])
                    with self.db() as conn:
                        conn.execute('UPDATE hero_sms_orders SET refund_acked=1 WHERE pedido_id=?',(pedido_id,))
                    self.apply_snapshot(pedido_id, {'external_order_id': row['external_id'], 'country': row['country'], 'status': 'canceled', 'sale_price_brl': float(p['valor']), 'actions': {}, 'messages': []})
                else:
                    self.error(pedido_id, 'Compra em verificação. Não será repetida automaticamente.')
                self.render(pedido_id)
                return False
            self.apply_snapshot(pedido_id, response.get('order'))
            self.render(pedido_id)
            return True

    def error(self, pedido_id, message):
        with self.db() as conn:
            conn.execute('UPDATE hero_sms_orders SET error=? WHERE pedido_id=?', (message, pedido_id))

    def credit(self, pedido_id, reference, amount):
        conn = self.db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            p = conn.execute('SELECT * FROM pedidos WHERE id=?', (pedido_id,)).fetchone()
            row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?', (pedido_id,)).fetchone()
            if not p or not row or not p['pago_em'] or p['user_id'] != row['user_id'] or cents(p['valor']) != cents(amount):
                raise ValueError('Devolução divergente do pagamento local')
            old = conn.execute('SELECT * FROM hero_sms_refunds WHERE pedido_id=? OR reference=?', (pedido_id, reference)).fetchone()
            if old:
                if old['pedido_id'] != pedido_id or old['reference'] != reference or cents(old['amount']) != cents(amount):
                    raise ValueError('Comprovante de devolução divergente')
                conn.commit()
                return False
            updated = conn.execute('UPDATE usuarios SET saldo=ROUND(COALESCE(saldo,0)+?,2) WHERE user_id=?', (float(amount), p['user_id'])).rowcount
            if updated != 1:
                raise ValueError('Carteira não encontrada')
            conn.execute('INSERT INTO hero_sms_refunds(pedido_id,reference,amount) VALUES(?,?,?)', (pedido_id, reference, float(amount)))
            conn.execute("UPDATE pedidos SET status='cancelado',observacao='Hero SMS: devolvido à carteira' WHERE id=?", (pedido_id,))
            conn.commit()
            return True
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def apply_snapshot(self, pedido_id, snapshot):
        if not isinstance(snapshot, dict):
            raise ValueError('Resposta central incompleta')
        with self.db() as conn:
            row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?', (pedido_id,)).fetchone()
            p = conn.execute('SELECT * FROM pedidos WHERE id=?', (pedido_id,)).fetchone()
        if snapshot.get('external_order_id') != row['external_id'] or str(snapshot.get('country')) != row['country'] or cents(snapshot.get('sale_price_brl', 0)) != cents(p['valor']):
            raise ValueError('Resposta pertence a outro pedido')
        refund = snapshot.get('refund') or {}
        if refund.get('state') in ('confirmed', 'acknowledged'):
            expected = 'HERO-SHARED-REFUND-' + str(snapshot.get('central_order_id'))
            if refund.get('reference') != expected or cents(refund.get('amount_brl', 0)) != cents(p['valor']):
                raise ValueError('Comprovante central inválido')
            self.credit(pedido_id, expected, refund['amount_brl'])
        previous = json.loads(row['snapshot'] or '{}')
        changed = previous.get('messages') != snapshot.get('messages')
        with self.db() as conn:
            conn.execute('UPDATE hero_sms_orders SET snapshot=?,state=?,error=NULL,display_page=CASE WHEN ? THEN -1 ELSE display_page END WHERE pedido_id=?', (json.dumps(snapshot, ensure_ascii=False), str(snapshot.get('status', 'uncertain')), int(changed), pedido_id))
            if snapshot.get('phone'):
                conn.execute("UPDATE pedidos SET status='entregue',entregue_em=COALESCE(entregue_em,CURRENT_TIMESTAMP) WHERE id=? AND status!='cancelado'", (pedido_id,))
        if self.on_sale and p['pago_em'] and snapshot.get('phone') and snapshot.get('status') in ('number_received','sms_received','finished') and refund.get('state') not in ('confirmed','acknowledged'):
            try: self.on_sale(pedido_id)
            except Exception as exc: print('HERO SALES NOTICE:',type(exc).__name__)
        if refund.get('state') in ('confirmed', 'acknowledged'):
            response = self.request('POST', 'orders/' + quote(row['external_id']) + '/refund-ack', {**self.identity(row), 'reference': refund['reference']})
            if response.get('ok'):
                with self.db() as conn:
                    conn.execute('UPDATE hero_sms_orders SET refund_acked=1 WHERE pedido_id=?', (pedido_id,))

    def refresh(self, pedido_id):
        with self.lock(pedido_id):
            with self.db() as conn:
                row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?', (pedido_id,)).fetchone()
                payment=conn.execute('SELECT pago_em FROM pedidos WHERE id=?',(pedido_id,)).fetchone()
                conn.execute('UPDATE hero_sms_orders SET last_poll=? WHERE pedido_id=?', (time.time(), pedido_id))
            if payment and not payment['pago_em']:
                self.render(pedido_id);return False
            if not row or row['central_url'] != self.connection()['url']:
                return False
            response = self.request('GET', 'orders/' + quote(row['external_id']), params=self.identity(row))
            if response.get('ok'):
                self.apply_snapshot(pedido_id, response.get('order'))
            else:
                self.error(pedido_id, 'Conferência pendente no Central. Nenhuma nova compra foi solicitada.')
            self.render(pedido_id)
            return bool(response.get('ok'))

    def markup(self, rows):
        kb = self.types.InlineKeyboardMarkup()
        for text, callback in rows:
            kb.add(self.types.InlineKeyboardButton(text, callback_data=callback))
        return kb

    def revision(self, row, snapshot):
        return hashlib.sha256(json.dumps([snapshot.get('phone'), snapshot.get('expires_at'), snapshot.get('status'), snapshot.get('has_sms'), row['action_generation']]).encode()).hexdigest()[:8]

    def card(self, row, snapshot, refund=None):
        statuses = {'awaiting_payment': '💠 Aguardando pagamento Pix.', 'NEW': '⏳ Pedido em preparação.', 'SUBMITTED': '⏳ Compra em verificação.', 'paid': '⏳ Pagamento confirmado. Solicitando número.', 'purchasing': '⏳ Solicitando número.', 'uncertain': '⏳ Compra em verificação.', 'number_received': '⏳ Aguardando SMS.', 'sms_received': '✅ SMS RECEBIDOS', 'canceled': '❌ ATIVAÇÃO CANCELADA', 'finished': '✅ ATIVAÇÃO FINALIZADA', 'replace_pending': '🔄 Troca em andamento.', 'replace_uncertain': '⏳ Troca em verificação.', 'cancel_pending': '⏳ Cancelamento em verificação.', 'finish_pending': '⏳ Encerramento em verificação.'}
        lines = ['🔓 CENTRALUNLOCKER', '📦 PEDIDO #' + str(row['pedido_id'])]
        with self.db() as conn:
            country = conn.execute('SELECT name FROM hero_sms_catalog WHERE country=?', (row['country'],)).fetchone()
        lines.append('🌎 País: ' + (country['name'] if country else row['country']))
        if snapshot.get('phone'):
            lines.append('📱 Número: +' + str(snapshot['phone']).lstrip('+'))
        with self.db() as conn:
            payment=conn.execute('SELECT pago_em FROM pedidos WHERE id=?',(row['pedido_id'],)).fetchone()
        state = (snapshot.get('status') or row['state']) if payment and payment['pago_em'] else 'awaiting_payment'
        expiry = iso_seconds(snapshot.get('expires_at'))
        remaining = max(0, math.ceil((expiry - time.time()) / 60)) if expiry else None
        if state not in ('finished', 'canceled', 'awaiting_payment'):
            lines.append('⌛ Prazo em sincronização.' if remaining is None else ('⌛ Tempo restante: ' + str(remaining) + 'min' if remaining else '⌛ Prazo encerrado. Conferindo na Hero.'))
        lines += ['', statuses.get(state, '⏳ Pedido em acompanhamento.')]
        messages = snapshot.get('messages') or []
        pages = max(1, math.ceil(len(messages) / 8))
        page = min(int(row['display_page']), pages - 1) if row['display_page'] >= 0 else pages - 1
        if messages:
            lines += ['', '📩 SMS RECEBIDOS' + (f' ({page+1}/{pages})' if pages > 1 else '')]
            for index, sms in enumerate(messages[page * 8:page * 8 + 8], page * 8 + 1):
                lines.append(f"Código {index}: {str(sms['code'])[:100]}" if sms.get('code') else f"SMS {index}: {str(sms.get('text') or 'SMS recebido')[:240]}")
                received = iso_seconds(sms.get('received_at'))
                if received:
                    from zoneinfo import ZoneInfo
                    lines.append('🕒 ' + datetime.fromtimestamp(received, ZoneInfo('America/Sao_Paulo')).strftime('%H:%M'))
        elif state == 'number_received':
            lines.append('📩 Os códigos aparecerão aqui automaticamente.')
        if refund:
            lines += ['', '✅ DEVOLUÇÃO CONCLUÍDA', '💰 Devolvido à carteira: ' + self.money(refund['amount']), '💳 Saldo atual: ' + self.money(self.saldo(row['user_id']))]
        elif state == 'canceled':
            lines.append('⏳ Devolução do crédito em verificação.')
        if row['error']:
            lines.append('⏳ Atualização em verificação. Os dados exibidos são os últimos confirmados.')
        actions = snapshot.get('actions') or {}
        revision = self.revision(row, snapshot)
        buttons = []
        if remaining != 0:
            for action, label in [('replace', '🔄 Trocar número'), ('cancel', '❌ Cancelar ativação'), ('finish', '✅ Finalizar ativação')]:
                if actions.get(action):
                    buttons.append((label, f"hs_{action}_{row['pedido_id']}_{revision}"))
        if state == 'finished':
            buttons.append(('🛒 Comprar outro número', 'hs_countries_0'))
        if page > 0:
            buttons.append(('⬅️ SMS anteriores', f"hs_codes_{row['pedido_id']}_{page-1}"))
        if page < pages - 1:
            buttons.append(('Próximos SMS ➡️', f"hs_codes_{row['pedido_id']}_{page+1}"))
        buttons.append(('⬅️ Meus números', 'hs_orders_0'))
        return '\n'.join(lines), buttons

    def render(self, pedido_id, adopt=None):
        with self.lock(pedido_id):
            with self.db() as conn:
                row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?', (pedido_id,)).fetchone()
                refund = conn.execute('SELECT * FROM hero_sms_refunds WHERE pedido_id=?', (pedido_id,)).fetchone()
            if not row:
                return
            snapshot = json.loads(row['snapshot'] or '{}')
            text, buttons = self.card(row, snapshot, refund)
            fingerprint = hashlib.sha256(json.dumps([text, buttons], ensure_ascii=False).encode()).hexdigest()
            message_id = adopt or row['message_id']
            if not adopt and row['fingerprint'] == fingerprint:
                return
            if message_id:
                try:
                    self.bot.edit_message_text(text, row['user_id'], message_id, reply_markup=self.markup(buttons))
                except Exception as error:
                    description = str(error).lower()
                    if 'message is not modified' not in description:
                        if not any(v in description for v in ("message can't be edited", 'message to edit not found', 'message_id_invalid', 'there is no text')):
                            raise
                        message_id = None
            if not message_id:
                message_id = self.bot.send_message(row['user_id'], text, reply_markup=self.markup(buttons)).message_id
            with self.db() as conn:
                conn.execute('UPDATE hero_sms_orders SET message_id=?,fingerprint=? WHERE pedido_id=?', (message_id, fingerprint, pedido_id))

    def show(self, call, text, buttons, fresh=False):
        if not fresh:
            try:
                self.bot.edit_message_text(text, call.message.chat.id, call.message.message_id, reply_markup=self.markup(buttons))
                return
            except Exception as e:
                if 'message is not modified' in str(e).lower():
                    return
                if not any(v in str(e).lower() for v in ("message can't be edited", 'message to edit not found', 'there is no text', 'message_id_invalid')):
                    raise
        self.bot.send_message(call.from_user.id, text, reply_markup=self.markup(buttons))

    def offer(self, call, product_id):
        if str(call.message.chat.id)!=str(call.from_user.id):
            return self.bot.send_message(call.from_user.id,'Abra WhatsApp SMS no privado do bot.',reply_markup=self.markup([('Abrir serviço','hs_menu')]))
        with self.db() as conn:
            product = conn.execute("SELECT * FROM produtos WHERE id=? AND fonte='herosms' AND ativo=1", (product_id,)).fetchone()
        if not product:
            return self.show(call, 'País indisponível.', [('Voltar', 'hs_countries_0')])
        valid, message = self.validate(product)
        if not valid:
            return self.show(call, message, [('Voltar', 'hs_countries_0')])
        token = uuid.uuid4().hex
        with self.db() as conn:
            conn.execute('INSERT INTO hero_sms_checkout(token,user_id,product_id,price,created_at) VALUES(?,?,?,?,?)', (token, call.from_user.id, product_id, product['preco'], time.time()))
        text = f"🛒 CONFIRMAR COMPRA\n\n📱 {product['nome']}\n" + ('🇧🇷 DDD aleatório\n' if str(product['api_service_id']) == '73' else '') + f"💰 Valor: {self.money(product['preco'])}\n💳 Seu saldo: {self.money(self.saldo(call.from_user.id))}"
        return self.show(call, text, [('Pagar com saldo', 'hs_saldo_' + token), ('Pagar com Pix', 'hs_pix_' + token), ('Voltar', 'hs_countries_0')])

    def checkout(self, call, token, method):
        with self.db() as conn:
            checkout = conn.execute('SELECT * FROM hero_sms_checkout WHERE token=? AND user_id=?', (token, call.from_user.id)).fetchone()
            product = conn.execute('SELECT * FROM produtos WHERE id=?', (checkout['product_id'],)).fetchone() if checkout else None
        if not checkout or not product:
            raise ValueError('Confirmação inválida')
        if checkout['pedido_id']:
            row = self.ensure_order(checkout['pedido_id'])
            with self.db() as conn:
                p = conn.execute('SELECT * FROM pedidos WHERE id=?', (checkout['pedido_id'],)).fetchone()
            if p['pago_em']:
                self.fulfill(p['id'])
            else:
                self.bot.send_message(call.from_user.id, f"⏳ Pedido #{p['id']} já criado. Use o Pix desse pedido ou aguarde sua conferência.")
            return p['id']
        valid, message = self.validate(product)
        if not valid:
            raise ValueError(message)
        if time.time() - checkout['created_at'] > 600 or cents(checkout['price']) != cents(product['preco']):
            raise ValueError('Oferta atualizada. Escolha o país novamente.')
        pc = self.pix_config()
        if method == 'pix' and pc['padrao'] not in pc['ativos']:
            raise ValueError('Gateway padrão indisponível.')
        conn = self.db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            checkout = conn.execute('SELECT * FROM hero_sms_checkout WHERE token=? AND user_id=?', (token, call.from_user.id)).fetchone()
            if checkout['pedido_id']:
                conn.rollback()
                return checkout['pedido_id']
            unresolved = conn.execute("SELECT h.pedido_id FROM hero_sms_orders h JOIN pedidos p ON p.id=h.pedido_id WHERE h.user_id=? AND p.pago_em IS NOT NULL AND h.state IN ('NEW','SUBMITTED','paid','purchasing','uncertain') LIMIT 1", (call.from_user.id,)).fetchone()
            if unresolved:
                raise ValueError('Pedido #' + str(unresolved['pedido_id']) + ' em verificação. Confira Meus números.')
            if method == 'saldo':
                debit = conn.execute('UPDATE usuarios SET saldo=ROUND(saldo-?,2) WHERE user_id=? AND saldo>=?', (product['preco'], call.from_user.id, product['preco'])).rowcount
                if debit != 1:
                    raise ValueError('Saldo insuficiente. Escolha Pix ou adicione saldo.')
            cur = conn.execute("INSERT INTO pedidos(user_id,produto_id,valor,tipo_pagamento,status,pago_em,gateway) VALUES(?,?,?,?,?,CASE WHEN ?='saldo' THEN CURRENT_TIMESTAMP ELSE NULL END,?)", (call.from_user.id, product['id'], product['preco'], method, 'pago' if method == 'saldo' else 'pendente', method, pc['padrao'] if method == 'pix' else ''))
            pedido_id = cur.lastrowid
            c = self.connection()
            conn.execute('INSERT INTO hero_sms_orders(pedido_id,external_id,user_id,country,source,central_url) VALUES(?,?,?,?,?,?)', (pedido_id, 'tg-' + self.cfg('hero_sms_instance', '') + '-' + str(pedido_id), call.from_user.id, str(product['api_service_id']), c['source'], c['url']))
            conn.execute('UPDATE hero_sms_checkout SET pedido_id=? WHERE token=?', (pedido_id, token))
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        if method == 'saldo':
            self.fulfill(pedido_id)
        else:
            self.start_pix(call, product, pedido_id, pc['padrao'])
        return pedido_id

    def callback(self, call):
        if str(call.message.chat.id) != str(call.from_user.id):
            return self.bot.answer_callback_query(call.id, 'Abra no privado do bot.', show_alert=True)
        self.bot.answer_callback_query(call.id)
        data = call.data
        try:
            if data == 'hs_menu':
                return self.show(call, '🔓 CENTRALUNLOCKER\n💬 CENTRAL WHATSAPP SMS\n\n💳 Seu saldo: ' + self.money(self.saldo(call.from_user.id)), [('🛒 Comprar número', 'hs_countries_0'), ('📦 Meus números e códigos', 'hs_orders_0'), ('Voltar', 'menu_loja')])
            if re.fullmatch(r'hs_countries_\d+', data):
                if not self.enabled():
                    raise ValueError('Números indisponíveis no momento.')
                response = self.sync_catalog()
                if not response.get('ok'):
                    raise ValueError('Não foi possível sincronizar países. Tente novamente.')
                with self.db() as conn:
                    products = conn.execute("SELECT p.*,h.name,h.stock FROM produtos p JOIN hero_sms_catalog h ON h.country=p.api_service_id WHERE p.fonte='herosms' AND p.ativo=1 AND h.present=1 AND h.stock>0 ORDER BY h.name").fetchall()
                pages = max(1, math.ceil(len(products) / 10)); page = min(int(data.split('_')[-1]), pages - 1)
                buttons = [(p['name'] + ' • ' + self.money(p['preco']), 'hs_buy_' + str(p['id'])) for p in products[page*10:page*10+10]]
                if page > 0: buttons.append(('Anterior', 'hs_countries_' + str(page-1)))
                if page < pages-1: buttons.append(('Próxima', 'hs_countries_' + str(page+1)))
                buttons.append(('Voltar', 'hs_menu'))
                return self.show(call, f'🌎 ESCOLHA O PAÍS ({page+1}/{pages})' + ('' if products else '\nNenhum país habilitado com estoque.'), buttons)
            if re.fullmatch(r'hs_buy_\d+', data):
                return self.offer(call, int(data.split('_')[-1]))
            if re.fullmatch(r'hs_(saldo|pix)_[a-f0-9]{32}', data):
                _, method, token = data.split('_'); return self.checkout(call, token, method)
            if re.fullmatch(r'hs_orders_\d+', data):
                with self.db() as conn:
                    rows = conn.execute('SELECT * FROM hero_sms_orders WHERE user_id=? ORDER BY pedido_id DESC', (call.from_user.id,)).fetchall()
                    tracked = conn.execute('SELECT pedido_id FROM hero_sms_orders WHERE user_id=? AND message_id=?', (call.from_user.id, call.message.message_id)).fetchone()
                pages = max(1, math.ceil(len(rows)/10)); page = min(int(data.split('_')[-1]), pages-1)
                buttons = [('Pedido #' + str(r['pedido_id']), 'hs_open_' + str(r['pedido_id'])) for r in rows[page*10:page*10+10]]
                if page > 0: buttons.append(('Anterior', 'hs_orders_' + str(page-1)))
                if page < pages-1: buttons.append(('Próxima', 'hs_orders_' + str(page+1)))
                buttons.append(('Voltar', 'hs_menu'))
                return self.show(call, f'📋 MEUS NÚMEROS ({page+1}/{pages})', buttons, fresh=bool(tracked))
            match = re.fullmatch(r'hs_(open|codes)_(\d+)(?:_(\d+))?', data)
            if match:
                action, pedido_id, page = match.group(1), int(match.group(2)), match.group(3)
                with self.db() as conn:
                    row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=? AND user_id=?', (pedido_id, call.from_user.id)).fetchone()
                    if not row: raise ValueError('Pedido não encontrado.')
                    conn.execute('UPDATE hero_sms_orders SET display_page=? WHERE pedido_id=?', (-1 if action == 'open' else int(page or 0), pedido_id))
                self.refresh(pedido_id)
                return self.render(pedido_id, adopt=call.message.message_id)
            match = re.fullmatch(r'hs_(replace|cancel|finish|confirmcancel|confirmfinish)_(\d+)_([a-f0-9]{8})', data)
            if match:
                action, pedido_id, revision = match.group(1), int(match.group(2)), match.group(3)
                with self.lock(pedido_id):
                    with self.db() as conn:
                        row = conn.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=? AND user_id=?', (pedido_id, call.from_user.id)).fetchone()
                    if not row: raise ValueError('Pedido não encontrado.')
                    snapshot = json.loads(row['snapshot'] or '{}')
                    if revision != self.revision(row, snapshot):
                        return self.render(pedido_id, adopt=call.message.message_id)
                    if action in ('cancel', 'finish'):
                        confirmation = 'confirm' + action
                        text = '❌ Confirmar cancelamento?\nO valor volta à carteira após confirmar o reembolso.' if action == 'cancel' else '✅ Finalizar ativação?\nSem devolução. Os códigos permanecem no histórico.'
                        return self.show(call, text, [('Confirmar', f'hs_{confirmation}_{pedido_id}_{revision}'), ('Voltar', f'hs_open_{pedido_id}')], fresh=True)
                    operation = action.replace('confirm', '')
                    request_id = f'act-{pedido_id}-{revision}-{operation}'
                    response = self.request('POST', 'orders/' + quote(row['external_id']) + '/actions', {**self.identity(row), 'action': operation, 'request_id': request_id})
                    if response.get('ok'):
                        self.apply_snapshot(pedido_id, response.get('order'))
                        if response['order'].get('action_state') != 'pending':
                            with self.db() as conn:
                                conn.execute('UPDATE hero_sms_orders SET action_generation=action_generation+1 WHERE pedido_id=?', (pedido_id,))
                    else: self.error(pedido_id, 'Operação em verificação; não repetir antes da conferência.')
                    self.render(pedido_id)
                    if call.message.message_id!=row['message_id']:
                        return self.render(pedido_id,adopt=call.message.message_id)
                    return
        except Exception as error:
            text = str(error) if isinstance(error, ValueError) else 'Operação em verificação. Confira Meus números antes de repetir.'
            self.bot.send_message(call.from_user.id, '⚠️ ' + text[:300])

    def worker_once(self):
        connection=self.connection()
        if not connection['ativo'] or not connection['url'] or not connection['key']:
            return
        if self.confirm_payment:
            with self.db() as conn:
                pending=conn.execute("SELECT p.id FROM pedidos p JOIN hero_sms_orders h ON h.pedido_id=p.id WHERE p.pago_em IS NULL AND p.status='pendente' AND p.pixgo_id IS NOT NULL AND p.pixgo_id!='' ORDER BY p.id LIMIT 10").fetchall()
            for payment in pending:
                self.confirm_payment(payment['id'])
        if not os.getenv('PIXGO_MIRROR_URL') and self.enabled() and time.time() - float(self.cfg('hero_sms_last_sync', '0') or 0) > 120:
            self.sync_catalog()
        with self.db() as conn:
            rows = conn.execute("SELECT h.*,p.pago_em,p.status AS local_status FROM hero_sms_orders h JOIN pedidos p ON p.id=h.pedido_id WHERE p.pago_em IS NOT NULL AND (h.state!='finished' AND NOT (h.state='canceled' AND h.refund_acked=1) OR EXISTS(SELECT 1 FROM hero_sms_refunds r WHERE r.pedido_id=h.pedido_id) AND h.refund_acked=0) ORDER BY h.last_poll,h.pedido_id LIMIT 50").fetchall()
        for row in rows:
            try:
                self.fulfill(row['pedido_id']) if not row['submitted'] else self.refresh(row['pedido_id'])
            except Exception:
                self.error(row['pedido_id'], 'Conferência temporariamente indisponível.')

    def worker(self):
        while True:
            try: self.worker_once()
            except Exception: pass
            time.sleep(20)


def verify_payment_record(pedido, query):
    """A webhook is only a hint; check the authenticated payment resource."""
    if not pedido['pixgo_id']:
        return False
    gateway = pedido['gateway'] or 'pixgo'
    status, raw = query(str(pedido['pixgo_id']), gateway)
    if status != 'completed' or not isinstance(raw, dict):
        return False
    body = raw.get('data', raw)
    if not isinstance(body, dict):
        return False
    payment_id = body.get('payment_id') or body.get('id')
    amount = body.get('transaction_amount') if gateway == 'mercadopago' else body.get('amount')
    if str(payment_id) != str(pedido['pixgo_id']) or amount is None:
        return False
    try:
        return cents(amount) == cents(pedido['valor']) and cents(amount) > 0
    except Exception:
        return False

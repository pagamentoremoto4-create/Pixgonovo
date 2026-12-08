"""Durable, privacy-preserving purchase notices. No financial writes."""
import html
import re
import threading
import time


def masked_name(name):
    words = re.findall(r"[^\W\d_]+", str(name or ""), re.UNICODE)[:2]
    return " ".join(w[:2] + "***" for w in words) or "Cliente***"


class SalesNotices:
    def __init__(self, db, cfg, bot, types, clock=time.time):
        self.db, self.cfg, self.bot, self.types, self.clock = db, cfg, bot, types, clock
        self.guard = threading.RLock()
        self.username = None
        with self.db() as conn:
            conn.execute("""CREATE TABLE IF NOT EXISTS sales_notice_outbox(
              pedido_id INTEGER PRIMARY KEY,destination TEXT NOT NULL,
              state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,
              next_retry REAL NOT NULL DEFAULT 0,message_id INTEGER,error TEXT,
              created_at TEXT DEFAULT CURRENT_TIMESTAMP,sent_at TEXT)""")
            conn.execute("INSERT OR IGNORE INTO configs(chave,valor) SELECT 'sales_notice_start_order',CAST(COALESCE(MAX(id),0) AS TEXT) FROM pedidos")
            conn.execute("INSERT OR IGNORE INTO configs(chave,valor) VALUES('sales_notice_enabled','1')")
            # A crash may happen after Telegram accepted a message: never replay it blindly.
            conn.execute("UPDATE sales_notice_outbox SET state='uncertain',error='Envio interrompido: conferir destino antes de repetir.' WHERE state='sending'")

    def allowed(self, row):
        if not row or row['status'] != 'entregue' or not row['produto_id'] or not row['pago_em']:
            return False
        return str(row['tipo_pagamento'] or '').lower() not in ('deposito', 'recarga')

    def queue(self, pedido_id):
        destination = str(self.cfg('canal_vendas_id', '') or '').strip()
        if not destination or self.cfg('sales_notice_enabled', '1') != '1':
            return False
        if int(pedido_id) <= int(self.cfg('sales_notice_start_order', '0') or 0):
            return False
        with self.db() as conn:
            row = conn.execute('SELECT * FROM pedidos WHERE id=?', (int(pedido_id),)).fetchone()
            if not self.allowed(row):
                return False
            conn.execute('INSERT OR IGNORE INTO sales_notice_outbox(pedido_id,destination) VALUES(?,?)', (int(pedido_id), destination))
        return True

    def content(self, pedido_id):
        with self.db() as conn:
            row = conn.execute("""SELECT p.*,pr.nome AS product_name,u.nome AS customer_name
              FROM pedidos p LEFT JOIN produtos pr ON pr.id=p.produto_id
              LEFT JOIN usuarios u ON u.user_id=p.user_id WHERE p.id=?""", (pedido_id,)).fetchone()
        if not self.allowed(row):
            return None
        if self.username is None:
            me = self.bot.get_me()
            value = str(getattr(me, 'username', '') or '')
            if not re.fullmatch(r'[A-Za-z0-9_]{5,32}', value):
                raise ValueError('BOT_USERNAME_UNAVAILABLE')
            self.username = value
        product = html.escape(str(row['product_name'] or 'Produto')[:180])
        customer = html.escape(masked_name(row['customer_name']))
        text = f'🔓 <b>CENTRALUNLOCKER</b>\n✅ Compra realizada\n\n📦 {product}\n👤 {customer}'
        markup = self.types.InlineKeyboardMarkup()
        markup.add(self.types.InlineKeyboardButton('🛒 Comprar também', url=f'https://t.me/{self.username}?start=produto_{row["produto_id"]}'))
        return text, markup

    def drain(self, limit=10):
        if self.cfg('sales_notice_enabled', '1') != '1':
            return
        # One sender per process, plus an atomic database claim for every event.
        with self.guard:
            with self.db() as conn:
                ids = [r[0] for r in conn.execute("SELECT pedido_id FROM sales_notice_outbox WHERE state='pending' AND next_retry<=? ORDER BY pedido_id LIMIT ?", (self.clock(), min(10, limit)))]
            for pedido_id in ids:
                with self.db() as conn:
                    conn.execute('BEGIN IMMEDIATE')
                    changed = conn.execute("UPDATE sales_notice_outbox SET state='sending',attempts=attempts+1 WHERE pedido_id=? AND state='pending' AND next_retry<=?", (pedido_id,self.clock())).rowcount
                    item = conn.execute('SELECT destination FROM sales_notice_outbox WHERE pedido_id=?', (pedido_id,)).fetchone()
                if not changed:
                    continue
                sent = False
                try:
                    content = self.content(pedido_id)
                    if not content:
                        with self.db() as conn:
                            conn.execute("UPDATE sales_notice_outbox SET state='suppressed' WHERE pedido_id=?", (pedido_id,))
                        continue
                    # A queue item is pinned to the destination configured when it was created.
                    msg = self.bot.send_message(item['destination'], content[0],parse_mode='HTML',reply_markup=content[1],disable_web_page_preview=True)
                    sent = True
                    with self.db() as conn:
                        conn.execute("UPDATE sales_notice_outbox SET state='sent',message_id=?,sent_at=CURRENT_TIMESTAMP,error=NULL WHERE pedido_id=?",(getattr(msg,'message_id',None),pedido_id))
                except Exception as exc:
                    code = getattr(exc, 'error_code', None)
                    if code == 429 and not sent:
                        params = (getattr(exc,'result_json',None) or {}).get('parameters',{})
                        delay = max(30,min(3600,int(params.get('retry_after',60))))
                        state, retry = 'pending', self.clock()+delay
                    elif code in (400,401,403,404) and not sent:
                        state, retry = 'failed', 0
                    else:
                        state, retry = 'uncertain', 0
                    with self.db() as conn:
                        conn.execute('UPDATE sales_notice_outbox SET state=?,next_retry=?,error=? WHERE pedido_id=?',(state,retry,('Telegram '+str(code)) if code else 'Conferir destino: resultado de envio incerto.',pedido_id))
                    print('SALES_NOTICE:',pedido_id,state,'code='+str(code or 'UNKNOWN'))

    def worker(self):
        while True:
            try:
                self.drain()
            except Exception as exc:
                print('SALES_NOTICE_WORKER:',type(exc).__name__)
            time.sleep(10)

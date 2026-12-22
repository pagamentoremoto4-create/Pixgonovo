# -*- coding: utf-8 -*-
"""
Bot Loja Digital - Telegram + PixGo + Painel Web
Produtos flexíveis: eSIM, IPTV, Gift Card, Serviços e outros.
Entrega automática por estoque ou entrega manual pelo admin.
Preparado para Render Persistent Disk em /data.
"""
import os
import json
import sqlite3
import uuid
import base64
import hashlib
import re
import unicodedata
import html
import threading
import requests
import time
import shutil
from io import BytesIO
from datetime import datetime
from functools import wraps
from flask import Flask, request, jsonify, render_template_string, redirect, send_file
import telebot
from telebot import types

# =========================
# CONFIGURAÇÕES
# =========================
APP_RELEASE = "26.0-CAMPANHAS-CATEGORIAS"
BOT_TOKEN = os.getenv("BOT_TOKEN", "")
PIXGO_API_KEY = os.getenv("PIXGO_API_KEY", "")
BASE_URL = os.getenv("BASE_URL", "").rstrip("/")
ADMIN_ID = int(os.getenv("ADMIN_ID", "0"))
SUPORTE_TELEGRAM = os.getenv("SUPORTE_TELEGRAM", "alinesantos3360").replace("@", "")
ADMIN_PANEL_PASSWORD = os.getenv("ADMIN_PANEL_PASSWORD", "123456")
BACKUP_INTERVAL_HOURS = int(os.getenv("BACKUP_INTERVAL_HOURS", "6"))
PIXGO_URL = os.getenv("PIXGO_URL", "https://pixgo.org/api/v1/payment/create")
MERCADO_PAGO_ACCESS_TOKEN = os.getenv("MERCADO_PAGO_ACCESS_TOKEN", "").strip().replace("Bearer ", "")
MERCADO_PAGO_API = "https://api.mercadopago.com"

# Se o Disk do Render estiver montado em /data, tudo fica salvo nele.
DATA_DIR = os.getenv("DATA_DIR", "/data" if os.path.isdir("/data") else ".")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
DB = os.path.join(DATA_DIR, "database.db")
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(BACKUP_DIR, exist_ok=True)

bot = telebot.TeleBot(BOT_TOKEN, parse_mode=None, use_class_middlewares=bool(os.getenv("PIXGO_MIRROR_URL")))
app = Flask(__name__)
hero_sms = None

usuarios_deposito = {}
entrega_manual = {}          # admin_id -> pedido_id
add_estoque_state = {}       # admin_id -> {'produto_id': id, 'adicionados': n, 'duplicados': n}
estoque_album_timer = {}      # admin_id -> Timer para resumir álbuns
banner_state = {}            # admin_id -> chave do banner
animacao_state = {}          # admin_id -> chave da animação
broadcast_foto_state = {}    # admin_id -> legenda para broadcast com foto
broadcast_texto_state = set() # admins aguardando texto de aviso
broadcast_legenda_state = set() # admins aguardando legenda antes da foto
senha_painel_state = {}
edit_categoria_state = {}
edit_produto_state = {}       # admin_id -> {'produto_id': id, 'campo': campo}
novo_produto_state = {}       # admin_id -> fluxo de criação de produto
nova_categoria_state = set()  # admins aguardando nome da categoria
capturar_emoji_categoria_state = {}  # admin_id -> categoria_id
capturar_emoji_botao_state = {}      # admin_id -> chave btn_icon_*
produto_foto_state = {}       # admin_id -> produto_id aguardando foto de catálogo
admin_saldo_state = {}          # admin_id -> fluxo de ajuste manual de saldo

# =========================
# BANCO
# =========================
def db():
    conn = sqlite3.connect(DB, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


# ============================================================
# ESTOQUE eSIM COMPARTILHADO — configuração via painel web.
# Pix Go é o estoque central. Demais produtos continuam locais.
# ============================================================
def shared_esim_config():
    return {
        'ativo': cfg('shared_esim_ativo', '0') == '1',
        'url': cfg('shared_esim_api_url', '').strip().rstrip('/'),
        'key': cfg('shared_esim_api_key', '').strip(),
        'source': cfg('shared_esim_source', 'TELEGRAMESIM').strip() or 'TELEGRAMESIM'
    }


def shared_esim_ativo():
    c = shared_esim_config()
    return bool(c['ativo'] and c['url'] and c['key'])


def produto_eh_esim(produto):
    if not produto:
        return False
    return 'ESIM' in str(produto['categoria'] or '').upper()


def produto_usa_esim_central(produto):
    if not produto:
        return False
    fonte = (produto['fonte'] if 'fonte' in produto.keys() else 'auto') or 'auto'
    return fonte == 'shared' or (fonte == 'auto' and produto_eh_esim(produto) and bool(shared_esim_config()['url'] and shared_esim_config()['key']))


def entrega_efetiva(produto):
    if produto and 'fonte' in produto.keys() and produto['fonte']=='herosms': return 'automatico'
    return 'automatico' if produto_usa_esim_central(produto) else produto['entrega_tipo']


def validar_esim_central_antes_pagamento(produto, ddd):
    """Bloqueia PIX e saldo antes de cobrar quando o DDD não está confirmado."""
    if produto and 'fonte' in produto.keys() and produto['fonte']=='herosms': return hero_sms.validate(produto)
    if not produto_usa_esim_central(produto):
        return True, ''
    if not shared_esim_ativo():
        return False, '⚠️ Estoque central indisponível. Aguarde a conexão voltar.'
    if not (re.fullmatch(r'\d{2}', str(ddd or '')) or ddd == 'ALEATORIO'):
        return False, '📍 Escolha um DDD ou a opção ALEATÓRIO antes de pagar.'
    if ddd == 'ALEATORIO':
        opcoes = shared_esim_request('GET', 'ddds', params={'plan': shared_esim_plan_for(produto)}) or {}
        if not opcoes.get('ok'):
            return False, '⚠️ Não foi possível validar o estoque central. Tente novamente.'
        if int(opcoes.get('random_available') or 0) <= 0:
            return False, '❌ Não há eSIM ALEATÓRIO disponível no Central.'
        return True, ''
    data = shared_esim_request('GET', 'stock', params={'plan': shared_esim_plan_for(produto), 'ddd': ddd}) or {}
    if not data.get('ok'):
        return False, '⚠️ Não foi possível validar o estoque central. Tente novamente.'
    if int(data.get('available') or 0) <= 0:
        return False, '❌ Este plano/DDD está sem estoque no Central. Escolha outro.'
    return True, ''


def estado_esim_compartilhado(pedido_id, estado, erro='', token=None, retry_em=0):
    conn = db()
    conn.execute("""INSERT INTO shared_esim_entregas (pedido_id, estado, erro, token, retry_em, atualizado_em)
        VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(pedido_id) DO UPDATE SET estado=excluded.estado, erro=excluded.erro,
        token=COALESCE(excluded.token, shared_esim_entregas.token),
        retry_em=excluded.retry_em, atualizado_em=CURRENT_TIMESTAMP""",
        (pedido_id, estado, str(erro or '')[:400], token, int(retry_em)))
    conn.commit(); conn.close()


def falha_esim_compartilhado(pedido_id, user_id, motivo, seguro_retry=False, avisar=True):
    """Erro ambíguo nunca é repetido automaticamente (pode já ter reservado)."""
    estado_esim_compartilhado(pedido_id, 'RETRY' if seguro_retry else 'REVISAR', motivo,
                             retry_em=int(time.time()) + 90 if seguro_retry else 0)
    conn=db()
    conn.execute("UPDATE pedidos SET status='aguardando_envio', pago_em=COALESCE(pago_em,CURRENT_TIMESTAMP), observacao=? WHERE id=? AND status!='entregue'",
                 ('eSIM Central: ' + str(motivo)[:180], pedido_id))
    conn.commit(); conn.close()
    print(f'SHARED ESIM PEDIDO #{pedido_id}: {motivo} | retry_seguro={seguro_retry}')
    if avisar:
        try: bot.send_message(user_id, f'⏳ Pagamento do pedido #{pedido_id} confirmado. A entrega do eSIM está em verificação; não pague novamente.')
        except Exception: pass
        try: avisar_admin_pedido(pedido_id, motivo=motivo, retry_seguro=seguro_retry)
        except Exception as e: print('AVISO ADMIN SHARED:', e)
    return False


def shared_esim_plan_for(produto):
    if not produto:
        return ''
    mapped = cfg(f"shared_esim_plan_{produto['id']}", '').strip()
    return mapped or str(produto['nome'] or '').strip()


def shared_esim_request(method, endpoint, payload=None, params=None, timeout=12, allow_disabled=False):
    c = shared_esim_config()
    if not c['url'] or not c['key'] or (not c['ativo'] and not allow_disabled):
        return None
    url = f"{c['url']}/api/shared-esim/{endpoint.lstrip('/')}"
    headers = {'X-Shared-Esim-Key': c['key']}
    try:
        r = requests.request(method, url, headers=headers, json=payload, params=params, timeout=timeout)
        data = r.json() if r.content else {}
        if r.status_code >= 400:
            print('SHARED ESIM ERRO:', r.status_code, data)
            return {'ok': False, 'status_code': r.status_code, **(data if isinstance(data, dict) else {})}
        return data if isinstance(data, dict) else {'ok': False}
    except Exception as e:
        print('SHARED ESIM INDISPONIVEL:', e)
        return {'ok': False, 'error': str(e)}


# GGSOMA CENTRALIZADA NO PIXGONOVO.
# Este bot nunca armazena a chave GGSOMA: usa a mesma URL/chave da conexão de estoque compartilhado.
def ggsoma_ativo():
    return shared_esim_ativo()

def ggsoma_request(method, endpoint, payload=None, timeout=30):
    c=shared_esim_config()
    if not c['url'] or not c['key']: return {'ok':False,'error':'CENTRAL_NOT_CONFIGURED'}
    try:
        url=f"{c['url']}/api/shared-ggsoma/{endpoint.lstrip('/')}"
        r=requests.request(method,url,headers={'x-shared-esim-key':c['key'],'Content-Type':'application/json'},json=payload,timeout=timeout,allow_redirects=False)
        data=r.json() if r.content else {}
        if r.status_code >= 400 or data.get('ok') is False:
            return {'ok':False,'error':data.get('error') or f'HTTP_{r.status_code}','status_code':r.status_code,'raw':data}
        return data
    except Exception as e:
        print('GGSOMA CENTRAL INDISPONIVEL:',e); return {'ok':False,'error':'TEMPORARY'}

def ggsoma_preco_central(item):
    value = float(item.get('central_price') or 0)
    if not 26 <= value < 100000000:
        raise ValueError('Sincronize o preço do produto no Pixgonovo.')
    return value

def ggsoma_sync_catalogo():
    data=ggsoma_request('GET','catalog')
    if not data.get('ok'): return data
    produtos=data.get('products') or []
    for item in produtos:
        if item.get('slug') and item.get('enabled'):
            ggsoma_preco_central(item)
    conn=db(); cur=conn.cursor(); cur.execute("UPDATE ggsoma_catalogo SET presente=0")
    for x in produtos:
        if not x.get('slug'): continue
        st=x.get('stock') or {}; count=int(st.get('count') or (1 if st.get('inStock') else 0))
        cur.execute("""INSERT INTO ggsoma_catalogo(slug,nome,json,custo,estoque,presente,sincronizado_em)
          VALUES(?,?,?,?,?,1,CURRENT_TIMESTAMP) ON CONFLICT(slug) DO UPDATE SET nome=excluded.nome,json=excluded.json,custo=excluded.custo,estoque=excluded.estoque,presente=1,sincronizado_em=CURRENT_TIMESTAMP""",
          (x['slug'],x.get('name') or x['slug'],json.dumps(x,ensure_ascii=False),float(x.get('cost') or 0),count))
        if x.get('enabled'):
            cur.execute("UPDATE produtos SET api_cost=?,preco=? WHERE fonte='ggsoma' AND api_service_id=?", (float(x.get('cost') or 0),ggsoma_preco_central(x),x['slug']))
    conn.commit(); conn.close(); set_cfg('ggsoma_sync',datetime.now().isoformat(timespec='seconds'))
    return {'ok':True,'count':len(produtos)}

def ggsoma_estoque(produto):
    if not produto or not produto['api_service_id']: return 0
    conn=db(); r=conn.execute("SELECT estoque,presente FROM ggsoma_catalogo WHERE slug=?",(produto['api_service_id'],)).fetchone(); conn.close()
    return int(r['estoque'] or 0) if r and r['presente'] else 0

def ggsoma_criar_execucao(pedido_id):
    conn=db(); p=conn.execute("SELECT pe.*,pr.api_service_id FROM pedidos pe JOIN produtos pr ON pr.id=pe.produto_id WHERE pe.id=?",(pedido_id,)).fetchone()
    if not p: conn.close(); return False
    ext=f"tg-{pedido_id}-{uuid.uuid4().hex[:12]}"
    conn.execute("INSERT OR IGNORE INTO ggsoma_pedidos(pedido_id,external_id) VALUES(?,?)",(pedido_id,ext)); conn.commit(); conn.close()
    return ggsoma_processar_pedido(pedido_id)

def _ggsoma_entrega(resp):
    itens=resp.get('lines') if isinstance(resp.get('lines'),list) else [resp.get('delivery')]
    out=[]
    for x in itens:
        if not x: continue
        if isinstance(x,str): out.append(x); continue
        principal=x.get('link') or x.get('code') or x.get('content') or ''
        inst=x.get('instructions') or ''
        out.append('\n\n'.join(v for v in (principal,inst) if v))
    return '\n\n'.join(v for v in out if v)

def ggsoma_processar_pedido(pedido_id):
    conn=db(); row=conn.execute("""SELECT g.*,pe.user_id,pe.produto_id,pe.valor,pe.status,pr.nome,pr.api_service_id
      FROM ggsoma_pedidos g JOIN pedidos pe ON pe.id=g.pedido_id JOIN produtos pr ON pr.id=pe.produto_id WHERE g.pedido_id=?""",(pedido_id,)).fetchone(); conn.close()
    if not row or row['estado']=='COMPLETED': return True
    # A compra é executada pelo Pixgonovo central, que possui a única credencial GGSOMA.
    resp=ggsoma_request('POST','order',{'slug':row['api_service_id'],'external_order_id':row['external_id']})
    if not resp.get('ok'):
        err=resp.get('error','TEMPORARY')
        definitiva=err in ('OUT_OF_STOCK','INSUFFICIENT_BALANCE','PRODUCT_NOT_FOUND','PRODUCT_NOT_ALLOWED','PRODUCT_UNAVAILABLE','UNSUPPORTED_DELIVERY_TYPE','INVALID_QUANTITY','VALIDATION_ERROR','GGSOMA_DISABLED')
        return _ggsoma_falha_ou_retry(row,err,definitiva)
    entrega=resp.get('delivery') or ''
    if resp.get('status')!='COMPLETED' or not entrega: return _ggsoma_falha_ou_retry(row,'UNRESOLVED')
    conn=db(); conn.execute("UPDATE ggsoma_pedidos SET estado='COMPLETED',order_code=?,entrega=?,erro='' WHERE pedido_id=?",(resp.get('orderCode',''),entrega,pedido_id)); conn.execute("UPDATE pedidos SET status='entregue',entregue_em=CURRENT_TIMESTAMP,pago_em=COALESCE(pago_em,CURRENT_TIMESTAMP) WHERE id=?",(pedido_id,)); conn.commit(); conn.close()
    try: bot.send_message(row['user_id'],f"✅ *Produto entregue!*\n\n📦 *{row['nome']}*\n🆔 Pedido #{pedido_id}\n\n{entrega}",parse_mode='Markdown')
    except Exception as e: print('GGSOMA ENTREGA TELEGRAM:',e)
    publicar_venda(pedido_id)
    try: bot.send_message(ADMIN_ID,f"✅ GGSOMA pedido #{pedido_id} entregue automaticamente.\n📦 {row['nome']}")
    except Exception: pass
    return True

def _ggsoma_falha_ou_retry(row,erro,definitiva=False):
    conn=db()
    if definitiva:
        # Estorna somente uma vez se a venda foi paga.
        pe=conn.execute("SELECT status,user_id,valor FROM pedidos WHERE id=?",(row['pedido_id'],)).fetchone()
        if pe and pe['status']!='cancelado':
            conn.execute("UPDATE usuarios SET saldo=ROUND(saldo+?,2) WHERE user_id=?",(pe['valor'],pe['user_id']))
            conn.execute("UPDATE pedidos SET status='cancelado',observacao=? WHERE id=?",('GGSOMA: '+erro,row['pedido_id']))
        conn.execute("UPDATE ggsoma_pedidos SET estado='FAILED',erro=? WHERE pedido_id=?",(erro,row['pedido_id']))
    else:
        conn.execute("UPDATE ggsoma_pedidos SET estado='RETRY',erro=?,tentativas=tentativas+1,proxima_tentativa=? WHERE pedido_id=?",(erro,int(time.time())+60,row['pedido_id']))
    conn.commit(); conn.close()
    if definitiva:
        try: bot.send_message(row['user_id'],f"⚠️ Pedido #{row['pedido_id']} não pôde ser concluído ({erro}). O valor foi devolvido à sua carteira.")
        except Exception: pass
    return False

def qtd_estoque_para_produto(produto):
    if not produto:
        return 0
    fonte=(produto['fonte'] if 'fonte' in produto.keys() else 'auto') or 'auto'
    if fonte == 'herosms': return hero_sms.stock(produto) if hero_sms else 0
    if fonte == 'ggsoma':
        return ggsoma_estoque(produto)
    if produto_usa_esim_central(produto):
        data = shared_esim_request('GET', 'stock', params={'plan': shared_esim_plan_for(produto)}) or {}
        return int(data.get('available') or 0) if data.get('ok') else 0
    conn = db()
    try:
        row = conn.execute("SELECT COUNT(*) c FROM estoque WHERE produto_id=? AND status='disponivel'", (produto['id'],)).fetchone()
        return int(row['c'] or 0)
    finally:
        conn.close()


def status_estoque_campanha(produto):
    """Retorna quantidade confirmada ou None quando a fonte compartilhada está indisponível.

    None é proposital: falha/timeout/restart nunca deve ser interpretado como estoque zero.
    """
    if not produto:
        return 0
    fonte=(produto['fonte'] if 'fonte' in produto.keys() else 'auto') or 'auto'
    if fonte == 'herosms': return hero_sms.stock(produto) if hero_sms else None
    if fonte == 'ggsoma':
        # Catálogo sincronizado: estoque confirmado. Falha de sync não vira zero durante boot.
        conn=db(); r=conn.execute("SELECT estoque,presente FROM ggsoma_catalogo WHERE slug=?",(produto['api_service_id'],)).fetchone(); conn.close()
        return int(r['estoque'] or 0) if r and r['presente'] else None
    if produto_usa_esim_central(produto):
        data = shared_esim_request('GET', 'stock', params={'plan': shared_esim_plan_for(produto)})
        if not isinstance(data, dict) or not data.get('ok'):
            return None
        try:
            return max(0, int(data.get('available') or 0))
        except Exception:
            return None
    conn = db()
    try:
        row = conn.execute("SELECT COUNT(*) c FROM estoque WHERE produto_id=? AND status='disponivel'", (produto['id'],)).fetchone()
        return int(row['c'] or 0)
    finally:
        conn.close()


def ddds_esim_compartilhado(produto):
    data = shared_esim_request('GET', 'ddds', params={'plan': shared_esim_plan_for(produto)}) or {}
    return data.get('ddds') or [] if data.get('ok') else []

def reservar_esim_compartilhado(produto, pedido):
    c = shared_esim_config()
    return shared_esim_request('POST', 'reserve', payload={
        'plan': shared_esim_plan_for(produto),
        'ddd': '' if pedido['selected_ddd'] == 'ALEATORIO' else ((pedido['selected_ddd'] if 'selected_ddd' in pedido.keys() else '') or ''),
        'source': c['source'],
        'order_id': str(pedido['id']),
        'customer': str(pedido['user_id'])
    })


def confirmar_esim_compartilhado(token, pedido_id):
    return shared_esim_request('POST', 'confirm', payload={'token': token, 'order_id': str(pedido_id)})


def liberar_esim_compartilhado(token):
    if token:
        return shared_esim_request('POST', 'release', payload={'token': token})
    return None

def tabela_existe(cur, nome):
    return cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (nome,)).fetchone() is not None

def colunas_tabela(cur, tabela):
    return [c[1] for c in cur.execute(f"PRAGMA table_info({tabela})").fetchall()]

def add_coluna(cur, tabela, coluna_sql):
    nome_coluna = coluna_sql.strip().split()[0]
    if nome_coluna not in colunas_tabela(cur, tabela):
        cur.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna_sql}")

def chave_categoria(nome):
    return ' '.join(unicodedata.normalize('NFC', nome or '').split()).upper()

def corrigir_categorias_duplicadas(conn):
    """Unifica nomes equivalentes, preservando produtos e configurações úteis."""
    grupos = {}
    for c in conn.execute("SELECT * FROM categorias ORDER BY id").fetchall():
        grupos.setdefault(chave_categoria(c['nome']), []).append(c)
    duplicados = [grupo for grupo in grupos.values() if len(grupo) > 1]
    if duplicados:
        # Snapshot consistente antes de remover apenas os registros repetidos.
        caminho = os.path.join(BACKUP_DIR, f"antes_categorias_{time.time_ns()}.db")
        with sqlite3.connect(caminho) as copia:
            conn.backup(copia)
    with conn:
        for chave, grupo in grupos.items():
            principal = grupo[0]
            nome = ' '.join(unicodedata.normalize('NFC', principal['nome']).split())
            for extra in grupo[1:]:
                for campo in ('icon_custom_emoji_id', 'animacao_file_id'):
                    if not principal[campo] and extra[campo]:
                        conn.execute(f"UPDATE categorias SET {campo}=? WHERE id=? AND COALESCE({campo},'')=''",
                                     (extra[campo], principal['id']))
                conn.execute("DELETE FROM categorias WHERE id=?", (extra['id'],))
            conn.execute("UPDATE categorias SET nome=? WHERE id=?", (nome, principal['id']))
            for p in conn.execute("SELECT id,categoria FROM produtos").fetchall():
                if chave_categoria(p['categoria']) == chave and p['categoria'] != nome:
                    conn.execute("UPDATE produtos SET categoria=? WHERE id=?", (nome, p['id']))
        # Bancos antigos nem sempre têm a restrição UNIQUE da tabela atual.
        # Protege todas as formas de cadastro, inclusive a inicialização.
        expr = "TRIM(REPLACE(REPLACE(REPLACE(nome,CHAR(9),' '),CHAR(10),' '),CHAR(13),' '))"
        for _ in range(8):
            expr = f"REPLACE({expr},'  ',' ')"
        conn.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS categorias_nome_unico ON categorias(UPPER({expr}))")

def init_db():
    conn = db()
    cur = conn.cursor()
    cur.execute("""
    CREATE TABLE IF NOT EXISTS usuarios (
        user_id INTEGER PRIMARY KEY,
        saldo REAL DEFAULT 0,
        pix_documento TEXT DEFAULT '',
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)
    try:
        cur.execute("ALTER TABLE usuarios ADD COLUMN pix_documento TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    cur.execute("""
    CREATE TABLE IF NOT EXISTS produtos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        categoria TEXT DEFAULT 'Outros',
        descricao TEXT DEFAULT '',
        preco REAL NOT NULL DEFAULT 0,
        validade TEXT DEFAULT '',
        entrega_tipo TEXT DEFAULT 'manual', -- automatico ou manual
        ativo INTEGER DEFAULT 1,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS estoque (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        produto_id INTEGER NOT NULL,
        conteudo TEXT NOT NULL,
        tipo_conteudo TEXT DEFAULT 'texto', -- texto, qrcode_file_id
        status TEXT DEFAULT 'disponivel', -- disponivel, usado, cancelado
        pedido_id INTEGER,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        usado_em TEXT
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS pedidos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        produto_id INTEGER,
        estoque_id INTEGER,
        valor REAL DEFAULT 0,
        tipo_pagamento TEXT,
        pixgo_id TEXT,
        status TEXT DEFAULT 'pendente', -- pendente, aguardando_envio, entregue, cancelado, pago
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        pago_em TEXT,
        entregue_em TEXT,
        observacao TEXT DEFAULT ''
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS recargas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        pedido_id INTEGER,
        valor_pago REAL DEFAULT 0,
        bonus REAL DEFAULT 0,
        valor_creditado REAL DEFAULT 0,
        tipo TEXT DEFAULT 'pix',
        status TEXT DEFAULT 'pago',
        observacao TEXT DEFAULT '',
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS configs (
        chave TEXT PRIMARY KEY,
        valor TEXT
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS categorias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT UNIQUE NOT NULL,
        ativo INTEGER DEFAULT 1,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS produtos_excluidos (
        produto_id INTEGER PRIMARY KEY,
        nome TEXT DEFAULT '',
        excluido_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS mensagens_salvas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        titulo TEXT DEFAULT '',
        texto TEXT DEFAULT '',
        foto TEXT DEFAULT '',
        tipo TEXT DEFAULT 'texto',
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
        enviado_em TEXT
    )
    """)
    cur.execute("""
    CREATE TABLE IF NOT EXISTS campanhas_anuncio (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        produto_id INTEGER UNIQUE NOT NULL,
        ativo INTEGER DEFAULT 1,
        intervalo_horas REAL DEFAULT 2,
        proximo_envio TEXT,
        ultimo_envio TEXT,
        enviados INTEGER DEFAULT 0,
        destino_clientes INTEGER DEFAULT 0,
        destino_grupo INTEGER DEFAULT 1,
        variar_texto INTEGER DEFAULT 1,
        parar_sem_estoque INTEGER DEFAULT 1,
        criado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # =========================
    # MIGRAÇÃO AUTOMÁTICA
    # Compatível com seu backup antigo: usuarios, planos e pedidos.
    # Não apaga nada; só cria colunas/tabelas que faltam e copia planos antigos para produtos.
    # =========================
    add_coluna(cur, "usuarios", "criado_em TEXT")
    add_coluna(cur, "usuarios", "nome TEXT DEFAULT ''")
    add_coluna(cur, "usuarios", "username TEXT DEFAULT ''")
    add_coluna(cur, "produtos", "foto_file_id TEXT DEFAULT ''")
    # Fonte do produto: auto (compatibilidade), manual, shared ou ggsoma.
    add_coluna(cur, "produtos", "fonte TEXT DEFAULT 'auto'")
    add_coluna(cur, "produtos", "api_service_id TEXT DEFAULT ''")
    add_coluna(cur, "produtos", "api_cost REAL DEFAULT 0")
    add_coluna(cur, "categorias", "emoji TEXT DEFAULT '📦'")
    add_coluna(cur, "categorias", "ordem INTEGER DEFAULT 0")
    add_coluna(cur, "categorias", "icon_custom_emoji_id TEXT DEFAULT ''")
    add_coluna(cur, "categorias", "estilo TEXT DEFAULT 'primary'")
    add_coluna(cur, "categorias", "animacao_file_id TEXT DEFAULT ''")
    cur.execute("""CREATE TABLE IF NOT EXISTS ggsoma_catalogo (
        slug TEXT PRIMARY KEY, nome TEXT NOT NULL, json TEXT NOT NULL,
        custo REAL DEFAULT 0, estoque INTEGER DEFAULT 0, presente INTEGER DEFAULT 1,
        sincronizado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )""")
    cur.execute("""CREATE TABLE IF NOT EXISTS shared_esim_entregas (
        pedido_id INTEGER PRIMARY KEY,
        estado TEXT NOT NULL DEFAULT 'REVISAR',
        token TEXT DEFAULT '',
        erro TEXT DEFAULT '',
        retry_em INTEGER DEFAULT 0,
        atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP
    )""")
    # Normaliza registros antigos que tinham fonte compartilhada + entrega manual.
    cur.execute("UPDATE produtos SET entrega_tipo='automatico' WHERE fonte='shared'")
    cur.execute("""CREATE TABLE IF NOT EXISTS ggsoma_pedidos (
        pedido_id INTEGER PRIMARY KEY, external_id TEXT UNIQUE NOT NULL,
        estado TEXT DEFAULT 'NEW', order_code TEXT DEFAULT '', entrega TEXT DEFAULT '',
        erro TEXT DEFAULT '', tentativas INTEGER DEFAULT 0, proxima_tentativa INTEGER DEFAULT 0
    )""")
    add_coluna(cur, "campanhas_anuncio", "destino_clientes INTEGER DEFAULT 0")
    add_coluna(cur, "campanhas_anuncio", "destino_grupo INTEGER DEFAULT 1")
    add_coluna(cur, "campanhas_anuncio", "variar_texto INTEGER DEFAULT 1")
    add_coluna(cur, "campanhas_anuncio", "parar_sem_estoque INTEGER DEFAULT 1")
    add_coluna(cur, "campanhas_anuncio", "pausada_por_estoque INTEGER DEFAULT 0")

    add_coluna(cur, "pedidos", "produto_id INTEGER")
    add_coluna(cur, "pedidos", "estoque_id INTEGER")
    add_coluna(cur, "estoque", "arquivo_unique_id TEXT")
    add_coluna(cur, "pedidos", "tipo_pagamento TEXT")
    add_coluna(cur, "pedidos", "entregue_em TEXT")
    add_coluna(cur, "pedidos", "observacao TEXT DEFAULT ''")
    add_coluna(cur, "pedidos", "pix_copia TEXT DEFAULT ''")
    add_coluna(cur, "pedidos", "qr_image_url TEXT DEFAULT ''")
    add_coluna(cur, "pedidos", "selected_ddd TEXT DEFAULT ''")
    add_coluna(cur, "pedidos", "gateway TEXT DEFAULT 'pixgo'")
    add_coluna(cur, "usuarios", "pix_documento TEXT DEFAULT ''")

    # A migração dos planos antigos deve acontecer somente uma vez.
    # Sem esta trava, produtos apagados eram recriados a cada reinicialização.
    migracao_planos = cur.execute("SELECT valor FROM configs WHERE chave='migracao_planos_concluida'").fetchone()
    if tabela_existe(cur, "planos") and not (migracao_planos and migracao_planos[0] == '1'):
        planos = cur.execute("SELECT * FROM planos ORDER BY id ASC").fetchall()
        for pl in planos:
            existe = cur.execute("SELECT id FROM produtos WHERE id=?", (pl["id"],)).fetchone()
            excluido = cur.execute("SELECT 1 FROM produtos_excluidos WHERE produto_id=?", (pl["id"],)).fetchone()
            if not existe and not excluido:
                nome = pl["nome"] if "nome" in pl.keys() else "Plano eSIM"
                gb = pl["gb"] if "gb" in pl.keys() else ""
                validade = pl["validade"] if "validade" in pl.keys() else ""
                preco = pl["preco"] if "preco" in pl.keys() else 0
                ativo = pl["ativo"] if "ativo" in pl.keys() else 1
                descricao = f"Migrado do plano antigo. Internet/Tipo: {gb}"
                cur.execute("""
                    INSERT INTO produtos (id, nome, categoria, descricao, preco, validade, entrega_tipo, ativo)
                    VALUES (?, ?, 'eSIM', ?, ?, ?, 'manual', ?)
                """, (pl["id"], nome, descricao, preco, validade, ativo))

        # Conecta pedidos antigos ao produto correspondente pelo plano_id, se existir.
        if "plano_id" in colunas_tabela(cur, "pedidos"):
            cur.execute("UPDATE pedidos SET produto_id=plano_id WHERE produto_id IS NULL AND plano_id IS NOT NULL")
        cur.execute("INSERT OR REPLACE INTO configs (chave, valor) VALUES ('migracao_planos_concluida', '1')")

    # Define tipo_pagamento nos pedidos antigos quando possível.
    if "tipo" in colunas_tabela(cur, "pedidos"):
        cur.execute("UPDATE pedidos SET tipo_pagamento=tipo WHERE tipo_pagamento IS NULL")

    # Configurações iniciais
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('backup_interval_hours', ?)", (str(BACKUP_INTERVAL_HOURS),))
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('data_dir', ?)", (DATA_DIR,))
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('loja_nome', 'Centralunlocker Digital')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('banner_home', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('animacao_home', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('animacao_esim', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('banner_tim', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('banner_claro', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('banner_vivo', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('banner_iptv', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('admin_panel_password', ?)", (ADMIN_PANEL_PASSWORD,))
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('suporte_telegram', ?)", (SUPORTE_TELEGRAM,))
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('canal_vendas_id', '')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('pagamento_pixgo_ativo', '1')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('pagamento_mercadopago_ativo', '0')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('pagamento_gateway_padrao', 'pixgo')")
    cur.execute("INSERT OR IGNORE INTO configs (chave, valor) VALUES ('canal_anuncios_id', '')")
    # Corrige bancos legados antes de inserir as categorias padrão.
    try:
        cur.execute("ALTER TABLE pedidos ADD COLUMN selected_ddd TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    conn.commit()
    corrigir_categorias_duplicadas(conn)
    cur.execute("CREATE TABLE IF NOT EXISTS campaign_creatives(product_id INTEGER PRIMARY KEY,photo TEXT NOT NULL DEFAULT '',caption TEXT NOT NULL DEFAULT '')")
    # Categorias são persistentes e totalmente editáveis.
    cur.execute("UPDATE produtos SET categoria='COMPRA ESIM' WHERE UPPER(categoria)='ESIM'")
    cur.execute("UPDATE produtos SET categoria='COMPRA IPTV' WHERE UPPER(categoria)='IPTV'")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('COMPRA ESIM',1,'📱',10)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('COMPRA IPTV',1,'📺',20)")
    # Categorias-base do novo layout; continuam totalmente editáveis/desativáveis no painel.
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('ESIM GLOBAL',1,'🌐',30)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('ALUGAR BOT',1,'🤖',40)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('ASSINATURA PREMIUM',1,'🛍️',45)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('COMPATIBILIDADE',1,'📱',50)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('RECARGA',1,'🔴',60)")
    cur.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem) VALUES ('PRODUTOS',1,'🛒',70)")

    conn.commit()
    conn.close()

init_db()

# =========================
# FUNÇÕES GERAIS
# =========================
def cfg(chave, padrao=''):
    conn = db()
    row = conn.execute("SELECT valor FROM configs WHERE chave=?", (chave,)).fetchone()
    conn.close()
    return row['valor'] if row else padrao

def set_cfg(chave, valor):
    conn = db()
    conn.execute("INSERT OR REPLACE INTO configs (chave, valor) VALUES (?, ?)", (chave, str(valor)))
    conn.commit()
    conn.close()

def salvar_mensagem(titulo, texto='', foto='', tipo='texto'):
    conn = db()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO mensagens_salvas (titulo, texto, foto, tipo) VALUES (?, ?, ?, ?)",
        (titulo or 'Mensagem', texto or '', foto or '', tipo or 'texto')
    )
    mid = cur.lastrowid
    conn.commit()
    conn.close()
    return mid


def enviar_broadcast(texto='', foto='', parse_mode=None):
    conn = db()
    users = conn.execute("SELECT user_id FROM usuarios").fetchall()
    conn.close()
    ok = err = 0
    for u in users:
        try:
            if foto:
                bot.send_photo(u['user_id'], foto, caption=texto or None, parse_mode=parse_mode)
            else:
                bot.send_message(u['user_id'], texto, parse_mode=parse_mode)
            ok += 1
        except Exception:
            err += 1
    return ok, err


def senha_painel():
    return cfg('admin_panel_password', ADMIN_PANEL_PASSWORD)

def get_saldo(user_id):
    criar_usuario(user_id)
    conn = db()
    row = conn.execute("SELECT saldo FROM usuarios WHERE user_id=?", (user_id,)).fetchone()
    conn.close()
    return row['saldo'] if row else 0

def criar_usuario(user_id, nome='', username=''):
    conn = db()
    conn.execute("INSERT OR IGNORE INTO usuarios (user_id, saldo, nome, username) VALUES (?, 0, ?, ?)", (user_id, nome or '', username or ''))
    if nome or username:
        conn.execute("UPDATE usuarios SET nome=?, username=? WHERE user_id=?", (nome or '', username or '', user_id))
    conn.commit()
    conn.close()


def dinheiro(v):
    return f"R$ {float(v or 0):.2f}".replace(".", ",")


def _btn_inline(texto, callback_data, estilo=None, icon_cfg=None):
    """Botão inline moderno. Bot API 9.4+: style + custom emoji; fallback sem perder o clique."""
    kwargs = {'text': texto, 'callback_data': callback_data}
    if estilo:
        kwargs['style'] = estilo
    if icon_cfg:
        # IDs padrão de custom emoji para os botões (Bot API 9.4+).
        # Podem ser substituídos no painel/config usando as chaves btn_icon_*.
        default_icons = {
            'btn_icon_esim': '6028435952299413210',
            'btn_icon_iptv': '5774022692642492953',
            'btn_icon_carteira': '5368324170671202286',
            'btn_icon_pedidos': '5774022692642492953',
            'btn_icon_conta': '5771449289972650710',
            'btn_icon_suporte': '5774077015388852135',
            'btn_icon_admin': '5771449289972650710',
            'btn_icon_tim': '6028435952299413210',
            'btn_icon_claro': '5368324170671202286',
            'btn_icon_vivo': '5771449289972650710',
            'btn_icon_comprar': '5368324170671202286',
            'btn_icon_voltar': '5774022692642492953',
            'btn_icon_proximo': '5774022692642492953',
            'btn_icon_anterior': '5774022692642492953',
        }
        # Não inventa IDs: usa somente um custom emoji ID realmente configurado.
        # Isso evita os símbolos errados (ⓘ/✓/×/±) vistos no Telegram.
        emoji_id = cfg(icon_cfg, '').strip()
        if emoji_id:
            kwargs['icon_custom_emoji_id'] = emoji_id
    try:
        return types.InlineKeyboardButton(**kwargs)
    except TypeError:
        return types.InlineKeyboardButton(texto, callback_data=callback_data)


def menu_cliente(user_id=None):
    """Menu principal: eSIM fixo + categorias ativas, sem duplicatas visuais."""
    kb = types.InlineKeyboardMarkup(row_width=2)
    # COMPRA ESIM permanece como atalho principal. O antigo ABRIR LOJA foi removido.
    kb.row(_btn_inline("📲 COMPRA ESIM", "menu_esim", "primary", "btn_icon_esim"))
    if hero_sms and hero_sms.enabled(): kb.row(_btn_inline("📱 WHATSAPP SMS", "hs_menu", "primary", "btn_icon_whatsapp_sms"))

    conn=db()
    cats=conn.execute("""SELECT * FROM categorias
                         WHERE ativo=1 AND UPPER(TRIM(nome)) NOT IN ('COMPRA ESIM','ESIM')
                         ORDER BY ordem,id""").fetchall()
    conn.close()

    # Bancos antigos podem ter categorias repetidas. Exibe somente uma por nome
    # sem apagar registros/produtos existentes.
    unicas=[]; vistos=set()
    for c in cats:
        chave=' '.join((c['nome'] or '').upper().split())
        if chave=='WHATSAPP SMS' and hero_sms and hero_sms.enabled(): continue
        if not chave or chave in vistos:
            continue
        vistos.add(chave); unicas.append(c)

    linha=[]
    for c in unicas:
        texto=' '.join((c['nome'] or 'Categoria').split())
        emoji=(c['emoji'] or '📦').strip() if 'emoji' in c.keys() else '📦'
        icon=(c['icon_custom_emoji_id'] or '').strip() if 'icon_custom_emoji_id' in c.keys() else ''
        estilo=(c['estilo'] or 'primary').strip() if 'estilo' in c.keys() else 'primary'
        kwargs={'text': texto if icon else f"{emoji} {texto}", 'callback_data': f"menucat_{c['id']}"}
        if estilo in ('primary','success','danger'): kwargs['style']=estilo
        if icon: kwargs['icon_custom_emoji_id']=icon
        try: b=types.InlineKeyboardButton(**kwargs)
        except (TypeError, ValueError): b=types.InlineKeyboardButton(f"{emoji} {texto}", callback_data=f"menucat_{c['id']}")

        # Nomes longos ficam em linha inteira para não serem cortados.
        if len(texto) >= 16:
            if linha: kb.row(*linha); linha=[]
            kb.row(b)
        else:
            linha.append(b)
            if len(linha)==2: kb.row(*linha); linha=[]
    if linha: kb.row(*linha)

    kb.row(
        _btn_inline("💰 Conta / Saldo", "menu_carteira", "success", "btn_icon_carteira"),
        _btn_inline("📦 Meus pedidos", "menu_pedidos", "success", "btn_icon_pedidos")
    )
    kb.row(
        _btn_inline("👨‍💻 SUPORTE", "menu_suporte", "danger", "btn_icon_suporte"),
        _btn_inline("📋 TERMOS", "menu_termos", "danger", "btn_icon_conta")
    )
    if user_id == ADMIN_ID:
        kb.row(_btn_inline("🔐 ADMINISTRAÇÃO", "menu_admin", "success", "btn_icon_admin"))
    return kb


def menu_admin_reply():
    kb = types.ReplyKeyboardMarkup(resize_keyboard=True)
    kb.row("🏠 Dashboard", "📦 Produtos")
    kb.row("➕ Add Produto", "✏️ Editar Produto", "🗑 Apagar Produto")
    kb.row("📂 Categorias", "✏️ Editar Categoria", "🗑 Apagar Categoria")
    kb.row("🖼️ Banners", "📥 Estoque", "📦 Pedidos")
    kb.row("👥 Clientes", "💰 Saldos", "📢 Mensagem")
    kb.row("📣 Anúncios Auto")
    kb.row("💾 Backup", "♻️ Restaurar Backup", "⚙️ Configurações")
    kb.row("🔐 Alterar Senha", "🚪 Sair da Sessão")
    kb.row("🌐 Painel Web", "📚 Comandos", "⬅️ Menu Cliente")
    return kb


def inline_admin():
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(
        types.InlineKeyboardButton("📊 Dashboard", callback_data="admin_dashboard"),
        types.InlineKeyboardButton("📥 Adicionar estoque", callback_data="admin_addestoque")
    )
    kb.add(
        types.InlineKeyboardButton("📦 Produtos", callback_data="admin_produtos"),
        types.InlineKeyboardButton("📂 Categorias", callback_data="admin_categorias")
    )
    kb.add(
        types.InlineKeyboardButton("🛒 Pedidos", callback_data="admin_pedidos"),
        types.InlineKeyboardButton("👥 Clientes", callback_data="admin_clientes")
    )
    kb.add(
        types.InlineKeyboardButton("💰 Gerenciar saldos", callback_data="admin_saldos")
    )
    kb.add(
        types.InlineKeyboardButton("📢 Mensagens", callback_data="admin_mensagens"),
        types.InlineKeyboardButton("🖼️ Banners", callback_data="admin_banners")
    )
    kb.add(types.InlineKeyboardButton("✨ Visual / Animações", callback_data="admin_visual"))
    kb.add(
        types.InlineKeyboardButton("📣 Anúncios automáticos", callback_data="admin_anuncios")
    )
    kb.add(
        types.InlineKeyboardButton("💾 Backup", callback_data="admin_backup"),
        types.InlineKeyboardButton("♻️ Restaurar", callback_data="admin_restaurar")
    )
    kb.add(
        types.InlineKeyboardButton("⚙️ Configurações", callback_data="admin_config"),
        types.InlineKeyboardButton("📚 Comandos", callback_data="admin_comandos")
    )
    kb.add(types.InlineKeyboardButton("🌐 Painel Web", url=f"{BASE_URL}/admin?senha={senha_painel()}"))
    kb.add(types.InlineKeyboardButton("⬅️ Menu do cliente", callback_data="admin_menucliente"))
    return kb


def painel_admin_inline(chat_id):
    bot.send_message(chat_id, "⚙️ *Painel Administrativo*\n\nToque em uma opção:", parse_mode="Markdown", reply_markup=inline_admin())


def teclado_finalizar_estoque():
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(
        types.InlineKeyboardButton("✅ Finalizar", callback_data="estoque_finalizar"),
        types.InlineKeyboardButton("❌ Cancelar", callback_data="estoque_cancelar")
    )
    return kb


def listar_esims_para_estoque(chat_id):
    conn = db()
    rows = conn.execute("""
        SELECT id, nome, preco FROM produtos
        WHERE ativo=1 AND UPPER(TRIM(categoria)) IN ('ESIM','COMPRA ESIM')
        ORDER BY nome COLLATE NOCASE
    """).fetchall()
    conn.close()
    if not rows:
        bot.send_message(chat_id, "❌ Nenhum produto eSIM ativo foi encontrado.")
        return
    kb = types.InlineKeyboardMarkup(row_width=1)
    for prod in rows:
        kb.add(types.InlineKeyboardButton(
            f"📱 {prod['nome']} • {dinheiro(prod['preco'])}",
            callback_data=f"estoque_prod_{prod['id']}"
        ))
    kb.add(types.InlineKeyboardButton("⬅️ Voltar ao painel", callback_data="admin_voltar"))
    bot.send_message(chat_id, "📥 *Adicionar estoque*\n\nEscolha o eSIM:", parse_mode="Markdown", reply_markup=kb)


def perguntar_aviso_estoque(chat_id, pid, quantidade):
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(
        types.InlineKeyboardButton("✅ Sim, avisar", callback_data=f"estoque_avisar_{pid}"),
        types.InlineKeyboardButton("❌ Não avisar", callback_data=f"estoque_naoavisar_{pid}")
    )
    bot.send_message(
        chat_id,
        f"📢 Deseja avisar os clientes que este eSIM está disponível?\n\n📦 QR Codes adicionados: {quantidade}",
        reply_markup=kb
    )


def enviar_aviso_estoque(pid, chat_id):
    conn = db()
    produto = conn.execute("SELECT * FROM produtos WHERE id=?", (pid,)).fetchone()
    users = conn.execute("SELECT user_id FROM usuarios").fetchall()
    conn.close()
    if not produto:
        bot.send_message(chat_id, "❌ Produto não encontrado.")
        return
    texto = (
        "📢 *ESTOQUE DISPONÍVEL!*\n\n"
        f"📱 {produto['nome']}\n"
        f"💰 {dinheiro(produto['preco'])}\n"
        "✅ Disponível para compra\n"
        "⚡ Entrega automática após a confirmação do pagamento."
    )
    ok = err = 0
    for u in users:
        try:
            bot.send_message(u['user_id'], texto, parse_mode="Markdown", reply_markup=menu_cliente(u['user_id']))
            ok += 1
        except Exception:
            err += 1
    bot.send_message(chat_id, f"✅ Aviso concluído.\n\n📨 Enviados: {ok}\n❌ Erros: {err}", reply_markup=inline_admin())



def only_digits(v):
    return "".join(ch for ch in str(v or "") if ch.isdigit())

def validar_cpf(cpf):
    cpf = only_digits(cpf)
    if len(cpf) != 11 or cpf == cpf[0] * 11:
        return False
    soma = sum(int(cpf[i]) * (10 - i) for i in range(9))
    d1 = 11 - (soma % 11)
    d1 = 0 if d1 >= 10 else d1
    if d1 != int(cpf[9]):
        return False
    soma = sum(int(cpf[i]) * (11 - i) for i in range(10))
    d2 = 11 - (soma % 11)
    d2 = 0 if d2 >= 10 else d2
    return d2 == int(cpf[10])

def validar_cnpj(cnpj):
    cnpj = only_digits(cnpj)
    if len(cnpj) != 14 or cnpj == cnpj[0] * 14:
        return False
    def calc(base):
        pesos = [5,4,3,2,9,8,7,6,5,4,3,2] if len(base) == 12 else [6,5,4,3,2,9,8,7,6,5,4,3,2]
        soma = sum(int(n) * pesos[i] for i, n in enumerate(base))
        r = soma % 11
        return 0 if r < 2 else 11 - r
    d1 = calc(cnpj[:12])
    d2 = calc(cnpj[:12] + str(d1))
    return d1 == int(cnpj[12]) and d2 == int(cnpj[13])

def validar_documento_pixgo(doc):
    doc = only_digits(doc)
    return (len(doc) == 11 and validar_cpf(doc)) or (len(doc) == 14 and validar_cnpj(doc))

def extrair_pixgo(resposta):
    data = resposta.get("data", resposta) if isinstance(resposta, dict) else {}
    pix_id = (
        data.get("payment_id") or data.get("paymentId") or data.get("id") or
        data.get("transaction_id") or data.get("transactionId") or
        (resposta.get("payment_id") if isinstance(resposta, dict) else None)
    )
    pix_copia = (
        data.get("qr_code") or data.get("qrcode") or data.get("qrCode") or
        data.get("pix_code") or data.get("pix_copy_paste") or data.get("copy_paste") or
        data.get("pix") or data.get("brcode") or data.get("payload") or
        (resposta.get("qr_code") if isinstance(resposta, dict) else None)
    )
    qr_image_url = (
        data.get("qr_image_url") or data.get("qrImageUrl") or data.get("qr_url") or
        data.get("qrcode_url") or (resposta.get("qr_image_url") if isinstance(resposta, dict) else None)
    )
    return pix_id, pix_copia, qr_image_url


def documento_pix_salvo(user_id):
    conn=db(); row=conn.execute("SELECT pix_documento FROM usuarios WHERE user_id=?",(user_id,)).fetchone(); conn.close()
    doc=only_digits(row['pix_documento'] if row and 'pix_documento' in row.keys() else '')
    return doc if validar_documento_pixgo(doc) else ''

def salvar_documento_pix(user_id, doc):
    conn=db(); conn.execute("UPDATE usuarios SET pix_documento=? WHERE user_id=?",(only_digits(doc),user_id)); conn.commit(); conn.close()

def pagamento_config():
    pixgo = cfg('pagamento_pixgo_ativo', '1') == '1'
    mp = cfg('pagamento_mercadopago_ativo', '0') == '1'
    padrao = cfg('pagamento_gateway_padrao', 'pixgo').strip().lower()
    if padrao not in ('pixgo','mercadopago'): padrao='pixgo'
    ativos=[]
    if pixgo: ativos.append('pixgo')
    if mp: ativos.append('mercadopago')
    return {'pixgo':pixgo,'mercadopago':mp,'padrao':padrao,'ativos':ativos}

def nome_gateway(g):
    return 'Mercado Pago' if g == 'mercadopago' else 'PixGo'

def gerar_pix_mercadopago(valor, descricao, pedido_id, receiver_name='Cliente Telegram'):
    if not MERCADO_PAGO_ACCESS_TOKEN:
        return 500, {'message':'MERCADO_PAGO_ACCESS_TOKEN não configurado no Render'}, None, None, None
    try:
        payload={
            'transaction_amount': float(valor),
            'description': str(descricao)[:255],
            'payment_method_id':'pix',
            'payer': {'email': os.getenv('MERCADO_PAGO_PAYER_EMAIL','cliente@centralunlocker.com.br'), 'first_name': str(receiver_name or 'Cliente')[:50]},
            'external_reference': str(pedido_id)
        }
        if BASE_URL: payload['notification_url']=f'{BASE_URL}/webhook/mercadopago'
        headers={'Authorization':f'Bearer {MERCADO_PAGO_ACCESS_TOKEN}','Content-Type':'application/json','X-Idempotency-Key':str(uuid.uuid4())}
        r=requests.post(f'{MERCADO_PAGO_API}/v1/payments',json=payload,headers=headers,timeout=30)
        data=r.json() if r.content else {}
        if r.status_code >= 400: return r.status_code,data,None,None,None
        td=((data.get('point_of_interaction') or {}).get('transaction_data') or {})
        return 200,data,str(data.get('id') or ''),td.get('qr_code') or '',td.get('qr_code_base64') or ''
    except Exception as e:
        print('ERRO MERCADO PAGO:',e); return 500,{'message':str(e)},None,None,None

def gerar_pagamento(valor, descricao, pedido_id, gateway='pixgo', receiver_cpf=None, receiver_name='Cliente Telegram'):
    if gateway == 'mercadopago': return gerar_pix_mercadopago(valor,descricao,pedido_id,receiver_name)
    return gerar_pix(valor,descricao,pedido_id,receiver_cpf,receiver_name)

def gerar_pix(valor, descricao, pedido_id, receiver_cpf=None, receiver_name="Cliente Telegram"):
    doc = only_digits(receiver_cpf)
    if not validar_documento_pixgo(doc):
        return 400, {"success": False, "message": "CPF/CNPJ do pagador inválido. Envie somente números com dígito válido."}, None, None, None

    payload = {
        "amount": float(valor), "description": descricao,
        "customer_name": receiver_name or "Cliente Telegram",
        "receiver_name": receiver_name or "Cliente Telegram", "receiver_cpf": doc,
        "payer_name": receiver_name or "Cliente Telegram", "payer_document": doc,
        "customer_email": os.getenv("PIXGO_CUSTOMER_EMAIL", "cliente@exemplo.com"),
        "customer_phone": os.getenv("PIXGO_CUSTOMER_PHONE", "11999999999"),
        "customer_address": os.getenv("PIXGO_CUSTOMER_ADDRESS", "Rua Principal, 123"),
        "external_id": str(pedido_id)
    }

    # A PixGo só envia confirmação automática se o webhook_url for enviado
    # junto na criação do pagamento. Configure BASE_URL no Render/Railway
    # como a URL pública do app, ex.: https://seu-app.onrender.com
    if BASE_URL:
        payload["webhook_url"] = f"{BASE_URL}/webhook/pixgo"

    headers = {
        "X-API-Key": PIXGO_API_KEY,
        "Content-Type": "application/json"
    }

    try:
        r = requests.post(PIXGO_URL, json=payload, headers=headers, timeout=20)
        try:
            resposta = r.json()
        except Exception:
            resposta = {"status_code": r.status_code, "text": r.text}

        print("PIXGO PAYLOAD:", payload)
        print("PIXGO RESPOSTA:", resposta)

        if r.status_code >= 400 or (isinstance(resposta, dict) and resposta.get("success") is False):
            return r.status_code, resposta, None, None, None

        pix_id, pix_copia, qr_image_url = extrair_pixgo(resposta)

        if not pix_copia:
            return 400, resposta, None, None, None

        return 200, resposta, pix_id, pix_copia, qr_image_url

    except Exception as e:
        print("ERRO PIXGO:", e)
        return 500, {"erro": str(e)}, None, None, None

def texto_entrega(produto, item=None, manual_texto=None):
    categoria = (produto["categoria"] or "Produto").upper()
    base = (
        f"🎉 *Produto entregue!*\n"
        f"━━━━━━━━━━━━━━\n\n"
        f"📦 *{produto['nome']}*\n"
        f"🏷 Categoria: *{produto['categoria']}*\n"
        f"⏱ Validade: *{produto['validade'] or 'Conforme anúncio'}*\n\n"
    )
    conteudo = manual_texto or (item["conteudo"] if item else "")
    if "ESIM" in categoria:
        return (
            f"🎉 *eSIM Adquirido!*\n━━━━━━━━━━━━━━\n\n"
            f"📱 *{produto['nome']}*\n"
            f"📲 Escaneie o QR Code enviado acima para instalar seu eSIM.\n\n"
            f"🍎 *iPhone*\nAjustes > Celular > Adicionar eSIM > Usar QR Code\n\n"
            f"🤖 *Android*\nConfigurações > Conexões > Gerenciador SIM > Adicionar eSIM\n\n"
            f"⚠️ QR Code de uso único. Guarde com segurança."
        )
    if "IPTV" in categoria:
        return base + f"📺 *Dados de acesso:*\n{conteudo}\n\n⚠️ Guarde seus dados com segurança."
    return base + f"📋 *Dados da entrega:*\n{conteudo}"

def entregar_automatico(pedido_id, avisar_falha=True):
    conn = db()
    cur = conn.cursor()
    pedido = cur.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone()
    if not pedido:
        conn.close(); return False
    produto = cur.execute("SELECT * FROM produtos WHERE id=?", (pedido["produto_id"],)).fetchone()
    if not produto:
        conn.close(); return False

    fonte=(produto['fonte'] if 'fonte' in produto.keys() else 'auto') or 'auto'
    if fonte == 'herosms':
        conn.close()
        return hero_sms.fulfill(pedido_id)
    if fonte == 'ggsoma':
        conn.close()
        return ggsoma_criar_execucao(pedido_id)

    # eSIM Central: a fonte compartilhada sempre exige entrega automática, mesmo
    # quando o cadastro antigo estava marcado como "manual".
    if produto_usa_esim_central(produto):
        conn.close()
        if pedido['status'] in ('entregue', 'cancelado'):
            return pedido['status'] == 'entregue'
        # Impede corrida entre webhook Mercado Pago, webhook PixGo e worker.
        conn = db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            anterior = conn.execute('SELECT * FROM shared_esim_entregas WHERE pedido_id=?', (pedido_id,)).fetchone()
            if anterior and anterior['estado'] not in ('RETRY',):
                conn.rollback()
                print(f'SHARED ESIM #{pedido_id}: bloqueada nova reserva, estado={anterior["estado"]}')
                return anterior['estado'] in ('ENVIADO', 'CONFIRMADO')
            conn.execute("""INSERT INTO shared_esim_entregas(pedido_id,estado,erro,atualizado_em)
                VALUES (?,'RESERVANDO','',CURRENT_TIMESTAMP)
                ON CONFLICT(pedido_id) DO UPDATE SET estado='RESERVANDO',erro='',retry_em=0,atualizado_em=CURRENT_TIMESTAMP""", (pedido_id,))
            conn.commit()
        finally:
            conn.close()

        ddd = (pedido['selected_ddd'] if 'selected_ddd' in pedido.keys() else '') or ''
        if not (re.fullmatch(r'\d{2}', str(ddd)) or ddd == 'ALEATORIO'):
            return falha_esim_compartilhado(pedido_id, pedido['user_id'], 'DDD ausente no pedido; revisar antes de entregar', False, avisar=avisar_falha)
        if not shared_esim_ativo():
            return falha_esim_compartilhado(pedido_id, pedido['user_id'], 'Conexão Central desativada', True, avisar=avisar_falha)
        reserva = reservar_esim_compartilhado(produto, pedido) or {}
        if not reserva.get('ok'):
            # Somente respostas HTTP explícitas que comprovam ausência de reserva
            # permitem repetir. Timeout/500/resposta perdida = resultado incerto.
            status = int(reserva.get('status_code') or 0)
            erro = str(reserva.get('error') or 'resposta_indisponivel')
            seguro = status in (400, 401, 403, 404, 409, 422, 429)
            return falha_esim_compartilhado(pedido_id, pedido['user_id'],
                                           f'reserva: {erro} (HTTP {status or "?"})', seguro, avisar=avisar_falha)

        token = reserva.get('token')
        item = reserva.get('item') or {}
        # Se a resposta é incompleta, uma reserva pode existir no Central.
        if not token or not item.get('image_url'):
            estado_esim_compartilhado(pedido_id, 'REVISAR', 'Reserva sem token/QR', token)
            return falha_esim_compartilhado(pedido_id, pedido['user_id'], 'Reserva sem token ou imagem QR; conferir no Central', False, avisar=avisar_falha)
        estado_esim_compartilhado(pedido_id, 'RESERVADO', token=token)
        try:
            # Enviar o QR é o evento de entrega. Falha da mensagem complementar
            # NÃO libera o QR (a foto pode já ter sido recebida pelo cliente).
            legenda = texto_entrega(produto, {'conteudo': ''})
            bot.send_photo(pedido['user_id'], item['image_url'], caption=legenda, parse_mode='Markdown')
        except Exception as e:
            print('ERRO ENVIO QR SHARED ESIM:', e)
            return falha_esim_compartilhado(pedido_id, pedido['user_id'],
                                           'Envio do QR incerto; verificar Telegram e reserva no Central', False, avisar=avisar_falha)

        # Marca como enviado ANTES de tentar mensagens adicionais ou confirmar.
        estado_esim_compartilhado(pedido_id, 'ENVIADO', token=token)
        conn=db()
        conn.execute("UPDATE pedidos SET status='entregue', estoque_id=NULL, pago_em=COALESCE(pago_em,CURRENT_TIMESTAMP), entregue_em=CURRENT_TIMESTAMP, observacao='' WHERE id=?", (pedido_id,))
        conn.commit(); conn.close()
        try:
            if item.get('smdp') and item.get('codigo_ativacao'):
                manual = ('📲 *Instalação manual do eSIM*\n\n'
                          f"SM-DP+: `{item['smdp']}`\n"
                          f"Código: `{item['codigo_ativacao']}`")
                if item.get('codigo_confirmacao'):
                    manual += f"\nConfirmação: `{item['codigo_confirmacao']}`"
                bot.send_message(pedido['user_id'], manual, parse_mode='Markdown')
        except Exception as e:
            print('AVISO: QR entregue; texto complementar falhou:', e)

        confirmado = confirmar_esim_compartilhado(token, pedido_id) or {}
        if confirmado.get('ok'):
            estado_esim_compartilhado(pedido_id, 'CONFIRMADO', token=token)
        else:
            estado_esim_compartilhado(pedido_id, 'ENVIADO',
                                     'QR entregue; confirmar baixa no Central: ' + str(confirmado.get('error') or 'sem resposta'),
                                     token, int(time.time()) + 20)
            try: bot.send_message(ADMIN_ID, f'⚠️ Pedido #{pedido_id}: QR entregue, mas baixa no Central pendente. NÃO entregar outro QR.')
            except Exception: pass
        try:
            publicar_venda(pedido_id)
            bot.send_message(ADMIN_ID, f'✅ Pedido #{pedido_id} entregue pelo estoque compartilhado.\n📦 {produto["nome"]}')
        except Exception as e: print('ERRO POS-ENTREGA SHARED:', e)
        return True

    # Demais produtos continuam exatamente no estoque local do Telegramesim.
    item = cur.execute(
        "SELECT * FROM estoque WHERE produto_id=? AND status='disponivel' ORDER BY id ASC LIMIT 1",
        (produto["id"],)
    ).fetchone()

    if produto["entrega_tipo"] != "automatico" or not item:
        cur.execute("UPDATE pedidos SET status='aguardando_envio', pago_em=COALESCE(pago_em, CURRENT_TIMESTAMP) WHERE id=?", (pedido_id,))
        conn.commit(); conn.close()
        avisar_admin_pedido(pedido_id)
        return False

    cur.execute("UPDATE estoque SET status='usado', pedido_id=?, usado_em=CURRENT_TIMESTAMP WHERE id=?", (pedido_id, item["id"]))
    cur.execute("UPDATE pedidos SET estoque_id=?, status='entregue', pago_em=COALESCE(pago_em, CURRENT_TIMESTAMP), entregue_em=CURRENT_TIMESTAMP WHERE id=?", (item["id"], pedido_id))
    conn.commit(); conn.close()

    try:
        if item["tipo_conteudo"] == "qrcode_file_id":
            bot.send_photo(pedido["user_id"], item["conteudo"], caption=texto_entrega(produto, item), parse_mode="Markdown")
        else:
            bot.send_message(pedido["user_id"], texto_entrega(produto, item), parse_mode="Markdown")
        publicar_venda(pedido_id)
        bot.send_message(ADMIN_ID, f"✅ Pedido #{pedido_id} entregue automaticamente.\n📦 {produto['nome']}")
    except Exception as e:
        print("ERRO ENTREGA AUTO:", e)
    return True


def publicar_venda(pedido_id):
    """Queue a notice without blocking deliveries or changing balances."""
    try:
        return sales_notices.queue(int(pedido_id))
    except Exception as exc:
        print('SALES_NOTICE_QUEUE:',type(exc).__name__)
        return False


def avisar_admin_pedido(pedido_id, motivo="", retry_seguro=False):
    conn = db()
    p = conn.execute("""
        SELECT pedidos.*, produtos.nome, produtos.categoria, produtos.validade
        FROM pedidos LEFT JOIN produtos ON produtos.id=pedidos.produto_id
        WHERE pedidos.id=?
    """, (pedido_id,)).fetchone()
    conn.close()
    if not p: return
    kb = types.InlineKeyboardMarkup()
    if retry_seguro:
        kb.add(types.InlineKeyboardButton('🔄 Tentar entrega automática', callback_data=f'recuperaresim_{pedido_id}'))
    kb.add(types.InlineKeyboardButton("📤 Entregar Manual", callback_data=f"entregar_{pedido_id}"))
    kb.add(types.InlineKeyboardButton("🌐 Abrir Painel", url=f"{BASE_URL}/admin/pedidos?senha={senha_painel()}"))
    bot.send_message(
        ADMIN_ID,
        f"🚨 *Pedido aguardando entrega!*\n\n"
        f"🆔 Pedido: *#{p['id']}*\n"
        f"👤 Cliente: `{p['user_id']}`\n"
        f"📦 Produto: *{p['nome']}*\n"
        f"🏷 Categoria: *{p['categoria']}*\n"
        f"💰 Valor: *{dinheiro(p['valor'])}*\n\n"
        f"⚠️ Motivo: {motivo or 'Entrega manual/local'}\n"
        f"🔄 /recuperaresim {p['id']} (se seguro)\n"
        f"Use `/entregar {p['id']}` ou clique no botão.",
        parse_mode="Markdown",
        reply_markup=kb
    )


def gerar_backup():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    agora = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    destino = os.path.join(BACKUP_DIR, f"backup_{agora}.db")
    shutil.copy(DB, destino)
    return destino


def backup_automatico():
    time.sleep(30)
    while True:
        try:
            arq = gerar_backup()
            if ADMIN_ID:
                with open(arq, "rb") as f:
                    bot.send_document(ADMIN_ID, f, caption="💾 Backup automático do banco de dados")
            print("BACKUP AUTOMATICO:", arq)
        except Exception as e:
            print("ERRO BACKUP:", e)
        time.sleep(max(1, BACKUP_INTERVAL_HOURS) * 3600)


def texto_start(user_id):
    saldo = get_saldo(user_id)
    conn = db()
    usuario = conn.execute("SELECT nome FROM usuarios WHERE user_id=?", (user_id,)).fetchone()
    conn.close()
    nome_cliente = (usuario['nome'] or '').strip() if usuario else ''
    def seguro(valor):
        return re.sub(r'([_*`\[\]\\])', r'\\\1', str(valor))
    nome = seguro(cfg('loja_nome', 'CentralUnlocker eSIM'))
    nome_cliente = seguro(nome_cliente or 'Cliente')
    return (
        f"⚙️ *{nome}*\n\n"
        f"👤 *Nome:* {nome_cliente}\n"
        f"🆔 *ID:* `{user_id}`\n"
        f"💰 *Saldo:* {dinheiro(saldo)}\n\n"
        f"Escolha uma opção abaixo:"
    )


def enviar_start(chat_id, user_id):
    animacao = cfg('animacao_home', '').strip()
    banner = cfg('banner_home', '').strip()
    texto = texto_start(user_id)
    if animacao:
        try:
            bot.send_animation(chat_id, animacao, caption=texto, parse_mode="Markdown", reply_markup=menu_cliente(user_id))
            return
        except Exception as e: print('ERRO ANIMACAO HOME:', e)
    if banner:
        try:
            bot.send_photo(chat_id, banner, caption=texto, parse_mode="Markdown", reply_markup=menu_cliente(user_id)); return
        except Exception as e: print('ERRO BANNER HOME:', e)
    bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=menu_cliente(user_id))

def banner_por_operadora(op):
    op = (op or '').lower()
    if op == 'tim': return cfg('banner_tim', '')
    if op == 'claro': return cfg('banner_claro', '')
    if op == 'vivo': return cfg('banner_vivo', '')
    if op == 'iptv': return cfg('banner_iptv', '')
    return ''

def listar_produtos_filtrados(chat_id, categoria=None, operadora=None):
    conn = db()
    params = []
    where = "ativo=1"
    if categoria:
        where += " AND UPPER(categoria)=?"; params.append(categoria.upper())
    if operadora:
        where += " AND UPPER(nome) LIKE ?"; params.append(f"%{operadora.upper()}%")
    produtos = conn.execute(f"SELECT * FROM produtos WHERE {where} ORDER BY id DESC", params).fetchall()
    conn.close()
    if not produtos:
        bot.send_message(chat_id, "❌ Nenhum produto disponível no momento.")
        return
    titulo = "📱 *Produtos eSIM*" if 'ESIM' in (categoria or '').upper() else "📺 *Produtos IPTV*" if 'IPTV' in (categoria or '').upper() else "📦 *Produtos*"
    if operadora:
        titulo += f" - {operadora.upper()}"
    banner = banner_por_operadora((operadora or 'iptv') if 'IPTV' in (categoria or '').upper() else (operadora or ''))
    if banner:
        try:
            bot.send_photo(chat_id, banner, caption=titulo, parse_mode="Markdown")
        except Exception:
            bot.send_message(chat_id, titulo, parse_mode="Markdown")
    else:
        bot.send_message(chat_id, titulo, parse_mode="Markdown")
    for p in produtos:
        # Para eSIM com compartilhamento ativo, consulta o estoque central do Pix Go.
        # Para IPTV/outros produtos ou quando o compartilhamento estiver desligado,
        # qtd_estoque_para_produto mantém automaticamente o estoque local.
        qtd = qtd_estoque_para_produto(p)
        if entrega_efetiva(p) == 'automatico' and qtd <= 0:
            estoque_txt = "❌ Esgotado"
        elif entrega_efetiva(p) == 'automatico':
            estoque_txt = f"⚡ Automático · {qtd} disponível"
        else:
            estoque_txt = "👨‍💻 Entrega manual"
        saldo = get_saldo(chat_id)
        texto = (
            f"📦 *{p['nome']}*\n"
            f"━━━━━━━━━━━━━━\n"
            f"💰 Preço: *{dinheiro(p['preco'])}*\n"
            f"💵 Seu saldo: *{dinheiro(saldo)}*\n"
            f"📦 {estoque_txt}\n"
            f"⚡ Entrega: *{'Automática' if entrega_efetiva(p)=='automatico' else 'Manual'}*\n"
            f"⏱ Validade: *{p['validade'] or 'Conforme anúncio'}*\n\n"
            f"{p['descricao'] or ''}"
        )
        kb = types.InlineKeyboardMarkup()
        if entrega_efetiva(p) == 'manual' or qtd > 0:
            kb.add(types.InlineKeyboardButton("🛒 COMPRAR AGORA", callback_data=f"prod_{p['id']}"))
        else:
            kb.add(types.InlineKeyboardButton("❌ ESGOTADO", callback_data="produto_esgotado"))
        foto = (p['foto_file_id'] or '').strip() if 'foto_file_id' in p.keys() else ''
        if foto:
            try:
                bot.send_photo(chat_id, foto, caption=texto, parse_mode="Markdown", reply_markup=kb)
                continue
            except Exception as e:
                print('ERRO FOTO PRODUTO:', e)
        bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=kb)

# =========================
# TELEGRAM CLIENTE
# =========================
@bot.message_handler(commands=["start"])
def start(msg):
    criar_usuario(msg.from_user.id, getattr(msg.from_user, 'first_name', '') or '', getattr(msg.from_user, 'username', '') or '')
    # Deep-link de anúncios: /start produto_ID abre diretamente o produto anunciado.
    partes=(msg.text or '').split(maxsplit=1)
    if len(partes)>1 and partes[1].startswith('produto_'):
        try:
            pid=int(partes[1].split('_',1)[1])
            class C: pass
            fake=C(); fake.data=f"prod_{pid}"; fake.from_user=msg.from_user; fake.message=msg; fake.id=''
            ver_produto(fake, responder_callback=False)
            return
        except Exception as e:
            print('ERRO DEEPLINK PRODUTO:', e)
    usuarios_deposito.pop(msg.from_user.id, None)
    # Remove o teclado persistente antigo. Depois disso fica apenas o botão nativo ☰ Menu.
    try:
        tmp = bot.send_message(msg.chat.id, "Atualizando menu…", reply_markup=types.ReplyKeyboardRemove())
        try:
            bot.delete_message(msg.chat.id, tmp.message_id)
        except Exception:
            pass
    except Exception:
        pass
    enviar_start(msg.chat.id, msg.from_user.id)

@bot.callback_query_handler(func=lambda c: c.data.startswith("menu_"))
def menu_principal_callback(call):
    """Ações dos botões inline do menu principal."""
    bot.answer_callback_query(call.id)
    acao = call.data
    chat_id = call.message.chat.id
    uid = call.from_user.id
    criar_usuario(uid, getattr(call.from_user, "first_name", ""), getattr(call.from_user, "username", ""))

    if acao == "menu_esim":
        abrir_loja_esim(call)
    elif acao == "menu_loja":
        enviar_start(chat_id, uid)
    elif acao == "menu_termos":
        bot.send_message(chat_id, cfg('termos_texto','📋 *TERMOS DE USO*\n\nAo comprar, confira a descrição, validade e forma de entrega do produto. Em caso de dúvida, fale com o suporte.'), parse_mode='Markdown')
    elif acao == "menu_iptv":
        listar_produtos_filtrados(chat_id, categoria="COMPRA IPTV")
    elif acao == "menu_carteira":
        menu_carteira(chat_id, uid)
    elif acao in ("menu_pedidos", "menu_conta", "menu_suporte"):
        from types import SimpleNamespace
        fake = SimpleNamespace(
            chat=SimpleNamespace(id=chat_id),
            from_user=SimpleNamespace(
                id=uid,
                first_name=getattr(call.from_user, "first_name", "") or "Cliente",
                username=getattr(call.from_user, "username", None)
            )
        )
        if acao == "menu_pedidos":
            meus_pedidos(fake)
        elif acao == "menu_conta":
            minha_conta(fake)
        else:
            suporte(fake)
    elif acao == "menu_admin":
        if uid != ADMIN_ID:
            bot.answer_callback_query(call.id, "Apenas o admin pode usar este botão.", show_alert=True)
            return
        bot.send_message(chat_id, "🔐 Painel administrativo", reply_markup=inline_admin())

@bot.callback_query_handler(func=lambda c: c.data.startswith("menucat_"))
def menu_categoria_dinamica(call):
    bot.answer_callback_query(call.id)
    try: cid=int(call.data.rsplit('_',1)[1])
    except Exception: return
    conn=db(); c=conn.execute("SELECT * FROM categorias WHERE id=? AND ativo=1",(cid,)).fetchone()
    if not c:
        conn.close(); bot.send_message(call.message.chat.id,"❌ Categoria indisponível no momento."); return
    produtos=conn.execute("SELECT * FROM produtos WHERE ativo=1 AND UPPER(TRIM(categoria))=UPPER(TRIM(?)) ORDER BY id DESC",(c['nome'],)).fetchall(); conn.close()
    emoji=(c['emoji'] or '📦').strip() if 'emoji' in c.keys() else '📦'
    texto=(f"{emoji} *{c['nome']}*\n━━━━━━━━━━━━━━━━\n\n"
           f"Escolha um produto abaixo.\n\n"
           f"💰 Seu saldo: *{dinheiro(get_saldo(call.from_user.id))}*")
    kb=types.InlineKeyboardMarkup(row_width=1)
    for p in produtos:
        kb.row(_btn_inline(f"🛒 {p['nome']} • {dinheiro(p['preco'])}", f"prodcard_{p['id']}_{cid}", "primary", "btn_icon_comprar"))
    if not produtos:
        kb.row(_btn_inline("SEM PRODUTOS DISPONÍVEIS", "produto_esgotado", "danger", "btn_icon_suporte"))
    kb.row(_btn_inline("⬅️ VOLTAR AO MENU", "lojavoltar_menu", None, "btn_icon_voltar"))
    anim=(c['animacao_file_id'] or '').strip() if 'animacao_file_id' in c.keys() else ''
    if anim:
        try:
            media=types.InputMediaAnimation(anim, caption=texto, parse_mode='Markdown')
            bot.edit_message_media(media=media, chat_id=call.message.chat.id, message_id=call.message.message_id, reply_markup=kb)
            return
        except Exception as e: print('ERRO ANIMACAO CATEGORIA:',e)
    _editar_loja(call,texto,kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("prodcard_"))
def produto_card_categoria(call):
    bot.answer_callback_query(call.id)
    try:
        _,pid,cid=call.data.split('_',2); pid=int(pid); cid=int(cid)
    except Exception: return
    conn=db(); p=conn.execute("SELECT * FROM produtos WHERE id=? AND ativo=1",(pid,)).fetchone(); conn.close()
    if not p:
        bot.answer_callback_query(call.id,"Produto indisponível.",show_alert=True); return
    qtd=qtd_estoque_para_produto(p)
    disponivel=(entrega_efetiva(p)=='manual' or qtd>0)
    estoque=(f"{qtd} disponível" if entrega_efetiva(p)=='automatico' else "Entrega manual")
    texto=(f"📦 *{p['nome']}*\n━━━━━━━━━━━━━━━━\n\n"
           f"💰 Preço: *{dinheiro(p['preco'])}*\n"
           f"📦 Estoque: *{estoque}*\n"
           f"⚡ Entrega: *{'Automática' if entrega_efetiva(p)=='automatico' else 'Manual'}*\n"
           f"⏱ Validade: *{p['validade'] or 'Conforme anúncio'}*\n"
           f"💵 Seu saldo: *{dinheiro(get_saldo(call.from_user.id))}*\n\n{p['descricao'] or ''}")
    kb=types.InlineKeyboardMarkup(row_width=1)
    if disponivel: kb.row(_btn_inline(f"🛒 COMPRAR {dinheiro(p['preco'])}",f"prod_{pid}","success","btn_icon_comprar"))
    else: kb.row(_btn_inline("❌ ESGOTADO","produto_esgotado","danger","btn_icon_suporte"))
    kb.row(_btn_inline("⬅️ VOLTAR À CATEGORIA",f"menucat_{cid}",None,"btn_icon_voltar"))
    foto=(p['foto_file_id'] or '').strip() if 'foto_file_id' in p.keys() else ''
    _editar_loja(call,texto,kb,foto or None)

@bot.message_handler(commands=["cancel", "cancelar"])
def cancelar(msg):
    uid = msg.from_user.id
    usuarios_deposito.pop(uid, None)
    entrega_manual.pop(uid, None)
    add_estoque_state.pop(uid, None)
    banner_state.pop(uid, None)
    broadcast_foto_state.pop(uid, None)
    broadcast_texto_state.discard(uid)
    broadcast_legenda_state.discard(uid)
    senha_painel_state.pop(uid, None)
    edit_categoria_state.pop(uid, None)
    edit_produto_state.pop(uid, None)
    novo_produto_state.pop(uid, None)
    nova_categoria_state.discard(uid)
    capturar_emoji_categoria_state.pop(uid, None)
    timer = estoque_album_timer.pop(uid, None)
    if timer:
        try:
            timer.cancel()
        except Exception:
            pass
    bot.send_message(msg.chat.id, "❌ Operação cancelada.", reply_markup=types.ReplyKeyboardRemove())
    enviar_start(msg.chat.id, uid)

@bot.message_handler(commands=["id"])
def ver_id(msg):
    criar_usuario(msg.from_user.id)
    bot.send_message(msg.chat.id, f"🆔 Seu ID é:\n\n`{msg.from_user.id}`", parse_mode="Markdown")

def bonus_recarga(valor):
    valor = float(valor or 0)
    if valor >= 200:
        return 25.0
    if valor >= 100:
        return 10.0
    if valor >= 50:
        return 2.0
    return 0.0

def menu_carteira(chat_id, user_id):
    criar_usuario(user_id)
    saldo = get_saldo(user_id)
    kb = types.InlineKeyboardMarkup()
    botoes_recarga = []
    for valor in (20, 30, 50, 100, 200):
        texto = dinheiro(valor)
        b = bonus_recarga(valor)
        if b:
            texto += f" +{dinheiro(b)}"
        botoes_recarga.append(
            types.InlineKeyboardButton(texto, callback_data=f"recarga_{valor}")
        )

    # Compatível com versões do pyTelegramBotAPI que não possuem kb.insert().
    kb.row(*botoes_recarga[:3])
    kb.row(*botoes_recarga[3:])
    kb.row(types.InlineKeyboardButton("✏️ Outro valor", callback_data="recarga_outro"))
    kb.add(types.InlineKeyboardButton("📜 Histórico de recargas", callback_data="recarga_historico"))
    bot.send_message(chat_id, f"💰 *Minha Carteira*\n\nSaldo disponível: *{dinheiro(saldo)}*\n\nEscolha um valor para adicionar via PIX:", parse_mode="Markdown", reply_markup=kb)

def mostrar_historico_recargas(chat_id, user_id):
    conn=db(); rows=conn.execute("SELECT * FROM recargas WHERE user_id=? ORDER BY id DESC LIMIT 10",(user_id,)).fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id,"📭 Você ainda não possui recargas confirmadas."); return
    linhas=["📜 *Últimas recargas*\n"]
    for r in rows:
        linhas.append(f"#{r['id']} • {dinheiro(r['valor_pago'])} + bônus {dinheiro(r['bonus'])}\n✅ Creditado: {dinheiro(r['valor_creditado'])} • {r['criado_em']}")
    bot.send_message(chat_id,"\n\n".join(linhas),parse_mode="Markdown")

def iniciar_pagamento_recarga(chat_id, user, valor, gateway):
    nome=getattr(user,'first_name',None) or 'Cliente Telegram'
    if gateway=='pixgo':
        doc=documento_pix_salvo(user.id)
        if not doc:
            usuarios_deposito[user.id]={'etapa':'cpf','tipo':'deposito','valor':valor,'gateway':'pixgo'}
            bot.send_message(chat_id,f"💰 Recarga: *{dinheiro(valor)}*\n\n📄 Informe seu CPF/CNPJ somente nesta primeira utilização do PixGo.",parse_mode='Markdown'); return
    else: doc=None
    conn=db(); cur=conn.cursor(); cur.execute("INSERT INTO pedidos (user_id,valor,tipo_pagamento,status,observacao,gateway) VALUES (?,?,'deposito','pendente','Depósito de saldo',?)",(user.id,valor,gateway)); pedido_id=cur.lastrowid; conn.commit(); conn.close()
    status,data,pay_id,pix_copia,qr=gerar_pagamento(valor,f'Depósito #{pedido_id}',pedido_id,gateway,doc,nome)
    if status!=200 or not pix_copia:
        bot.send_message(chat_id,f"❌ Erro no {nome_gateway(gateway)} ao gerar PIX:\n{data}"); return
    conn=db(); conn.execute('UPDATE pedidos SET pixgo_id=?,pix_copia=?,qr_image_url=?,gateway=? WHERE id=?',(pay_id,pix_copia,qr or '',gateway,pedido_id)); conn.commit(); conn.close()
    enviar_pix_ao_cliente(chat_id,pedido_id,valor,pix_copia,qr,nome_gateway(gateway),gateway)

def escolher_gateway_recarga(chat_id,user,valor):
    pc=pagamento_config()
    if not pc['ativos']: bot.send_message(chat_id,'⚠️ Pagamentos PIX temporariamente desativados.'); return
    if len(pc['ativos'])==1: return iniciar_pagamento_recarga(chat_id,user,valor,pc['ativos'][0])
    usuarios_deposito[user.id]={'etapa':'gateway_recarga','tipo':'deposito','valor':valor}
    kb=types.InlineKeyboardMarkup(row_width=2)
    if pc['pixgo']: kb.add(types.InlineKeyboardButton('⚡ PixGo',callback_data=f'recgw_pixgo_{valor}'))
    if pc['mercadopago']: kb.add(types.InlineKeyboardButton('💙 Mercado Pago',callback_data=f'recgw_mercadopago_{valor}'))
    bot.send_message(chat_id,'💳 *Escolha a forma de pagamento:*',parse_mode='Markdown',reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith('recgw_'))
def recarga_gateway_callback(call):
    bot.answer_callback_query(call.id)
    m=re.match(r'^recgw_(pixgo|mercadopago)_([0-9.]+)$',call.data or '')
    if not m:return
    gateway,valor=m.group(1),float(m.group(2))
    if gateway not in pagamento_config()['ativos']: bot.send_message(call.message.chat.id,'⚠️ Esta forma de pagamento foi desativada.'); return
    usuarios_deposito.pop(call.from_user.id,None)
    iniciar_pagamento_recarga(call.message.chat.id,call.from_user,valor,gateway)

@bot.callback_query_handler(func=lambda c: c.data.startswith("recarga_"))
def callbacks_recarga(call):
    bot.answer_callback_query(call.id)
    uid=call.from_user.id
    if call.data == "recarga_historico":
        mostrar_historico_recargas(call.message.chat.id,uid); return
    if call.data == "recarga_outro":
        usuarios_deposito[uid]={"etapa":"valor","tipo":"deposito"}
        bot.send_message(call.message.chat.id,"✏️ Digite o valor da recarga.\nValor mínimo: R$ 10,00\n\nPara cancelar: /cancelar"); return
    try:
        valor=float(call.data.split("_",1)[1])
    except Exception:
        return
    b=bonus_recarga(valor)
    doc=documento_pix_salvo(uid)
    if doc:
        conn=db(); cur=conn.cursor(); cur.execute("INSERT INTO pedidos (user_id, valor, tipo_pagamento, status, observacao) VALUES (?, ?, 'deposito', 'pendente', 'Depósito de saldo')",(uid,valor)); pedido_id=cur.lastrowid; conn.commit(); conn.close()
        status,data,pixgo_id,pix_copia,qr_image_url=gerar_pix(valor,f"Depósito #{pedido_id}",pedido_id,doc,getattr(call.from_user,'first_name',None) or 'Cliente Telegram')
        if status!=200: bot.send_message(call.message.chat.id,f"❌ Erro ao gerar Pix:\n{data}"); return
        conn=db(); conn.execute("UPDATE pedidos SET pixgo_id=?, pix_copia=?, qr_image_url=? WHERE id=?",(pixgo_id,pix_copia,qr_image_url or '',pedido_id)); conn.commit(); conn.close()
        enviar_pix_ao_cliente(call.message.chat.id,pedido_id,valor,pix_copia,qr_image_url,doc); return
    usuarios_deposito[uid]={"etapa":"cpf","tipo":"deposito","valor":valor}
    bot.send_message(call.message.chat.id,f"💰 Recarga: *{dinheiro(valor)}*\n🎁 Bônus: *{dinheiro(b)}*\n✅ Total na carteira: *{dinheiro(valor+b)}*\n\n📄 Informe seu *CPF ou CNPJ* somente nesta primeira utilização do PixGo.",parse_mode="Markdown")

def texto_normalizado(valor):
    """Normaliza textos de botões, removendo variações invisíveis de emoji."""
    texto = unicodedata.normalize("NFKC", str(valor or ""))
    texto = texto.replace("\ufe0f", "").replace("\u200d", "")
    return " ".join(texto.strip().casefold().split())


def texto_corresponde(valor, *termos):
    texto = texto_normalizado(valor)
    return any(texto == texto_normalizado(termo) for termo in termos)

@bot.message_handler(commands=["carteira"])
def carteira_comando(msg):
    menu_carteira(msg.chat.id, msg.from_user.id)

@bot.message_handler(func=lambda m: texto_corresponde(
    getattr(m, "text", ""),
    "Carteira", "Carteira", "💰 Meu saldo", "Meu saldo"
))
def saldo_cliente(msg):
    criar_usuario(msg.from_user.id, getattr(msg.from_user, "first_name", ""), getattr(msg.from_user, "username", ""))
    menu_carteira(msg.chat.id, msg.from_user.id)

@bot.callback_query_handler(func=lambda c: c.data == "abrir_carteira")
def abrir_carteira_callback(call):
    bot.answer_callback_query(call.id)
    menu_carteira(call.message.chat.id, call.from_user.id)

@bot.message_handler(func=lambda m: m.text == "💳 Depositar")
def depositar(msg):
    criar_usuario(msg.from_user.id)
    usuarios_deposito[msg.from_user.id] = {'etapa': 'valor'}
    bot.send_message(msg.chat.id, "💳 Digite o valor do depósito.\n\nExemplo: `20`\nPara cancelar: /cancelar", parse_mode="Markdown")

def parse_valor_monetario(texto):
    bruto = str(texto or "").strip().replace("R$", "").replace("r$", "").replace(" ", "")
    if not bruto:
        return None
    if "," in bruto and "." in bruto:
        bruto = bruto.replace(".", "").replace(",", ".")
    else:
        bruto = bruto.replace(",", ".")
    try:
        valor = round(float(bruto), 2)
        return valor if valor > 0 else None
    except (TypeError, ValueError):
        return None


@bot.message_handler(func=lambda m: isinstance(usuarios_deposito.get(m.from_user.id), dict) and usuarios_deposito.get(m.from_user.id, {}).get('etapa') == 'valor' and parse_valor_monetario(getattr(m, 'text', '')) is not None)
def receber_deposito(msg):
    valor = parse_valor_monetario(msg.text)
    if valor < 10:
        bot.send_message(msg.chat.id, "❌ Valor mínimo para depósito: R$ 10,00")
        return
    usuarios_deposito.pop(msg.from_user.id,None)
    escolher_gateway_recarga(msg.chat.id,msg.from_user,valor)


def enviar_pix_ao_cliente(chat_id, pedido_id, valor, pix_copia, qr_image_url, doc='CPF/CNPJ cadastrado', gateway='pixgo'):
    legenda=(f"✅ *PIX GERADO*\n\n🆔 Pedido: *#{pedido_id}*\n💰 Valor: *{dinheiro(valor)}*\n🧾 Pagador: *{doc}*\n\n📲 Escaneie o QR Code ou copie o código abaixo.")
    if qr_image_url:
        try:
            foto = base64.b64decode(str(qr_image_url).replace('data:image/png;base64,','')) if gateway=='mercadopago' else qr_image_url
            bot.send_photo(chat_id,foto,caption=legenda,parse_mode='Markdown')
        except Exception as e:
            print('ERRO AO ENVIAR QR PIX:',e); bot.send_message(chat_id,legenda,parse_mode='Markdown')
    else: bot.send_message(chat_id,legenda,parse_mode='Markdown')
    pix_seguro=html.escape(str(pix_copia or ''))
    bot.send_message(chat_id,f"<b>PIX copia e cola:</b>\n\n<pre>{pix_seguro}</pre>",parse_mode='HTML')
    kb=types.InlineKeyboardMarkup(row_width=1); kb.add(types.InlineKeyboardButton("✅ JÁ PAGUEI — VERIFICAR",callback_data=f"verificar_pix_{pedido_id}"))
    bot.send_message(chat_id,"Assim que o pagamento for aprovado, seu saldo será atualizado automaticamente. ✅",reply_markup=kb)

@bot.message_handler(func=lambda m: isinstance(usuarios_deposito.get(m.from_user.id), dict) and usuarios_deposito.get(m.from_user.id, {}).get("etapa") == "cpf")
def receber_cpf_pix(msg):
    estado = usuarios_deposito.get(msg.from_user.id) or {}
    doc = only_digits(msg.text)
    if not validar_documento_pixgo(doc):
        bot.send_message(msg.chat.id, "❌ CPF/CNPJ inválido.\n\nEnvie somente números com dígito válido.\n\nPara cancelar: /cancelar")
        return

    salvar_documento_pix(msg.from_user.id, doc)
    valor = float(estado.get("valor", 0))
    tipo = estado.get("tipo")
    nome_pagador = getattr(msg.from_user, "first_name", None) or "Cliente Telegram"

    if tipo == "deposito":
        usuarios_deposito.pop(msg.from_user.id, None)
        conn = db(); cur = conn.cursor()
        gateway=estado.get('gateway','pixgo')
        cur.execute("INSERT INTO pedidos (user_id, valor, tipo_pagamento, status, observacao, gateway) VALUES (?, ?, 'deposito', 'pendente', 'Depósito de saldo', ?)", (msg.from_user.id, valor, gateway))
        pedido_id = cur.lastrowid; conn.commit(); conn.close()
        status, data, pixgo_id, pix_copia, qr_image_url = gerar_pagamento(valor, f"Depósito #{pedido_id}", pedido_id, gateway, doc, nome_pagador)
    else:
        pedido_id = int(estado.get("pedido_id", 0))
        produto_nome = estado.get("produto_nome", "Produto")
        gateway=estado.get('gateway','pixgo')
        status, data, pixgo_id, pix_copia, qr_image_url = gerar_pagamento(valor, f"Compra {produto_nome} #{pedido_id}", pedido_id, gateway, doc, nome_pagador)
        usuarios_deposito.pop(msg.from_user.id, None)

    if status != 200:
        bot.send_message(msg.chat.id, f"❌ Erro ao gerar Pix:\n{data}")
        return

    conn = db()
    conn.execute("UPDATE pedidos SET pixgo_id=?, pix_copia=?, qr_image_url=?, gateway=? WHERE id=?", (pixgo_id, pix_copia, qr_image_url or '', gateway, pedido_id))
    conn.commit(); conn.close()

    enviar_pix_ao_cliente(msg.chat.id, pedido_id, valor, pix_copia, qr_image_url, doc, gateway)

@bot.message_handler(func=lambda m: usuarios_deposito.get(m.from_user.id))
def deposito_invalido(msg):
    etapa = (usuarios_deposito.get(msg.from_user.id) or {}).get("etapa")
    if etapa == "cpf":
        bot.send_message(msg.chat.id, "❌ Envie somente um CPF ou CNPJ válido, usando apenas números.\nOu envie /cancelar")
    else:
        bot.send_message(msg.chat.id, "❌ Digite somente o valor. Exemplo: 20 ou 20,50\nOu envie /cancelar")

# =========================
# LOJA eSIM DINÂMICA — navegação em uma única mensagem
# =========================
def _esim_produtos(operadora=None):
    conn = db()
    params=[]
    where="ativo=1 AND UPPER(TRIM(categoria)) IN ('ESIM','COMPRA ESIM')"
    if operadora:
        where += " AND UPPER(nome) LIKE ?"
        params.append(f"%{operadora.upper()}%")
    rows=conn.execute(f"SELECT * FROM produtos WHERE {where} ORDER BY id DESC", params).fetchall()
    conn.close()
    return rows

def _loja_esim_markup():
    kb=types.InlineKeyboardMarkup(row_width=3)
    kb.row(
        _btn_inline("📶 TIM", "lojaop_tim", "primary", "btn_icon_tim"),
        _btn_inline("🔴 CLARO", "lojaop_claro", "danger", "btn_icon_claro"),
        _btn_inline("🟣 VIVO", "lojaop_vivo", "success", "btn_icon_vivo")
    )
    kb.row(_btn_inline("TODOS OS eSIM", "lojaop_todos", "primary", "btn_icon_esim"))
    kb.row(_btn_inline("VOLTAR AO MENU", "lojavoltar_menu", None, "btn_icon_voltar"))
    return kb

def _editar_loja(call, caption, markup, foto=None):
    """Mantém a navegação no mesmo card sempre que o Telegram permitir."""
    try:
        if foto:
            media=types.InputMediaPhoto(foto, caption=caption, parse_mode="Markdown")
            bot.edit_message_media(media=media, chat_id=call.message.chat.id, message_id=call.message.message_id, reply_markup=markup)
        else:
            # Foto, GIF/animação e vídeo usam legenda; texto puro usa edit_message_text.
            if getattr(call.message, 'photo', None) or getattr(call.message, 'animation', None) or getattr(call.message, 'video', None):
                bot.edit_message_caption(caption=caption, chat_id=call.message.chat.id, message_id=call.message.message_id, parse_mode="Markdown", reply_markup=markup)
            else:
                bot.edit_message_text(caption, call.message.chat.id, call.message.message_id, parse_mode="Markdown", reply_markup=markup)
        return True
    except Exception as e:
        print('LOJA ESIM EDIT FALLBACK:', e)
        try:
            bot.send_message(call.message.chat.id, caption, parse_mode="Markdown", reply_markup=markup)
        except Exception:
            pass
        return False

def abrir_loja_esim(call):
    texto=("📲 *COMPRAR eSIM*\n"
           "━━━━━━━━━━━━━━━━\n\n"
           "Escolha sua operadora para ver os planos disponíveis.\n\n"
           "⚡ Entrega automática após a compra\n"
           f"💰 Seu saldo: *{dinheiro(get_saldo(call.from_user.id))}*")
    anim=cfg('animacao_esim','').strip()
    if anim:
        try:
            bot.send_animation(call.message.chat.id, anim, caption=texto, parse_mode='Markdown', reply_markup=_loja_esim_markup()); return
        except Exception as e: print('ERRO ANIMACAO ESIM:',e)
    _editar_loja(call, texto, _loja_esim_markup())

@bot.callback_query_handler(func=lambda c: c.data.startswith("lojaop_"))
def loja_esim_operadora(call):
    bot.answer_callback_query(call.id)
    op=call.data.split('_',1)[1]
    produtos=_esim_produtos(None if op=='todos' else op)
    if not produtos:
        kb=types.InlineKeyboardMarkup()
        kb.row(_btn_inline("OPERADORAS", "loja_operadoras", None, "btn_icon_voltar"))
        _editar_loja(call, "❌ *Nenhum eSIM disponível nesta operadora no momento.*", kb)
        return
    # abre o primeiro produto e permite navegar sem criar novas mensagens
    _mostrar_produto_loja(call, produtos, 0, op)

def _mostrar_produto_loja(call, produtos, idx, op):
    idx=max(0,min(idx,len(produtos)-1)); p=produtos[idx]
    qtd=qtd_estoque_para_produto(p)
    saldo=get_saldo(call.from_user.id)
    disponivel=(entrega_efetiva(p)=='manual' or qtd>0)
    estoque=(f"{qtd} disponível" if entrega_efetiva(p)=='automatico' else "Entrega manual")
    texto=(f"📲 *{p['nome']}*\n"
           "━━━━━━━━━━━━━━━━\n\n"
           f"💰 Preço: *{dinheiro(p['preco'])}*\n"
           f"📦 Estoque: *{estoque}*\n"
           f"⚡ Entrega: *{'Automática' if entrega_efetiva(p)=='automatico' else 'Manual'}*\n"
           f"⏱ Validade: *{p['validade'] or 'Conforme anúncio'}*\n"
           f"💵 Seu saldo: *{dinheiro(saldo)}*\n\n"
           f"{p['descricao'] or ''}\n\n"
           f"Plano {idx+1} de {len(produtos)}")
    kb=types.InlineKeyboardMarkup(row_width=2)
    if disponivel:
        kb.row(_btn_inline(f"COMPRAR {dinheiro(p['preco'])}", f"prod_{p['id']}", "success", "btn_icon_comprar"))
    else:
        kb.row(_btn_inline("ESGOTADO", "produto_esgotado", "danger", "btn_icon_suporte"))
    nav=[]
    if idx>0: nav.append(_btn_inline("ANTERIOR", f"lojaprod_{op}_{idx-1}", None, "btn_icon_anterior"))
    if idx<len(produtos)-1: nav.append(_btn_inline("PRÓXIMO", f"lojaprod_{op}_{idx+1}", "primary", "btn_icon_proximo"))
    if nav: kb.row(*nav)
    kb.row(_btn_inline("OPERADORAS", "loja_operadoras", None, "btn_icon_voltar"))
    foto=(p['foto_file_id'] or '').strip() if 'foto_file_id' in p.keys() else ''
    if not foto: foto=banner_por_operadora('' if op=='todos' else op)
    _editar_loja(call, texto, kb, foto or None)

@bot.callback_query_handler(func=lambda c: c.data.startswith("lojaprod_"))
def loja_esim_paginacao(call):
    bot.answer_callback_query(call.id)
    _,op,idx=call.data.split('_',2)
    produtos=_esim_produtos(None if op=='todos' else op)
    if produtos: _mostrar_produto_loja(call, produtos, int(idx), op)

@bot.callback_query_handler(func=lambda c: c.data == "loja_operadoras")
def loja_esim_voltar_operadoras(call):
    bot.answer_callback_query(call.id)
    abrir_loja_esim(call)

@bot.callback_query_handler(func=lambda c: c.data == "lojavoltar_menu")
def loja_esim_voltar_menu(call):
    bot.answer_callback_query(call.id)
    criar_usuario(call.from_user.id, getattr(call.from_user, 'first_name', '') or '', getattr(call.from_user, 'username', '') or '')
    texto = texto_start(call.from_user.id)
    _editar_loja(call, texto, menu_cliente(call.from_user.id))

@bot.message_handler(func=lambda m: m.text == "📱 Comprar eSIM")
def comprar_esim_v2(msg):
    kb = types.InlineKeyboardMarkup(row_width=3)
    kb.add(
        types.InlineKeyboardButton("🔵 TIM", callback_data="op_tim"),
        types.InlineKeyboardButton("🔴 CLARO", callback_data="op_claro"),
        types.InlineKeyboardButton("🟣 VIVO", callback_data="op_vivo"),
    )
    kb.add(types.InlineKeyboardButton("📱 Todos eSIM", callback_data="cat_eSIM"))
    bot.send_message(msg.chat.id, "📱 *Escolha a operadora:*", parse_mode="Markdown", reply_markup=kb)

@bot.message_handler(func=lambda m: m.text == "📺 Comprar IPTV")
def comprar_iptv_v2(msg):
    listar_produtos_filtrados(msg.chat.id, categoria="IPTV")

@bot.message_handler(func=lambda m: bool(m.text) and m.text in ("COMPRA ESIM", "COMPRA IPTV", "🛒 COMPRA IPTV"))
def comprar_categoria_dinamica(msg):
    """Abre diretamente os produtos da categoria, sem filtro por operadora."""
    categoria = msg.text.replace("🛒 ", "", 1).replace("📺 ", "", 1).strip()
    listar_produtos_filtrados(msg.chat.id, categoria=categoria)

@bot.callback_query_handler(func=lambda c: c.data.startswith("op_"))
def listar_operadora_v2(call):
    op = call.data.split("_", 1)[1]
    listar_produtos_filtrados(call.message.chat.id, categoria="eSIM", operadora=op)

@bot.message_handler(func=lambda m: m.text == "🛒 Comprar Produtos")
def comprar_produtos(msg):
    criar_usuario(msg.from_user.id)
    conn = db()
    cats = conn.execute("""
        SELECT c.nome AS categoria, COUNT(p.id) AS qtd
        FROM categorias c
        JOIN produtos p ON UPPER(p.categoria)=UPPER(c.nome) AND p.ativo=1
        WHERE c.ativo=1
        GROUP BY c.id, c.nome
        HAVING COUNT(p.id) > 0
        ORDER BY c.nome COLLATE NOCASE
    """).fetchall()
    conn.close()
    if not cats:
        bot.send_message(msg.chat.id, "❌ Nenhum produto disponível no momento.")
        return
    kb = types.InlineKeyboardMarkup()
    for c in cats:
        kb.add(types.InlineKeyboardButton(f"{c['categoria']} ({c['qtd']})", callback_data=f"cat_{c['categoria']}"))
    bot.send_message(msg.chat.id, "🛒 Escolha uma categoria:", reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("cat_"))
def listar_categoria(call):
    categoria = call.data[4:]
    conn = db()
    produtos = conn.execute("SELECT * FROM produtos WHERE ativo=1 AND categoria=? ORDER BY id DESC", (categoria,)).fetchall()
    conn.close()
    kb = types.InlineKeyboardMarkup()
    texto = f"📦 *{categoria}*\n━━━━━━━━━━━━━━\n\n"
    for p in produtos:
        qtd = qtd_estoque_para_produto(p)
        estoque_txt = f"📥 Estoque automático: {qtd}" if entrega_efetiva(p) == 'automatico' else "📤 Entrega manual"
        texto += f"🆔 {p['id']} - *{p['nome']}*\n💰 {dinheiro(p['preco'])}\n⏱ {p['validade'] or '-'}\n{estoque_txt}\n\n"
        if entrega_efetiva(p) == 'manual' or qtd > 0:
            kb.add(types.InlineKeyboardButton(f"Comprar {p['nome']} - {dinheiro(p['preco'])}", callback_data=f"prod_{p['id']}"))
    bot.send_message(call.message.chat.id, texto, parse_mode="Markdown", reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data == "produto_esgotado")
def produto_esgotado(call):
    bot.answer_callback_query(call.id, "Este produto está esgotado no momento.", show_alert=True)

@bot.callback_query_handler(func=lambda c: c.data.startswith("prod_"))
def ver_produto(call, responder_callback=True):
    pid = int(call.data.split("_",1)[1])
    user_id = call.from_user.id
    criar_usuario(user_id)
    conn = db()
    p = conn.execute("SELECT * FROM produtos WHERE id=? AND ativo=1", (pid,)).fetchone()
    u = conn.execute("SELECT saldo FROM usuarios WHERE user_id=?", (user_id,)).fetchone()
    qtd = qtd_estoque_para_produto(p) if p else 0
    conn.close()
    if not p:
        if responder_callback and getattr(call,'id',None): bot.answer_callback_query(call.id, "Produto indisponível.")
        else: bot.send_message(call.message.chat.id,"❌ Produto indisponível no momento.")
        return
    if entrega_efetiva(p) == 'automatico' and qtd <= 0:
        if responder_callback and getattr(call,'id',None): bot.answer_callback_query(call.id, "Produto sem estoque automático.")
        else: bot.send_message(call.message.chat.id,"❌ Produto sem estoque no momento.")
        return
    fonte=(p['fonte'] if 'fonte' in p.keys() else 'auto') or 'auto'
    if fonte=='herosms': return hero_sms.offer(call,pid)
    if produto_eh_esim(p) and produto_usa_esim_central(p):
        if not shared_esim_ativo():
            bot.send_message(call.message.chat.id, '⚠️ Estoque central temporariamente indisponível. Não é possível iniciar o pagamento.'); return
        opcoes=shared_esim_request('GET', 'ddds', params={'plan': shared_esim_plan_for(p)}) or {}
        if not opcoes.get('ok'):
            bot.send_message(call.message.chat.id, '⚠️ Consulta ao Central falhou. Tente novamente.'); return
        ddds=opcoes.get('ddds') or []
        aleatorios=int(opcoes.get('random_available') or 0)
        kb=types.InlineKeyboardMarkup(row_width=2)
        for item in ddds:
            d=str(item.get('ddd','')); q=int(item.get('available') or 0)
            if re.fullmatch(r'\d{2}', d) and q>0: kb.add(types.InlineKeyboardButton(f"📍 DDD {d} • {q} disp.", callback_data=f"shared_ddd_{pid}_{d}"))
        if aleatorios>0:
            kb.add(types.InlineKeyboardButton(f"🎲 Comprar ALEATÓRIO • {aleatorios} disp.", callback_data=f"shared_ddd_{pid}_ALEATORIO"))
        if not any(re.fullmatch(r'\d{2}',str(x.get('ddd',''))) and int(x.get('available') or 0)>0 for x in ddds) and aleatorios<=0:
            bot.send_message(call.message.chat.id, '❌ Nenhum eSIM disponível no Central para este plano.'); return
        kb.add(types.InlineKeyboardButton("⬅️ Voltar", callback_data="loja_operadoras"))
        bot.send_message(call.message.chat.id, f"📍 *Escolha o DDD ou eSIM ALEATÓRIO* para *{p['nome']}*:\n\nApenas opções com estoque aparecem abaixo.", parse_mode="Markdown", reply_markup=kb); return
@bot.callback_query_handler(func=lambda c: c.data.startswith("shared_ddd_"))
def escolher_ddd_compartilhado(call):
    bot.answer_callback_query(call.id)
    m=re.match(r"^shared_ddd_(\d+)_(\d{2}|ALEATORIO)$",call.data or '')
    if not m: return
    pid,ddd=int(m.group(1)),m.group(2)
    conn=db(); p=conn.execute("SELECT * FROM produtos WHERE id=? AND ativo=1",(pid,)).fetchone(); conn.close()
    if not p: return
    if ddd == 'ALEATORIO':
        data=shared_esim_request('GET','ddds',params={'plan':shared_esim_plan_for(p)}) or {}
        disponivel=int(data.get('random_available') or 0)
    else:
        data=shared_esim_request('GET','stock',params={'plan':shared_esim_plan_for(p),'ddd':ddd}) or {}
        disponivel=int(data.get('available') or 0)
    if not data.get('ok') or disponivel<=0:
        bot.send_message(call.message.chat.id,"❌ Opção sem estoque confirmado ou Central indisponível. Escolha outra ou tente novamente."); return
    kb=types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("✅ Comprar com saldo",callback_data=f"saldo_{pid}_{ddd}"))
    kb.add(types.InlineKeyboardButton("💳 Pagar no PIX",callback_data=f"pay_{pid}_{ddd}"))
    bot.send_message(call.message.chat.id,f"📱 *{p['nome']}*\n📍 DDD: *{ddd}*\n💰 Valor: *{dinheiro(p['preco'])}*\n\nEscolha a forma de pagamento:",parse_mode='Markdown',reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("saldo_"))
def pagar_saldo(call):
    partes=call.data.split("_"); pid=int(partes[1]); selected_ddd=partes[2] if len(partes)>2 and (re.fullmatch(r"\d{2}",partes[2]) or partes[2]=="ALEATORIO") else ""; user_id = call.from_user.id
    conn = db(); cur = conn.cursor()
    p = cur.execute("SELECT * FROM produtos WHERE id=? AND ativo=1", (pid,)).fetchone()
    u = cur.execute("SELECT saldo FROM usuarios WHERE user_id=?", (user_id,)).fetchone()
    if not p:
        conn.close(); return
    if p['fonte']=='herosms':
        conn.close(); return hero_sms.offer(call,pid)
    valido, aviso = validar_esim_central_antes_pagamento(p, selected_ddd)
    if not valido:
        conn.close(); bot.send_message(call.message.chat.id, aviso); return
    saldo = u['saldo'] if u else 0
    if saldo < p['preco']:
        conn.close();
        falta = p['preco'] - saldo
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("💳 Recarregar carteira", callback_data="abrir_deposito"))
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="cancelar_compra"))
        bot.send_message(call.message.chat.id, f"❌ *Saldo insuficiente*\n\n💰 Produto: {dinheiro(p['preco'])}\n💵 Seu saldo: {dinheiro(saldo)}\n⚠️ Falta recarregar: *{dinheiro(falta)}*", parse_mode="Markdown", reply_markup=kb); return
    if entrega_efetiva(p) == 'automatico':
        qtd = qtd_estoque_para_produto(p)
        if qtd <= 0:
            conn.close(); bot.send_message(call.message.chat.id, "❌ Produto sem estoque no momento."); return
    cur.execute("UPDATE usuarios SET saldo=saldo-? WHERE user_id=?", (p['preco'], user_id))
    cur.execute("INSERT INTO pedidos (user_id, produto_id, valor, tipo_pagamento, status, pago_em, selected_ddd) VALUES (?, ?, ?, 'saldo', 'pago', CURRENT_TIMESTAMP, ?)", (user_id, pid, p['preco'], selected_ddd))
    pedido_id = cur.lastrowid; conn.commit(); conn.close()
    bot.send_message(call.message.chat.id, f"✅ Pedido aprovado!\n🆔 Pedido: #{pedido_id}\n📦 Produto: {p['nome']}")
    entregar_automatico(pedido_id)

@bot.callback_query_handler(func=lambda c: c.data in ("abrir_deposito", "cancelar_compra"))
def atalhos_compra(call):
    bot.answer_callback_query(call.id)
    if call.data == "abrir_deposito":
        menu_carteira(call.message.chat.id, call.from_user.id)
    else:
        bot.send_message(call.message.chat.id, "❌ Compra cancelada.", reply_markup=types.ReplyKeyboardRemove())
        enviar_start(call.message.chat.id, call.from_user.id)

@bot.callback_query_handler(func=lambda c: c.data.startswith("pay_"))
def escolher_gateway_compra(call):
    bot.answer_callback_query(call.id)
    partes=call.data.split('_'); pid=int(partes[1]); ddd=partes[2] if len(partes)>2 else ''
    pc=pagamento_config()
    if not pc['ativos']:
        bot.send_message(call.message.chat.id,'⚠️ Pagamentos PIX temporariamente desativados.'); return
    if len(pc['ativos']) == 1:
        return iniciar_pagamento_produto(call,pid,ddd,pc['ativos'][0])
    kb=types.InlineKeyboardMarkup(row_width=2)
    if pc['pixgo']: kb.add(types.InlineKeyboardButton('⚡ PixGo',callback_data=f'gw_pixgo_{pid}_{ddd or "0"}'))
    if pc['mercadopago']: kb.add(types.InlineKeyboardButton('💙 Mercado Pago',callback_data=f'gw_mercadopago_{pid}_{ddd or "0"}'))
    bot.send_message(call.message.chat.id,'💳 *Escolha a forma de pagamento:*',parse_mode='Markdown',reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith('gw_'))
def gateway_compra_callback(call):
    bot.answer_callback_query(call.id)
    m=re.match(r'^gw_(pixgo|mercadopago)_(\d+)_(\d{2}|ALEATORIO|0)$',call.data or '')
    if not m:return
    gateway,pid,ddd=m.group(1),int(m.group(2)),m.group(3)
    if gateway not in pagamento_config()['ativos']:
        bot.send_message(call.message.chat.id,'⚠️ Esta forma de pagamento foi desativada.'); return
    iniciar_pagamento_produto(call,pid,'' if ddd=='0' else ddd,gateway)

def iniciar_pagamento_produto(call,pid,selected_ddd,gateway):
    user_id=call.from_user.id
    conn=db(); cur=conn.cursor(); p=cur.execute('SELECT * FROM produtos WHERE id=? AND ativo=1',(pid,)).fetchone()
    if not p: conn.close(); return
    if p['fonte']=='herosms': conn.close(); return hero_sms.offer(call,pid)
    valido, aviso = validar_esim_central_antes_pagamento(p, selected_ddd)
    if not valido:
        conn.close(); bot.send_message(call.message.chat.id, aviso); return
    if entrega_efetiva(p)=='automatico' and qtd_estoque_para_produto(p)<=0:
        conn.close(); bot.send_message(call.message.chat.id,'❌ Produto sem estoque no momento.'); return
    cur.execute("INSERT INTO pedidos (user_id,produto_id,valor,tipo_pagamento,status,selected_ddd,gateway) VALUES (?,?,?,'pix','pendente',?,?)",(user_id,pid,p['preco'],selected_ddd,gateway))
    pedido_id=cur.lastrowid; conn.commit(); conn.close()
    return iniciar_pix_pedido_existente(call,p,pedido_id,gateway)

def iniciar_pix_pedido_existente(call,p,pedido_id,gateway):
    user_id=call.from_user.id
    nome=getattr(call.from_user,'first_name',None) or 'Cliente Telegram'
    if gateway=='pixgo':
        doc=documento_pix_salvo(user_id)
        if not doc:
            usuarios_deposito[user_id]={'etapa':'cpf','tipo':'compra','valor':float(p['preco']),'pedido_id':pedido_id,'produto_nome':p['nome'],'gateway':'pixgo'}
            bot.send_message(call.message.chat.id,f"🧾 Pedido *#{pedido_id}* criado.\n📦 *{p['nome']}*\n\n📄 Informe seu CPF/CNPJ somente nesta primeira utilização do PixGo.",parse_mode='Markdown'); return
    else: doc=None
    status,data,pay_id,pix_copia,qr=gerar_pagamento(float(p['preco']),f"Compra {p['nome']} #{pedido_id}",pedido_id,gateway,doc,nome)
    if status!=200 or not pix_copia:
        bot.send_message(call.message.chat.id,f"❌ Erro no {nome_gateway(gateway)} ao gerar PIX:\n{data}"); return
    conn=db(); conn.execute('UPDATE pedidos SET pixgo_id=?,pix_copia=?,qr_image_url=?,gateway=? WHERE id=?',(pay_id,pix_copia,qr or '',gateway,pedido_id)); conn.commit(); conn.close()
    enviar_pix_ao_cliente(call.message.chat.id,pedido_id,float(p['preco']),pix_copia,qr,nome_gateway(gateway),gateway)

@bot.message_handler(func=lambda m: m.text == "Meus Pedidos")
def meus_pedidos(msg):
    conn = db()
    pedidos = conn.execute("""
        SELECT pedidos.*, produtos.nome, produtos.categoria FROM pedidos
        LEFT JOIN produtos ON produtos.id=pedidos.produto_id
        WHERE pedidos.user_id=? ORDER BY pedidos.id DESC LIMIT 10
    """, (msg.from_user.id,)).fetchall()
    conn.close()
    if not pedidos:
        bot.send_message(msg.chat.id, "📦 Você ainda não tem pedidos."); return
    texto = "📦 *Meus pedidos*\n\n"
    for p in pedidos:
        nome = p['nome'] or p['observacao'] or 'Depósito'
        texto += f"#{p['id']} - {nome} - {p['status']} - {dinheiro(p['valor'])}\n"
    bot.send_message(msg.chat.id, texto, parse_mode="Markdown")

@bot.message_handler(func=lambda m: m.text == "👥 Indicar Amigos")
def indicar(msg):
    bot.send_message(msg.chat.id, f"👥 Seu link de indicação:\nhttps://t.me/{bot.get_me().username}?start={msg.from_user.id}")

@bot.message_handler(func=lambda m: m.text == "Minha Conta")
def minha_conta(msg):
    criar_usuario(msg.from_user.id, msg.from_user.first_name or '', msg.from_user.username or '')
    conn = db()
    u = conn.execute("SELECT * FROM usuarios WHERE user_id=?", (msg.from_user.id,)).fetchone()
    total = conn.execute("SELECT COUNT(*) c FROM pedidos WHERE user_id=? AND status NOT IN ('cancelado','pendente')", (msg.from_user.id,)).fetchone()['c']
    gasto = conn.execute("SELECT COALESCE(SUM(valor),0) s FROM pedidos WHERE user_id=? AND status IN ('pago','aguardando_envio','entregue')", (msg.from_user.id,)).fetchone()['s']
    conn.close()
    usuario = f"@{msg.from_user.username}" if msg.from_user.username else "Não informado"
    texto = (
        "👤 *MINHA CONTA*\n"
        "━━━━━━━━━━━━━━\n\n"
        f"🆔 ID: `{msg.from_user.id}`\n"
        f"👤 Nome: *{msg.from_user.first_name or 'Cliente'}*\n"
        f"🔗 Usuário: *{usuario}*\n"
        f"💰 Saldo: *{dinheiro(u['saldo'] if u else 0)}*\n"
        f"📦 Compras: *{total}*\n"
        f"💳 Total comprado: *{dinheiro(gasto)}*"
    )
    bot.send_message(msg.chat.id, texto, parse_mode="Markdown")

@bot.message_handler(func=lambda m: m.text == "Suporte")
def suporte(msg):
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("💬 Falar com Suporte", url=f"https://t.me/{cfg('suporte_telegram', SUPORTE_TELEGRAM).replace('@', '')}"))
    bot.send_message(msg.chat.id, "🆘 Precisa de ajuda? Clique abaixo:", reply_markup=kb)

# =========================
# TELEGRAM ADMIN
# =========================
def admin_only(msg):
    return msg.from_user.id == ADMIN_ID


def mensagem_admin_callback(call, texto=""):
    """Cria uma mensagem compatível com handlers admin a partir de um callback."""
    from types import SimpleNamespace
    return SimpleNamespace(
        chat=call.message.chat,
        from_user=call.from_user,
        text=texto,
        message_id=getattr(call.message, "message_id", None)
    )

@bot.message_handler(func=lambda m: m.text == "Administração")
def botao_administracao(msg):
    if not admin_only(msg):
        return
    admin_panel_tg(msg)


@bot.message_handler(commands=["admin"])
def admin_panel_tg(msg):
    if not admin_only(msg): return
    painel_admin_inline(msg.chat.id)

@bot.message_handler(commands=["comandos"])
def comandos(msg):
    if not admin_only(msg): return
    bot.send_message(msg.chat.id, (
        "📚 *Comandos Admin*\n\n"
        "/admin - abrir menu admin\n"
        "/comandos - ver comandos\n"
        "/addproduto Nome|Categoria|Preço|Validade|automatico/manual|Descrição\n"
        "/produtos - listar produtos\n"
        "/addestoque ID_PRODUTO - iniciar cadastro de estoque\n"
        "/estoque ID_PRODUTO - ver estoque\n"
        "/pedidos - pedidos pendentes\n"
        "/entregar ID_PEDIDO - entrega manual\n"
        "/cancelarpedido ID_PEDIDO - cancelar pedido\n"
        "/saldo ID_CLIENTE VALOR - adicionar saldo\n"
        "/msg mensagem - enviar mensagem geral\n"
        "/backup - baixar backup\n"
        "\n🌐 Painel Web: /admin > Painel Web"
    ), parse_mode="Markdown")

@bot.message_handler(commands=["addproduto"])
def addproduto(msg):
    if not admin_only(msg): return
    try:
        conteudo = msg.text.replace("/addproduto", "", 1).strip()
        nome, categoria, preco, validade, entrega_tipo, descricao = conteudo.split("|", 5)
        entrega_tipo = entrega_tipo.strip().lower()
        if entrega_tipo not in ["automatico", "manual"]:
            entrega_tipo = "manual"
        conn = db()
        conn.execute("INSERT INTO produtos (nome, categoria, preco, validade, entrega_tipo, descricao, ativo) VALUES (?, ?, ?, ?, ?, ?, 1)",
                     (nome.strip(), categoria.strip(), float(preco.replace(",", ".")), validade.strip(), entrega_tipo, descricao.strip()))
        conn.commit(); conn.close()
        bot.send_message(msg.chat.id, "✅ Produto cadastrado com sucesso.")
    except Exception:
        bot.send_message(msg.chat.id, "❌ Use assim:\n/addproduto TIM 67GB|eSIM|55|30 dias|automatico|Plano TIM com QR Code")

@bot.message_handler(commands=["editarproduto"])
def editar_produto_cmd(msg):
    if not admin_only(msg): return
    try:
        partes = msg.text.split(maxsplit=3)
        if len(partes) < 4: raise ValueError()
        pid = int(partes[1]); campo = partes[2].lower(); valor = partes[3].strip()
        mapa = {"nome":"nome", "preco":"preco", "validade":"validade", "categoria":"categoria", "entrega":"entrega_tipo", "descricao":"descricao"}
        if campo not in mapa: raise ValueError()
        if campo == "preco": valor = float(valor.replace(',', '.'))
        if campo == "entrega" and str(valor).lower() not in ["automatico", "manual"]:
            bot.send_message(msg.chat.id, "❌ Entrega precisa ser automatico ou manual."); return
        conn = db(); prod=conn.execute('SELECT * FROM produtos WHERE id=?', (pid,)).fetchone()
        if campo == 'entrega' and valor == 'manual' and produto_usa_esim_central(prod):
            conn.close(); bot.send_message(msg.chat.id, '⚠️ eSIM compartilhado exige entrega automática.'); return
        conn.execute(f"UPDATE produtos SET {mapa[campo]}=? WHERE id=?", (valor, pid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Produto #{pid} atualizado.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/editarproduto ID campo valor\nCampos: nome, preco, validade, categoria, entrega, descricao")

@bot.message_handler(commands=["apagarproduto"])
def apagar_produto_cmd(msg):
    if not admin_only(msg): return
    try:
        _, pid = msg.text.split(); pid = int(pid)
        conn = db()
        prod = conn.execute("SELECT nome FROM produtos WHERE id=?", (pid,)).fetchone()
        if prod:
            conn.execute("INSERT OR REPLACE INTO produtos_excluidos (produto_id,nome) VALUES (?,?)", (pid, prod['nome']))
        conn.execute("DELETE FROM produtos WHERE id=?", (pid,)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Produto #{pid} apagado.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/apagarproduto ID")

@bot.message_handler(commands=["ativarproduto", "desativarproduto"])
def ativar_desativar_produto_cmd(msg):
    if not admin_only(msg): return
    try:
        cmd, pid = msg.text.split(); pid = int(pid)
        ativo = 1 if cmd.startswith('/ativar') else 0
        conn = db(); conn.execute("UPDATE produtos SET ativo=? WHERE id=?", (ativo, pid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, "✅ Produto ativado." if ativo else "✅ Produto desativado.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/ativarproduto ID\n/desativarproduto ID")

@bot.message_handler(commands=["modoauto", "modomanual"])
def modo_entrega_cmd(msg):
    if not admin_only(msg): return
    try:
        cmd, pid = msg.text.split(); pid = int(pid)
        modo = 'automatico' if cmd.startswith('/modoauto') else 'manual'
        conn = db(); prod=conn.execute('SELECT * FROM produtos WHERE id=?', (pid,)).fetchone()
        if modo == 'manual' and produto_usa_esim_central(prod):
            conn.close(); bot.send_message(msg.chat.id, '⚠️ eSIM compartilhado exige entrega automática.'); return
        conn.execute("UPDATE produtos SET entrega_tipo=? WHERE id=?", (modo, pid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Produto #{pid} agora está em entrega {modo}.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/modoauto ID\n/modomanual ID")

@bot.message_handler(commands=["setbannerhome", "setbannertim", "setbannerclaro", "setbannervivo", "setbanneriptv"])
def set_banner_cmd(msg):
    if not admin_only(msg): return
    mapa = {
        "/setbannerhome": "banner_home",
        "/setbannertim": "banner_tim",
        "/setbannerclaro": "banner_claro",
        "/setbannervivo": "banner_vivo",
        "/setbanneriptv": "banner_iptv",
    }
    cmd = msg.text.split()[0]
    banner_state[msg.from_user.id] = mapa[cmd]
    bot.send_message(msg.chat.id, "📸 Envie agora a foto do banner.")

@bot.message_handler(commands=["setanimacaohome", "setanimacaoesim"])
def set_animacao_cmd(msg):
    if not admin_only(msg): return
    mapa={'/setanimacaohome':'animacao_home','/setanimacaoesim':'animacao_esim'}
    animacao_state[msg.from_user.id]=mapa[msg.text.split()[0]]
    bot.send_message(msg.chat.id,"🎞 Envie agora o GIF ou vídeo curto (sem som de preferência).")

@bot.message_handler(commands=["msgfoto"])
def msgfoto_cmd(msg):
    if not admin_only(msg): return
    legenda = msg.text.replace('/msgfoto', '', 1).strip()
    if not legenda:
        bot.send_message(msg.chat.id, "Use assim:\n/msgfoto legenda da mensagem\nDepois envie a foto."); return
    broadcast_foto_state[msg.from_user.id] = legenda
    bot.send_message(msg.chat.id, "📸 Agora envie a foto que será enviada para todos os clientes.")

@bot.message_handler(commands=["restaurarbackup"])
def restaurarbackup_cmd(msg):
    if not admin_only(msg): return
    bot.send_message(msg.chat.id, "📤 Envie agora o arquivo .db como DOCUMENTO.\nO bot fará uma cópia do banco atual antes de restaurar.")

@bot.message_handler(commands=["restaurarbackup"])
def restaurarbackup_cmd(msg):
    if not admin_only(msg): return
    bot.send_message(msg.chat.id, "📤 Envie agora o arquivo .db como DOCUMENTO.\nO bot fará uma cópia do banco atual antes de restaurar.")

@bot.message_handler(commands=["categorias"])
def listar_categorias_cmd(msg):
    if not admin_only(msg): return
    conn = db()
    rows = conn.execute("""
        SELECT categorias.*, COUNT(produtos.id) AS qtd
        FROM categorias
        LEFT JOIN produtos ON UPPER(produtos.categoria)=UPPER(categorias.nome)
        GROUP BY categorias.id
        ORDER BY categorias.nome ASC
    """).fetchall()
    conn.close()
    if not rows:
        bot.send_message(msg.chat.id, "📂 Nenhuma categoria cadastrada.")
        return
    texto = "📂 *Categorias*\n\n"
    for c in rows:
        status = "✅ Ativa" if c['ativo'] else "❌ Inativa"
        texto += f"🆔 {c['id']} - {c['nome']} ({c['qtd']} produtos)\n{status}\n\n"
    bot.send_message(msg.chat.id, texto, parse_mode="Markdown")

@bot.message_handler(commands=["addcategoria"])
def addcategoria_cmd(msg):
    if not admin_only(msg): return
    nome = msg.text.replace('/addcategoria', '', 1).strip()
    if not nome:
        bot.send_message(msg.chat.id, "Use assim:\n/addcategoria NOME_DA_CATEGORIA")
        return
    conn = db(); conn.execute("INSERT OR IGNORE INTO categorias (nome, ativo) VALUES (?, 1)", (nome,)); conn.commit(); conn.close()
    bot.send_message(msg.chat.id, f"✅ Categoria criada: {nome}")

@bot.message_handler(commands=["editarcategoria"])
def editarcategoria_cmd(msg):
    if not admin_only(msg): return
    try:
        partes = msg.text.split(maxsplit=2)
        cid = int(partes[1]); novo_nome = partes[2].strip()
        conn = db(); cat = conn.execute("SELECT * FROM categorias WHERE id=?", (cid,)).fetchone()
        if not cat:
            conn.close(); bot.send_message(msg.chat.id, "❌ Categoria não encontrada."); return
        antigo = cat['nome']
        conn.execute("UPDATE categorias SET nome=? WHERE id=?", (novo_nome, cid))
        conn.execute("UPDATE produtos SET categoria=? WHERE UPPER(categoria)=UPPER(?)", (novo_nome, antigo))
        conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Categoria atualizada: {antigo} → {novo_nome}")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/editarcategoria ID NOVO_NOME")

@bot.message_handler(commands=["apagarcategoria"])
def apagarcategoria_cmd(msg):
    if not admin_only(msg): return
    try:
        _, cid = msg.text.split(); cid = int(cid)
        conn = db(); cat = conn.execute("SELECT * FROM categorias WHERE id=?", (cid,)).fetchone()
        if not cat:
            conn.close(); bot.send_message(msg.chat.id, "❌ Categoria não encontrada."); return
        conn.execute("DELETE FROM categorias WHERE id=?", (cid,)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Categoria apagada da lista: {cat['nome']}\nOs produtos dessa categoria não foram apagados.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/apagarcategoria ID")

@bot.message_handler(commands=["alterarsenha"])
def alterarsenha_cmd(msg):
    if not admin_only(msg): return
    nova = msg.text.replace('/alterarsenha', '', 1).strip()
    if not nova:
        senha_painel_state[msg.from_user.id] = True
        bot.send_message(msg.chat.id, "🔐 Digite a nova senha do painel web.")
        return
    set_cfg('admin_panel_password', nova)
    bot.send_message(msg.chat.id, "✅ Senha do painel alterada com sucesso.\nUse a nova senha no link do painel.")


@bot.message_handler(commands=["setcanalvendas"])
def set_canal_vendas(msg):
    if not admin_only(msg): return
    valor = msg.text.split(maxsplit=1)[1].strip() if len(msg.text.split(maxsplit=1)) > 1 else ''
    if not valor:
        bot.send_message(msg.chat.id, "Use: /setcanalvendas -1001234567890\nPara desativar: /setcanalvendas off")
        return
    set_cfg('canal_vendas_id', '' if valor.lower() in ('off','desativar','0') else valor)
    bot.send_message(msg.chat.id, "✅ Canal/grupo de vendas atualizado.")

@bot.message_handler(commands=["setloja"])
def setloja_cmd(msg):
    if not admin_only(msg): return
    nome = msg.text.replace('/setloja', '', 1).strip()
    if not nome:
        bot.send_message(msg.chat.id, "Use assim:\n/setloja Nome da loja")
        return
    set_cfg('loja_nome', nome)
    bot.send_message(msg.chat.id, f"✅ Nome da loja atualizado para:\n{nome}")

@bot.message_handler(commands=["setsuporte"])
def setsuporte_cmd(msg):
    if not admin_only(msg): return
    user = msg.text.replace('/setsuporte', '', 1).strip().replace('@', '')
    if not user:
        bot.send_message(msg.chat.id, "Use assim:\n/setsuporte usuario_do_suporte")
        return
    set_cfg('suporte_telegram', user)
    bot.send_message(msg.chat.id, f"✅ Suporte atualizado: @{user}")

@bot.message_handler(commands=["produtos"])
def listar_produtos(msg):
    if not admin_only(msg): return
    conn = db()
    rows = conn.execute("SELECT * FROM produtos ORDER BY id DESC").fetchall()
    conn.close()
    if not rows:
        bot.send_message(msg.chat.id, "Nenhum produto cadastrado."); return
    texto = "📦 *Produtos*\n\n"
    for p in rows:
        conn = db(); qtd = conn.execute("SELECT COUNT(*) c FROM estoque WHERE produto_id=? AND status='disponivel'", (p['id'],)).fetchone()['c']; conn.close()
        texto += f"🆔 {p['id']} | {p['nome']}\n🏷 {p['categoria']} | {dinheiro(p['preco'])} | {p['entrega_tipo']} | Estoque: {qtd}\n{'✅ Ativo' if p['ativo'] else '❌ Inativo'}\n\n"
    bot.send_message(msg.chat.id, texto, parse_mode="Markdown")

@bot.message_handler(commands=["addestoque"])
def addestoque_cmd(msg):
    if not admin_only(msg): return
    listar_esims_para_estoque(msg.chat.id)

@bot.message_handler(commands=["estoque"])
def estoque_cmd(msg):
    if not admin_only(msg): return
    try:
        _, pid = msg.text.split(); pid = int(pid)
        conn = db()
        total = conn.execute("SELECT status, COUNT(*) c FROM estoque WHERE produto_id=? GROUP BY status", (pid,)).fetchall()
        conn.close()
        texto = f"📥 Estoque do produto #{pid}\n\n" + "\n".join([f"{r['status']}: {r['c']}" for r in total])
        bot.send_message(msg.chat.id, texto)
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/estoque ID_PRODUTO")

@bot.message_handler(commands=["pedidos"])
def pedidos_cmd(msg):
    if not admin_only(msg): return
    conn = db()
    rows = conn.execute("""
        SELECT pedidos.*, produtos.nome, produtos.categoria FROM pedidos
        LEFT JOIN produtos ON produtos.id=pedidos.produto_id
        WHERE pedidos.status='aguardando_envio' ORDER BY pedidos.id ASC LIMIT 50
    """).fetchall(); conn.close()
    if not rows:
        bot.send_message(msg.chat.id, "✅ Nenhum pedido pendente."); return
    texto = "📦 *Pedidos pendentes*\n\n"
    for p in rows:
        texto += f"🆔 #{p['id']}\n👤 `{p['user_id']}`\n📦 {p['nome']}\n💰 {dinheiro(p['valor'])}\n➡️ /entregar {p['id']}\n\n"
    bot.send_message(msg.chat.id, texto, parse_mode="Markdown")

@bot.message_handler(commands=["entregar"])
def entregar_cmd(msg):
    if not admin_only(msg): return
    try:
        _, pedido_id = msg.text.split(); pedido_id = int(pedido_id)
        conn = db(); p = conn.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone(); conn.close()
        if not p or p['status'] not in ['aguardando_envio','pago']:
            bot.send_message(msg.chat.id, "❌ Pedido não encontrado ou não está aguardando entrega."); return
        entrega_manual[msg.from_user.id] = pedido_id
        bot.send_message(msg.chat.id, f"📤 Envie agora a entrega do pedido #{pedido_id}.\nPode ser texto ou foto.\nPara cancelar: /cancelar")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/entregar ID_PEDIDO")

@bot.callback_query_handler(func=lambda c: c.data.startswith("entregar_"))
def entregar_callback(call):
    if call.from_user.id != ADMIN_ID: return
    pedido_id = int(call.data.split("_",1)[1])
    entrega_manual[call.from_user.id] = pedido_id
    bot.send_message(call.message.chat.id, f"📤 Envie agora a entrega do pedido #{pedido_id}. Pode ser texto ou foto.")

@bot.message_handler(commands=["cancelarpedido"])
def cancelar_pedido(msg):
    if not admin_only(msg): return
    try:
        _, pedido_id = msg.text.split(); pedido_id = int(pedido_id)
        conn = db(); conn.execute("UPDATE pedidos SET status='cancelado' WHERE id=?", (pedido_id,)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Pedido #{pedido_id} cancelado.")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/cancelarpedido ID")

@bot.message_handler(commands=["saldo"])
def add_saldo(msg):
    if not admin_only(msg): return
    try:
        _, uid, valor = msg.text.split(); uid = int(uid); valor = float(valor.replace(",", "."))
        conn = db(); conn.execute("INSERT OR IGNORE INTO usuarios (user_id, saldo) VALUES (?, 0)", (uid,)); conn.execute("UPDATE usuarios SET saldo=saldo+? WHERE user_id=?", (valor, uid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Saldo adicionado: {dinheiro(valor)} para {uid}")
        bot.send_message(uid, f"💰 Saldo recebido: *{dinheiro(valor)}*", parse_mode="Markdown")
    except Exception:
        bot.send_message(msg.chat.id, "Use assim:\n/saldo ID_CLIENTE 20")

@bot.message_handler(commands=["msg"])
def msg_geral(msg):
    if not admin_only(msg): return
    texto = msg.text.replace("/msg", "", 1).strip()
    if not texto:
        bot.send_message(msg.chat.id, "Use assim:\n/msg sua mensagem"); return
    conn = db(); users = conn.execute("SELECT user_id FROM usuarios").fetchall(); conn.close()
    ok = err = 0
    for u in users:
        try:
            bot.send_message(u['user_id'], texto, parse_mode=None); ok += 1
        except Exception:
            err += 1
    bot.send_message(msg.chat.id, f"✅ Enviados: {ok}\n❌ Erros: {err}")

@bot.message_handler(commands=["backup"])
def backup_cmd(msg):
    if not admin_only(msg): return
    try:
        arq = gerar_backup()
        with open(arq, "rb") as f: bot.send_document(msg.chat.id, f, caption="💾 Backup do banco de dados")
    except Exception as e:
        bot.send_message(msg.chat.id, f"Erro ao gerar backup: {e}")

def menu_visual_admin(chat_id):
    kb=types.InlineKeyboardMarkup(row_width=2)
    kb.row(types.InlineKeyboardButton("🎞 Card HOME",callback_data="visual_anim_home"),
           types.InlineKeyboardButton("🎞 Card eSIM",callback_data="visual_anim_esim"))
    itens=[
        ("📲 COMPRA eSIM","btn_icon_esim"),("📺 IPTV","btn_icon_iptv"),
        ("💰 CONTA/SALDO","btn_icon_carteira"),("📦 PEDIDOS","btn_icon_pedidos"),
        ("👤 CONTA","btn_icon_conta"),("🧑‍💻 SUPORTE","btn_icon_suporte"),
        ("🔐 ADMIN","btn_icon_admin"),("TIM","btn_icon_tim"),
        ("CLARO","btn_icon_claro"),("VIVO","btn_icon_vivo"),
        ("🛒 COMPRAR","btn_icon_comprar"),("⬅️ VOLTAR","btn_icon_voltar")
    ]
    for nome,chave in itens:
        ok='✅' if cfg(chave,'').strip() else '⚪'
        kb.add(types.InlineKeyboardButton(f"{ok} {nome}",callback_data=f"visual_icon_{chave}"))
    kb.add(types.InlineKeyboardButton("⬅️ Painel",callback_data="admin_voltar"))
    bot.send_message(chat_id,"✨ *Visual / Animações*\n\n🎞 Envie GIF/MP4 para os cards.\n✨ Para os botões, toque na função e depois envie 1 Custom Emoji/Premium.\n\nTIM, CLARO e VIVO possuem configuração individual.",parse_mode="Markdown",reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("visual_"))
def visual_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    d=call.data; aid=call.from_user.id
    if d=='visual_anim_home':
        animacao_state[aid]='animacao_home'; bot.send_message(call.message.chat.id,"🎞 Envie o GIF ou MP4 curto que ficará em movimento no card da HOME."); return
    if d=='visual_anim_esim':
        animacao_state[aid]='animacao_esim'; bot.send_message(call.message.chat.id,"🎞 Envie o GIF ou MP4 curto que ficará em movimento na tela COMPRA eSIM."); return
    if d.startswith('visual_icon_'):
        chave=d[len('visual_icon_'):]
        permitidas={'btn_icon_esim','btn_icon_iptv','btn_icon_carteira','btn_icon_pedidos','btn_icon_conta','btn_icon_suporte','btn_icon_admin','btn_icon_tim','btn_icon_claro','btn_icon_vivo','btn_icon_comprar','btn_icon_voltar'}
        if chave not in permitidas: return
        capturar_emoji_botao_state[aid]=chave
        nome=chave.replace('btn_icon_','').upper()
        bot.send_message(call.message.chat.id,f"✨ *Mini-ícone de {nome}*\n\nEnvie agora *1 Custom Emoji/Premium*.\nEu capturo e salvo o ID automaticamente.\n\n/cancelar para sair.",parse_mode='Markdown'); return

@bot.callback_query_handler(func=lambda c: c.data.startswith("admin_"))
def admin_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    data = call.data
    if data == "admin_comandos": comandos(mensagem_admin_callback(call, "/comandos"))
    elif data == "admin_pedidos": pedidos_cmd(mensagem_admin_callback(call, "/pedidos"))
    elif data == "admin_produtos": ui_produtos(call.message.chat.id)
    elif data == "admin_categorias": ui_categorias(call.message.chat.id)
    elif data == "admin_restaurar": restaurarbackup_cmd(mensagem_admin_callback(call, "/restaurarbackup"))
    elif data == "admin_config": mensagem_configuracoes(mensagem_admin_callback(call))
    elif data == "admin_backup": backup_cmd(mensagem_admin_callback(call, "/backup"))
    elif data == "admin_addestoque": listar_esims_para_estoque(call.message.chat.id)
    elif data == "admin_anuncios": menu_anuncios_auto(call.message.chat.id)
    elif data == "admin_mensagens": menu_mensagens_admin(call.message.chat.id)
    elif data == "admin_banners":
        bot.send_message(call.message.chat.id, "🖼️ *Banners*\n\n/setbannerhome\n/setbannertim\n/setbannerclaro\n/setbannervivo\n/setbanneriptv", parse_mode="Markdown")
    elif data == "admin_visual":
        menu_visual_admin(call.message.chat.id)
    elif data == "admin_saldos":
        menu_admin_saldos(call.message.chat.id)
    elif data == "admin_clientes":
        conn = db(); qtd = conn.execute("SELECT COUNT(*) c FROM usuarios").fetchone()['c']; conn.close()
        bot.send_message(call.message.chat.id, f"👥 Clientes cadastrados: {qtd}\n\nUse o Painel Web para ver os detalhes.")
    elif data == "admin_dashboard":
        conn = db()
        users = conn.execute("SELECT COUNT(*) c FROM usuarios").fetchone()['c']
        produtos = conn.execute("SELECT COUNT(*) c FROM produtos").fetchone()['c']
        estoque = conn.execute("SELECT COUNT(*) c FROM estoque WHERE status='disponivel'").fetchone()['c']
        pend = conn.execute("SELECT COUNT(*) c FROM pedidos WHERE status='aguardando_envio'").fetchone()['c']
        vendas = conn.execute("SELECT COALESCE(SUM(valor),0) s FROM pedidos WHERE status IN ('entregue','aguardando_envio','pago')").fetchone()['s']
        conn.close()
        bot.send_message(call.message.chat.id, f"📊 *Dashboard*\n\n👥 Clientes: {users}\n📦 Produtos: {produtos}\n📥 Estoque: {estoque}\n🟡 Pendentes: {pend}\n💰 Vendas: {dinheiro(vendas)}", parse_mode="Markdown", reply_markup=inline_admin())
    elif data == "admin_voltar": painel_admin_inline(call.message.chat.id)
    elif data == "admin_menucliente": enviar_start(call.message.chat.id, call.from_user.id)

def listar_produtos_apagar(chat_id):
    conn = db(); rows = conn.execute("SELECT id, nome, categoria, preco FROM produtos ORDER BY id DESC").fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id, "📦 Nenhum produto cadastrado."); return
    kb = types.InlineKeyboardMarkup()
    for p in rows:
        kb.add(types.InlineKeyboardButton(f"🗑 {p['id']} - {p['nome']}", callback_data=f"delprod_{p['id']}"))
    bot.send_message(chat_id, "🗑 *Escolha o produto para apagar:*", parse_mode="Markdown", reply_markup=kb)

def listar_produtos_editar(chat_id):
    conn = db(); rows = conn.execute("SELECT id, nome, categoria, preco FROM produtos ORDER BY id DESC").fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id, "📦 Nenhum produto cadastrado."); return
    kb = types.InlineKeyboardMarkup()
    for p in rows:
        kb.add(types.InlineKeyboardButton(f"✏️ {p['id']} - {p['nome']}", callback_data=f"editprod_{p['id']}"))
    bot.send_message(chat_id, "✏️ *Escolha o produto para editar:*", parse_mode="Markdown", reply_markup=kb)


def menu_edicao_produto(chat_id, pid):
    conn = db(); p = conn.execute("SELECT * FROM produtos WHERE id=?", (pid,)).fetchone(); conn.close()
    if not p:
        bot.send_message(chat_id, "❌ Produto não encontrado."); return
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(types.InlineKeyboardButton("📝 Nome", callback_data=f"editprodcampo_{pid}_nome"),
           types.InlineKeyboardButton("💰 Preço", callback_data=f"editprodcampo_{pid}_preco"))
    kb.add(types.InlineKeyboardButton("⏱ Validade", callback_data=f"editprodcampo_{pid}_validade"),
           types.InlineKeyboardButton("📂 Categoria", callback_data=f"editprodcampo_{pid}_categoria"))
    kb.add(types.InlineKeyboardButton("📦 Entrega", callback_data=f"editprodcampo_{pid}_entrega"),
           types.InlineKeyboardButton("📝 Descrição", callback_data=f"editprodcampo_{pid}_descricao"))
    kb.add(types.InlineKeyboardButton("🖼️ Foto do catálogo", callback_data=f"editprodfoto_{pid}"))
    kb.add(types.InlineKeyboardButton("✅ Ativar", callback_data=f"editprodativo_{pid}_1"),
           types.InlineKeyboardButton("⛔ Desativar", callback_data=f"editprodativo_{pid}_0"))
    texto = (
        f"✏️ *Editar produto #{pid}*\n\n"
        f"📦 {p['nome']}\n"
        f"💰 {dinheiro(p['preco'])}\n"
        f"📂 {p['categoria']}\n"
        f"📦 Entrega: {p['entrega_tipo']}"
    )
    bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=kb)

def listar_categorias_editar(chat_id):
    conn = db(); rows = conn.execute("SELECT * FROM categorias ORDER BY ordem, nome ASC").fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id, "📂 Nenhuma categoria cadastrada."); return
    kb = types.InlineKeyboardMarkup()
    for c in rows:
        kb.add(types.InlineKeyboardButton(f"✏️ {c['id']} - {c['nome']}", callback_data=f"editcat_{c['id']}"))
    bot.send_message(chat_id, "✏️ *Escolha a categoria para editar:*", parse_mode="Markdown", reply_markup=kb)

def listar_categorias_apagar(chat_id):
    conn = db(); rows = conn.execute("SELECT * FROM categorias ORDER BY ordem, nome ASC").fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id, "📂 Nenhuma categoria cadastrada."); return
    kb = types.InlineKeyboardMarkup()
    for c in rows:
        kb.add(types.InlineKeyboardButton(f"🗑 {c['id']} - {c['nome']}", callback_data=f"delcat_{c['id']}"))
    bot.send_message(chat_id, "🗑 *Escolha a categoria para apagar:*", parse_mode="Markdown", reply_markup=kb)

def mensagem_configuracoes(msg):
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("🔐 Alterar Senha", callback_data="config_senha"))
    kb.add(types.InlineKeyboardButton("🚪 Sair da Sessão", callback_data="config_sair"))
    bot.send_message(msg.chat.id, (
        "⚙️ *Configurações*\n\n"
        "🏪 Nome da loja:\n/setloja Centralunlocker Digital\n\n"
        "🎧 Suporte:\n/setsuporte usuario_do_suporte\n\n"
        "🖼️ Banners:\n/setbannerhome\n/setbannertim\n/setbannerclaro\n/setbannervivo\n/setbanneriptv\n\n"
        "🔐 Senha do painel:\n/alterarsenha NOVA_SENHA"
    ), parse_mode="Markdown", reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("estoque_prod_") or c.data in ("estoque_finalizar", "estoque_cancelar") or c.data.startswith("estoque_avisar_") or c.data.startswith("estoque_naoavisar_"))
def estoque_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    data = call.data
    aid = call.from_user.id
    chat_id = call.message.chat.id
    if data.startswith("estoque_prod_"):
        pid = int(data.rsplit("_", 1)[1])
        conn = db(); p = conn.execute("SELECT * FROM produtos WHERE id=? AND ativo=1", (pid,)).fetchone(); conn.close()
        if not p:
            bot.send_message(chat_id, "❌ Produto não encontrado ou inativo."); return
        add_estoque_state[aid] = {'produto_id': pid, 'adicionados': 0, 'duplicados': 0, 'nome': p['nome']}
        bot.send_message(
            chat_id,
            f"📱 *Produto selecionado:* {p['nome']}\n\nEnvie uma ou várias imagens dos QR Codes.\nVocê pode continuar enviando até tocar em *Finalizar*.",
            parse_mode="Markdown",
            reply_markup=teclado_finalizar_estoque()
        )
        return
    if data == "estoque_cancelar":
        add_estoque_state.pop(aid, None)
        bot.send_message(chat_id, "❌ Inclusão de estoque cancelada.", reply_markup=inline_admin())
        return
    if data == "estoque_finalizar":
        st = add_estoque_state.pop(aid, None)
        if not st:
            bot.send_message(chat_id, "⚠️ Nenhuma inclusão de estoque está em andamento."); return
        bot.send_message(chat_id, f"✅ *Estoque atualizado!*\n\n📱 Produto: {st['nome']}\n📦 Adicionados: {st['adicionados']}\n♻️ Duplicados ignorados: {st['duplicados']}", parse_mode="Markdown")
        if st['adicionados'] > 0:
            perguntar_aviso_estoque(chat_id, st['produto_id'], st['adicionados'])
        else:
            painel_admin_inline(chat_id)
        return
    if data.startswith("estoque_avisar_"):
        enviar_aviso_estoque(int(data.rsplit("_", 1)[1]), chat_id)
        return
    if data.startswith("estoque_naoavisar_"):
        bot.send_message(chat_id, "✅ Estoque salvo sem enviar aviso.", reply_markup=inline_admin())
        return

@bot.callback_query_handler(func=lambda c: c.data.startswith("delprod_") or c.data.startswith("confirm_delprod_") or c.data.startswith("editprod_") or c.data.startswith("editprodcampo_") or c.data.startswith("editprodativo_") or c.data.startswith("editprodvalor_") or c.data.startswith("editprodfoto_") or c.data.startswith("delcat_") or c.data.startswith("confirm_delcat_") or c.data.startswith("editcat_") or c.data.startswith("reenvmsg_") or c.data.startswith("config_"))
def admin_confirm_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    data = call.data; chat_id = call.message.chat.id
    if data.startswith("editprodfoto_"):
        pid = int(data.rsplit("_", 1)[1])
        produto_foto_state[call.from_user.id] = pid
        bot.send_message(chat_id, "🖼️ Envie agora a foto que será exibida no catálogo deste produto.\n\nEnvie /cancelar para desistir.")
        return
    if data.startswith("editprod_"):
        pid = int(data.split("_", 1)[1])
        menu_edicao_produto(chat_id, pid)
        return
    if data.startswith("editprodcampo_"):
        _, pid, campo = data.split("_", 2)
        pid = int(pid)
        if campo == "entrega":
            kb = types.InlineKeyboardMarkup()
            kb.add(types.InlineKeyboardButton("⚡ Automática", callback_data=f"editprodvalor_{pid}_entrega_automatico"))
            kb.add(types.InlineKeyboardButton("👨‍💻 Manual", callback_data=f"editprodvalor_{pid}_entrega_manual"))
            bot.send_message(chat_id, "📦 Escolha o tipo de entrega:", reply_markup=kb)
            return
        edit_produto_state[call.from_user.id] = {"produto_id": pid, "campo": campo}
        bot.send_message(chat_id, f"✏️ Digite o novo valor para *{campo}* do produto #{pid}.", parse_mode="Markdown")
        return
    if data.startswith("editprodativo_"):
        _, pid, ativo = data.rsplit("_", 2)
        conn = db(); conn.execute("UPDATE produtos SET ativo=? WHERE id=?", (int(ativo), int(pid))); conn.commit(); conn.close()
        bot.send_message(chat_id, "✅ Produto ativado." if ativo == '1' else "✅ Produto desativado.")
        return
    if data.startswith("editprodvalor_"):
        _, pid, campo, valor = data.split("_", 3)
        if campo == "entrega": campo_db = "entrega_tipo"
        else: campo_db = campo
        conn = db()
        prod = conn.execute('SELECT * FROM produtos WHERE id=?', (int(pid),)).fetchone()
        if campo_db == 'entrega_tipo' and valor == 'manual' and produto_usa_esim_central(prod):
            conn.close(); bot.send_message(chat_id, '⚠️ eSIM compartilhado exige entrega automática.'); return
        conn.execute(f"UPDATE produtos SET {campo_db}=? WHERE id=?", (valor, int(pid))); conn.commit(); conn.close()
        bot.send_message(chat_id, f"✅ Produto #{pid} atualizado.")
        return
    if data.startswith("reenvmsg_"):
        mid = int(data.split("_", 1)[1])
        conn = db(); m = conn.execute("SELECT * FROM mensagens_salvas WHERE id=?", (mid,)).fetchone(); conn.close()
        if not m:
            bot.answer_callback_query(call.id, "Mensagem não encontrada."); return
        ok, err = enviar_broadcast(m['texto'], m['foto'], parse_mode="Markdown")
        conn = db(); conn.execute("UPDATE mensagens_salvas SET enviado_em=CURRENT_TIMESTAMP WHERE id=?", (mid,)); conn.commit(); conn.close()
        bot.send_message(chat_id, f"✅ Mensagem reenviada.\n📨 Enviados: {ok}\n❌ Erros: {err}")
        return
    if data.startswith("delprod_"):
        pid = int(data.split("_", 1)[1])
        conn = db(); p = conn.execute("SELECT * FROM produtos WHERE id=?", (pid,)).fetchone(); conn.close()
        if not p:
            bot.answer_callback_query(call.id, "Produto não encontrado."); return
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("✅ Sim, apagar", callback_data=f"confirm_delprod_{pid}"))
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="config_sair"))
        bot.send_message(chat_id, f"⚠️ Tem certeza que deseja apagar?\n\n📦 {p['nome']}\n🆔 {pid}", reply_markup=kb)
        return
    if data.startswith("confirm_delprod_"):
        pid = int(data.rsplit("_", 1)[1])
        conn = db()
        prod = conn.execute("SELECT nome FROM produtos WHERE id=?", (pid,)).fetchone()
        if prod:
            conn.execute("INSERT OR REPLACE INTO produtos_excluidos (produto_id,nome) VALUES (?,?)", (pid, prod['nome']))
        conn.execute("DELETE FROM produtos WHERE id=?", (pid,)); conn.commit(); conn.close()
        bot.send_message(chat_id, f"✅ Produto #{pid} apagado.")
        return
    if data.startswith("editcat_"):
        cid = int(data.split("_", 1)[1])
        edit_categoria_state[call.from_user.id] = cid
        bot.send_message(chat_id, "✏️ Digite o novo nome da categoria.")
        return
    if data.startswith("delcat_"):
        cid = int(data.split("_", 1)[1])
        conn = db(); c = conn.execute("SELECT * FROM categorias WHERE id=?", (cid,)).fetchone(); conn.close()
        if not c:
            bot.answer_callback_query(call.id, "Categoria não encontrada."); return
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("✅ Sim, apagar", callback_data=f"confirm_delcat_{cid}"))
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="config_sair"))
        bot.send_message(chat_id, f"⚠️ Tem certeza que deseja apagar a categoria?\n\n📂 {c['nome']}\n\nOs produtos não serão apagados.", reply_markup=kb)
        return
    if data.startswith("confirm_delcat_"):
        cid = int(data.rsplit("_", 1)[1])
        conn = db(); conn.execute("DELETE FROM categorias WHERE id=?", (cid,)); conn.commit(); conn.close()
        bot.send_message(chat_id, f"✅ Categoria #{cid} apagada da lista.")
        return
    if data == "config_senha":
        senha_painel_state[call.from_user.id] = True
        bot.send_message(chat_id, "🔐 Digite a nova senha do painel web.")
        return
    if data == "config_sair":
        bot.send_message(chat_id, "🚪 Sessão administrativa fechada. Voltando ao menu cliente."); enviar_start(chat_id, call.from_user.id)
        return

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and (m.from_user.id in senha_painel_state or m.from_user.id in edit_categoria_state or m.from_user.id in edit_produto_state))
def estados_admin_texto(msg):
    if msg.from_user.id in senha_painel_state:
        senha_painel_state.pop(msg.from_user.id, None)
        nova = (msg.text or '').strip()
        if not nova:
            bot.send_message(msg.chat.id, "❌ Senha inválida."); return
        set_cfg('admin_panel_password', nova)
        bot.send_message(msg.chat.id, "✅ Senha do painel alterada com sucesso.")
        return
    if msg.from_user.id in edit_produto_state:
        st = edit_produto_state.pop(msg.from_user.id)
        pid = st['produto_id']; campo = st['campo']; valor = (msg.text or '').strip()
        mapa = {"nome":"nome", "preco":"preco", "validade":"validade", "categoria":"categoria", "descricao":"descricao"}
        if campo not in mapa or not valor:
            bot.send_message(msg.chat.id, "❌ Valor inválido."); return
        if campo == "preco":
            try: valor = float(valor.replace(',', '.'))
            except Exception:
                bot.send_message(msg.chat.id, "❌ Preço inválido."); return
        conn = db(); conn.execute(f"UPDATE produtos SET {mapa[campo]}=? WHERE id=?", (valor, pid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Produto #{pid} atualizado.")
        return
    if msg.from_user.id in edit_categoria_state:
        cid = edit_categoria_state.pop(msg.from_user.id)
        novo_nome = (msg.text or '').strip()
        if not novo_nome:
            bot.send_message(msg.chat.id, "❌ Nome inválido."); return
        conn = db(); cat = conn.execute("SELECT * FROM categorias WHERE id=?", (cid,)).fetchone()
        if not cat:
            conn.close(); bot.send_message(msg.chat.id, "❌ Categoria não encontrada."); return
        antigo = cat['nome']
        conn.execute("UPDATE categorias SET nome=? WHERE id=?", (novo_nome, cid))
        conn.execute("UPDATE produtos SET categoria=? WHERE UPPER(categoria)=UPPER(?)", (novo_nome, antigo))
        conn.commit(); conn.close()
        bot.send_message(msg.chat.id, f"✅ Categoria atualizada: {antigo} → {novo_nome}")
        return

@bot.message_handler(func=lambda m: admin_only(m) and m.text in ["🏠 Dashboard", "📦 Produtos", "➕ Add Produto", "✏️ Editar Produto", "🗑 Apagar Produto", "📂 Categorias", "✏️ Editar Categoria", "🗑 Apagar Categoria", "🖼️ Banners", "📥 Estoque", "📦 Pedidos", "👥 Clientes", "💰 Saldos", "📢 Mensagem", "📣 Anúncios Auto", "💾 Backup", "♻️ Restaurar Backup", "⚙️ Configurações", "🔐 Alterar Senha", "🚪 Sair da Sessão", "🌐 Painel Web", "📚 Comandos", "⬅️ Menu Cliente"])
def admin_menu_text(msg):
    if msg.text == "🏠 Dashboard":
        conn = db()
        users = conn.execute("SELECT COUNT(*) c FROM usuarios").fetchone()['c']
        produtos = conn.execute("SELECT COUNT(*) c FROM produtos").fetchone()['c']
        pend = conn.execute("SELECT COUNT(*) c FROM pedidos WHERE status='aguardando_envio'").fetchone()['c']
        vendas = conn.execute("SELECT COALESCE(SUM(valor),0) s FROM pedidos WHERE status IN ('entregue','aguardando_envio','pago')").fetchone()['s']
        conn.close()
        bot.send_message(msg.chat.id, f"📊 Dashboard\n👥 Clientes: {users}\n📦 Produtos: {produtos}\n🟡 Pendentes: {pend}\n💰 Vendas: {dinheiro(vendas)}")
    elif msg.text == "📦 Produtos": ui_produtos(msg.chat.id)
    elif msg.text == "📦 Pedidos": pedidos_cmd(msg)
    elif msg.text == "💾 Backup": backup_cmd(msg)
    elif msg.text == "📚 Comandos": comandos(msg)
    elif msg.text == "🌐 Painel Web": bot.send_message(msg.chat.id, f"🌐 Painel:\n{BASE_URL}/admin?senha={senha_painel()}")
    elif msg.text == "⬅️ Menu Cliente": enviar_start(msg.chat.id, msg.from_user.id)
    elif msg.text == "➕ Add Produto": ui_escolher_categoria_novo_produto(msg.chat.id)
    elif msg.text == "✏️ Editar Produto": bot.send_message(msg.chat.id, "Use:\n/editarproduto ID campo valor\n\nExemplo:\n/editarproduto 1 preco 55")
    elif msg.text == "🗑 Apagar Produto": listar_produtos_apagar(msg.chat.id)
    elif msg.text == "🖼️ Banners": bot.send_message(msg.chat.id, "🖼️ Comandos de banner:\n/setbannerhome\n/setbannertim\n/setbannerclaro\n/setbannervivo\n/setbanneriptv")
    elif msg.text == "📂 Categorias": ui_categorias(msg.chat.id)
    elif msg.text == "✏️ Editar Categoria": listar_categorias_editar(msg.chat.id)
    elif msg.text == "🗑 Apagar Categoria": listar_categorias_apagar(msg.chat.id)
    elif msg.text == "♻️ Restaurar Backup": restaurarbackup_cmd(msg)
    elif msg.text == "⚙️ Configurações": mensagem_configuracoes(msg)
    elif msg.text == "🔐 Alterar Senha": alterarsenha_cmd(msg)
    elif msg.text == "🚪 Sair da Sessão": bot.send_message(msg.chat.id, "🚪 Sessão administrativa fechada. Voltando ao menu cliente."); enviar_start(msg.chat.id, msg.from_user.id)
    elif msg.text == "📥 Estoque": listar_esims_para_estoque(msg.chat.id)
    elif msg.text == "👥 Clientes": bot.send_message(msg.chat.id, "Abra o Painel Web para ver clientes.")
    elif msg.text == "💰 Saldos": menu_admin_saldos(msg.chat.id)
    elif msg.text == "📢 Mensagem": menu_mensagens_admin(msg.chat.id)
    elif msg.text == "📣 Anúncios Auto": menu_anuncios_auto(msg.chat.id)



# =========================
# GESTÃO DE SALDOS POR BOTÕES
# =========================
def menu_admin_saldos(chat_id):
    kb=types.InlineKeyboardMarkup(row_width=2)
    kb.add(types.InlineKeyboardButton("➕ Adicionar saldo",callback_data="saldoadmin_add"),types.InlineKeyboardButton("➖ Retirar saldo",callback_data="saldoadmin_remove"))
    kb.add(types.InlineKeyboardButton("🔎 Consultar cliente",callback_data="saldoadmin_consultar"),types.InlineKeyboardButton("📜 Últimas recargas",callback_data="saldoadmin_historico"))
    kb.add(types.InlineKeyboardButton("⬅️ Voltar ao painel",callback_data="admin_voltar"))
    bot.send_message(chat_id,"💰 *Gestão de Saldos*\n\nAdicione, retire ou consulte o saldo de um cliente sem usar comandos.",parse_mode="Markdown",reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("saldoadmin_"))
def callbacks_admin_saldo(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    acao=call.data.split("_",1)[1]
    if acao == "historico":
        conn=db(); rows=conn.execute("SELECT r.*,u.nome FROM recargas r LEFT JOIN usuarios u ON u.user_id=r.user_id ORDER BY r.id DESC LIMIT 15").fetchall(); conn.close()
        if not rows: bot.send_message(call.message.chat.id,"📭 Nenhuma recarga registrada."); return
        texto="📜 *Últimas recargas*\n\n"+"\n\n".join([f"#{r['id']} • Cliente `{r['user_id']}`\nPago: {dinheiro(r['valor_pago'])} • Bônus: {dinheiro(r['bonus'])}\nCreditado: {dinheiro(r['valor_creditado'])}" for r in rows])
        bot.send_message(call.message.chat.id,texto,parse_mode="Markdown",reply_markup=inline_admin()); return
    admin_saldo_state[call.from_user.id]={"acao":acao,"etapa":"cliente"}
    bot.send_message(call.message.chat.id,"🆔 Envie o ID numérico do cliente.\n\nPara cancelar: /cancelar")

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in admin_saldo_state)
def fluxo_admin_saldo(msg):
    st=admin_saldo_state.get(msg.from_user.id,{})
    if st.get("etapa") == "cliente":
        try: uid=int((msg.text or '').strip())
        except Exception: bot.send_message(msg.chat.id,"❌ Envie somente o ID numérico do cliente."); return
        conn=db(); u=conn.execute("SELECT * FROM usuarios WHERE user_id=?",(uid,)).fetchone(); conn.close()
        if not u: bot.send_message(msg.chat.id,"❌ Cliente não encontrado no bot."); return
        if st.get("acao") == "consultar":
            admin_saldo_state.pop(msg.from_user.id,None)
            bot.send_message(msg.chat.id,f"👤 Cliente: {u['nome'] or '-'}\n🆔 ID: `{uid}`\n💰 Saldo: *{dinheiro(u['saldo'])}*",parse_mode="Markdown",reply_markup=inline_admin()); return
        st.update({"uid":uid,"etapa":"valor"}); admin_saldo_state[msg.from_user.id]=st
        bot.send_message(msg.chat.id,f"💰 Saldo atual: *{dinheiro(u['saldo'])}*\n\nDigite o valor para {'adicionar' if st['acao']=='add' else 'retirar'}.",parse_mode="Markdown"); return
    if st.get("etapa") == "valor":
        try: valor=float((msg.text or '').replace(',','.'))
        except Exception: bot.send_message(msg.chat.id,"❌ Digite um valor válido. Exemplo: 20 ou 20,50"); return
        if valor <= 0: bot.send_message(msg.chat.id,"❌ O valor precisa ser maior que zero."); return
        uid=st['uid']; acao=st['acao']; conn=db(); cur=conn.cursor()
        atual=cur.execute("SELECT saldo FROM usuarios WHERE user_id=?",(uid,)).fetchone()['saldo']
        if acao == 'remove' and valor > atual:
            conn.close(); bot.send_message(msg.chat.id,f"❌ Saldo insuficiente. Saldo atual: {dinheiro(atual)}"); return
        delta=valor if acao=='add' else -valor
        cur.execute("UPDATE usuarios SET saldo=saldo+? WHERE user_id=?",(delta,uid))
        cur.execute("INSERT INTO recargas (user_id,valor_pago,bonus,valor_creditado,tipo,status,observacao) VALUES (?,?,?,?,?,'pago',?)",(uid,0,0,delta,'manual',f"Ajuste manual pelo administrador: {acao}"))
        novo=cur.execute("SELECT saldo FROM usuarios WHERE user_id=?",(uid,)).fetchone()['saldo']; conn.commit(); conn.close(); admin_saldo_state.pop(msg.from_user.id,None)
        verbo='adicionado' if acao=='add' else 'retirado'
        bot.send_message(msg.chat.id,f"✅ Saldo {verbo}: *{dinheiro(valor)}*\n💵 Novo saldo: *{dinheiro(novo)}*",parse_mode="Markdown",reply_markup=inline_admin())
        try: bot.send_message(uid,f"💰 Seu saldo foi atualizado pelo administrador.\nNovo saldo: *{dinheiro(novo)}*",parse_mode="Markdown")
        except Exception: pass

# =========================
# ANÚNCIOS AUTOMÁTICOS DE ESTOQUE
# =========================
def estoque_disponivel_produto(produto_id):
    conn = db()
    produto = conn.execute("SELECT * FROM produtos WHERE id=?", (produto_id,)).fetchone()
    conn.close()
    return qtd_estoque_para_produto(produto)


def texto_anuncio_produto(produto, qtd, variante=0):
    descricao = (produto['descricao'] or '').strip()
    validade = (produto['validade'] or '').strip()
    titulos = [
        "🔥 *OFERTA DISPONÍVEL*",
        "🚀 *eSIM COM ENTREGA AUTOMÁTICA*",
        "⚡ *ESTOQUE LIBERADO AGORA*",
        "📶 *NÃO FIQUE SEM INTERNET*",
    ]
    chamadas = [
        "👇 Toque no botão e compre agora!",
        "🛒 Garanta o seu antes que o estoque termine!",
        "✅ Compra rápida e entrega pelo próprio bot!",
        "📲 Abra o bot e receba seu eSIM automaticamente!",
    ]
    if str(estoque_obrigatorio(produto)).startswith('servico:'):
        titulos[1] = "🚀 *ASSINATURA PREMIUM*"
        titulos[3] = "⭐ *OFERTA PREMIUM*"
        chamadas[3] = "📲 Abra o bot para comprar!"
    idx = int(variante or 0) % len(titulos)
    partes = [titulos[idx], "━━━━━━━━━━━━━━", f"📦 *{produto['nome']}*"]
    if descricao:
        partes.append(f"📝 {descricao}")
    partes.append(f"💰 *{dinheiro(produto['preco'])}*")
    if validade:
        partes.append(f"⏱ Validade: {validade}")
    partes.extend([
        f"📥 Restam: *{qtd} unidade(s)*",
        "⚡ Entrega automática após a compra",
        "",
        chamadas[idx]
    ])
    return "\n".join(partes)


def markup_comprar(produto_id):
    kb = types.InlineKeyboardMarkup()
    try:
        username = bot.get_me().username
        if username:
            kb.add(types.InlineKeyboardButton("🛒 COMPRAR AGORA", url=f"https://t.me/{username}?start=produto_{produto_id}"))
    except Exception:
        pass
    return kb


def enviar_anuncio_destino(chat_id, produto, texto, kb):
    foto = (produto['foto_file_id'] or '').strip()
    if foto:
        bot.send_photo(chat_id, foto, caption=texto, parse_mode="Markdown", reply_markup=kb)
    else:
        bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=kb)


def estoque_obrigatorio(produto):
    return False

def enviar_anuncio_produto(produto_id):
    conn = db()
    produto = conn.execute("SELECT * FROM produtos WHERE id=? AND ativo=1", (produto_id,)).fetchone()
    camp = conn.execute("SELECT * FROM campanhas_anuncio WHERE produto_id=?", (produto_id,)).fetchone()
    conn.close()
    if not produto:
        return False, "Produto não encontrado ou inativo"
    obrigatorio = estoque_obrigatorio(produto)
    def saldo():
        n = status_estoque_campanha(produto)
        if n is None:return None
        if n <= 0:
            with db() as c:
                c.execute("UPDATE campanhas_anuncio SET ativo=0, pausada_por_estoque=1 WHERE ativo=1 AND produto_id=?", (produto_id,))
        return n
    qtd = saldo() if obrigatorio else estoque_disponivel_produto(produto_id)
    if obrigatorio and qtd is None:return False, 'Estoque não confirmado. Envio adiado.'
    if (obrigatorio or produto['entrega_tipo'] == 'automatico') and qtd <= 0:
        return False, "Estoque zerado"

    enviados_anteriores = int(camp['enviados'] or 0) if camp else 0
    variar = bool(camp['variar_texto']) if camp and 'variar_texto' in camp.keys() else True
    texto = texto_anuncio_produto(produto, qtd, enviados_anteriores if variar else 0)
    kb = markup_comprar(produto_id)
    destino_clientes = bool(camp['destino_clientes']) if camp and 'destino_clientes' in camp.keys() else False
    destino_grupo = bool(camp['destino_grupo']) if camp and 'destino_grupo' in camp.keys() else True

    ok = err = 0
    detalhes = []
    if destino_grupo:
        destino = cfg('canal_anuncios_id', '').strip()
        if destino:
            try:
                enviar_anuncio_destino(destino, produto, texto, kb)
                ok += 1
            except Exception as e:
                err += 1; detalhes.append(f"grupo/canal: {e}")
        else:
            err += 1; detalhes.append("grupo/canal não configurado")

    if destino_clientes:
        conn = db(); users = conn.execute("SELECT user_id FROM usuarios").fetchall(); conn.close()
        for u in users:
            try:
                if obrigatorio and not saldo():return ok > 0, f'{ok} envio(s). Rodada interrompida por indisponibilidade.'
                enviar_anuncio_destino(u['user_id'], produto, texto, kb)
                ok += 1
                time.sleep(0.04)
            except Exception:
                err += 1

    if not destino_clientes and not destino_grupo:
        return False, "Nenhum destino selecionado"
    return ok > 0, f"{ok} envio(s) concluído(s), {err} falha(s)" + ((" — " + "; ".join(detalhes)) if detalhes else "")

autoad_search_state = set()
autoad_search_queries = {}
autoad_current_pages = {}

def menu_anuncios_auto(chat_id, pagina=None, busca=None):
    return campaign_navigation.menu(chat_id,pagina,busca)

@bot.message_handler(func=lambda m: m.from_user.id==ADMIN_ID and m.from_user.id in autoad_search_state and bool(m.text))
def buscar_anuncio_produto(msg):
    autoad_search_state.discard(msg.from_user.id)
    termo=str(msg.text or '').strip()
    if termo.lower() in ('/cancelar','cancelar','voltar'):
        return menu_anuncios_auto(msg.chat.id)
    return menu_anuncios_auto(msg.chat.id,0,termo)


def detalhe_anuncio_auto(chat_id, produto_id):
    conn = db()
    p = conn.execute("SELECT * FROM produtos WHERE id=?", (produto_id,)).fetchone()
    camp = conn.execute("SELECT * FROM campanhas_anuncio WHERE produto_id=?", (produto_id,)).fetchone()
    conn.close()
    if not p:
        bot.send_message(chat_id, "❌ Produto não encontrado."); return
    qtd = estoque_disponivel_produto(produto_id)
    ativo = bool(camp and camp['ativo'])
    intervalo = float(camp['intervalo_horas'] or 2) if camp else 2
    clientes = bool(camp and camp['destino_clientes'])
    grupo = bool(camp and camp['destino_grupo']) if camp else True
    variar = bool(camp and camp['variar_texto']) if camp else True
    parar = bool(camp and camp['parar_sem_estoque']) if camp else True
    prox = camp['proximo_envio'] if camp and camp['proximo_envio'] else '-'
    enviados = camp['enviados'] if camp else 0
    creative=campaign_creatives.get(produto_id)
    destinos = []
    if clientes: destinos.append('clientes privados')
    if grupo: destinos.append('grupo/canal')
    texto = (
        f"📣 *Campanha automática*\n\n📦 {p['nome']}\n📥 Estoque: {qtd}\n"
        f"⏱ Intervalo: {intervalo:g} hora(s)\n📍 Destino: {', '.join(destinos) or 'nenhum'}\n"
        f"📷 Foto: {'cadastrada' if creative['photo'] else 'foto do produto ou sem foto'}\n📝 Legenda: {'personalizada' if creative['caption'] else 'automática'}\n"
        f"🔄 Alternar texto: {'sim' if variar else 'não'}\n"
        f"⛔ Parar sem estoque: {'sim' if parar else 'não'}\n"
        f"📊 Status: {'🟢 Ativa' if ativo else '⚪ Pausada'}\n📨 Ciclos enviados: {enviados}\n🕒 Próximo: {prox}"
    )
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(types.InlineKeyboardButton(('✅ ' if clientes else '')+'👥 Clientes', callback_data=f"autoad_clientes_{produto_id}"),
           types.InlineKeyboardButton(('✅ ' if grupo else '')+'📡 Grupo/Canal', callback_data=f"autoad_grupo_{produto_id}"))
    kb.add(types.InlineKeyboardButton("⏱ 1h", callback_data=f"autoad_int1_{produto_id}"),
           types.InlineKeyboardButton("⏱ 2h", callback_data=f"autoad_int2_{produto_id}"),
           types.InlineKeyboardButton("⏱ 4h", callback_data=f"autoad_int4_{produto_id}"))
    kb.add(types.InlineKeyboardButton("⏱ 12h", callback_data=f"autoad_int12_{produto_id}"),
           types.InlineKeyboardButton("⏱ 24h", callback_data=f"autoad_int24_{produto_id}"))
    kb.add(types.InlineKeyboardButton(('✅ ' if variar else '')+'🔄 Alternar texto', callback_data=f"autoad_variar_{produto_id}"),
           types.InlineKeyboardButton(('✅ ' if parar else '')+'⛔ Parar zerado', callback_data=f"autoad_parar_{produto_id}"))
    if camp and camp['pausada_por_estoque']:
        kb.add(types.InlineKeyboardButton("Manter pausado", callback_data=f"autoad_pausar_{produto_id}"))
    if ativo: kb.add(types.InlineKeyboardButton("⏸ Pausar", callback_data=f"autoad_pausar_{produto_id}"))
    else: kb.add(types.InlineKeyboardButton("▶️ Ativar", callback_data=f"autoad_ativar_{produto_id}"))
    kb.add(types.InlineKeyboardButton("📷 Adicionar / trocar foto",callback_data=f"autoad_foto_{produto_id}"),types.InlineKeyboardButton("📝 Editar legenda",callback_data=f"autoad_legenda_{produto_id}"))
    kb.add(types.InlineKeyboardButton("👁 Pré-visualizar",callback_data=f"autoad_preview_{produto_id}"),types.InlineKeyboardButton("📩 Enviar teste",callback_data=f"autoad_teste_{produto_id}"))
    kb.add(types.InlineKeyboardButton("Remover foto da campanha",callback_data=f"autoad_semfoto_{produto_id}"),types.InlineKeyboardButton("Usar legenda automática",callback_data=f"autoad_padrao_{produto_id}"))
    kb.add(types.InlineKeyboardButton("📤 Anunciar agora", callback_data=f"autoad_agora_{produto_id}"))
    kb.add(types.InlineKeyboardButton("⬅️ Lista de campanhas", callback_data="autoad_menu"))
    bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=kb)


def garantir_campanha(pid):
    conn=db(); conn.execute("INSERT OR IGNORE INTO campanhas_anuncio (produto_id, ativo, intervalo_horas, destino_clientes, destino_grupo, variar_texto, parar_sem_estoque) VALUES (?,0,2,0,1,1,1)",(pid,)); conn.commit(); conn.close()


autoad_destino_state = set()

@bot.callback_query_handler(func=lambda c: c.data.startswith("autoad_"))
def anuncios_auto_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    if campaign_creatives.handle(call):return
    if campaign_navigation.handle(call):return
    data=call.data; chat_id=call.message.chat.id; aid=call.from_user.id
    if data == "autoad_menu": menu_anuncios_auto(chat_id,autoad_current_pages.get(chat_id,0),autoad_search_queries.get(chat_id,'')); return
    if data.startswith('autoad_page_'):
        try: pagina=int(data.rsplit('_',1)[1])
        except ValueError: return
        menu_anuncios_auto(chat_id,pagina,autoad_search_queries.get(chat_id,'')); return
    if data=='autoad_search':
        autoad_destino_state.discard(aid)
        autoad_search_state.add(aid)
        bot.send_message(chat_id,'🔎 Digite parte do nome do produto. Para sair, envie /cancelar.'); return
    if data=='autoad_clear': menu_anuncios_auto(chat_id,0,''); return
    if data == "autoad_destino":
        autoad_search_state.discard(aid)
        autoad_destino_state.add(aid)
        bot.send_message(chat_id,"📡 Envie o ID do grupo ou canal.\n\nExemplo: `-1001234567890`\n\nO bot precisa ser administrador.",parse_mode="Markdown"); return
    if data.startswith("autoad_prod_"):
        detalhe_anuncio_auto(chat_id,int(data.rsplit('_',1)[1])); return
    pid=int(data.rsplit('_',1)[1]); garantir_campanha(pid)
    if data.startswith("autoad_clientes_"):
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET destino_clientes=CASE destino_clientes WHEN 1 THEN 0 ELSE 1 END WHERE produto_id=?",(pid,)); conn.commit(); conn.close()
    elif data.startswith("autoad_grupo_"):
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET destino_grupo=CASE destino_grupo WHEN 1 THEN 0 ELSE 1 END WHERE produto_id=?",(pid,)); conn.commit(); conn.close()
    elif data.startswith("autoad_variar_"):
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET variar_texto=CASE variar_texto WHEN 1 THEN 0 ELSE 1 END WHERE produto_id=?",(pid,)); conn.commit(); conn.close()
    elif data.startswith("autoad_parar_"):
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET parar_sem_estoque=CASE parar_sem_estoque WHEN 1 THEN 0 ELSE 1 END WHERE produto_id=?",(pid,)); conn.commit(); conn.close()
    elif data.startswith("autoad_int"):
        horas=float(data.split('_')[1].replace('int',''))
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET intervalo_horas=? WHERE produto_id=?",(horas,pid)); conn.commit(); conn.close()
    elif data.startswith("autoad_ativar_"):
        conn=db(); c=conn.execute("SELECT destino_clientes,destino_grupo FROM campanhas_anuncio WHERE produto_id=?",(pid,)).fetchone(); conn.close()
        if not c['destino_clientes'] and not c['destino_grupo']:
            bot.send_message(chat_id,"❌ Selecione pelo menos um destino."); detalhe_anuncio_auto(chat_id,pid); return
        conn=db(); produto=conn.execute("SELECT * FROM produtos WHERE id=?",(pid,)).fetchone(); conn.close()
        qtd_status = status_estoque_campanha(produto)
        if qtd_status == 0:
            bot.send_message(chat_id,"❌ Não é possível ativar: estoque zerado."); return
        if qtd_status is None:
            bot.send_message(chat_id,"⚠️ Estoque compartilhado indisponível agora. A campanha será ativada e tentará novamente sem pausar por falha de conexão.")
        proximo=datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET ativo=1, pausada_por_estoque=0, proximo_envio=? WHERE produto_id=?",(proximo,pid)); conn.commit(); conn.close()
        bot.send_message(chat_id,"✅ Campanha ativada. O primeiro envio será feito em instantes.")
    elif data.startswith("autoad_pausar_"):
        conn=db(); conn.execute("UPDATE campanhas_anuncio SET ativo=0, pausada_por_estoque=0 WHERE produto_id=?",(pid,)); conn.commit(); conn.close(); bot.send_message(chat_id,"⏸ Campanha pausada manualmente.")
    elif data.startswith("autoad_agora_"):
        ok,detalhe=enviar_anuncio_produto(pid); bot.send_message(chat_id,("✅ " if ok else "❌ ")+detalhe)
    detalhe_anuncio_auto(chat_id,pid)

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in autoad_destino_state and bool(m.text))
def configurar_destino_anuncios(msg):
    valor = msg.text.strip()
    autoad_destino_state.discard(msg.from_user.id)
    if not (valor.startswith('-100') or valor.lstrip('-').isdigit()):
        bot.send_message(msg.chat.id, "❌ ID inválido. Envie o ID numérico do canal ou grupo.")
        return
    set_cfg('canal_anuncios_id', valor)
    bot.send_message(msg.chat.id, f"✅ Canal/grupo de anúncios configurado: `{valor}`", parse_mode="Markdown")
    menu_anuncios_auto(msg.chat.id)


def estoque_estavel(contagens, pid, quantidade, pausada):
    if not pausada or not quantidade or quantidade < 0:
        contagens.pop(pid, None)
        return False
    contagens[pid] = contagens.get(pid, 0) + 1
    if contagens[pid] < 3:
        return False
    contagens.pop(pid)
    return True


def anuncios_automaticos_worker():
    """Mantém campanhas sincronizadas com estoque local/compartilhado.

    Regras:
    - zero CONFIRMADO => pausa automática;
    - estoque voltou => reativa apenas se a pausa foi automática;
    - timeout/erro/restart da fonte compartilhada => não altera o estado.
    """
    contagens = {}
    while True:
        try:
            agora = datetime.now()
            conn = db()
            campanhas = conn.execute("SELECT * FROM campanhas_anuncio WHERE ativo=1 OR pausada_por_estoque=1").fetchall()
            conn.close()
            for camp in campanhas:
                pid = camp['produto_id']
                conn = db()
                produto = conn.execute("SELECT * FROM produtos WHERE id=?", (pid,)).fetchone()
                conn.close()
                if not produto:
                    continue

                qtd_status = status_estoque_campanha(produto)
                obrigatorio = estoque_obrigatorio(produto)
                estavel = estoque_estavel(contagens, pid, qtd_status, obrigatorio and camp['pausada_por_estoque'])
                # Fonte compartilhada temporariamente indisponível: preserva exatamente o estado atual.
                if qtd_status is None:
                    continue

                pausada_auto = bool(camp['pausada_por_estoque'])
                ativa = bool(camp['ativo'])

                if qtd_status <= 0 and (obrigatorio or bool(camp['parar_sem_estoque'])):
                    if ativa:
                        with db() as conn:
                            changed = conn.execute(
                                "UPDATE campanhas_anuncio SET ativo=0, pausada_por_estoque=1 WHERE produto_id=? AND ativo=1", (pid,)
                            ).rowcount
                        if not changed:continue
                        print('AD_STOCK mirror paused', pid, flush=True)
                        try:
                            bot.send_message(ADMIN_ID, f"⛔ Campanha do produto #{pid} pausada automaticamente porque o estoque zerou.")
                        except Exception:
                            pass
                    continue

                if qtd_status > 0 and pausada_auto:
                    if obrigatorio and not estavel:continue
                    with db() as conn:
                        changed = conn.execute(
                            "UPDATE campanhas_anuncio SET ativo=1, pausada_por_estoque=0 WHERE produto_id=? AND ativo=0 AND pausada_por_estoque=1",
                            (pid,)
                        ).rowcount
                    if not changed:continue
                    print('AD_STOCK mirror resumed', pid, flush=True)
                    ativa = True
                    try:
                        bot.send_message(ADMIN_ID, f"✅ Campanha do produto #{pid} reativada automaticamente: estoque disponível novamente ({qtd_status}).")
                    except Exception:
                        pass

                if not ativa:
                    continue

                devido = True
                if camp['proximo_envio']:
                    try:
                        devido = datetime.strptime(camp['proximo_envio'], '%Y-%m-%d %H:%M:%S') <= agora
                    except Exception:
                        devido = True
                if devido:
                    ok, detalhe = enviar_anuncio_produto(pid)
                    if ok:
                        prox = datetime.fromtimestamp(time.time() + float(camp['intervalo_horas'] or 2)*3600).strftime('%Y-%m-%d %H:%M:%S')
                        conn=db(); conn.execute("UPDATE campanhas_anuncio SET ultimo_envio=CURRENT_TIMESTAMP, proximo_envio=?, enviados=enviados+1 WHERE produto_id=?",(prox,pid)); conn.commit(); conn.close()
                    else:
                        prox = datetime.fromtimestamp(time.time()+600).strftime('%Y-%m-%d %H:%M:%S')
                        conn=db(); conn.execute("UPDATE campanhas_anuncio SET proximo_envio=? WHERE produto_id=?",(prox,pid)); conn.commit(); conn.close()
            time.sleep(60)
        except Exception as e:
            print('Erro anúncios automáticos:', e)
            time.sleep(60)


# =========================
# INTERFACE ADMIN DINÂMICA: CATEGORIAS E PRODUTOS
# =========================
def ui_categorias(chat_id):
    conn = db()
    rows = conn.execute("""
        SELECT c.id, c.nome, c.ativo, COUNT(p.id) qtd
        FROM categorias c
        LEFT JOIN produtos p ON UPPER(p.categoria)=UPPER(c.nome)
        GROUP BY c.id, c.nome, c.ativo
        ORDER BY c.nome COLLATE NOCASE
    """).fetchall()
    conn.close()
    kb = types.InlineKeyboardMarkup(row_width=1)
    for c in rows:
        status = "✅" if c['ativo'] else "⛔"
        kb.add(types.InlineKeyboardButton(
            f"{status} {c['nome']} • {c['qtd']} produto(s)",
            callback_data=f"ui_cat_{c['id']}"
        ))
    kb.add(types.InlineKeyboardButton("➕ Nova categoria", callback_data="ui_cat_nova"))
    kb.add(types.InlineKeyboardButton("⬅️ Voltar ao painel", callback_data="admin_voltar"))
    bot.send_message(chat_id, "📂 *Gerenciar categorias*\n\nToque em uma categoria:", parse_mode="Markdown", reply_markup=kb)


def ui_categoria_detalhe(chat_id, cid):
    conn = db()
    c = conn.execute("SELECT * FROM categorias WHERE id=?", (cid,)).fetchone()
    qtd = conn.execute("SELECT COUNT(*) c FROM produtos WHERE UPPER(categoria)=UPPER(?)", (c['nome'],)).fetchone()['c'] if c else 0
    conn.close()
    if not c:
        bot.send_message(chat_id, "❌ Categoria não encontrada.")
        return
    kb = types.InlineKeyboardMarkup(row_width=2)
    kb.add(types.InlineKeyboardButton("✏️ Alterar nome", callback_data=f"ui_cat_editar_{cid}"),
           types.InlineKeyboardButton("🗑 Apagar", callback_data=f"ui_cat_apagar_{cid}"))
    kb.add(types.InlineKeyboardButton("📦 Ver produtos", callback_data=f"ui_cat_produtos_{cid}"))
    kb.add(types.InlineKeyboardButton("✨ Capturar mini-ícone", callback_data=f"ui_cat_emoji_{cid}"))
    kb.add(types.InlineKeyboardButton("🧹 Remover mini-ícone", callback_data=f"ui_cat_emoji_limpar_{cid}"))
    kb.add(types.InlineKeyboardButton("✅ Ativar" if not c['ativo'] else "⛔ Desativar", callback_data=f"ui_cat_status_{cid}_{0 if c['ativo'] else 1}"))
    kb.add(types.InlineKeyboardButton("⬅️ Categorias", callback_data="ui_categorias"))
    bot.send_message(chat_id, f"📂 *{c['nome']}*\n\n📦 Produtos: {qtd}\n📍 Status: {'Ativa' if c['ativo'] else 'Inativa'}", parse_mode="Markdown", reply_markup=kb)


def ui_produtos(chat_id, categoria=None):
    conn = db()
    if categoria:
        rows = conn.execute("SELECT * FROM produtos WHERE UPPER(categoria)=UPPER(?) ORDER BY nome COLLATE NOCASE", (categoria,)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM produtos ORDER BY nome COLLATE NOCASE").fetchall()
    dados=[]
    for p in rows:
        estoque = conn.execute("SELECT COUNT(*) c FROM estoque WHERE produto_id=? AND status='disponivel'", (p['id'],)).fetchone()['c']
        dados.append((p,estoque))
    conn.close()
    kb = types.InlineKeyboardMarkup(row_width=1)
    for p,estoque in dados:
        status = "✅" if p['ativo'] else "⛔"
        kb.add(types.InlineKeyboardButton(f"{status} {p['nome']} • Estoque {estoque}", callback_data=f"ui_prod_{p['id']}"))
    kb.add(types.InlineKeyboardButton("➕ Novo produto", callback_data="ui_prod_novo"))
    kb.add(types.InlineKeyboardButton("⬅️ Voltar ao painel", callback_data="admin_voltar"))
    titulo = f"📦 *Produtos — {categoria}*" if categoria else "📦 *Gerenciar produtos*"
    bot.send_message(chat_id, titulo + "\n\nToque em um produto:", parse_mode="Markdown", reply_markup=kb)


def ui_produto_detalhe(chat_id, pid):
    conn=db()
    p=conn.execute("SELECT * FROM produtos WHERE id=?",(pid,)).fetchone()
    if not p:
        conn.close(); bot.send_message(chat_id,"❌ Produto não encontrado."); return
    estoque=conn.execute("SELECT COUNT(*) c FROM estoque WHERE produto_id=? AND status='disponivel'",(pid,)).fetchone()['c']
    vendidos=conn.execute("SELECT COUNT(*) c FROM pedidos WHERE produto_id=? AND status IN ('entregue','pago','aguardando_envio')",(pid,)).fetchone()['c']
    faturamento=conn.execute("SELECT COALESCE(SUM(valor),0) s FROM pedidos WHERE produto_id=? AND status IN ('entregue','pago','aguardando_envio')",(pid,)).fetchone()['s']
    conn.close()
    kb=types.InlineKeyboardMarkup(row_width=2)
    kb.add(types.InlineKeyboardButton("📥 Adicionar estoque",callback_data=f"ui_prod_estoque_{pid}"),
           types.InlineKeyboardButton("✏️ Editar",callback_data=f"editprod_{pid}"))
    kb.add(types.InlineKeyboardButton("🗑 Excluir",callback_data=f"ui_prod_apagar_{pid}"),
           types.InlineKeyboardButton("✅ Ativar" if not p['ativo'] else "⛔ Desativar",callback_data=f"ui_prod_status_{pid}_{0 if p['ativo'] else 1}"))
    kb.add(types.InlineKeyboardButton("⬅️ Produtos",callback_data="ui_produtos"))
    texto=(f"📦 *{p['nome']}*\n\n📂 Categoria: {p['categoria']}\n💰 Valor: {dinheiro(p['preco'])}\n"
           f"📥 Estoque: {estoque}\n🛒 Vendidos: {vendidos}\n💵 Faturamento: {dinheiro(faturamento)}\n"
           f"⚡ Entrega: Automática\n📍 Status: {'Ativo' if p['ativo'] else 'Inativo'}")
    bot.send_message(chat_id,texto,parse_mode="Markdown",reply_markup=kb)


def ui_escolher_categoria_novo_produto(chat_id):
    conn=db(); rows=conn.execute("SELECT * FROM categorias WHERE ativo=1 ORDER BY nome COLLATE NOCASE").fetchall(); conn.close()
    if not rows:
        bot.send_message(chat_id,"❌ Crie uma categoria ativa antes de cadastrar um produto.")
        return
    kb=types.InlineKeyboardMarkup(row_width=1)
    for c in rows:
        kb.add(types.InlineKeyboardButton(f"📂 {c['nome']}",callback_data=f"ui_prod_cat_{c['id']}"))
    kb.add(types.InlineKeyboardButton("❌ Cancelar",callback_data="ui_fluxo_cancelar"))
    bot.send_message(chat_id,"📦 *Novo produto*\n\nEscolha a categoria:",parse_mode="Markdown",reply_markup=kb)


@bot.callback_query_handler(func=lambda c: c.data.startswith("ui_"))
def ui_admin_callbacks(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    d=call.data; chat_id=call.message.chat.id; aid=call.from_user.id
    if d=="ui_categorias": ui_categorias(chat_id); return
    if d=="ui_produtos": ui_produtos(chat_id); return
    if d=="ui_cat_nova":
        nova_categoria_state.add(aid); bot.send_message(chat_id,"➕ Digite o nome da nova categoria."); return
    if d.startswith("ui_cat_editar_"):
        cid=int(d.rsplit("_",1)[1]); edit_categoria_state[aid]=cid; bot.send_message(chat_id,"✏️ Digite o novo nome da categoria."); return
    if d.startswith("ui_cat_emoji_limpar_"):
        cid=int(d.rsplit("_",1)[1]); conn=db(); conn.execute("UPDATE categorias SET icon_custom_emoji_id='' WHERE id=?",(cid,)); conn.commit(); conn.close(); bot.send_message(chat_id,"✅ Mini-ícone removido."); ui_categoria_detalhe(chat_id,cid); return
    if d.startswith("ui_cat_emoji_"):
        cid=int(d.rsplit("_",1)[1]); capturar_emoji_categoria_state[aid]=cid
        bot.send_message(chat_id,"✨ *Escolher mini-ícone animado*\n\nEnvie agora *1 emoji personalizado/Premium* que combine com esta categoria.\n\nExemplos:\n📱 eSIM → chip/SIM\n💰 Saldo → carteira/dinheiro\n👤 Conta → perfil\n📺 IPTV → televisão\n📦 Pedidos → pacote\n\nEu vou capturar o Custom Emoji ID automaticamente.\n\nEnvie /cancelar para sair.",parse_mode="Markdown"); return
    if d.startswith("ui_cat_status_"):
        _,_,_,cid,ativo=d.split("_"); conn=db(); conn.execute("UPDATE categorias SET ativo=? WHERE id=?",(int(ativo),int(cid))); conn.commit(); conn.close(); ui_categoria_detalhe(chat_id,int(cid)); return
    if d.startswith("ui_cat_apagar_"):
        cid=int(d.rsplit("_",1)[1]); conn=db(); c=conn.execute("SELECT * FROM categorias WHERE id=?",(cid,)).fetchone(); qtd=conn.execute("SELECT COUNT(*) c FROM produtos WHERE UPPER(categoria)=UPPER(?)",(c['nome'],)).fetchone()['c'] if c else 0; conn.close()
        if not c: bot.send_message(chat_id,"❌ Categoria não encontrada."); return
        if qtd>0: bot.send_message(chat_id,f"⚠️ Não é possível apagar *{c['nome']}* porque existem {qtd} produto(s) nela.\n\nMova ou apague os produtos primeiro.",parse_mode="Markdown"); return
        kb=types.InlineKeyboardMarkup(); kb.add(types.InlineKeyboardButton("✅ Sim, apagar",callback_data=f"ui_cat_confirmar_{cid}")); kb.add(types.InlineKeyboardButton("❌ Cancelar",callback_data=f"ui_cat_{cid}")); bot.send_message(chat_id,f"⚠️ Apagar a categoria *{c['nome']}*?",parse_mode="Markdown",reply_markup=kb); return
    if d.startswith("ui_cat_confirmar_"):
        cid=int(d.rsplit("_",1)[1]); conn=db(); conn.execute("DELETE FROM categorias WHERE id=?",(cid,)); conn.commit(); conn.close(); bot.send_message(chat_id,"✅ Categoria apagada."); ui_categorias(chat_id); return
    if d.startswith("ui_cat_produtos_"):
        cid=int(d.rsplit("_",1)[1]); conn=db(); c=conn.execute("SELECT nome FROM categorias WHERE id=?",(cid,)).fetchone(); conn.close(); ui_produtos(chat_id,c['nome']) if c else bot.send_message(chat_id,"❌ Categoria não encontrada."); return
    if d.startswith("ui_cat_"):
        ui_categoria_detalhe(chat_id,int(d.rsplit("_",1)[1])); return
    if d=="ui_prod_novo": ui_escolher_categoria_novo_produto(chat_id); return
    if d.startswith("ui_prod_cat_"):
        cid=int(d.rsplit("_",1)[1]); conn=db(); c=conn.execute("SELECT * FROM categorias WHERE id=? AND ativo=1",(cid,)).fetchone(); conn.close()
        if not c: bot.send_message(chat_id,"❌ Categoria inválida."); return
        novo_produto_state[aid]={"etapa":"nome","categoria":c['nome']}; bot.send_message(chat_id,f"📂 Categoria: *{c['nome']}*\n\nDigite o nome do produto.",parse_mode="Markdown"); return
    if d=="ui_fluxo_cancelar":
        novo_produto_state.pop(aid,None); nova_categoria_state.discard(aid); bot.send_message(chat_id,"❌ Operação cancelada.",reply_markup=inline_admin()); return
    if d.startswith("ui_prod_estoque_"):
        pid=int(d.rsplit("_",1)[1]); conn=db(); p=conn.execute("SELECT * FROM produtos WHERE id=?",(pid,)).fetchone(); conn.close()
        if not p: bot.send_message(chat_id,"❌ Produto não encontrado."); return
        add_estoque_state[aid]={'produto_id':pid,'adicionados':0,'duplicados':0,'nome':p['nome']}; bot.send_message(chat_id,f"📥 *Adicionar estoque*\n\n📦 {p['nome']}\n\nEnvie uma ou várias imagens dos QR Codes.",parse_mode="Markdown",reply_markup=teclado_finalizar_estoque()); return
    if d.startswith("ui_prod_status_"):
        _,_,_,pid,ativo=d.split("_"); conn=db(); conn.execute("UPDATE produtos SET ativo=? WHERE id=?",(int(ativo),int(pid))); conn.commit(); conn.close(); ui_produto_detalhe(chat_id,int(pid)); return
    if d.startswith("ui_prod_apagar_"):
        pid=int(d.rsplit("_",1)[1]); conn=db(); p=conn.execute("SELECT * FROM produtos WHERE id=?",(pid,)).fetchone(); conn.close()
        if not p: bot.send_message(chat_id,"❌ Produto não encontrado."); return
        kb=types.InlineKeyboardMarkup(); kb.add(types.InlineKeyboardButton("✅ Sim, excluir",callback_data=f"ui_prod_confirmar_{pid}")); kb.add(types.InlineKeyboardButton("❌ Cancelar",callback_data=f"ui_prod_{pid}")); bot.send_message(chat_id,f"⚠️ Excluir *{p['nome']}*?\n\nO histórico de pedidos será mantido quando possível, mas o estoque desse produto será removido.",parse_mode="Markdown",reply_markup=kb); return
    if d.startswith("ui_prod_confirmar_"):
        pid=int(d.rsplit("_",1)[1]); conn=db(); prod=conn.execute("SELECT nome FROM produtos WHERE id=?",(pid,)).fetchone();
        if prod: conn.execute("INSERT OR REPLACE INTO produtos_excluidos (produto_id,nome) VALUES (?,?)",(pid,prod['nome']))
        conn.execute("DELETE FROM estoque WHERE produto_id=?",(pid,)); conn.execute("UPDATE pedidos SET produto_id=NULL WHERE produto_id=?",(pid,)); conn.execute("DELETE FROM produtos WHERE id=?",(pid,)); conn.commit(); conn.close(); bot.send_message(chat_id,"✅ Produto excluído definitivamente."); ui_produtos(chat_id); return
    if d.startswith("ui_prod_"):
        ui_produto_detalhe(chat_id,int(d.rsplit("_",1)[1])); return


@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in capturar_emoji_botao_state, content_types=['text'])
def capturar_custom_emoji_botao(msg):
    aid=msg.from_user.id
    if (msg.text or '').strip().lower()=='/cancelar':
        capturar_emoji_botao_state.pop(aid,None); bot.send_message(msg.chat.id,"❌ Captura cancelada."); return
    custom_id=''
    for ent in (getattr(msg,'entities',None) or []):
        if getattr(ent,'type','')=='custom_emoji' and getattr(ent,'custom_emoji_id',None):
            custom_id=str(ent.custom_emoji_id); break
    if not custom_id:
        bot.send_message(msg.chat.id,"⚠️ Não reconheci como Custom Emoji/Premium. Envie o emoji diretamente pelo seletor do Telegram."); return
    chave=capturar_emoji_botao_state.pop(aid,None)
    set_cfg(chave,custom_id)
    bot.send_message(msg.chat.id,f"✅ Mini-ícone salvo para *{chave.replace('btn_icon_','').upper()}*!\n\n🆔 `{custom_id}`",parse_mode='Markdown')
    menu_visual_admin(msg.chat.id)

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in capturar_emoji_categoria_state, content_types=['text'])
def capturar_custom_emoji_categoria(msg):
    aid=msg.from_user.id
    if (msg.text or '').strip().lower() == '/cancelar':
        capturar_emoji_categoria_state.pop(aid,None)
        bot.send_message(msg.chat.id,"❌ Captura cancelada.")
        return
    custom_id=''
    for ent in (getattr(msg,'entities',None) or []):
        if getattr(ent,'type','') == 'custom_emoji' and getattr(ent,'custom_emoji_id',None):
            custom_id=str(ent.custom_emoji_id); break
    if not custom_id:
        bot.send_message(msg.chat.id,"⚠️ Esse não foi reconhecido como Custom Emoji.\n\nEnvie *um emoji personalizado/Premium* diretamente pelo seletor de emojis do Telegram. Não envie emoji comum.",parse_mode="Markdown")
        return
    cid=capturar_emoji_categoria_state.pop(aid,None)
    conn=db(); cat=conn.execute("SELECT nome FROM categorias WHERE id=?",(cid,)).fetchone()
    if not cat:
        conn.close(); bot.send_message(msg.chat.id,"❌ Categoria não encontrada."); return
    conn.execute("UPDATE categorias SET icon_custom_emoji_id=? WHERE id=?",(custom_id,cid)); conn.commit(); conn.close()
    bot.send_message(msg.chat.id,f"✅ *Mini-ícone salvo!*\n\n📂 {cat['nome']}\n🆔 `{custom_id}`\n\nEle será usado no botão dessa categoria quando o Telegram permitir a renderização do custom emoji.",parse_mode="Markdown")
    ui_categoria_detalhe(msg.chat.id,cid)


@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and (m.from_user.id in nova_categoria_state or m.from_user.id in novo_produto_state))
def ui_admin_texto_states(msg):
    aid=msg.from_user.id; texto=(msg.text or '').strip()
    if aid in nova_categoria_state:
        if not texto: bot.send_message(msg.chat.id,"❌ Digite um nome válido."); return
        try:
            conn=db(); conn.execute("INSERT INTO categorias (nome,ativo) VALUES (?,1)",(texto,)); conn.commit(); conn.close()
        except sqlite3.IntegrityError:
            bot.send_message(msg.chat.id,"⚠️ Essa categoria já existe."); return
        nova_categoria_state.discard(aid); bot.send_message(msg.chat.id,f"✅ Categoria criada: *{texto}*",parse_mode="Markdown"); ui_categorias(msg.chat.id); return
    st=novo_produto_state.get(aid)
    if not st: return
    if st['etapa']=='nome':
        if not texto: bot.send_message(msg.chat.id,"❌ Digite um nome válido."); return
        st['nome']=texto; st['etapa']='preco'; bot.send_message(msg.chat.id,f"📦 Produto: *{texto}*\n\nDigite o preço.\nExemplo: `59,90`",parse_mode="Markdown"); return
    if st['etapa']=='preco':
        try:
            bruto=texto.replace('R$','').strip()
            normalizado=bruto.replace('.','').replace(',','.') if ',' in bruto else bruto
            preco=float(normalizado)
        except Exception: bot.send_message(msg.chat.id,"❌ Preço inválido. Digite, por exemplo: 59,90"); return
        if preco<=0: bot.send_message(msg.chat.id,"❌ O preço deve ser maior que zero."); return
        conn=db(); cur=conn.cursor(); cur.execute("INSERT INTO produtos (nome,categoria,descricao,preco,validade,entrega_tipo,ativo) VALUES (?,?,?,?,?,'automatico',1)",(st['nome'],st['categoria'],'',preco,'')); pid=cur.lastrowid; conn.commit(); conn.close(); novo_produto_state.pop(aid,None)
        kb=types.InlineKeyboardMarkup(row_width=2); kb.add(types.InlineKeyboardButton("📥 Adicionar QR Codes",callback_data=f"ui_prod_estoque_{pid}"),types.InlineKeyboardButton("⏭ Depois",callback_data=f"ui_prod_{pid}"))
        bot.send_message(msg.chat.id,f"✅ *Produto cadastrado!*\n\n📂 Categoria: {st['categoria']}\n📦 Nome: {st['nome']}\n💰 Valor: {dinheiro(preco)}\n⚡ Entrega: Automática",parse_mode="Markdown",reply_markup=kb); return

@bot.message_handler(content_types=["animation", "video"])
def animacao_handler(msg):
    if msg.from_user.id != ADMIN_ID: return
    if msg.from_user.id in animacao_state:
        chave=animacao_state.pop(msg.from_user.id)
        obj=msg.animation if getattr(msg,'animation',None) else msg.video
        set_cfg(chave,obj.file_id)
        bot.send_message(msg.chat.id,f"✅ Animação atualizada: {chave}")
        return

@bot.message_handler(content_types=["photo"])
def foto_handler(msg):
    if msg.from_user.id != ADMIN_ID: return
    if msg.from_user.id in banner_state:
        chave = banner_state.pop(msg.from_user.id)
        file_id = msg.photo[-1].file_id
        set_cfg(chave, file_id)
        bot.send_message(msg.chat.id, f"✅ Banner atualizado: {chave}")
        return
    if msg.from_user.id in broadcast_foto_state:
        legenda = broadcast_foto_state.pop(msg.from_user.id)
        file_id = msg.photo[-1].file_id
        titulo = legenda.splitlines()[0][:60] or 'Mensagem com foto'
        salvar_mensagem(titulo, legenda, file_id, 'foto')
        ok, err = enviar_broadcast(legenda, file_id, parse_mode=None)
        bot.send_message(
            msg.chat.id,
            f"✅ Aviso com foto enviado com sucesso.\n\n📨 Enviados: {ok}\n❌ Erros: {err}",
            reply_markup=inline_admin()
        )
        return
    if msg.from_user.id in produto_foto_state:
        pid = produto_foto_state.pop(msg.from_user.id)
        file_id = msg.photo[-1].file_id
        conn = db(); conn.execute("UPDATE produtos SET foto_file_id=? WHERE id=?", (file_id, pid)); conn.commit(); conn.close()
        bot.send_message(msg.chat.id, "✅ Foto do catálogo atualizada com sucesso.")
        menu_edicao_produto(msg.chat.id, pid)
        return
    if msg.from_user.id in add_estoque_state:
        st = add_estoque_state[msg.from_user.id]
        pid = st['produto_id']
        foto = msg.photo[-1]
        file_id = foto.file_id
        unique_id = getattr(foto, 'file_unique_id', None) or file_id
        conn = db()
        duplicado = conn.execute("SELECT id FROM estoque WHERE produto_id=? AND arquivo_unique_id=? LIMIT 1", (pid, unique_id)).fetchone()
        if duplicado:
            st['duplicados'] += 1
        else:
            conn.execute("INSERT INTO estoque (produto_id, conteudo, tipo_conteudo, status, arquivo_unique_id) VALUES (?, ?, 'qrcode_file_id', 'disponivel', ?)", (pid, file_id, unique_id))
            conn.commit()
            st['adicionados'] += 1
        conn.close()
        timer_antigo = estoque_album_timer.pop(msg.from_user.id, None)
        if timer_antigo:
            try: timer_antigo.cancel()
            except Exception: pass
        def resumo():
            atual = add_estoque_state.get(msg.from_user.id)
            if not atual: return
            try:
                bot.send_message(msg.chat.id, f"✅ Imagens processadas.\n\n📦 Adicionados: {atual['adicionados']}\n♻️ Duplicados: {atual['duplicados']}\n\nEnvie mais imagens ou toque em Finalizar.", reply_markup=teclado_finalizar_estoque())
            except Exception: pass
        t = threading.Timer(1.5, resumo)
        estoque_album_timer[msg.from_user.id] = t
        t.start()
        return
    if msg.from_user.id in entrega_manual:
        pedido_id = entrega_manual.pop(msg.from_user.id)
        conn = db(); cur = conn.cursor()
        pedido = cur.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone()
        produto = cur.execute("SELECT * FROM produtos WHERE id=?", (pedido['produto_id'],)).fetchone() if pedido else None
        if not pedido or not produto:
            conn.close(); bot.send_message(msg.chat.id, "❌ Pedido inválido."); return
        file_id = msg.photo[-1].file_id
        bot.send_photo(pedido['user_id'], file_id, caption=texto_entrega(produto), parse_mode="Markdown")
        cur.execute("UPDATE pedidos SET status='entregue', entregue_em=CURRENT_TIMESTAMP WHERE id=?", (pedido_id,))
        conn.commit(); conn.close()
        publicar_venda(pedido_id)
        bot.send_message(msg.chat.id, f"✅ Pedido #{pedido_id} entregue.")

@bot.message_handler(content_types=["document"])
def documento_handler(msg):
    if msg.from_user.id != ADMIN_ID: return
    if not msg.document.file_name.endswith(".db"): return
    try:
        if os.path.exists(DB): shutil.copy(DB, os.path.join(BACKUP_DIR, "antes_restaurar_" + datetime.now().strftime("%Y-%m-%d_%H-%M-%S") + ".db"))
        info = bot.get_file(msg.document.file_id)
        downloaded = bot.download_file(info.file_path)
        with open(DB, "wb") as f: f.write(downloaded)
        bot.send_message(msg.chat.id, "✅ Backup restaurado com sucesso. Reinicie o serviço no Render.")
    except Exception as e:
        bot.send_message(msg.chat.id, f"❌ Erro ao restaurar backup: {e}")

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in add_estoque_state and bool(m.text))
def texto_estoque_handler(msg):
    bot.send_message(msg.chat.id, "📸 Para este fluxo, envie as imagens dos QR Codes ou toque em Finalizar.", reply_markup=teclado_finalizar_estoque())

@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and m.from_user.id in entrega_manual)
def texto_entrega_handler(msg):
    pedido_id = entrega_manual.pop(msg.from_user.id)
    conn = db(); cur = conn.cursor()
    pedido = cur.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone()
    produto = cur.execute("SELECT * FROM produtos WHERE id=?", (pedido['produto_id'],)).fetchone() if pedido else None
    if not pedido or not produto:
        conn.close(); bot.send_message(msg.chat.id, "❌ Pedido inválido."); return
    bot.send_message(pedido['user_id'], texto_entrega(produto, manual_texto=msg.text), parse_mode="Markdown")
    cur.execute("UPDATE pedidos SET status='entregue', entregue_em=CURRENT_TIMESTAMP WHERE id=?", (pedido_id,))
    conn.commit(); conn.close()
    publicar_venda(pedido_id)
    bot.send_message(msg.chat.id, f"✅ Pedido #{pedido_id} entregue.")

def menu_mensagens_admin(chat_id):
    conn = db()
    rows = conn.execute("SELECT * FROM mensagens_salvas ORDER BY id DESC LIMIT 10").fetchall()
    conn.close()
    texto = (
        "📢 *AVISOS E MENSAGENS*\n"
        "━━━━━━━━━━━━━━\n\n"
        "Escolha abaixo como deseja enviar o aviso para todos os clientes."
    )
    kb = types.InlineKeyboardMarkup(row_width=1)
    kb.add(types.InlineKeyboardButton("📝 Enviar mensagem de texto", callback_data="broadcast_texto"))
    kb.add(types.InlineKeyboardButton("🖼️ Enviar foto com mensagem", callback_data="broadcast_foto"))
    if rows:
        kb.add(types.InlineKeyboardButton("📚 Ver mensagens salvas", callback_data="broadcast_salvas"))
    kb.add(types.InlineKeyboardButton("⬅️ Voltar ao painel", callback_data="admin_voltar"))
    bot.send_message(chat_id, texto, parse_mode="Markdown", reply_markup=kb)


def listar_mensagens_salvas(chat_id):
    conn = db()
    rows = conn.execute("SELECT * FROM mensagens_salvas ORDER BY id DESC LIMIT 20").fetchall()
    conn.close()
    if not rows:
        bot.send_message(chat_id, "📭 Nenhuma mensagem salva ainda.", reply_markup=inline_admin())
        return
    kb = types.InlineKeyboardMarkup(row_width=1)
    for m in rows:
        kb.add(types.InlineKeyboardButton(
            f"🔁 Reenviar #{m['id']} - {m['titulo'][:28]}",
            callback_data=f"reenvmsg_{m['id']}"
        ))
    kb.add(types.InlineKeyboardButton("⬅️ Avisos e mensagens", callback_data="broadcast_menu"))
    bot.send_message(chat_id, "📚 *Mensagens salvas*\n\nToque em uma mensagem para reenviar:", parse_mode="Markdown", reply_markup=kb)

@bot.callback_query_handler(func=lambda c: c.data.startswith("broadcast_"))
def broadcast_callbacks(call):
    if call.from_user.id != ADMIN_ID:
        return
    bot.answer_callback_query(call.id)
    aid = call.from_user.id
    chat_id = call.message.chat.id
    data = call.data

    if data == "broadcast_menu":
        broadcast_texto_state.discard(aid)
        broadcast_legenda_state.discard(aid)
        broadcast_foto_state.pop(aid, None)
        menu_mensagens_admin(chat_id)
        return
    if data == "broadcast_texto":
        broadcast_texto_state.add(aid)
        broadcast_legenda_state.discard(aid)
        broadcast_foto_state.pop(aid, None)
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="broadcast_menu"))
        bot.send_message(chat_id, "📝 Digite agora a mensagem que será enviada para todos os clientes.", reply_markup=kb)
        return
    if data == "broadcast_foto":
        broadcast_legenda_state.add(aid)
        broadcast_texto_state.discard(aid)
        broadcast_foto_state.pop(aid, None)
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="broadcast_menu"))
        bot.send_message(chat_id, "✍️ Digite primeiro a legenda da foto.", reply_markup=kb)
        return
    if data == "broadcast_salvas":
        listar_mensagens_salvas(chat_id)
        return


@bot.message_handler(func=lambda m: m.from_user.id == ADMIN_ID and (m.from_user.id in broadcast_texto_state or m.from_user.id in broadcast_legenda_state), content_types=['text'])
def broadcast_texto_handler(msg):
    aid = msg.from_user.id
    texto = (msg.text or '').strip()
    if not texto:
        bot.send_message(msg.chat.id, "❌ Digite uma mensagem válida.")
        return

    if aid in broadcast_legenda_state:
        broadcast_legenda_state.discard(aid)
        broadcast_foto_state[aid] = texto
        kb = types.InlineKeyboardMarkup()
        kb.add(types.InlineKeyboardButton("❌ Cancelar", callback_data="broadcast_menu"))
        bot.send_message(msg.chat.id, "🖼️ Agora envie a foto que será enviada junto com essa mensagem.", reply_markup=kb)
        return

    broadcast_texto_state.discard(aid)
    titulo = texto.splitlines()[0][:60] or 'Mensagem'
    salvar_mensagem(titulo, texto, '', 'texto')
    ok, err = enviar_broadcast(texto, '', parse_mode=None)
    bot.send_message(
        msg.chat.id,
        f"✅ Aviso enviado com sucesso.\n\n📨 Enviados: {ok}\n❌ Erros: {err}",
        reply_markup=inline_admin()
    )



def consultar_status_pagamento(payment_id, gateway="pixgo"):
    if not payment_id:
        return None, {"message": "Pagamento sem identificador PixGo."}
    try:
        if gateway == 'mercadopago':
            r=requests.get(f"{MERCADO_PAGO_API}/v1/payments/{payment_id}",headers={'Authorization':f'Bearer {MERCADO_PAGO_ACCESS_TOKEN}'},timeout=20)
            if r.status_code>=400:return None, {'message':'Consulta não autorizada ou indisponível.'}
            data=r.json() if r.content else {}; st=str(data.get('status') or '').lower()
            return ('completed' if st=='approved' else ('expired' if st in ('cancelled','rejected','refunded','charged_back') else 'pending')),data
        url = f"https://pixgo.org/api/v1/payment/{payment_id}/status"
        r = requests.get(url, headers={"X-API-Key": PIXGO_API_KEY}, timeout=20)
        if r.status_code>=400:return None, {'message':'Consulta não autorizada ou indisponível.'}
        data = r.json() if r.content else {}
        body = data.get("data", data) if isinstance(data, dict) else {}
        status = str(body.get("status") or data.get("status") or "").strip().casefold()
        aliases = {
            "paid": "completed", "approved": "completed", "complete": "completed",
            "canceled": "cancelled", "waiting": "pending", "processing": "pending"
        }
        return aliases.get(status, status or None), data
    except Exception as e:
        return None, {"message": str(e)}


def confirmar_pedido_pago(pedido_id):
    """Confirma pagamento de forma idempotente, evitando crédito duplicado."""
    conn=db()
    preview=conn.execute('SELECT * FROM pedidos WHERE id=?',(pedido_id,)).fetchone()
    conn.close()
    if not preview: return False, 'Pedido não encontrado.'
    if preview['status'] not in ('pago','aguardando_envio','entregue','cancelado'):
        from hero_sms_shared import verify_payment_record
        if not verify_payment_record(preview,consultar_status_pagamento):
            return False, 'Pagamento ainda não confirmado com identificador e valor correspondentes.'
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.cursor()
        pedido = cur.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone()
        if not pedido:
            conn.rollback()
            return False, "Pedido não encontrado."
        if pedido['pixgo_id']!=preview['pixgo_id'] or round(float(pedido['valor']),2)!=round(float(preview['valor']),2):
            conn.rollback(); return False, 'Pagamento alterado durante a conferência.'
        if pedido['status'] in ('pago', 'aguardando_envio', 'entregue'):
            conn.rollback()
            return True, "Pagamento já confirmado."
        if pedido['status'] == 'cancelado':
            conn.rollback()
            return False, "Pedido cancelado."

        atualizado = cur.execute(
            "UPDATE pedidos SET status='pago', pago_em=CURRENT_TIMESTAMP WHERE id=? AND status NOT IN ('pago','aguardando_envio','entregue','cancelado')",
            (pedido_id,)
        ).rowcount
        if atualizado != 1:
            conn.rollback()
            return True, "Pagamento já processado."

        if pedido['tipo_pagamento'] == 'deposito':
            bonus = bonus_recarga(pedido['valor'])
            total = round(float(pedido['valor']) + bonus, 2)
            cur.execute("INSERT OR IGNORE INTO usuarios (user_id, saldo) VALUES (?, 0)", (pedido['user_id'],))
            recarga_existente = cur.execute("SELECT id FROM recargas WHERE pedido_id=?", (pedido_id,)).fetchone()
            if not recarga_existente:
                cur.execute("UPDATE usuarios SET saldo=ROUND(COALESCE(saldo,0)+?, 2) WHERE user_id=?", (total, pedido['user_id']))
                cur.execute(
                    "INSERT INTO recargas (user_id,pedido_id,valor_pago,bonus,valor_creditado,tipo,status,observacao) VALUES (?,?,?,?,?,'pix','pago','Recarga PIX confirmada')",
                    (pedido['user_id'], pedido_id, pedido['valor'], bonus, total)
                )
            saldo = cur.execute("SELECT saldo FROM usuarios WHERE user_id=?", (pedido['user_id'],)).fetchone()['saldo']
            conn.commit()
            try:
                bot.send_message(pedido['user_id'], f"✅ Recarga confirmada!\n💳 Valor pago: *{dinheiro(pedido['valor'])}*\n🎁 Bônus: *{dinheiro(bonus)}*\n✅ Creditado: *{dinheiro(total)}*\n💵 Novo saldo: *{dinheiro(saldo)}*", parse_mode="Markdown")
            except Exception as e:
                print("ERRO AVISO RECARGA:", e)
            return True, f"Recarga confirmada. Novo saldo: {dinheiro(saldo)}"

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    try:
        bot.send_message(pedido['user_id'], f"✅ Pagamento aprovado!\n🆔 Pedido: #{pedido_id}\n📦 Preparando entrega...")
    except Exception as e:
        print("ERRO AVISO PAGAMENTO:", e)
    entregar_automatico(int(pedido_id))
    return True, "Pagamento confirmado e pedido liberado."


@bot.callback_query_handler(func=lambda c: c.data.startswith("copiar_pix_"))
def copiar_pix_callback(call):
    bot.answer_callback_query(call.id)
    pedido_id = int(call.data.rsplit("_", 1)[1])
    conn = db(); p = conn.execute("SELECT user_id,pix_copia FROM pedidos WHERE id=?", (pedido_id,)).fetchone(); conn.close()
    if not p or int(p['user_id']) != int(call.from_user.id):
        bot.answer_callback_query(call.id, "PIX não encontrado.", show_alert=True); return
    bot.send_message(call.message.chat.id, p['pix_copia'] or "Código PIX indisponível.")


@bot.callback_query_handler(func=lambda c: c.data.startswith("verificar_pix_"))
def verificar_pix_callback(call):
    bot.answer_callback_query(call.id, "Verificando pagamento...")
    pedido_id = int(call.data.rsplit("_", 1)[1])
    conn = db(); p = conn.execute("SELECT * FROM pedidos WHERE id=?", (pedido_id,)).fetchone(); conn.close()
    if not p or int(p['user_id']) != int(call.from_user.id):
        bot.send_message(call.message.chat.id, "❌ Pedido não encontrado."); return
    if p['status'] in ('pago','aguardando_envio','entregue'):
        bot.send_message(call.message.chat.id, "✅ Este pagamento já foi confirmado."); return
    status, data = consultar_status_pagamento(p['pixgo_id'], p['gateway'] if 'gateway' in p.keys() else 'pixgo')
    if status == 'completed':
        ok, texto = confirmar_pedido_pago(pedido_id)
        bot.send_message(call.message.chat.id, ("✅ " if ok else "⏳ ") + texto)
    elif status == 'expired':
        bot.send_message(call.message.chat.id, "⌛ Este PIX expirou. Gere uma nova recarga.")
    elif status == 'cancelled':
        bot.send_message(call.message.chat.id, "❌ Este PIX foi cancelado.")
    elif status == 'pending':
        bot.send_message(call.message.chat.id, "⏳ O pagamento ainda não foi identificado. Aguarde alguns segundos e tente novamente.")
    else:
        bot.send_message(call.message.chat.id, f"⚠️ Não foi possível consultar agora. Detalhes: {data}")

# =========================
# WEBHOOK PIXGO
# =========================
@app.route("/webhook/pixgo", methods=["GET"])
def webhook_get():
    return "Webhook PixGo online ✅", 200

@app.route("/webhook/pixgo", methods=["POST"])
def webhook_pixgo():
    try:
        data = request.get_json(silent=True) or {}
        print("WEBHOOK PIXGO:", data)
        event = request.headers.get("X-Webhook-Event") or data.get("event")
        if event and str(event).strip().casefold() not in ("payment.completed", "payment.paid", "payment.approved"):
            return jsonify({"ok": True}), 200
        body = data.get("data", data) if isinstance(data, dict) else {}
        external_id = body.get("external_id") or body.get("externalId") or data.get("external_id") or data.get("externalId")
        payment_id = body.get("payment_id") or data.get("payment_id")
        pedido_id = None
        if external_id:
            txt = str(external_id)
            if txt.isdigit(): pedido_id = int(txt)
            else:
                import re
                nums = re.findall(r"(\d+)", txt)
                if nums: pedido_id = int(nums[-1])
        if not pedido_id and payment_id:
            conn=db(); row=conn.execute("SELECT id FROM pedidos WHERE pixgo_id=?", (str(payment_id),)).fetchone(); conn.close()
            if row: pedido_id=int(row['id'])
        if not pedido_id:
            return jsonify({"ok": True, "ignored": "pedido_not_found"}), 200
        confirmar_pedido_pago(pedido_id)
        return jsonify({"ok": True}), 200
    except Exception as e:
        print("ERRO WEBHOOK:", e)
        return jsonify({"ok": True}), 200

@app.route('/webhook/mercadopago',methods=['GET','POST'])
def webhook_mercadopago():
    try:
        data=request.get_json(silent=True) or {}
        payment_id=(data.get('data') or {}).get('id') or request.args.get('data.id') or request.args.get('id')
        if not payment_id: return jsonify({'ok':True}),200
        status,_=consultar_status_pagamento(str(payment_id),'mercadopago')
        if status=='completed':
            conn=db(); row=conn.execute("SELECT id FROM pedidos WHERE pixgo_id=? AND gateway='mercadopago'",(str(payment_id),)).fetchone(); conn.close()
            if row: confirmar_pedido_pago(int(row['id']))
        return jsonify({'ok':True}),200
    except Exception as e:
        print('ERRO WEBHOOK MERCADO PAGO:',e); return jsonify({'ok':True}),200

# =========================
# PAINEL WEB
# =========================
def check_auth():
    senha = request.args.get("senha") or request.form.get("senha")
    return senha == senha_painel()

def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not check_auth():
            return render_template_string(LOGIN_HTML)
        return fn(*args, **kwargs)
    return wrapper

BASE_HTML = """
<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>
<title>Painel Admin</title><style>
body{font-family:Arial;background:#0f172a;color:#e5e7eb;margin:0}.top{background:#020617;padding:16px}.wrap{padding:16px;max-width:1100px;margin:auto}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.card{background:#111827;border:1px solid #334155;border-radius:14px;padding:16px;margin:10px 0}.btn{display:inline-block;background:#2563eb;color:white;padding:10px 14px;border-radius:10px;text-decoration:none;border:0;margin:4px}.danger{background:#dc2626}.ok{background:#16a34a}.warn{background:#ca8a04}input,select,textarea{width:100%;padding:10px;border-radius:8px;border:1px solid #475569;background:#020617;color:white;margin:6px 0}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #334155;padding:8px;text-align:left}.nav a{margin-right:8px}.small{color:#94a3b8;font-size:13px}</style></head>
<body><div class='top'><b>⚙️ Painel Admin - Loja Digital</b><div class='nav'>
<a class='btn' href='/admin?senha={{senha}}'>Dashboard</a><a class='btn' href='/admin/produtos?senha={{senha}}'>Produtos</a><a class='btn' href='/admin/categorias?senha={{senha}}'>Categorias</a><a class='btn' href='/admin/estoque?senha={{senha}}'>Estoque</a><a class='btn ok' href='/admin/estoque-compartilhado?senha={{senha}}'>Estoque compartilhado</a><a class='btn ok' href='/admin/ggsoma?senha={{senha}}'>GGSOMA API</a><a class='btn ok' href='/admin/herosms?senha={{senha}}'>WhatsApp SMS</a><a class='btn' href='/admin/pedidos?senha={{senha}}'>Pedidos</a><a class='btn' href='/admin/clientes?senha={{senha}}'>Clientes</a><a class='btn' href='/admin/campanhas?senha={{senha}}'>Fotos das campanhas</a><a class='btn' href='/admin/mensagens?senha={{senha}}'>Mensagens</a><a class='btn' href='/admin/backup?senha={{senha}}'>Backup</a><a class='btn ok' href='/admin/pagamentos?senha={{senha}}'>Pagamentos</a><a class='btn warn' href='/admin/config?senha={{senha}}'>Config</a><a class='btn danger' href='/admin/logout'>Sair</a></div></div>
<div class='wrap'>{{content|safe}}</div></body></html>
"""
LOGIN_HTML = """
<!doctype html><html><head><meta name='viewport' content='width=device-width, initial-scale=1'><style>body{font-family:Arial;background:#0f172a;color:white;padding:30px}input{padding:12px;border-radius:8px;width:100%;max-width:300px}button{padding:12px;border-radius:8px;background:#2563eb;color:white;border:0}</style></head><body><h2>🔐 Painel Admin</h2><form method='get' action='/admin'><input name='senha' placeholder='Senha do painel'><br><br><button>Entrar</button></form></body></html>
"""

def page(content):
    return render_template_string(BASE_HTML, content=content, senha=senha_painel())

@app.route("/")
def home():
    return "Bot Loja Digital online ✅"

@app.route("/admin")
@require_auth
def admin_home():
    conn = db()
    users = conn.execute("SELECT COUNT(*) c FROM usuarios").fetchone()['c']
    produtos = conn.execute("SELECT COUNT(*) c FROM produtos").fetchone()['c']
    estoque = conn.execute("SELECT COUNT(*) c FROM estoque WHERE status='disponivel'").fetchone()['c']
    pend = conn.execute("SELECT COUNT(*) c FROM pedidos WHERE status='aguardando_envio'").fetchone()['c']
    vendas = conn.execute("SELECT COALESCE(SUM(valor),0) s FROM pedidos WHERE status IN ('entregue','aguardando_envio','pago')").fetchone()['s']
    conn.close()
    return page(f"""<h2>🏠 Dashboard</h2><div class='grid'>
    <div class='card'>👥 Clientes<br><h2>{users}</h2></div><div class='card'>📦 Produtos<br><h2>{produtos}</h2></div><div class='card'>📥 Estoque<br><h2>{estoque}</h2></div><div class='card'>🟡 Pendentes<br><h2>{pend}</h2></div><div class='card'>💰 Vendas<br><h2>{dinheiro(vendas)}</h2></div>
    </div><p class='small'>Banco: {DB}<br>Backups: {BACKUP_DIR}</p>""")

@app.route("/admin/produtos", methods=["GET","POST"])
@require_auth
def web_produtos():
    if request.method == 'POST':
        f = request.form
        acao = f.get('acao', 'novo')
        conn = db()
        if f.get('fonte') == 'ggsoma':
            item=conn.execute("SELECT json FROM ggsoma_catalogo WHERE slug=? AND presente=1",(f.get('api_service_id',''),)).fetchone()
            if not item or not json.loads(item['json']).get('enabled'):
                conn.close()
                return 'Sincronize o catálogo GGSOMA antes de salvar.', 400
            preco_form=ggsoma_preco_central(json.loads(item['json']))
        else:
            preco_form=float(f.get('preco','0').replace(',','.'))
        # Produto com fonte compartilhada não pode ficar em entrega manual.
        tipo_form = 'automatico' if f.get('fonte') in ('shared','herosms') else f.get('entrega_tipo', 'automatico')
        if acao == 'novo':
            conn.execute("INSERT INTO produtos (nome,categoria,descricao,preco,validade,entrega_tipo,ativo,foto_file_id,fonte,api_service_id,api_cost) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (f.get('nome'), f.get('categoria'), f.get('descricao'), preco_form, f.get('validade'), tipo_form, int(f.get('ativo','1')), f.get('foto_file_id',''), f.get('fonte','manual'), f.get('api_service_id',''), float(f.get('api_cost','0') or 0)))
        elif acao == 'editar':
            conn.execute("UPDATE produtos SET nome=?, categoria=?, descricao=?, preco=?, validade=?, entrega_tipo=?, ativo=?, foto_file_id=?,fonte=?,api_service_id=?,api_cost=? WHERE id=?",
                (f.get('nome'), f.get('categoria'), f.get('descricao'), preco_form, f.get('validade'), tipo_form, int(f.get('ativo','1')), f.get('foto_file_id',''),f.get('fonte','manual'),f.get('api_service_id',''),float(f.get('api_cost','0') or 0), int(f.get('id'))))
        conn.commit(); conn.close()
        return redirect(f"/admin/produtos?senha={senha_painel()}")
    conn = db(); rows = conn.execute("SELECT * FROM produtos ORDER BY id DESC").fetchall(); conn.close()
    trs = ''.join([f"<tr><td>{p['id']}</td><td>{p['nome']}</td><td>{p['categoria']}</td><td>{dinheiro(p['preco'])}</td><td>{p['entrega_tipo']}</td><td>{'Ativo' if p['ativo'] else 'Inativo'}</td><td><a class='btn warn' href='/admin/produtos/editar/{p['id']}?senha={senha_painel()}'>Editar</a><a class='btn danger' href='/admin/produtos/apagar/{p['id']}?senha={senha_painel()}'>Apagar</a></td></tr>" for p in rows])
    return page(f"""<h2>📦 Produtos</h2><div class='card'><h3>➕ Novo Produto</h3><form method='post'>
    <input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='novo'><input name='nome' placeholder='Nome' required><input name='categoria' placeholder='Categoria: eSIM, IPTV, Gift Card, Serviços' required><input name='preco' placeholder='Preço' required><input name='validade' placeholder='Validade'><label>Fonte</label><select name='fonte'><option value='manual'>📦 Estoque manual</option><option value='shared'>🌐 Estoque compartilhado</option><option value='ggsoma'>🔌 GGSOMA API</option><option value='herosms'>📱 Hero SMS via Central</option><option value='auto'>⚙️ Automático/legado</option></select><input name='api_service_id' placeholder='Slug/ID da API (quando GGSOMA)'><input name='api_cost' placeholder='Custo API (opcional)'><select name='entrega_tipo'><option value='automatico'>Automática</option><option value='manual'>Manual</option></select><select name='ativo'><option value='1'>Ativo</option><option value='0'>Inativo</option></select><input name='foto_file_id' placeholder='File ID da foto (opcional)'><textarea name='descricao' placeholder='Descrição'></textarea><button class='btn ok'>Salvar</button></form></div>
    <div class='card'><table><tr><th>ID</th><th>Nome</th><th>Categoria</th><th>Preço</th><th>Entrega</th><th>Status</th><th>Ações</th></tr>{trs}</table></div>""")

@app.route("/admin/produtos/editar/<int:pid>", methods=["GET"])
@require_auth
def web_produto_editar(pid):
    conn = db(); p = conn.execute("SELECT * FROM produtos WHERE id=?", (pid,)).fetchone(); conn.close()
    if not p: return page("<h2>Produto não encontrado</h2>")
    return page(f"""<h2>✏️ Editar Produto #{pid}</h2><div class='card'><form method='post' action='/admin/produtos'>
    <input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='editar'><input type='hidden' name='id' value='{pid}'>
    <input name='nome' value='{p['nome']}' placeholder='Nome' required><input name='categoria' value='{p['categoria']}' placeholder='Categoria' required><input name='preco' value='{p['preco']}' placeholder='Preço' required><input name='validade' value='{p['validade'] or ''}' placeholder='Validade'><label>Fonte</label><select name='fonte'><option value='manual' {'selected' if p['fonte']=='manual' else ''}>📦 Estoque manual</option><option value='shared' {'selected' if p['fonte']=='shared' else ''}>🌐 Estoque compartilhado</option><option value='ggsoma' {'selected' if p['fonte']=='ggsoma' else ''}>🔌 GGSOMA API</option><option value='herosms' {'selected' if p['fonte']=='herosms' else ''}>📱 Hero SMS via Central</option><option value='auto' {'selected' if p['fonte']=='auto' else ''}>⚙️ Automático/legado</option></select><input name='api_service_id' value='{p['api_service_id'] or ''}' placeholder='Slug/ID GGSOMA'><input name='api_cost' value='{p['api_cost'] or 0}' placeholder='Custo API'>
    <select name='entrega_tipo'><option value='automatico' {'selected' if entrega_efetiva(p)=='automatico' else ''}>Automática</option><option value='manual' {'selected' if entrega_efetiva(p)=='manual' else ''}>Manual</option></select>
    <select name='ativo'><option value='1' {'selected' if p['ativo'] else ''}>Ativo</option><option value='0' {'selected' if not p['ativo'] else ''}>Inativo</option></select><input name='foto_file_id' value='{p['foto_file_id'] or ''}' placeholder='File ID da foto'><textarea name='descricao'>{p['descricao'] or ''}</textarea><button class='btn ok'>Salvar Alterações</button><a class='btn' href='/admin/produtos?senha={senha_painel()}'>Voltar</a></form></div>""")

@app.route("/admin/produtos/apagar/<int:pid>")
@require_auth
def web_produto_apagar(pid):
    conn = db(); prod = conn.execute("SELECT nome FROM produtos WHERE id=?", (pid,)).fetchone()
    if prod:
        conn.execute("INSERT OR REPLACE INTO produtos_excluidos (produto_id,nome) VALUES (?,?)", (pid, prod['nome']))
    conn.execute("DELETE FROM produtos WHERE id=?", (pid,)); conn.commit(); conn.close()
    return redirect(f"/admin/produtos?senha={senha_painel()}")

@app.route("/admin/estoque", methods=["GET","POST"])
@require_auth
def web_estoque():
    if request.method == 'POST':
        f = request.form; pid=int(f.get('produto_id')); conteudo=f.get('conteudo','')
        conn=db(); prod=conn.execute("SELECT fonte FROM produtos WHERE id=?",(pid,)).fetchone()
        if not prod or prod['fonte'] not in ('manual','auto'):
            conn.close(); return redirect(f"/admin/estoque?senha={senha_painel()}&erro=Produto+não+usa+estoque+manual")
        itens=[x.strip() for x in conteudo.splitlines() if x.strip()] if f.get('um_por_linha')=='1' else [conteudo.strip()]
        for item in itens:
            if item: conn.execute("INSERT INTO estoque (produto_id, conteudo, tipo_conteudo, status) VALUES (?, ?, 'texto', 'disponivel')",(pid,item))
        conn.commit(); conn.close()
        return redirect(f"/admin/estoque?senha={senha_painel()}")
    conn = db(); produtos = conn.execute("SELECT * FROM produtos ORDER BY nome").fetchall(); items = conn.execute("SELECT estoque.*, produtos.nome FROM estoque LEFT JOIN produtos ON produtos.id=estoque.produto_id ORDER BY estoque.id DESC LIMIT 100").fetchall(); conn.close()
    opts = ''.join([f"<option value='{p['id']}'>{p['id']} - {p['nome']}</option>" for p in produtos])
    trs = ''.join([f"<tr><td>{i['id']}</td><td>{i['nome']}</td><td>{i['status']}</td><td>{i['criado_em']}</td></tr>" for i in items])
    return page(f"""<h2>📥 Estoque</h2><div class='card'><h3>➕ Adicionar item de estoque</h3><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><select name='produto_id'>{opts}</select><textarea name='conteudo' placeholder='Login/senha/link/código. Pode colar vários, um por linha.' required></textarea><label><input style='width:auto' type='checkbox' name='um_por_linha' value='1' checked> Cada linha é uma unidade separada</label><button class='btn ok'>Adicionar</button></form></div><div class='card'><table><tr><th>ID</th><th>Produto</th><th>Status</th><th>Criado em</th></tr>{trs}</table></div>""")

@app.route("/admin/pedidos")
@require_auth
def web_pedidos():
    conn = db(); rows = conn.execute("""SELECT pedidos.*, produtos.nome, se.estado AS estado_esim, se.erro AS erro_esim
        FROM pedidos LEFT JOIN produtos ON produtos.id=pedidos.produto_id
        LEFT JOIN shared_esim_entregas se ON se.pedido_id=pedidos.id
        ORDER BY pedidos.id DESC LIMIT 200""").fetchall(); conn.close()
    trs = ''.join([f"<tr><td>{p['id']}</td><td>{p['user_id']}</td><td>{html.escape(str(p['nome'] or ''))}</td><td>{dinheiro(p['valor'])}</td><td>{html.escape(str(p['status']))}</td><td>{html.escape(str(p['estado_esim'] or '-'))}</td><td>{html.escape(str(p['erro_esim'] or p['observacao'] or ''))}</td><td>{p['criado_em']}</td></tr>" for p in rows])
    return page(f"<h2>📦 Pedidos</h2><p>eSIM Central: RETRY = recuperação automática segura; REVISAR = conferir manualmente; ENVIADO = QR já entregue, aguardando confirmação no Central.</p><div class='card'><table><tr><th>ID</th><th>Cliente</th><th>Produto</th><th>Valor</th><th>Status</th><th>eSIM Central</th><th>Motivo / diagnóstico</th><th>Data</th></tr>{trs}</table></div>")

@app.route("/admin/clientes")
@require_auth
def web_clientes():
    conn = db(); rows = conn.execute("SELECT * FROM usuarios ORDER BY criado_em DESC LIMIT 200").fetchall(); conn.close()
    trs = ''.join([f"<tr><td>{u['user_id']}</td><td>{dinheiro(u['saldo'])}</td><td>{u['criado_em']}</td></tr>" for u in rows])
    return page(f"<h2>👥 Clientes</h2><div class='card'><table><tr><th>ID Telegram</th><th>Saldo</th><th>Criado</th></tr>{trs}</table></div>")

@app.route("/admin/categorias", methods=["GET","POST"])
@require_auth
def web_categorias():
    if request.method == 'POST':
        f = request.form; acao = f.get('acao')
        conn = db()
        if acao == 'novo': conn.execute("INSERT OR IGNORE INTO categorias (nome, ativo, emoji, ordem, icon_custom_emoji_id, estilo, animacao_file_id) VALUES (?, ?, ?, ?, ?, ?, ?)", (f.get('nome'), int(f.get('ativo','1')), f.get('emoji','📦'), int(f.get('ordem','0') or 0), f.get('icon_custom_emoji_id',''), f.get('estilo','primary'), f.get('animacao_file_id','')))
        elif acao == 'editar':
            cid = int(f.get('id')); novo = f.get('nome'); ativo = int(f.get('ativo','1'))
            old = conn.execute("SELECT nome FROM categorias WHERE id=?", (cid,)).fetchone()
            if old:
                conn.execute("UPDATE categorias SET nome=?, ativo=?, emoji=?, ordem=?, icon_custom_emoji_id=?, estilo=?, animacao_file_id=? WHERE id=?", (novo, ativo, f.get('emoji','📦'), int(f.get('ordem','0') or 0), f.get('icon_custom_emoji_id',''), f.get('estilo','primary'), f.get('animacao_file_id',''), cid))
                conn.execute("UPDATE produtos SET categoria=? WHERE UPPER(categoria)=UPPER(?)", (novo, old['nome']))
        conn.commit(); conn.close()
        return redirect(f"/admin/categorias?senha={senha_painel()}")
    conn = db(); rows = conn.execute("SELECT * FROM categorias ORDER BY ordem, nome").fetchall(); conn.close()
    trs = ''.join([f"<tr><td>{c['id']}</td><td>{c['nome']}</td><td>{'Ativa' if c['ativo'] else 'Inativa'}</td><td><form method='post' style='display:inline'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='editar'><input type='hidden' name='id' value='{c['id']}'><input name='emoji' value='{c['emoji'] or '📦'}' style='width:70px'><input name='ordem' value='{c['ordem'] or 0}' style='width:70px'><input name='nome' value='{c['nome']}' style='width:160px'><input name='icon_custom_emoji_id' value='{c['icon_custom_emoji_id'] or ''}' placeholder='Custom emoji ID' style='width:180px'><input name='animacao_file_id' value='{c['animacao_file_id'] or ''}' placeholder='GIF/vídeo file_id' style='width:180px'><select name='estilo' style='width:100px'><option value='primary' {'selected' if c['estilo']=='primary' else ''}>Azul</option><option value='success' {'selected' if c['estilo']=='success' else ''}>Verde</option><option value='danger' {'selected' if c['estilo']=='danger' else ''}>Vermelho</option></select><select name='ativo' style='width:100px'><option value='1' {'selected' if c['ativo'] else ''}>Ativa</option><option value='0' {'selected' if not c['ativo'] else ''}>Inativa</option></select><button class='btn warn'>Salvar</button></form><a class='btn danger' href='/admin/categorias/apagar/{c['id']}?senha={senha_painel()}'>Apagar</a></td></tr>" for c in rows])
    return page(f"""<h2>📂 Categorias</h2><div class='card'><b>✨ Mini-ícones animados:</b> para não precisar copiar IDs, abra Administração → Categorias no Telegram, escolha a categoria e toque em <b>Capturar mini-ícone</b>. Depois envie o emoji Premium desejado.</div><div class='card'><h3>➕ Nova Categoria</h3><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='novo'><input name='emoji' value='📦' placeholder='Emoji'><input name='ordem' value='0' type='number' placeholder='Ordem'><input name='nome' placeholder='Nome da categoria'><input name='icon_custom_emoji_id' placeholder='Custom emoji ID (opcional)'><input name='animacao_file_id' placeholder='GIF/vídeo file_id (opcional)'><select name='estilo'><option value='primary'>Azul</option><option value='success'>Verde</option><option value='danger'>Vermelho</option></select><select name='ativo'><option value='1'>Ativa</option><option value='0'>Inativa</option></select><button class='btn ok'>Criar</button></form></div><div class='card'><table><tr><th>ID</th><th>Nome</th><th>Status</th><th>Ações</th></tr>{trs}</table></div>""")

@app.route("/admin/categorias/apagar/<int:cid>")
@require_auth
def web_categoria_apagar(cid):
    conn = db(); conn.execute("DELETE FROM categorias WHERE id=?", (cid,)); conn.commit(); conn.close()
    return redirect(f"/admin/categorias?senha={senha_painel()}")

@app.route("/admin/mensagens", methods=["GET","POST"])
@require_auth
def web_mensagens():
    msg = ''
    if request.method == 'POST':
        f = request.form; acao = f.get('acao')
        if acao == 'enviar':
            texto = f.get('texto',''); foto = f.get('foto','').strip(); titulo = f.get('titulo') or (texto[:40] if texto else 'Mensagem')
            mid = salvar_mensagem(titulo, texto, foto, 'foto' if foto else 'texto')
            ok, err = enviar_broadcast(texto, foto or '', parse_mode="Markdown")
            conn = db(); conn.execute("UPDATE mensagens_salvas SET enviado_em=CURRENT_TIMESTAMP WHERE id=?", (mid,)); conn.commit(); conn.close()
            msg = f"✅ Enviados: {ok} | ❌ Erros: {err} | 💾 Salva #{mid}"
        elif acao == 'reenviar':
            mid = int(f.get('id'))
            conn = db(); m = conn.execute("SELECT * FROM mensagens_salvas WHERE id=?", (mid,)).fetchone(); conn.close()
            if m:
                ok, err = enviar_broadcast(m['texto'], m['foto'], parse_mode="Markdown")
                conn = db(); conn.execute("UPDATE mensagens_salvas SET enviado_em=CURRENT_TIMESTAMP WHERE id=?", (mid,)); conn.commit(); conn.close()
                msg = f"✅ Reenviada #{mid}. Enviados: {ok} | Erros: {err}"
        elif acao == 'apagar':
            mid = int(f.get('id')); conn = db(); conn.execute("DELETE FROM mensagens_salvas WHERE id=?", (mid,)); conn.commit(); conn.close(); msg = f"🗑 Mensagem #{mid} apagada"
    conn = db(); rows = conn.execute("SELECT * FROM mensagens_salvas ORDER BY id DESC LIMIT 50").fetchall(); conn.close()
    trs = ''.join([f"<tr><td>{m['id']}</td><td>{m['titulo']}</td><td>{m['tipo']}</td><td>{m['criado_em']}</td><td><form method='post' style='display:inline'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='reenviar'><input type='hidden' name='id' value='{m['id']}'><button class='btn ok'>Reenviar</button></form><form method='post' style='display:inline'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='apagar'><input type='hidden' name='id' value='{m['id']}'><button class='btn danger'>Apagar</button></form></td></tr>" for m in rows])
    return page(f"""<h2>📢 Mensagens</h2><p>{msg}</p><div class='card'><h3>Enviar e salvar mensagem</h3><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='enviar'><input name='titulo' placeholder='Título para salvar'><textarea name='texto' placeholder='Texto da mensagem'></textarea><input name='foto' placeholder='URL da foto ou file_id do Telegram (opcional)'><button class='btn ok'>Enviar para todos e salvar</button></form><p class='small'>Para foto enviada pelo Telegram, use /msgfoto legenda e envie a foto. Ela também ficará salva aqui.</p></div><div class='card'><h3>Mensagens salvas</h3><table><tr><th>ID</th><th>Título</th><th>Tipo</th><th>Criada</th><th>Ações</th></tr>{trs}</table></div>""")

@app.route("/admin/estoque-compartilhado", methods=["GET","POST"])
@require_auth
def web_estoque_compartilhado():
    msg = request.args.get('msg','')
    err = request.args.get('erro','')
    if request.method == 'POST':
        f = request.form
        acao = f.get('acao','salvar')
        if acao == 'salvar':
            url = f.get('api_url','').strip().rstrip('/')
            key = f.get('api_key','').strip()
            source = f.get('source','TELEGRAMESIM').strip() or 'TELEGRAMESIM'
            ativo = '1' if f.get('ativo','0') == '1' else '0'
            if url and not (url.startswith('http://') or url.startswith('https://')):
                return redirect(f"/admin/estoque-compartilhado?senha={senha_painel()}&erro=URL+inválida")
            set_cfg('shared_esim_api_url', url); set_cfg('shared_esim_api_key', key); set_cfg('shared_esim_source', source); set_cfg('shared_esim_ativo', ativo)
            return redirect(f"/admin/estoque-compartilhado?senha={senha_painel()}&msg=Configuração+salva")
        if acao == 'mapear':
            conn = db(); produtos = conn.execute("SELECT id FROM produtos WHERE UPPER(categoria) LIKE '%ESIM%' ORDER BY id").fetchall(); conn.close()
            for p in produtos:
                set_cfg(f"shared_esim_plan_{p['id']}", f.get(f"plan_{p['id']}",'').strip())
            return redirect(f"/admin/estoque-compartilhado?senha={senha_painel()}&msg=Mapeamento+dos+planos+salvo")
        if acao == 'testar':
            # Salva os campos enviados antes do teste para permitir configurar e testar em um passo.
            url = f.get('api_url','').strip().rstrip('/'); key=f.get('api_key','').strip(); source=f.get('source','TELEGRAMESIM').strip() or 'TELEGRAMESIM'
            set_cfg('shared_esim_api_url',url); set_cfg('shared_esim_api_key',key); set_cfg('shared_esim_source',source)
            data = shared_esim_request('GET','health',allow_disabled=True) or {}
            if data.get('ok'):
                return redirect(f"/admin/estoque-compartilhado?senha={senha_painel()}&msg=Conexão+com+Pix+Go+OK")
            return redirect(f"/admin/estoque-compartilhado?senha={senha_painel()}&erro=Falha+na+conexão:+{str(data.get('error') or data.get('status_code') or 'erro')}")

    c = shared_esim_config()
    health = shared_esim_request('GET','health') if shared_esim_ativo() else None
    plans_resp = shared_esim_request('GET','plans') if shared_esim_ativo() else None
    plans = plans_resp.get('plans',[]) if isinstance(plans_resp,dict) and plans_resp.get('ok') else []
    conn=db(); produtos=conn.execute("SELECT * FROM produtos WHERE UPPER(categoria) LIKE '%ESIM%' ORDER BY nome").fetchall(); conn.close()
    opts_base = "<option value=''>Usar o mesmo nome do produto</option>"
    rows=[]
    for p in produtos:
        atual=cfg(f"shared_esim_plan_{p['id']}",'').strip()
        opts=opts_base
        if atual and not any(pl['name']==atual for pl in plans):
            opts += f"<option value='{html.escape(atual, quote=True)}' selected>{html.escape(atual)} (mapeamento salvo)</option>"
        opts += ''.join([f"<option value='{html.escape(pl['name'], quote=True)}' {'selected' if atual==pl['name'] else ''}>{html.escape(pl['name'])} — {pl.get('available',0)} disponível</option>" for pl in plans])
        rows.append(f"<tr><td>{p['id']}</td><td><b>{p['nome']}</b></td><td><select name='plan_{p['id']}'>{opts}</select></td><td>{qtd_estoque_para_produto(p) if shared_esim_ativo() else '-'}</td></tr>")
    status = "🟢 Conectado" if health and health.get('ok') else ("🟡 Configurado, sem resposta" if c['ativo'] else "🔴 Desativado")
    notice=(f"<div class='card' style='border-color:#16a34a'>✅ {msg}</div>" if msg else '')+(f"<div class='card' style='border-color:#dc2626'>❌ {err}</div>" if err else '')
    return page(f"""<h2>🔗 Estoque compartilhado com Pix Go</h2>{notice}<div class='grid'><div class='card'><span class='small'>Status</span><h2>{status}</h2></div><div class='card'><span class='small'>Origem</span><h3>Pix Go</h3></div><div class='card'><span class='small'>Produtos eSIM</span><h2>{len(produtos)}</h2></div></div>
    <div class='card'><h3>⚙️ Conexão</h3><p class='small'>Cole aqui os dados mostrados em Pix Go → Estoque compartilhado.</p><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><label>URL do Pix Go</label><input name='api_url' value='{c['url']}' placeholder='https://seu-pixgo.onrender.com'><label>Chave de conexão</label><input name='api_key' value='{c['key']}' placeholder='Cole a chave do Pix Go'><label>Nome deste bot</label><input name='source' value='{c['source']}'><label>Usar estoque compartilhado?</label><select name='ativo'><option value='1' {'selected' if c['ativo'] else ''}>Ativado</option><option value='0' {'selected' if not c['ativo'] else ''}>Desativado</option></select><button class='btn ok' name='acao' value='salvar'>💾 Salvar e ativar</button><button class='btn' name='acao' value='testar'>🔌 Testar conexão</button></form></div>
    <div class='card'><h3>🔄 Mapeamento dos planos</h3><p class='small'>Escolha qual plano do Pix Go corresponde a cada produto eSIM deste bot. Se os nomes forem idênticos, pode deixar em “usar o mesmo nome”.</p><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><div style='overflow:auto'><table><tr><th>ID</th><th>Produto Telegram</th><th>Plano no Pix Go</th><th>Estoque central</th></tr>{''.join(rows) if rows else '<tr><td colspan=4>Nenhum produto eSIM cadastrado.</td></tr>'}</table></div><button class='btn ok' name='acao' value='mapear'>💾 Salvar mapeamento</button></form></div>
    <div class='card'><p><b>Regra:</b> somente produtos da categoria eSIM usam o Pix Go. IPTV e demais produtos continuam com o estoque local deste bot.</p></div>""")

@app.route("/admin/ggsoma", methods=["GET","POST"])
@require_auth
def web_ggsoma():
    msg=''
    if request.method=='POST':
        f=request.form; acao=f.get('acao','')
        if acao=='testar':
            d=ggsoma_request('GET','health'); msg=('✅ Pixgonovo conectado. GGSOMA central: '+('ATIVA' if d.get('enabled') else 'DESATIVADA')) if d.get('ok') else ('❌ '+str(d.get('error')))
        elif acao=='sync':
            d=ggsoma_sync_catalogo(); msg=('✅ '+str(d.get('count',0))+' produtos sincronizados.') if d.get('ok') else ('❌ '+str(d.get('error')))
        elif acao=='importar':
            slug=f.get('slug',''); conn=db(); g=conn.execute("SELECT * FROM ggsoma_catalogo WHERE slug=?",(slug,)).fetchone()
            if g:
                cat=f.get('categoria') or 'SERVIÇOS ONLINE'; preco=ggsoma_preco_central(json.loads(g['json']))
                conn.execute("INSERT OR IGNORE INTO categorias(nome,ativo,emoji,ordem) VALUES(?,1,'🛍️',50)",(cat,))
                ex=conn.execute("SELECT id FROM produtos WHERE fonte='ggsoma' AND api_service_id=?",(slug,)).fetchone()
                if ex: conn.execute("UPDATE produtos SET nome=?,categoria=?,preco=?,entrega_tipo='automatico',ativo=1,api_cost=? WHERE id=?",(f.get('nome') or g['nome'],cat,preco,g['custo'],ex['id']))
                else: conn.execute("INSERT INTO produtos(nome,categoria,descricao,preco,validade,entrega_tipo,ativo,fonte,api_service_id,api_cost) VALUES(?,?,?,?,?,'automatico',1,'ggsoma',?,?)",(f.get('nome') or g['nome'],cat,'Produto digital via GGSOMA',preco,'Entrega automática',slug,g['custo']))
                conn.commit(); msg='✅ Produto ativado na loja.'
            conn.close()
    conn=db(); cats=conn.execute("SELECT * FROM categorias WHERE ativo=1 ORDER BY ordem,nome").fetchall(); rows=conn.execute("SELECT * FROM ggsoma_catalogo WHERE presente=1 ORDER BY nome").fetchall(); conn.close()
    opts=''.join(f"<option value='{c['nome']}'>{c['emoji'] or '📦'} {c['nome']}</option>" for c in cats)
    cards=''.join(f"<div class='card'><h3>{g['nome']}</h3><p>Slug: {g['slug']} · Custo: US$ {g['custo']} · Estoque: {g['estoque']}</p><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='importar'><input type='hidden' name='slug' value='{g['slug']}'><input name='nome' value='{g['nome']}'><select name='categoria'>{opts}</select><span>Preço central R$ {json.loads(g['json']).get('central_price')}</span><button class='btn ok'>Ativar na loja</button></form></div>" for g in rows)
    c=shared_esim_config()
    return page(f"""<h2>🔌 GGSOMA — via Pixgonovo Central</h2><p>{msg}</p><div class='card'><h3>Conexão centralizada</h3><p>Este bot <b>não armazena chave GGSOMA</b>. Ele usa a GGSOMA já configurada no Pixgonovo.</p><p>Central: <b>{c['url'] or 'Não configurada'}</b></p><p>Configure URL e chave somente em <b>Estoque compartilhado</b>; a mesma conexão segura libera eSIM e GGSOMA.</p><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><button class='btn' name='acao' value='testar'>🔌 Testar Pixgonovo/GGSOMA</button><button class='btn ok' name='acao' value='sync'>🔄 Sincronizar catálogo central</button></form><p>Última sincronização: {cfg('ggsoma_sync','Nunca')}</p></div><h2>Produtos GGSOMA disponíveis no Pixgonovo</h2>{cards or '<div class=card>Sincronize o catálogo central primeiro.</div>'}""")

@app.route('/admin/pagamentos',methods=['GET','POST'])
@require_auth
def web_pagamentos():
    msg=''
    if request.method=='POST':
        f=request.form
        set_cfg('pagamento_pixgo_ativo','1' if f.get('pixgo_ativo')=='1' else '0')
        set_cfg('pagamento_mercadopago_ativo','1' if f.get('mercadopago_ativo')=='1' else '0')
        pad=f.get('gateway_padrao','pixgo')
        set_cfg('pagamento_gateway_padrao',pad if pad in ('pixgo','mercadopago') else 'pixgo')
        msg='✅ Formas de pagamento atualizadas.'
    c=pagamento_config()
    pixok='Configurada' if PIXGO_API_KEY else 'FALTA PIXGO_API_KEY'
    mpok='Configurado' if MERCADO_PAGO_ACCESS_TOKEN else 'FALTA MERCADO_PAGO_ACCESS_TOKEN'
    return page(f"""<h2>💳 Formas de pagamento</h2><p>{msg}</p><div class='card'><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><label>PixGo</label><select name='pixgo_ativo'><option value='1' {'selected' if c['pixgo'] else ''}>Ativado</option><option value='0' {'selected' if not c['pixgo'] else ''}>Desativado</option></select><p class='small'>Credencial: {pixok}</p><label>Mercado Pago</label><select name='mercadopago_ativo'><option value='1' {'selected' if c['mercadopago'] else ''}>Ativado</option><option value='0' {'selected' if not c['mercadopago'] else ''}>Desativado</option></select><p class='small'>Credencial: {mpok}</p><label>Gateway padrão</label><select name='gateway_padrao'><option value='pixgo' {'selected' if c['padrao']=='pixgo' else ''}>PixGo</option><option value='mercadopago' {'selected' if c['padrao']=='mercadopago' else ''}>Mercado Pago</option></select><button class='btn ok'>💾 Salvar pagamentos</button></form></div>""")

@app.route("/admin/config", methods=["GET","POST"])
@require_auth
def web_config():
    msg = ''
    if request.method == 'POST':
        f = request.form
        if f.get('loja_nome'): set_cfg('loja_nome', f.get('loja_nome'))
        if f.get('suporte_telegram'): set_cfg('suporte_telegram', f.get('suporte_telegram').replace('@',''))
        set_cfg('canal_vendas_id', f.get('canal_vendas_id','').strip())
        set_cfg('sales_notice_enabled','1' if f.get('sales_notice_enabled')=='1' else '0')
        if f.get('nova_senha'):
            set_cfg('admin_panel_password', f.get('nova_senha'))
            msg = '✅ Senha alterada. Use a nova senha no próximo acesso.'
        else: msg = '✅ Configurações salvas.'
    return page(f"""<h2>⚙️ Configurações</h2><p>{msg}</p><div class='card'><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><label>Nome da loja</label><input name='loja_nome' value='{cfg('loja_nome','Centralunlocker Digital')}'><label>Suporte Telegram</label><input name='suporte_telegram' value='{cfg('suporte_telegram', SUPORTE_TELEGRAM)}'><label>Canal/grupo de vendas (ID, opcional)</label><input name='canal_vendas_id' value='{cfg('canal_vendas_id','')}' placeholder='-1001234567890'><label><input type='checkbox' name='sales_notice_enabled' value='1' {'checked' if cfg('sales_notice_enabled','1')=='1' else ''}> Avisar compras entregues no grupo/canal de vendas</label><p class='small'>Sem preço; nome oculto; botão Comprar também abre este bot. O bot deve poder publicar no destino.</p><a class='btn' href='/admin/avisos-vendas?senha={senha_painel()}'>Histórico dos avisos</a><label>Nova senha do painel</label><input name='nova_senha' placeholder='Deixe vazio para não alterar'><button class='btn ok'>Salvar</button></form></div><a class='btn danger' href='/admin/logout'>Sair da sessão</a>""")

@app.route('/admin/avisos-vendas')
@require_auth
def web_avisos_vendas():
    with db() as conn:
        rows=conn.execute('SELECT pedido_id,state,attempts,created_at,sent_at FROM sales_notice_outbox ORDER BY pedido_id DESC LIMIT 50').fetchall()
    labels={'pending':'Aguardando','sending':'Enviando','sent':'Enviado','failed':'Falhou: conferir destino/permissões','uncertain':'Incerto: conferir no destino antes de repetir','suppressed':'Não elegível'}
    items=''.join('<tr><td>#'+str(r['pedido_id'])+'</td><td>'+html.escape(labels.get(r['state'],r['state']))+'</td><td>'+str(r['attempts'])+'</td><td>'+html.escape(r['sent_at'] or r['created_at'])+'</td></tr>' for r in rows)
    return page('<h2>📣 Avisos de compra</h2><p>Uma notificação por pedido entregue. Sem preço ou dados completos do cliente. Envios com resultado incerto não são repetidos automaticamente.</p><table><tr><th>Pedido</th><th>Estado</th><th>Tentativas</th><th>Data</th></tr>'+items+'</table>')

@app.route("/admin/logout")
def web_logout():
    return render_template_string(LOGIN_HTML)

@app.route("/admin/backup", methods=["GET","POST"])
@require_auth
def web_backup():
    msg = ""
    if request.method == 'POST':
        acao = request.form.get('acao')
        if acao == 'gerar':
            arq = gerar_backup(); msg = f"✅ Backup gerado: {os.path.basename(arq)}"
        elif acao == 'restaurar' and 'arquivo' in request.files:
            arq = request.files['arquivo']
            if arq.filename.endswith('.db'):
                if os.path.exists(DB): shutil.copy(DB, os.path.join(BACKUP_DIR, 'antes_restaurar_web_' + datetime.now().strftime('%Y-%m-%d_%H-%M-%S') + '.db'))
                arq.save(DB); msg = "✅ Backup restaurado. Reinicie o Render."
    backups = sorted([b for b in os.listdir(BACKUP_DIR) if b.endswith('.db')], reverse=True)[:30]
    lis = ''.join([f"<li>{b} <a class='btn' href='/admin/backup/download/{b}?senha={senha_painel()}'>Download</a></li>" for b in backups])
    return page(f"""<h2>💾 Backup & Restauração</h2><p>{msg}</p><div class='card'><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='gerar'><button class='btn ok'>Gerar Backup Agora</button></form></div><div class='card'><h3>📤 Restaurar Backup</h3><form method='post' enctype='multipart/form-data'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='acao' value='restaurar'><input type='file' name='arquivo' accept='.db'><button class='btn danger'>Restaurar</button></form><p class='small'>Após restaurar, reinicie o serviço no Render.</p></div><div class='card'><h3>Backups salvos</h3><ul>{lis}</ul></div>""")

@app.route("/admin/backup/download/<nome>")
@require_auth
def web_backup_download(nome):
    path = os.path.join(BACKUP_DIR, nome)
    if not os.path.exists(path): return "Arquivo não encontrado", 404
    return send_file(path, as_attachment=True)

# =========================
# START
# =========================
def configurar_menu_telegram():
    """Deixa apenas o botão nativo ☰ Menu, com /start = Exibir menu principal."""
    try:
        bot.set_my_commands([types.BotCommand("start", "Exibir menu principal")])
        try:
            bot.set_chat_menu_button(menu_button=types.MenuButtonCommands())
        except Exception as e:
            print("AVISO MENU BUTTON:", e)
    except Exception as e:
        print("ERRO CONFIGURAR COMANDOS TELEGRAM:", e)


def ggsoma_worker():
    while True:
        try:
            if ggsoma_ativo():
                # Atualiza catálogo periodicamente e reprocessa pedidos temporários.
                last=cfg('ggsoma_sync','')
                try:
                    if not os.getenv('PIXGO_MIRROR_URL') and (not last or (datetime.now()-datetime.fromisoformat(last)).total_seconds()>120):
                        ggsoma_sync_catalogo()
                except Exception: pass
                conn=db(); rows=conn.execute("SELECT pedido_id FROM ggsoma_pedidos WHERE estado IN ('NEW','RETRY') AND (proxima_tentativa=0 OR proxima_tentativa<=?) ORDER BY pedido_id LIMIT 5",(int(time.time()),)).fetchall(); conn.close()
                for r in rows:
                    try: ggsoma_processar_pedido(r['pedido_id'])
                    except Exception as e: print('GGSOMA WORKER:',e)
        except Exception as e: print('GGSOMA LOOP:',e)
        time.sleep(20)

def recuperar_esim_seguro(pedido_id):
    conn=db()
    p=conn.execute("""SELECT pe.*,pr.nome,pr.categoria,pr.fonte,pr.entrega_tipo
        FROM pedidos pe JOIN produtos pr ON pr.id=pe.produto_id WHERE pe.id=?""",(pedido_id,)).fetchone()
    st=conn.execute('SELECT * FROM shared_esim_entregas WHERE pedido_id=?',(pedido_id,)).fetchone()
    conn.close()
    if not p or not produto_usa_esim_central(p):
        return 'Pedido inexistente ou não usa estoque central.'
    if p['status'] not in ('pago','aguardando_envio'):
        return 'Pedido não está pago/pendente ou já foi entregue.'
    if not st:
        return f'Pedido antigo sem rastreamento. Confirme no Central que NÃO houve QR reservado/enviado; só depois use /recuperaresimverificado {pedido_id}.'
    if st['estado'] != 'RETRY':
        return f"Estado {st['estado']}: não repetir reserva sem conferência manual."
    entregar_automatico(pedido_id)
    return f'Nova tentativa segura iniciada para #{pedido_id}; confira o resultado no painel.'


@bot.message_handler(commands=['recuperaresim'])
def recuperar_esim_cmd(msg):
    if not admin_only(msg): return
    try:
        pedido_id=int((msg.text or '').split()[1])
        bot.send_message(msg.chat.id, recuperar_esim_seguro(pedido_id))
    except Exception:
        bot.send_message(msg.chat.id, 'Use: /recuperaresim ID_PEDIDO')


@bot.message_handler(commands=['recuperaresimverificado'])
def recuperar_esim_legado_verificado(msg):
    # A API Central antiga não oferece consulta por ID do pedido. O admin deve
    # conferir manualmente se não houve reserva nem QR entregue antes de liberar.
    if not admin_only(msg): return
    try:
        pedido_id=int((msg.text or '').split()[1])
        conn=db()
        p=conn.execute("""SELECT pe.*,pr.nome,pr.categoria,pr.fonte,pr.entrega_tipo
            FROM pedidos pe JOIN produtos pr ON pr.id=pe.produto_id WHERE pe.id=?""",(pedido_id,)).fetchone()
        st=conn.execute('SELECT estado FROM shared_esim_entregas WHERE pedido_id=?',(pedido_id,)).fetchone()
        if not p or not produto_usa_esim_central(p) or p['status'] not in ('pago','aguardando_envio'):
            conn.close(); bot.send_message(msg.chat.id,'❌ Pedido não elegível para recuperação.'); return
        if st:
            conn.close(); bot.send_message(msg.chat.id,'⚠️ Pedido já tem rastreamento. Use /recuperaresim ID somente se o estado permitir.'); return
        if not re.fullmatch(r'\d{2}',str(p['selected_ddd'] or '')):
            conn.close(); bot.send_message(msg.chat.id,'⚠️ Pedido antigo sem DDD. Não é seguro entregar automaticamente.'); return
        conn.execute("INSERT INTO shared_esim_entregas(pedido_id,estado,erro,retry_em) VALUES (?,'RETRY','Liberação manual do admin após conferência Central',0)",(pedido_id,))
        conn.commit(); conn.close()
        bot.send_message(msg.chat.id, recuperar_esim_seguro(pedido_id))
    except Exception as e:
        print('ERRO RECUPERACAO LEGADO:',e)
        bot.send_message(msg.chat.id,'Use: /recuperaresimverificado ID_PEDIDO (somente após conferir o Central)')


@bot.callback_query_handler(func=lambda c: c.data.startswith('recuperaresim_'))
def recuperar_esim_callback(call):
    if call.from_user.id != ADMIN_ID: return
    bot.answer_callback_query(call.id)
    try: bot.send_message(call.message.chat.id, recuperar_esim_seguro(int(call.data.split('_')[-1])))
    except Exception as e: bot.send_message(call.message.chat.id, f'Erro ao recuperar: {e}')


def shared_esim_worker():
    # Recupera somente falhas comprovadamente sem reserva; nunca repete QR já enviado.
    while True:
        try:
            conn=db()
            # Reservas com resultado incerto não são repetidas após reinício.
            stale=conn.execute("""SELECT pedido_id,estado FROM shared_esim_entregas
                WHERE estado IN ('RESERVANDO','RESERVADO')
                AND datetime(atualizado_em) < datetime('now','-2 minutes')""").fetchall()
            for old in stale:
                conn.execute("UPDATE shared_esim_entregas SET estado='REVISAR',erro='Processo interrompido após possível reserva; conferir Central',atualizado_em=CURRENT_TIMESTAMP WHERE pedido_id=? AND estado=?", (old['pedido_id'],old['estado']))
            conn.commit()
            rows=conn.execute("""SELECT pedido_id,estado,token FROM shared_esim_entregas
                WHERE estado IN ('RETRY','ENVIADO') AND retry_em<=? ORDER BY pedido_id LIMIT 10""",
                (int(time.time()),)).fetchall()
            conn.close()
            for old in stale:
                try: bot.send_message(ADMIN_ID,f'⚠️ Pedido #{old["pedido_id"]}: reserva incerta após reinício. Conferir no Central antes de nova entrega.')
                except Exception: pass
            for row in rows:
                if row['estado']=='RETRY':
                    try: entregar_automatico(row['pedido_id'], avisar_falha=False)
                    except Exception as e: print('SHARED RETRY:',e)
                elif row['estado']=='ENVIADO' and row['token']:
                    try:
                        result=confirmar_esim_compartilhado(row['token'],row['pedido_id']) or {}
                        if result.get('ok'):
                            estado_esim_compartilhado(row['pedido_id'],'CONFIRMADO',token=row['token'])
                        elif result.get('status_code') in (404,409):
                            estado_esim_compartilhado(row['pedido_id'],'REVISAR','QR já enviado; confirmação expirada ou não encontrada',row['token'])
                            try: bot.send_message(ADMIN_ID,f'🚨 Pedido #{row["pedido_id"]}: QR enviado, reserva central não confirmada. Conferir estoque antes de nova venda.')
                            except Exception: pass
                        else:
                            estado_esim_compartilhado(row['pedido_id'],'ENVIADO',
                                'Confirmação pendente: '+str(result.get('error') or 'sem resposta'),
                                row['token'],int(time.time())+30)
                    except Exception as e: print('SHARED CONFIRM RETRY:',e)
        except Exception as e: print('SHARED ESIM WORKER:',e)
        time.sleep(20)


def run_bot():
    if BOT_TOKEN:
        configurar_menu_telegram()
        bot.infinity_polling(skip_pending=True)
    else:
        print("BOT_TOKEN vazio")

from sales_notices import SalesNotices
sales_notices = SalesNotices(db,cfg,bot,types)

from hero_sms_shared import HeroSMS
hero_sms = HeroSMS(db,cfg,set_cfg,shared_esim_config,requests,bot,types,get_saldo,dinheiro,pagamento_config,iniciar_pix_pedido_existente,confirmar_pedido_pago,on_sale=publicar_venda)

@bot.callback_query_handler(func=lambda c: (c.data or '').startswith('hs_'))
def hero_sms_callback(call):
    return hero_sms.callback(call)

@app.route('/health')
def integration_health():
    with db() as conn: conn.execute('SELECT 1').fetchone()
    return jsonify({'ok':True,'version':APP_RELEASE})

@app.route('/admin/herosms',methods=['GET','POST'])
@require_auth
def web_hero_sms():
    notice=''
    token=cfg('hero_sms_admin_token','')
    if request.method=='POST':
        if request.form.get('token')!=token: return 'Atualize a página antes de salvar.',403
        action=request.form.get('acao')
        if action=='salvar':
            set_cfg('hero_sms_enabled','1' if request.form.get('enabled')=='1' else '0')
            notice='Configuração salva.'
        elif action=='sincronizar':
            result=hero_sms.sync_catalog(); notice=('Países sincronizados: '+str(result.get('count',0))) if result.get('ok') else ('Conexão indisponível: '+str(result.get('error','TEMPORARY')))
        elif action=='testar':
            result=hero_sms.request('GET','health');notice='Conexão confirmada.' if result.get('ok') else 'Ative o compartilhamento de números no Central e confira URL/chave.'
    enabled=cfg('hero_sms_enabled','0')=='1'
    conn=db(); rows=conn.execute("SELECT p.id,p.nome,p.preco,h.stock,h.present FROM produtos p LEFT JOIN hero_sms_catalog h ON h.country=p.api_service_id WHERE p.fonte='herosms' ORDER BY p.nome").fetchall(); pending=conn.execute("SELECT pedido_id,state,error FROM hero_sms_orders WHERE state IN ('NEW','SUBMITTED','paid','purchasing','uncertain','cancel_pending','finish_pending') ORDER BY pedido_id DESC LIMIT 50").fetchall();conn.close()
    cards=''.join(f"<tr><td>{html.escape(str(r['nome']))}</td><td>{dinheiro(r['preco'])}</td><td>{r['stock'] or 0}</td><td><a href='/admin/produtos/editar/{r['id']}?senha={senha_painel()}'>Editar preço no cadastro de produtos</a></td></tr>" for r in rows)
    reviews=''.join(f"<p>#{r['pedido_id']} — {html.escape(str(r['state']))}: {html.escape(str(r['error'] or 'Em acompanhamento'))}</p>" for r in pending)
    return page(f"<h2>📱 WhatsApp SMS — via CENTRALUNLOCKER</h2><p>{html.escape(notice)}</p><div class='card'><p>Usa a URL/chave de Estoque compartilhado. A chave Hero fica somente no Central. Preço inicial R$ 25 por país; ajuste em Produtos. Pagamentos e devoluções usam a carteira deste bot.</p><form method='post'><input type='hidden' name='senha' value='{senha_painel()}'><input type='hidden' name='token' value='{token}'><label><input type='checkbox' name='enabled' value='1' {'checked' if enabled else ''}> Exibir WhatsApp SMS no bot</label><button name='acao' value='salvar'>Salvar</button><button name='acao' value='testar'>Testar conexão</button><button name='acao' value='sincronizar'>Sincronizar países</button></form></div><table><tr><th>País</th><th>Preço</th><th>Estoque</th><th>Cadastro</th></tr>{cards}</table><h3>Pedidos em acompanhamento</h3>{reviews}")

from campaign_navigation import CampaignNavigation
campaign_navigation=CampaignNavigation(__import__(__name__,fromlist=["*"]))
from campaign_creatives import CampaignCreatives
campaign_creatives=CampaignCreatives(__import__(__name__,fromlist=["*"]))

if __name__ == "__main__":
    if os.getenv("PIXGO_MIRROR_URL"):
        import sys
        from pixgo_mirror import attach
        mirror_frontend=attach(sys.modules[__name__])
    threading.Thread(target=sales_notices.worker, daemon=True).start()
    threading.Thread(target=backup_automatico, daemon=True).start()
    if not os.getenv('PIXGO_MIRROR_URL') or os.getenv('PIXGO_MIRROR_MODE')=='all':
        threading.Thread(target=anuncios_automaticos_worker, daemon=True).start()
    threading.Thread(target=ggsoma_worker, daemon=True).start()
    threading.Thread(target=shared_esim_worker, daemon=True).start()
    threading.Thread(target=hero_sms.worker, daemon=True).start()
    threading.Thread(target=run_bot, daemon=True).start()
    port = int(os.getenv("PORT", "10000"))
    app.run(host=os.getenv("BIND_HOST","0.0.0.0"), port=port)

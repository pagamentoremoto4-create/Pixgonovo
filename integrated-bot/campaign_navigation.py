"""Read-only campaign browser. Campaign delivery and settings stay in bot.py."""
import hashlib
import unicodedata
import json
import re
from pathlib import Path

PREMIUM_GROUPS=json.loads((Path(__file__).resolve().parent.parent/'premium-categories.json').read_text())

SECTIONS = [('esim','📱 Comprar eSIM'),('premium','⭐ Assinaturas Premium'),('sms','💬 WhatsApp / Números SMS'),('consulta','🔎 ConsultaVIP'),('esimglobal','🌍 eSIM Global'),('iptv','📺 IPTV'),('recarga','📲 Recargas'),('compatibilidade','📱 Compatibilidade'),('servicos','🛠 Serviços e desbloqueios')]

def normalized(value):
    return ' '.join(unicodedata.normalize('NFC',str(value or '')).split())

def raw_category(product):
    return normalized(product['categoria']) or 'Sem categoria'

def category(product):
    if section(product)=='premium':
        name=str(product['nome'] or '').lower()
        return next(g['name'] for g in PREMIUM_GROUPS if re.search(g['pattern'],name))
    return raw_category(product)

def section(product):
    cat=raw_category(product).upper(); key=str(product['api_service_id'] or '') if 'api_service_id' in product.keys() else ''
    if 'ESIM' in cat and any(x in cat for x in ['GLOBAL','INTERNACIONAL']):return 'esimglobal'
    if key.startswith('esim:') or 'ESIM' in cat:return 'esim'
    if key.startswith('hero:') or cat in ('NÚMEROS SMS','NUMEROS SMS','WHATSAPP SMS'):return 'sms'
    if key.startswith(('consulta:','consulta_grupo:')) or 'CONSULTAVIP' in cat:return 'consulta'
    if 'IPTV' in cat:return 'iptv'
    if 'RECARGA' in cat:return 'recarga'
    if 'COMPATIBILIDADE' in cat:return 'compatibilidade'
    if cat.startswith('PRODUTOS DIGITAIS') or 'PREMIUM' in cat or 'ASSINATURA' in cat:return 'premium'
    return 'servicos'

def code(value):return hashlib.sha256(value.encode('utf-8')).hexdigest()[:16]

def shortened(value,limit=48):return value if len(value)<=limit else value[:limit-1]+'…'

class CampaignNavigation:
    def __init__(self,s):self.s=s;self.states={}
    def products(self):
        with self.s.db() as c:return c.execute('SELECT * FROM produtos WHERE ativo=1 ORDER BY categoria,nome,id').fetchall()
    def menu(self,chat,page=None,search=None):
        state=dict(self.states.get(chat,{'section':'','category':'','page':0,'search':''}))
        if page is not None:state['page']=max(0,int(page))
        if search is not None:state['search']=str(search).strip()[:80]
        return self.render(chat,state)
    def render(self,chat,state):
        items=self.products();sec=state.get('section','');cat=state.get('category','');query=state.get('search','')
        page=max(0,int(state.get('page',0)));kb=self.s.types.InlineKeyboardMarkup(row_width=1)
        add=lambda label,data:kb.add(self.s.types.InlineKeyboardButton(label,callback_data=data))
        text='📣 ANÚNCIOS AUTOMÁTICOS\n━━━━━━━━━━━━━━\n\n'
        if not sec and not query:
            add('🔎 ConsultaVIP • Fotos e destinos', 'cv57_home')
            for key,label in SECTIONS:
                count=sum(section(p)==key for p in items)
                if count:add(f'{label} · {count}',f'autoad_nav_sec_{key}')
            text+='Escolha o tipo de produto para organizar suas campanhas.'
            if not items:text+='\nNenhum produto ativo disponível.'
        else:
            if sec:items=[p for p in items if section(p)==sec]
            if cat and cat!='*':items=[p for p in items if code(category(p).casefold())==cat]
            if query:items=[p for p in items if query.casefold() in str(p['nome'] or '').casefold()]
            cats=sorted({category(p).casefold():category(p) for p in items}.items())
            if sec=='premium':
                order={g['name'].casefold():i for i,g in enumerate(PREMIUM_GROUPS)};cats.sort(key=lambda x:order.get(x[0],999))
            listing=bool(cat or query or (len(cats)<=1 and sec!='premium'))
            size=10 if listing else 24 if sec=='premium' else 18
            total=len(items) if listing else len(cats);pages=max(1,(total+size-1)//size);page=min(page,pages-1)
            if sec=='consulta':add('📣 Campanha ConsultaVIP • 5 modelos','cv57_home')
            label=dict(SECTIONS).get(sec,'🔍 Busca geral')
            text+=label+'\n'
            if cat=='*':text+='🛍️ Todos os produtos\n'
            elif cat and cats:text+='📂 '+cats[0][1]+'\n'
            if query:text+='🔎 Busca: '+query+'\n'
            text+=f'Página {page+1}/{pages} • {total} '+('produto(s)' if listing else 'categoria(s)')+'\n'
            if listing:
                selected=items[page*10:page*10+10];ids=[p['id'] for p in selected];campaigns={}
                if ids:
                    with self.s.db() as c:campaigns={r['produto_id']:r['ativo'] for r in c.execute('SELECT produto_id,ativo FROM campanhas_anuncio WHERE produto_id IN ('+','.join('?' for _ in ids)+')',ids)}
                for p in selected:
                    try:stock=self.s.estoque_disponivel_produto(p['id'])
                    except Exception:stock='em verificação'
                    icon='🟢' if campaigns.get(p['id']) else '⚪'
                    add(f"{icon} {shortened(str(p['nome'] or 'Produto'))} • {stock}",f"autoad_prod_{p['id']}")
                if not items:text+='Nenhum produto encontrado.\n'
            else:
                icons={g['name']:g['icon'] for g in PREMIUM_GROUPS};buttons=[]
                for key,name in cats[page*size:page*size+size]:
                    label=(icons.get(name,'📂')+' '+shortened(name,30))
                    buttons.append(self.s.types.InlineKeyboardButton(label,callback_data=f'autoad_nav_cat_{sec}_{code(key)}',style='primary'))
                for i in range(0,len(buttons),3):kb.row(*buttons[i:i+3])
                add('🛍️ Todos os produtos desta seção','autoad_nav_all')
            nav=[]
            if page:nav.append(self.s.types.InlineKeyboardButton('Anterior',callback_data=f'autoad_nav_page_{page-1}'))
            if page+1<pages:nav.append(self.s.types.InlineKeyboardButton('Próxima',callback_data=f'autoad_nav_page_{page+1}'))
            if nav:kb.row(*nav)
        state.update(page=page);self.states[chat]=state
        self.s.autoad_search_queries[chat]=query;self.s.autoad_current_pages[chat]=page
        if sec:add('🔎 Buscar nesta seção', 'autoad_search')
        add('🔍 Buscar em todos os produtos','autoad_nav_searchall')
        if query:add('Limpar busca','autoad_nav_clear')
        if cat:add('⬅️ Categorias da seção',f'autoad_nav_sec_{sec}')
        if sec or query:add('⬅️ Tipos de produto','autoad_nav_root')
        add('📡 Configurar grupo/canal','autoad_destino')
        add('⬅️ Voltar ao painel','admin_voltar')
        text+='\n📡 Grupo/canal: '+(self.s.cfg('canal_anuncios_id','').strip() or 'não configurado')
        self.s.bot.send_message(chat,text,reply_markup=kb)
    def handle(self,call):
        data=call.data;chat=call.message.chat.id;aid=call.from_user.id
        if aid!=self.s.ADMIN_ID:return False
        if not data.startswith('autoad_nav_'):return False
        state=dict(self.states.get(chat,{'section':'','category':'','page':0,'search':''}))
        action=data[len('autoad_nav_'):]
        self.s.autoad_search_state.discard(aid)
        if action=='root':state={'section':'','category':'','page':0,'search':''}
        elif action.startswith('sec_'):
            sec=action[4:]
            if sec not in dict(SECTIONS):return True
            state={'section':sec,'category':'','page':0,'search':''}
        elif action.startswith('cat_'):
            try:sec,cat=action[4:].split('_',1)
            except ValueError:return True
            if sec not in dict(SECTIONS) or not any(section(p)==sec and code(category(p).casefold())==cat for p in self.products()):return True
            state={'section':sec,'category':cat,'page':0,'search':''}
        elif action.startswith('page_'):
            try:state['page']=max(0,int(action[5:]))
            except ValueError:return True
        elif action=='all':
            if not state.get('section'):return True
            state.update(category='*',page=0,search='')
        elif action=='clear':state.update(search='',page=0)
        elif action=='searchall':
            self.states[chat]={'section':'','category':'','page':0,'search':''}
            self.s.autoad_destino_state.discard(aid);self.s.autoad_search_state.add(aid)
            self.s.bot.send_message(chat,'🔍 Digite parte do nome do produto para buscar em todas as categorias. Para sair, envie /cancelar.')
            return True
        else:return True
        self.render(chat,state);return True

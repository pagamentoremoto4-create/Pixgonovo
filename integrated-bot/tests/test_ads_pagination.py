import ast,json,sqlite3,tempfile,types,unittest,sys
sys.path.insert(0,str(__import__('pathlib').Path(__file__).resolve().parents[1]))
from campaign_navigation import CampaignNavigation
from pathlib import Path
from telebot import types as markup

class AdsPaginationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'catalog.db';self.sent=[];self.stock=[]
        with self.db() as c:
            c.executescript('CREATE TABLE produtos(id INTEGER PRIMARY KEY,nome TEXT,categoria TEXT,ativo INTEGER);CREATE TABLE campanhas_anuncio(produto_id INTEGER,ativo INTEGER);')
            c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',[(i,('Plano Brasil ' if i%2 else 'Plano Portugal ')+str(i)+'😃'*100,'ESIM') for i in range(1,207)])
        source=Path(__file__).resolve().parents[1]/'bot.py';tree=ast.parse(source.read_text());fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='menu_anuncios_auto')
        self.ctx={'db':self.db,'cfg':lambda key,default='':default,'types':markup,'bot':types.SimpleNamespace(send_message=lambda chat,text,**kw:self.sent.append((text,kw.get('reply_markup')))),'estoque_disponivel_produto':lambda pid:(self.stock.append(pid) or 1),'autoad_search_queries':{},'autoad_current_pages':{}}
        self.ctx['campaign_navigation']=CampaignNavigation(types.SimpleNamespace(**self.ctx))
        self.ctx['campaign_navigation'].states[100]={'section':'esim','category':'','page':0,'search':''}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),str(source),'exec'),self.ctx)
    def tearDown(self):self.tmp.cleanup()
    def db(self):
        c=sqlite3.connect(self.path);c.row_factory=sqlite3.Row;return c
    def render(self,*args):
        self.ctx['menu_anuncios_auto'](100,*args);text,kb=self.sent[-1];return text,kb.to_dict()['inline_keyboard']
    def test_206_products_show_ten_buttons_and_ten_stock_checks(self):
        text,rows=self.render();flat=[b for row in rows for b in row];products=[b for b in flat if b['callback_data'].startswith('autoad_prod_')]
        self.assertEqual(len(products),10);self.assertEqual(len(self.stock),10);self.assertIn('Página 1/21',text);self.assertLess(len(json.dumps(rows,ensure_ascii=False).encode()),6000)
        self.assertTrue(all(len(b['callback_data'].encode())<=64 for b in flat));self.assertTrue(all(len(b['text'])<90 for b in products))
    def test_last_page_contains_remaining_products_and_previous_button(self):
        text,rows=self.render(20);flat=[b for row in rows for b in row];self.assertIn('Página 21/21',text);self.assertEqual(len([b for b in flat if b['callback_data'].startswith('autoad_prod_')]),6);self.assertIn('autoad_nav_page_19',[b['callback_data'] for b in flat]);self.assertNotIn('autoad_nav_page_21',[b['callback_data'] for b in flat])
    def test_search_filters_catalog_and_page_is_clamped(self):
        text,rows=self.render(999,'Portugal');self.assertIn('103 produto(s)',text);self.assertIn('Página 11/11',text)
        text,rows=self.render(0,'not-present');self.assertIn('Nenhum produto',text);self.assertEqual(self.ctx['autoad_search_queries'][100],'not-present')
    def test_search_is_not_sql_interpolated(self):
        text,rows=self.render(0,"' OR 1=1 --");self.assertIn('0 produto(s)',text)

    def test_root_lists_sections_without_stock_queries(self):
        self.ctx['campaign_navigation'].states.clear();text,rows=self.render();buttons=[b for row in rows for b in row]
        self.assertIn('autoad_nav_sec_esim',[b['callback_data'] for b in buttons]);self.assertFalse(any(b['callback_data'].startswith('autoad_prod_') for b in buttons));self.assertEqual(self.stock,[])
    def test_sections_subcategories_search_and_back_preserve_campaigns(self):
        nav=self.ctx['campaign_navigation'];nav.s.ADMIN_ID=101;nav.s.autoad_search_state=set();nav.s.autoad_destino_state=set()
        with self.db() as c:
            c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',[(300,'Gemini anual','Produtos digitais / Gemini'),(301,'Canva anual','Produtos digitais / Canva'),(302,'CPF','CONSULTAVIP'),(303,'SMS Brasil','NÚMEROS SMS'),(304,'AT&T','Desbloqueios')]);c.execute('INSERT INTO campanhas_anuncio VALUES(300,1)')
        def click(data,uid=101):return nav.handle(types.SimpleNamespace(data=data,from_user=types.SimpleNamespace(id=uid),message=types.SimpleNamespace(chat=types.SimpleNamespace(id=100))))
        self.assertTrue(click('autoad_nav_root'));self.assertEqual(len(self.stock),0)
        self.assertTrue(click('autoad_nav_sec_premium'));text,kb=self.sent[-1];flat=[b for r in kb.to_dict()['inline_keyboard'] for b in r];cats=[b for b in flat if b['callback_data'].startswith('autoad_nav_cat_')];self.assertEqual(len(cats),2);self.assertEqual(len(self.stock),0)
        target=next(b for b in cats if 'Gemini' in b['text']);click(target['callback_data']);text,kb=self.sent[-1];flat=[b for r in kb.to_dict()['inline_keyboard'] for b in r];self.assertEqual([b['callback_data'] for b in flat if b['callback_data'].startswith('autoad_prod_')],['autoad_prod_300']);self.assertIn('🟢',str(flat))
        self.ctx['menu_anuncios_auto'](100,0,'Canva');self.assertIn('Nenhum produto encontrado',self.sent[-1][0]);click('autoad_nav_searchall');self.ctx['menu_anuncios_auto'](100,0,'Canva');self.assertIn('1 produto(s)',self.sent[-1][0]);self.assertIn('autoad_prod_301',str(self.sent[-1][1].to_dict()))
        click('autoad_nav_root');before=len(self.sent);self.assertFalse(click('autoad_nav_sec_premium',102));self.assertEqual(len(self.sent),before)
        with self.db() as c:self.assertEqual(tuple(c.execute('SELECT * FROM campanhas_anuncio').fetchone()),(300,1))
    def test_many_categories_are_paged_and_callback_size_is_bounded(self):
        nav=self.ctx['campaign_navigation'];nav.s.ADMIN_ID=101;nav.s.autoad_search_state=set();nav.s.autoad_destino_state=set()
        with self.db() as c:c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',[(400+i,'Produto '+str(i),'Serviços / '+('Categoria longa 😃'*20)+str(i)) for i in range(24)])
        nav.render(100,{'section':'servicos','category':'','page':0,'search':''});text,kb=self.sent[-1];flat=[b for r in kb.to_dict()['inline_keyboard'] for b in r];self.assertIn('Página 1/2',text);self.assertEqual(len([b for b in flat if b['callback_data'].startswith('autoad_nav_cat_')]),18);self.assertTrue(all(len(b['callback_data'].encode())<=64 for b in flat));self.assertEqual(self.stock,[])

    def test_premium_uses_same_store_groups_in_three_columns_not_supplier_categories(self):
        nav=self.ctx['campaign_navigation'];nav.s.ADMIN_ID=101;nav.s.autoad_search_state=set();nav.s.autoad_destino_state=set()
        products=[(500,'ChatGPT Plus','Produtos digitais / fornecedor A'),(501,'Gemini Plus','Produtos digitais / fornecedor B'),(502,'Gemini Pro','Produtos digitais / outro fornecedor'),(503,'Canva Pro','Produtos digitais / Canva'),(504,'Spotify Premium','Produtos digitais / Spotify'),(505,'NordVPN','Produtos digitais / VPN'),(506,'Adobe Photoshop','Produtos digitais / Adobe'),(507,'CapCut Pro','Produtos digitais / Capcut')]
        with self.db() as c:c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',products)
        nav.render(100,{'section':'premium','category':'','page':0,'search':''});text,kb=self.sent[-1];rows=kb.to_dict()['inline_keyboard'];category_rows=[r for r in rows if r[0]['callback_data'].startswith('autoad_nav_cat_')];flat=[b for r in category_rows for b in r]
        self.assertEqual([len(r) for r in category_rows],[3,3,1]);labels=[b['text'] for b in flat];self.assertTrue(any('Música' in x for x in labels));self.assertTrue(any('Design' in x for x in labels));self.assertEqual(sum('Gemini' in x for x in labels),1);self.assertFalse(any('Produtos digitais' in x or 'fornecedor' in x for x in labels));self.assertTrue(all(b['style']=='primary' for b in flat));self.assertEqual(self.stock,[])
        gemini=next(b for b in flat if 'Gemini' in b['text']);call=lambda data:types.SimpleNamespace(data=data,from_user=types.SimpleNamespace(id=101),message=types.SimpleNamespace(chat=types.SimpleNamespace(id=100)))
        nav.handle(call(gemini['callback_data']));self.assertIn('2 produto(s)',self.sent[-1][0]);self.assertEqual(set(self.stock),{501,502});nav.handle(call('autoad_nav_all'));self.assertIn('8 produto(s)',self.sent[-1][0]);self.assertNotIn('Plano Brasil',str(self.sent[-1][1].to_dict()))

    def test_entry_menu_contains_available_service_types_before_any_premium_category(self):
        nav=self.ctx['campaign_navigation']
        with self.db() as c:c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',[(600,'Gemini Plus','Produtos digitais / Gemini'),(601,'SMS Brasil','NÚMEROS SMS'),(602,'Plano de consultas','CONSULTAVIP'),(603,'IPTV mensal','IPTV'),(604,'Recarga teste','RECARGA')])
        nav.states.clear();text,rows=self.render();callbacks=[b['callback_data'] for row in rows for b in row];self.assertTrue(all('autoad_nav_sec_'+key in callbacks for key in ['esim','premium','sms','consulta','iptv','recarga']));self.assertFalse(any(x.startswith('autoad_prod_') or x.startswith('autoad_nav_cat_') for x in callbacks));self.assertEqual(self.stock,[])

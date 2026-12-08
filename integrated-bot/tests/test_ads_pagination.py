import ast,json,sqlite3,tempfile,types,unittest
from pathlib import Path
from telebot import types as markup

class AdsPaginationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'catalog.db';self.sent=[];self.stock=[]
        with self.db() as c:
            c.executescript('CREATE TABLE produtos(id INTEGER PRIMARY KEY,nome TEXT,categoria TEXT,ativo INTEGER);CREATE TABLE campanhas_anuncio(produto_id INTEGER,ativo INTEGER);')
            c.executemany('INSERT INTO produtos VALUES(?,?,?,1)',[(i,('Plano Brasil ' if i%2 else 'Plano Portugal ')+str(i)+'😃'*100,'ESIM') for i in range(1,207)])
        source=Path(__file__).resolve().parents[1]/'bot.py';tree=ast.parse(source.read_text());fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='menu_anuncios_auto')
        self.ctx={'db':self.db,'cfg':lambda key,default='':default,'types':markup,'bot':types.SimpleNamespace(send_message=lambda chat,text,**kw:self.sent.append((text,kw['reply_markup']))),'estoque_disponivel_produto':lambda pid:(self.stock.append(pid) or 1),'autoad_search_queries':{},'autoad_current_pages':{}}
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
        text,rows=self.render(20);flat=[b for row in rows for b in row];self.assertIn('Página 21/21',text);self.assertEqual(len([b for b in flat if b['callback_data'].startswith('autoad_prod_')]),6);self.assertIn('autoad_page_19',[b['callback_data'] for b in flat]);self.assertNotIn('autoad_page_21',[b['callback_data'] for b in flat])
    def test_search_filters_catalog_and_page_is_clamped(self):
        text,rows=self.render(999,'Portugal');self.assertIn('103 produto(s)',text);self.assertIn('Página 11/11',text)
        text,rows=self.render(0,'not-present');self.assertIn('Nenhum produto',text);self.assertEqual(self.ctx['autoad_search_queries'][100],'not-present')
    def test_search_is_not_sql_interpolated(self):
        text,rows=self.render(0,"' OR 1=1 --");self.assertIn('0 produto(s)',text)

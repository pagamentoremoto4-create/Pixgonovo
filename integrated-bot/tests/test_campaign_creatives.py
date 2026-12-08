import os,sys,tempfile,unittest,io
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('BOT_TOKEN','123456:LOCAL_TEST_TOKEN_ONLY');os.environ.setdefault('DATA_DIR',tempfile.mkdtemp(prefix='creative-import-'))
import bot as s
from pixgo_mirror import Mirror
class FakeBot:
 def __init__(self):self.messages=[];self.photos=[]
 def send_message(self,*a,**k):self.messages.append((a,k))
 def send_photo(self,*a,**k):self.photos.append((a,k))
 def answer_callback_query(self,*a,**k):pass
 def get_me(self):return SimpleNamespace(username='CentralConnect_bot')
class CreativeTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.old=(s.DB,s.bot,s.ADMIN_ID,s.campaign_creatives.media);s.DB=str(Path(self.tmp.name)/'test.db');s.init_db();s.bot=FakeBot();s.ADMIN_ID=101;s.campaign_creatives.media=Path(self.tmp.name);s.campaign_creatives.pending.clear();s.criar_usuario(101,'Admin')
  with s.db() as c:
   c.execute("INSERT INTO produtos(nome,categoria,preco,ativo,fonte,entrega_tipo) VALUES('TIM PRE','COMPRA ESIM',50,1,'pixgo_mirror','manual')");self.pid=c.execute('SELECT last_insert_rowid()').fetchone()[0]
   c.execute('UPDATE usuarios SET saldo=76 WHERE user_id=101');c.execute("INSERT INTO campanhas_anuncio(produto_id,ativo,intervalo_horas,proximo_envio,enviados) VALUES(?,1,24,'2027-01-01 10:00:00',5)",(self.pid,))
  self.creative=s.campaign_creatives
 def tearDown(self):self.creative.pending.clear();s.DB,s.bot,s.ADMIN_ID,self.creative.media=self.old;self.tmp.cleanup()
 def call(self,data,uid=101):return SimpleNamespace(data=data,id='cb',from_user=SimpleNamespace(id=uid),message=SimpleNamespace(chat=SimpleNamespace(id=uid)))
 def message(self,**kw):return SimpleNamespace(from_user=SimpleNamespace(id=101),chat=SimpleNamespace(id=101),**kw)
 def product(self):
  with s.db() as c:return c.execute('SELECT * FROM produtos WHERE id=?',(self.pid,)).fetchone()
 def test_telegram_photo_and_caption_saved_without_changing_product_or_schedule(self):
  self.assertTrue(self.creative.handle(self.call(f'autoad_foto_{self.pid}')));self.creative.handle(self.message(photo=[SimpleNamespace(file_id='photo-file')]))
  self.creative.handle(self.call(f'autoad_legenda_{self.pid}'));self.creative.handle(self.message(text='{produto} por {preco}'))
  self.assertEqual(self.creative.get(self.pid)['photo'],'photo-file');self.assertIn('50',self.creative.text(self.product(),1))
  with s.db() as c:
   r=c.execute('SELECT * FROM campanhas_anuncio').fetchone();self.assertEqual((r['intervalo_horas'],r['proximo_envio'],r['enviados']),(24,'2027-01-01 10:00:00',5));self.assertEqual(c.execute('SELECT saldo FROM usuarios').fetchone()[0],76)
  self.assertFalse(self.product()['foto_file_id'])
 def test_preview_only_goes_to_admin_and_keeps_buy_link(self):
  self.creative.save(self.pid,photo='photo-file',caption='Oferta: {produto} {preco}');self.creative.handle(self.call(f'autoad_teste_{self.pid}'))
  args,kw=s.bot.photos[-1];self.assertEqual(args[0],101);self.assertEqual(args[1],'photo-file');self.assertIsNone(kw['parse_mode']);self.assertIn('CentralConnect_bot',str(kw['reply_markup'].to_dict()))
 def test_nonadmin_cannot_edit(self):self.assertFalse(self.creative.handle(self.call(f'autoad_foto_{self.pid}',102)));self.assertFalse(self.creative.pending)
 def test_invalid_caption_keeps_previous_creative(self):
  self.creative.save(self.pid,caption='original')
  with self.assertRaises(ValueError):self.creative.save(self.pid,photo='new',caption='x'*801)
  self.assertEqual(self.creative.get(self.pid)['caption'],'original');self.assertEqual(self.creative.get(self.pid)['photo'],'')
 def test_custom_text_without_photo_is_plain_text(self):
  self.creative.save(self.pid,caption='Oferta * {produto}');s.enviar_anuncio_destino(101,self.product(),self.creative.text(self.product(),1),None)
  self.assertNotIn('parse_mode',s.bot.messages[-1][1])
 def test_web_upload_and_csrf(self):
  client=s.app.test_client();url='/admin/campanhas?senha='+s.senha_painel()
  self.assertEqual(client.post(url,data={'produto_id':self.pid}).status_code,403)
  r=client.post(url,data={'_token':self.creative.csrf,'produto_id':self.pid,'legenda':'Oferta {preco}','foto':(io.BytesIO(b'\x89PNG\r\n\x1a\nlocal-test'),'banner.png')},content_type='multipart/form-data')
  self.assertEqual(r.status_code,200);self.assertTrue(Path(self.creative.get(self.pid)['photo']).is_file());self.assertIn('Foto e legenda salvas',r.get_data(as_text=True))
 def test_catalog_sync_keeps_creatives(self):
  with patch.dict(os.environ,{'PIXGO_MIRROR_URL':'http://127.0.0.1','PIXGO_MIRROR_KEY':'x'}):m=Mirror(s)
  m.request=lambda *a,**k:{'ok':True,'products':[dict(key='esim:1',name='Novo nome central',category='COMPRA ESIM',price=55,stock=2)]};m.sync();pid=m.products()[0]['local_id'];self.creative.save(pid,photo='saved-photo',caption='{preco}');m.sync()
  self.assertEqual(self.creative.get(pid)['photo'],'saved-photo')
  with s.db() as c:p=c.execute('SELECT * FROM produtos WHERE id=?',(pid,)).fetchone()
  self.assertIn('55',self.creative.text(p,2))
 def test_original_home_has_fixed_categories_not_supplier_names(self):
  with patch.dict(os.environ,{'PIXGO_MIRROR_URL':'http://127.0.0.1','PIXGO_MIRROR_KEY':'x'}):m=Mirror(s)
  m.products=lambda:[dict(key='servico:'+str(i),category='Apple Supplier Long '+str(i),name='Apple',price=25,local_id=i) for i in range(200)]
  rows=m.markup(101).to_dict()['inline_keyboard'];texts=[b['text'] for row in rows for b in row]
  self.assertTrue(any('WHATSAPP SMS' in x for x in texts));self.assertTrue(any('ASSINATURA PREMIUM' in x for x in texts));self.assertFalse(any('Apple Supplier' in x or x=='Próxima' for x in texts));self.assertLess(len(rows),13)
  cats=[row for row in rows if any('COMPRA IPTV' in b['text'] for b in row)];self.assertEqual(len(cats[0]),2)

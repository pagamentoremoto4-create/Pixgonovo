"""Campaign-owned media; never changes central products, prices or schedules."""
import html
import os
import secrets
import uuid
from pathlib import Path
from flask import request

class CampaignCreatives:
    def __init__(self,s):
        self.s=s;self.pending={};self.csrf=secrets.token_hex(24)
        self.media=Path(s.DB).parent/'campaign-media';self.media.mkdir(parents=True,exist_ok=True)
        with s.db() as c:c.execute("CREATE TABLE IF NOT EXISTS campaign_creatives(product_id INTEGER PRIMARY KEY,photo TEXT NOT NULL DEFAULT '',caption TEXT NOT NULL DEFAULT '')")
        self.original_text=s.texto_anuncio_produto
        s.texto_anuncio_produto=self.text
        original_send=s.enviar_anuncio_destino
        def send(chat,product,text,kb):
            creative=self.get(product['id']);photo=creative['photo'] or product['foto_file_id'] or ''
            if not photo:
                if creative['caption']:return s.bot.send_message(chat,text,reply_markup=kb)
                return original_send(chat,product,text,kb)
            mode=None if creative['caption'] else 'Markdown'
            if len(text)>1024:raise ValueError('Legenda excede 1024 caracteres. Reduza o texto da campanha.')
            if os.path.isfile(photo):
                with open(photo,'rb') as f:s.bot.send_photo(chat,f,caption=text,parse_mode=mode,reply_markup=kb)
            else:s.bot.send_photo(chat,photo,caption=text,parse_mode=mode,reply_markup=kb)
        s.enviar_anuncio_destino=send
        s.app.add_url_rule('/admin/campanhas','campaign_creatives',s.require_auth(self.web),methods=['GET','POST'])
    def get(self,pid):
        with self.s.db() as c:r=c.execute('SELECT * FROM campaign_creatives WHERE product_id=?',(pid,)).fetchone()
        return dict(r) if r else dict(product_id=pid,photo='',caption='')
    def save(self,pid,photo=None,caption=None):
        with self.s.db() as c:
            if not c.execute('SELECT id FROM produtos WHERE id=?',(pid,)).fetchone():raise ValueError('Produto não encontrado.')
            c.execute('INSERT OR IGNORE INTO campaign_creatives(product_id) VALUES(?)',(pid,))
            if photo is not None:c.execute('UPDATE campaign_creatives SET photo=? WHERE product_id=?',(photo,pid))
            if caption is not None:
                if len(caption)>800:raise ValueError('Use até 800 caracteres na legenda.')
                c.execute('UPDATE campaign_creatives SET caption=? WHERE product_id=?',(caption,pid))
    def text(self,p,qtd,variante=0):
        caption=self.get(p['id'])['caption']
        if not caption:return self.original_text(p,qtd,variante)
        for key,value in {'produto':p['nome'],'preco':self.s.dinheiro(p['preco']),'estoque':qtd}.items():caption=caption.replace('{'+key+'}',str(value))
        if len(caption)>1024:raise ValueError('Legenda muito longa após preencher os dados do produto.')
        return caption
    def preview(self,pid,chat):
        with self.s.db() as c:p=c.execute('SELECT * FROM produtos WHERE id=?',(pid,)).fetchone()
        if not p:raise ValueError('Produto indisponível.')
        text=self.text(p,self.s.estoque_disponivel_produto(pid))
        self.s.enviar_anuncio_destino(chat,p,text,self.s.markup_comprar(pid))
    def handle(self,obj):
        if obj.from_user.id!=self.s.ADMIN_ID:return False
        data=getattr(obj,'data',None)
        if data and data.startswith(('autoad_foto_','autoad_legenda_','autoad_preview_','autoad_teste_','autoad_semfoto_','autoad_padrao_')):
            self.s.bot.answer_callback_query(obj.id);pid=int(data.rsplit('_',1)[1]);chat=obj.message.chat.id
            if data.startswith(('autoad_preview_','autoad_teste_')):
                try:self.preview(pid,self.s.ADMIN_ID)
                except Exception as e:self.s.bot.send_message(chat,'⚠️ '+str(e))
            elif data.startswith('autoad_semfoto_'):self.save(pid,photo='');self.s.detalhe_anuncio_auto(chat,pid)
            elif data.startswith('autoad_padrao_'):self.save(pid,caption='');self.s.detalhe_anuncio_auto(chat,pid)
            else:
                kind='photo' if data.startswith('autoad_foto_') else 'caption';self.pending[obj.from_user.id]=(pid,kind)
                self.s.bot.send_message(chat,'📷 Envie a foto da campanha.' if kind=='photo' else '📝 Envie a legenda (até 800 caracteres). Use {produto}, {preco} e {estoque} para dados atualizados.\n/cancelar para sair.')
            return True
        if data or obj.from_user.id not in self.pending:return False
        pid,kind=self.pending[obj.from_user.id];text=getattr(obj,'text','') or ''
        if text.strip().lower()=='/cancelar':self.pending.pop(obj.from_user.id);self.s.bot.send_message(obj.chat.id,'Edição cancelada.');return True
        try:
            if kind=='photo':
                photos=getattr(obj,'photo',None)
                if not photos:self.s.bot.send_message(obj.chat.id,'Envie como foto ou /cancelar.');return True
                self.save(pid,photo=photos[-1].file_id)
            else:
                if not text:self.s.bot.send_message(obj.chat.id,'Envie a legenda em texto ou /cancelar.');return True
                self.save(pid,caption=text)
            self.pending.pop(obj.from_user.id,None);self.s.bot.send_message(obj.chat.id,'✅ Criativo da campanha salvo.');self.s.detalhe_anuncio_auto(obj.chat.id,pid)
        except ValueError as e:self.s.bot.send_message(obj.chat.id,str(e))
        return True
    def web(self):
        s=self.s;notice='';pid=int(request.values.get('produto_id','0') or 0)
        if request.method=='POST':
            if not secrets.compare_digest(request.form.get('_token',''),self.csrf):return 'Atualize a página antes de salvar.',403
            try:
                action=request.form.get('acao','save')
                if action=='test':self.preview(pid,s.ADMIN_ID);notice='Teste enviado somente ao administrador.'
                else:
                    photo=None;upload=request.files.get('foto')
                    if upload and upload.filename:
                        raw=upload.read(10*1024*1024+1)
                        if len(raw)>10*1024*1024:raise ValueError('Foto deve ter até 10 MB.')
                        ext='jpg' if raw.startswith(b'\xff\xd8\xff') else 'png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else None
                        if not ext:raise ValueError('Envie uma imagem JPG ou PNG.')
                        target=self.media/(uuid.uuid4().hex+'.'+ext);target.write_bytes(raw);photo=str(target)
                    if request.form.get('remover_foto'):photo=''
                    self.save(pid,photo=photo,caption=request.form.get('legenda',''));notice='Foto e legenda salvas na campanha.'
            except ValueError as e:notice=str(e)
        with s.db() as c:rows=c.execute('SELECT id,nome FROM produtos WHERE ativo=1 ORDER BY nome').fetchall()
        esc=lambda v:html.escape(str(v),quote=True);creative=self.get(pid)
        options=''.join(f'<option value="{p["id"]}" {"selected" if p["id"]==pid else ""}>{esc(p["nome"])}</option>' for p in rows)
        return s.page(f'''<h2>📣 Foto e legenda da campanha</h2><p>{esc(notice)}</p><p>Preço e estoque vêm do Pix Go. A foto e a legenda ficam nesta campanha.</p><form method="get"><input type="hidden" name="senha" value="{esc(s.senha_painel())}"><select name="produto_id">{options}</select><button class="btn">Selecionar campanha/produto</button></form><form method="post" enctype="multipart/form-data"><input type="hidden" name="_token" value="{self.csrf}"><input type="hidden" name="produto_id" value="{pid}"><p>Foto: {'cadastrada' if creative['photo'] else 'não cadastrada'}</p><label>Adicionar ou trocar foto (JPG/PNG)</label><input type="file" name="foto" accept="image/jpeg,image/png"><label><input type="checkbox" name="remover_foto" value="1"> Remover foto da campanha</label><label>Legenda (vazia usa o texto automático)</label><textarea name="legenda" maxlength="800" rows="6">{esc(creative['caption'])}</textarea><p>Variáveis: {{produto}}, {{preco}}, {{estoque}}.</p><button class="btn ok" name="acao" value="save">Salvar foto e legenda</button><button class="btn" name="acao" value="test">Enviar prévia salva ao meu Telegram</button></form><p>Defina intervalo, destinos e ativação em Anúncios automáticos no Telegram. O teste não altera horários nem envia aos clientes.</p>''')

"""Run against the Node project too: HERO_CENTRAL_PROJECT=/path/Pixgonovo-main."""
import os
import sys
import tempfile
import subprocess
import unittest
import json
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('BOT_TOKEN','123456:LOCAL_TEST_TOKEN_ONLY')
os.environ.setdefault('DATA_DIR',tempfile.mkdtemp(prefix='hero-cross-import-'))
import bot as store
from hero_sms_shared import HeroSMS
from test_hero_sms_shared import FakeBot
import requests

CENTRAL=Path(os.environ.get('HERO_CENTRAL_PROJECT',Path(__file__).resolve().parents[2]/'Pixgonovo-main'))

@unittest.skipUnless((CENTRAL/'hero-sms-shared.js').is_file(),'Set HERO_CENTRAL_PROJECT to run cross-project HTTP integration')
class HTTPIntegration(unittest.TestCase):
    def test_purchase_replacement_multiple_sms_expiration_and_manual_refund_across_bots(self):
        with tempfile.TemporaryDirectory() as folder:
            env=os.environ.copy();env.update(HERO_CENTRAL_PROJECT=str(CENTRAL),HERO_FIXTURE_DB=str(Path(folder)/'central.db'))
            process=subprocess.Popen(['node',str(Path(__file__).with_name('central_hero_fixture.cjs'))],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            try:
                line=process.stdout.readline()
                if not line:self.fail(process.stderr.read())
                base='http://127.0.0.1:'+str(json.loads(line)['port'])
                store.DB=str(Path(folder)/'partner.db');store.init_db();bot=FakeBot();store.bot=bot
                for k,v in {'shared_esim_ativo':'1','shared_esim_api_url':base,'shared_esim_api_key':'integration-key','shared_esim_source':'TELEGRAMESIM','hero_sms_enabled':'1'}.items():store.set_cfg(k,v)
                hero=HeroSMS(store.db,store.cfg,store.set_cfg,store.shared_esim_config,requests,bot,store.types,store.get_saldo,store.dinheiro,lambda:{'padrao':'pixgo','ativos':['pixgo']},lambda *a:None);store.hero_sms=hero
                hero.sync_catalog();store.criar_usuario(101)
                with store.db() as c:c.execute('UPDATE usuarios SET saldo=100 WHERE user_id=101');product=c.execute("SELECT id FROM produtos WHERE fonte='herosms' AND api_service_id='73'").fetchone()['id']
                call=lambda data='':SimpleNamespace(id='cb',data=data,from_user=SimpleNamespace(id=101,first_name='Test'),message=SimpleNamespace(chat=SimpleNamespace(id=101),message_id=9))
                def buy():
                    hero.offer(call(),product)
                    with store.db() as c:token=c.execute('SELECT token FROM hero_sms_checkout ORDER BY created_at DESC').fetchone()['token']
                    return hero.checkout(call(),token,'saldo')
                def read(pedido):
                    with store.db() as c:return c.execute('SELECT * FROM hero_sms_orders WHERE pedido_id=?',(pedido,)).fetchone()
                def control(action,order,**kw):
                    r=requests.post(base+'/test/'+action,headers={'x-shared-esim-key':'integration-key'},json={'central_order_id':order,**kw},timeout=10);self.assertEqual(r.status_code,200,r.text);return r.json()
                first=buy();row=read(first);remote=json.loads(row['snapshot']);self.assertEqual(store.get_saldo(101),75);control('age',remote['central_order_id']);hero.refresh(first)
                row=read(first);revision=hero.revision(row,json.loads(row['snapshot']));hero.callback(call(f'hs_replace_{first}_{revision}'));updated=json.loads(read(first)['snapshot']);self.assertNotEqual(updated['phone'],remote['phone'])
                for code in ['123456','654321']:control('sms',remote['central_order_id'],code=code)
                hero.refresh(first);updated=json.loads(read(first)['snapshot']);self.assertEqual([m['code'] for m in updated['messages']],['123456','654321']);self.assertFalse(updated['actions']['cancel']);self.assertFalse(updated['actions']['replace'])
                control('expire',remote['central_order_id']);hero.refresh(first);self.assertEqual(read(first)['state'],'finished');self.assertIn('Comprar outro número',json.dumps(bot.edits[-1][3]['reply_markup'].to_dict(),ensure_ascii=False))
                second=buy();row=read(second);order=json.loads(row['snapshot']);self.assertEqual(store.get_saldo(101),50)
                stats=control('cancel',order['central_order_id']);self.assertEqual(stats['purchases'],2);self.assertEqual(stats['central_wallet'],123)
                hero.refresh(second);hero.refresh(second);self.assertEqual(store.get_saldo(101),75);self.assertEqual(read(second)['refund_acked'],1)
                third=buy();third_row=read(third);third_order=json.loads(third_row['snapshot']);control('age',third_order['central_order_id']);hero.refresh(third)
                third_row=read(third);revision=hero.revision(third_row,json.loads(third_row['snapshot']));hero.callback(call(f'hs_confirmcancel_{third}_{revision}'))
                self.assertEqual(read(third)['state'],'canceled');self.assertEqual(store.get_saldo(101),75);self.assertEqual(read(third)['refund_acked'],1)
            finally:
                process.terminate()
                try:process.wait(timeout=10)
                except subprocess.TimeoutExpired:process.kill();process.wait()
                process.stdout.close();process.stderr.close()

if __name__=='__main__':unittest.main()
